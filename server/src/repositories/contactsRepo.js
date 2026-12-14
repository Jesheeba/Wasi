async function list(db, clientId) {
  const { rows } = await db.query(
    'select * from contacts where client_id = $1 order by created_at desc',
    [clientId]
  );
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query(
    'select * from contacts where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rows[0] || null;
}

// Consent hardening Phase 2 - bulk opt-in needs each selected contact's
// CURRENT status up front to report an honest updated/alreadyOptedIn split
// (routes/contacts.js's bulk-consent route) without calling
// consentRepo.recordEvent for a contact that's already opted_in. An id in
// `ids` that doesn't belong to this client (deleted mid-selection, or
// tampered with client-side) simply isn't in the returned rows - the caller
// reports it as not found rather than this throwing.
async function findManyByIds(db, clientId, ids) {
  if (!ids.length) return [];
  const { rows } = await db.query(
    'select * from contacts where client_id = $1 and id = any($2::uuid[])',
    [clientId, ids]
  );
  return rows;
}

// contacts.tag_id (the primary tag) and contact_tags (the additive multi-tag
// table) are separate tables, and migration 061 only backfilled the rows that
// existed at the time. Segment-by-tag targeting (utils/segmentFilter.js) and
// the analytics tag counts read contact_tags ONLY, so a contact created with a
// tag but no matching contact_tags row was silently missing from both. Every
// write that sets tag_id therefore also attaches it to contact_tags, in the
// same statement (a data-modifying CTE, so both rows land or neither does).
async function create(db, clientId, { name, phone, tag_id, status }) {
  const { rows } = await db.query(
    `with new_contact as (
       insert into contacts (client_id, name, phone, tag_id, status)
       values ($1, $2, $3, $4, coalesce($5, 'Active'))
       returning *
     ), attach_tag as (
       insert into contact_tags (contact_id, tag_id, client_id)
       select id, tag_id, client_id from new_contact where tag_id is not null
       on conflict (contact_id, tag_id) do nothing
     )
     select * from new_contact`,
    [clientId, name, phone, tag_id || null, status]
  );
  return rows[0];
}

// Additive only: changing the primary tag attaches the new one to
// contact_tags but never removes the old chip (that table is additive by
// design - see contactTagsRepo). Only when `tag_id` is actually being set, so
// an unrelated edit (a name change) doesn't write to contact_tags at all.
async function update(db, clientId, id, fields) {
  const columns = Object.keys(fields);
  if (columns.length === 0) return findById(db, clientId, id);

  const setClause = columns.map((col, i) => `${col} = $${i + 3}`).join(', ');
  const values = columns.map((col) => fields[col]);
  const attachesTag = columns.includes('tag_id') && fields.tag_id;
  const { rows } = await db.query(
    attachesTag
      ? `with updated as (
           update contacts set ${setClause} where client_id = $1 and id = $2 returning *
         ), attach_tag as (
           insert into contact_tags (contact_id, tag_id, client_id)
           select id, tag_id, client_id from updated where tag_id is not null
           on conflict (contact_id, tag_id) do nothing
         )
         select * from updated`
      : `update contacts set ${setClause} where client_id = $1 and id = $2 returning *`,
    [clientId, id, ...values]
  );
  return rows[0] || null;
}

// Never deletes an opted-out contact: consent_events cascade with the
// contact, so deleting one would erase their STOP and a re-import would
// bring them back as 'unknown' (build-docs/features/contacts-delete.md).
async function removeMany(db, clientId, ids) {
  const { rows } = await db.query(
    `delete from contacts
     where client_id = $1 and id = any($2::uuid[]) and opt_in_status is distinct from 'opted_out'
     returning id`,
    [clientId, ids]
  );
  const { rows: [skipped] } = await db.query(
    `select count(*)::int as n from contacts
     where client_id = $1 and id = any($2::uuid[]) and opt_in_status = 'opted_out'`,
    [clientId, ids]
  );
  return { deleted: rows.length, skippedOptedOut: skipped.n };
}

async function findByPhone(db, clientId, phone) {
  const { rows } = await db.query(
    'select * from contacts where client_id = $1 and phone = $2',
    [clientId, phone]
  );
  return rows[0] || null;
}

// Inbound webhook messages carry a phone + display name + Meta's wa_id, but
// no guarantee we've seen this sender before - create the contact record on
// first contact, keep it as-is (don't overwrite an agent-edited name) after.
// Only ever called from metaWebhook.js, on the privileged connection.
async function upsertByPhone(db, clientId, { phone, name, wa_id }) {
  const existing = await findByPhone(db, clientId, phone);
  if (existing) {
    if (wa_id && existing.wa_id !== wa_id) {
      const { rows } = await db.query(
        'update contacts set wa_id = $3 where client_id = $1 and id = $2 returning *',
        [clientId, existing.id, wa_id]
      );
      return rows[0];
    }
    return existing;
  }
  // A full Indian number 91XXXXXXXXXX (WhatsApp, Lead Ads, a store, the API):
  // reuse a contact someone typed as XXXXXXXXXX and correct its number, instead of a second contact
  // (build-docs/features/phone-duplicates.md). Only typed contacts (wa_id
  // null): one that came from WhatsApp, like +65 9123 0000 saved as
  // 6591230000, is a different person. A concurrent insert of the
  // full number wins the unique key; then fall back to the normal lookup.
  if (/^91\d{10}$/.test(phone)) {
    try {
      const { rows: [adopted] } = await db.query(
        `update contacts set phone = $3, wa_id = $4 where client_id = $1 and phone = $2 and wa_id is null returning *`,
        [clientId, phone.slice(2), phone, wa_id || null]
      );
      if (adopted) {
        await db.query('update chats set phone = $3 where client_id = $1 and contact_id = $2', [clientId, adopted.id, phone]);
        return adopted;
      }
    } catch (err) {
      if (err.code !== '23505') throw err;
      const raced = await findByPhone(db, clientId, phone);
      if (raced) return raced;
    }
  }
  const { rows } = await db.query(
    `insert into contacts (client_id, name, phone, wa_id, status)
     values ($1, $2, $3, $4, 'Active')
     returning *`,
    [clientId, name || phone, phone, wa_id || null]
  );
  return rows[0];
}

// PLAN.md item 6 - general contacts CSV import (unlocks the Contacts view's
// already-present-but-disabled Import button). Same atomic
// `INSERT ... ON CONFLICT (client_id, phone) DO UPDATE` pattern
// contactListsRepo.addMembersFromRows already established and its own
// comment documents as the fix for a real TOCTOU race a SELECT-then-INSERT
// approach had (two concurrent imports creating the same new phone could
// both pass a SELECT, then the second INSERT would hit the unique
// constraint uncaught) - deliberately NOT reusing upsertByPhone below,
// which still has that older SELECT-then-conditional-write shape (fine for
// its own single-message-at-a-time inbound-webhook caller, not something
// worth carrying into a new bulk-import path). The DO UPDATE clause is a
// no-op (sets a column to its own existing value), purely so this never
// errors on a re-imported/overlapping file - every valid CSV row always
// succeeds, whether it creates a new contact or matches an existing one by
// phone, which is why the route can just report validRows.length as the
// import count rather than needing this to report per-row new-vs-matched.
//
// Returns [{id, phone}] for every row (new or matched) - item 8's
// tag-on-import wiring (routes/contacts.js) needs the real contact id per
// row to attach that row's parsed `tags`, which lives in the CALLING route
// (not here) since tag find-or-create/attach is a separate repo
// (tagsRepo/contactTagsRepo) and this function stays single-purpose.
// Names from the file: a contact whose name is only its number (created by an
// API send or a nameless WhatsApp message) takes the file's name; with
// replaceNames every existing name is replaced. A row with no name in the
// file (name = phone) never changes a name. `old` reads the name before the
// update (same snapshot), so namesUpdated counts real changes only.
async function importFromRows(db, clientId, rows, { replaceNames = false } = {}) {
  const results = [];
  let namesUpdated = 0;
  for (const row of rows) {
    const { rows: [contact] } = await db.query(
      `with old as (select name from contacts where client_id = $1 and phone = $3)
       insert into contacts (client_id, name, phone, status)
       values ($1, $2, $3, 'Active')
       on conflict (client_id, phone) do update set name = case
         when excluded.name = excluded.phone then contacts.name
         when $4 or contacts.name = contacts.phone or btrim(contacts.name) = '' then excluded.name
         else contacts.name end
       returning id, phone, name, (select name from old) as old_name`,
      [clientId, row.name, row.phone, replaceNames]
    );
    if (contact.old_name != null && contact.old_name !== contact.name) namesUpdated += 1;
    results.push({ id: contact.id, phone: contact.phone, added: contact.old_name == null });
  }
  results.namesUpdated = namesUpdated;
  return results;
}

module.exports = { list, findById, findManyByIds, create, update, removeMany, findByPhone, upsertByPhone, importFromRows };
