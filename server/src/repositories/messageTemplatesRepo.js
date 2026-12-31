async function listByClientId(db, clientId) {
  const { rows } = await db.query(
    'select * from message_templates where client_id = $1 order by created_at desc',
    [clientId]
  );
  return rows;
}

// routes/templates.js's POST /:id/header-media (send-time media upload)
// looks up the target template by id, scoped to the caller's tenant.
async function findById(db, clientId, id) {
  const { rows } = await db.query(
    'select * from message_templates where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rows[0] || null;
}

// Consent enforcement (messagingService.sendChatMessage) looks up a
// template's category by name to decide whether it's subject to the
// opt-in gate - a template name is only unique per client, not globally.
// When a name exists in more than one language, an approved row wins over a
// newer one still under review, so a pending new-language submission can't
// shadow the approved template every sender uses.
async function findByNameAndClient(db, clientId, name) {
  const { rows } = await db.query(
    `select * from message_templates where client_id = $1 and name = $2
     order by (status = 'approved') desc, (approved_at is not null) desc, created_at desc limit 1`,
    [clientId, name]
  );
  return rows[0] || null;
}

// The send-time re-check (messagingService.assertTemplateSendable) found Meta
// has a different status than the local row - store Meta's.
async function setStatus(db, id, status) {
  const { rows } = await db.query(
    'update message_templates set status = $2, updated_at = now() where id = $1 returning *',
    [id, status]
  );
  return rows[0] || null;
}

// Meta scopes template uniqueness to (name, language) per WABA, not name
// alone - a second submission under a (name, language) Meta already has
// something for doesn't get cleanly rejected, it queues for review and can
// sit unresolved far longer than normal (confirmed live: 20+ hours pending
// against an already-approved same-name-and-language template). Used by
// routes/templates.js to reject that case before ever calling Meta.
// orphaned_at is null on purpose - an orphaned row is confirmed gone from
// Meta (templateSyncService.js's reconcile no longer finds it there), so
// its (name, language) slot is presumed free again. A rejected-but-not-
// orphaned row still blocks: Meta's exact reuse behavior after a rejection
// (does the slot free up immediately, or only after the template is
// explicitly deleted on Meta?) isn't confirmed, so this fails closed
// rather than risk letting another submission queue indefinitely.
async function findActiveByNameAndLanguage(db, clientId, name, language) {
  const { rows } = await db.query(
    `select * from message_templates
     where client_id = $1 and name = $2 and language = $3 and orphaned_at is null
     order by created_at desc`,
    [clientId, name, language]
  );
  return rows;
}

// language/header/footer/buttons/bodyParamExamples/auth fields added for
// the template form rebuild (migration 020_template_rich_fields.js) - all
// previously silently dropped here even when present upstream (language in
// particular has had a DB column with a default since 006_messaging.js,
// but nothing ever wrote a caller-chosen value into it until now).
async function create(db, {
  client_id, name, category, status, body,
  language, header, footer, buttons, bodyParamExamples,
  codeExpirationMinutes, addSecurityDisclaimer, otpButtonType,
  limitedTimeOffer, cards,
  meta_template_id,
}) {
  const authOptions = category === 'Authentication'
    ? { codeExpirationMinutes, addSecurityDisclaimer, otpButtonType }
    : null;
  // headerHandle (routes/templates.js mutates each card with one, the
  // Resumable Upload API's one-time handle for Meta's creation call) is
  // transient and never stored - only headerType/bodyText/buttons are the
  // template's real, durable shape.
  const storedCards = cards ? cards.map(({ headerType, bodyText, buttons: cardButtons }) => ({ headerType, bodyText, buttons: cardButtons })) : null;
  const { rows } = await db.query(
    `insert into message_templates (
       client_id, name, category, status, body, language,
       header_type, header_content, footer_text, buttons, body_param_examples, auth_options,
       meta_template_id, limited_time_offer, cards
     )
     values ($1, $2, $3, coalesce($4, 'pending'), $5, coalesce($6, 'en_US'), $7, $8, $9, $10, $11, $12, $13, $14, $15)
     returning *`,
    [
      client_id, name, category, status, body || null, language,
      header?.type || null, header?.text || null, footer || null,
      buttons ? JSON.stringify(buttons) : null,
      bodyParamExamples ? JSON.stringify(bodyParamExamples) : null,
      authOptions ? JSON.stringify(authOptions) : null,
      meta_template_id || null,
      limitedTimeOffer ? JSON.stringify(limitedTimeOffer) : null,
      storedCards ? JSON.stringify(storedCards) : null,
    ]
  );
  return rows[0];
}

// All templates across every tenant, joined with client identity - powers
// the admin Templates Review queue (spec §5 "Templates Review" row).
// Admin-only, always the privileged connection.
async function listAll(db, status, categoryChanged = false) {
  const { rows } = await db.query(
    `select t.*, c.name as client_name, c.tenant_slug
     from message_templates t
     join clients c on c.id = t.client_id
     where ($1::text is null or t.status = $1)
       and (not $2::boolean or (t.orphaned_at is null and (t.previous_category <> t.category or t.upcoming_category <> t.category)))
     order by case when $2::boolean then (t.upcoming_category is not null) end desc nulls last,
              case when $2::boolean then t.category_changed_at end desc nulls last, t.created_at desc`,
    [status || null, categoryChanged]
  );
  return rows;
}

// Admin Dashboard tile: Meta changed the category in the last 7 days, or said
// it will. An announced date more than 2 days old no longer counts. The CRM's
// Home uses the same rule (app.js templateCategoryNews).
async function countRecentCategoryChanges(db) {
  const { rows } = await db.query(
    `select count(*)::int as count from message_templates
     where orphaned_at is null and (
       (previous_category <> category and category_changed_at > now() - interval '7 days')
       or (upcoming_category <> category and coalesce(upcoming_category_at, now()) > now() - interval '2 days'))`
  );
  return rows[0].count;
}


// --- Template sync (services/templateSyncService.js) ---

// A template found on Meta with no local row at all - full reconstruction
// from Meta's own data, since there's nothing local to preserve.
async function createFromMetaSync(db, {
  client_id, meta_template_id, name, category, status, language, rejection_reason,
  body, bodyParamExamples, headerType, headerContent, footerText, buttons, cards,
  meta_previous_category, upcoming_category,
}) {
  const previous = meta_previous_category && meta_previous_category !== category ? meta_previous_category : null;
  const upcoming = upcoming_category && upcoming_category !== category ? upcoming_category : null;
  const { rows } = await db.query(
    `insert into message_templates (
       client_id, meta_template_id, name, category, status, language, rejection_reason,
       body, body_param_examples, header_type, header_content, footer_text, buttons, cards,
       previous_category, category_changed_at, upcoming_category
     )
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15, case when $15::text is not null then now() end, $16)
     returning *`,
    [
      client_id, meta_template_id, name, category, status, language || 'en_US', rejection_reason || null,
      body || null,
      bodyParamExamples ? JSON.stringify(bodyParamExamples) : null,
      headerType && headerType !== 'NONE' ? headerType : null,
      headerContent || null,
      footerText || null,
      buttons ? JSON.stringify(buttons) : null,
      cards ? JSON.stringify(cards) : null,
      previous, upcoming,
    ]
  );
  return rows[0];
}

// A template matched to an existing local row (by meta_template_id or,
// for legacy/backfill rows, by name) - only the fields that can drift on
// Meta's side get refreshed; content fields (body/header/footer/buttons)
// are left as this app already has them. meta_template_id backfills via
// COALESCE rather than overwriting, so it's a no-op once already set.
// Clears orphaned_at unconditionally: reappearing in this sync's Meta
// listing means it isn't missing anymore, however it got marked before.
//
// A category that differs from the stored one is Meta's change, never a
// silent overwrite: the old value goes to previous_category and
// category_changed_at is stamped (migration 109). meta_previous_category
// (Meta's own previous_category field) backfills a change made before Wasi
// recorded them, when the local row already holds the new value.
// upcoming_category is Meta's correct_category: a change announced for
// later, cleared once the category matches it.
async function updateFromMetaSync(db, id, { status, category, rejection_reason, meta_template_id, meta_previous_category, upcoming_category }) {
  const { rows } = await db.query(
    `update message_templates
     set status = $2, category = $3, rejection_reason = $4,
         meta_template_id = coalesce(meta_template_id, $5),
         previous_category = case
           when category is distinct from $3 then category
           when previous_category is null and $6::text <> $3 then $6::text
           else previous_category end,
         category_changed_at = case
           when category is distinct from $3 then now()
           when previous_category is null and $6::text <> $3 then now()
           else category_changed_at end,
         upcoming_category = case when $7::text <> $3 then $7::text end,
         upcoming_category_at = case when $7::text <> $3 then upcoming_category_at end,
         orphaned_at = null,
         updated_at = now()
     where id = $1
     returning *`,
    [id, status, category, rejection_reason || null, meta_template_id, meta_previous_category || null, upcoming_category || null]
  );
  return rows[0] || null;
}

// Meta's own category for a template (the create response, or a
// template_category_update webhook). No-op when it already matches.
async function applyMetaCategory(db, id, category, previousCategory) {
  const { rows } = await db.query(
    `update message_templates
     set previous_category = coalesce($3, category), category = $2, category_changed_at = now(),
         upcoming_category = null, upcoming_category_at = null, updated_at = now()
     where id = $1 and category is distinct from $2
     returning *`,
    [id, category, previousCategory || null]
  );
  return rows[0] || null;
}

// Meta announced a change for later (template_category_update carrying
// correct_category): shown to the client before it happens.
async function setUpcomingCategory(db, id, upcomingCategory, effectiveAt) {
  const { rows } = await db.query(
    `update message_templates set upcoming_category = $2, upcoming_category_at = $3, updated_at = now()
     where id = $1 and category is distinct from $2 returning *`,
    [id, upcomingCategory, effectiveAt || null]
  );
  return rows[0] || null;
}

// Marks a local row as no longer found on Meta - never a delete. A local
// draft never submitted (no meta_template_id) is never passed here; see
// templateSyncService.js's reconcileTemplates for that guard.
async function markOrphaned(db, id) {
  const { rows } = await db.query(
    `update message_templates set orphaned_at = now(), updated_at = now() where id = $1 returning *`,
    [id]
  );
  return rows[0] || null;
}

// Applied after a successful Meta edit (routes/templates.js's PUT /:id) -
// content fields only; name/category/language/meta_template_id never
// change here (Meta's edit endpoint doesn't accept the first two either,
// and the template id - the third - is exactly what identifies which
// template got edited). status resets to 'pending' and rejection_reason
// clears since an edit puts the template back into Meta review - this row
// now describes the NEW pending content, even though the OLD approved
// content is what's still actually sending on Meta's side until that
// review resolves (Meta's behavior, not tracked as a separate state here).
async function updateContent(db, clientId, id, {
  body, header, footer, buttons, bodyParamExamples,
  codeExpirationMinutes, addSecurityDisclaimer, otpButtonType, category,
}) {
  const authOptions = category === 'Authentication'
    ? { codeExpirationMinutes, addSecurityDisclaimer, otpButtonType }
    : null;
  const { rows } = await db.query(
    `update message_templates
     set body = $3, header_type = $4, header_content = $5, footer_text = $6,
         buttons = $7, body_param_examples = $8, auth_options = $9,
         status = 'pending', rejection_reason = null, updated_at = now()
     where client_id = $1 and id = $2
     returning *`,
    [
      clientId, id,
      body || null,
      header?.type && header.type !== 'NONE' ? header.type : null,
      header?.text || null,
      footer || null,
      buttons ? JSON.stringify(buttons) : null,
      bodyParamExamples ? JSON.stringify(bodyParamExamples) : null,
      authOptions ? JSON.stringify(authOptions) : null,
    ]
  );
  return rows[0] || null;
}

// A real delete, unlike markOrphaned above - used by routes/templates.js's
// DELETE /:id, which deletes on Meta first (when the row was ever submitted
// there) and only removes the local row after that succeeds or the template
// was never on Meta to begin with. template_media_cache's FK to this table
// is ON DELETE CASCADE (migration 028_template_media_cache.js), so any
// cached send-time media id for this template is cleaned up automatically.
async function remove(db, clientId, id) {
  const { rows } = await db.query(
    'delete from message_templates where client_id = $1 and id = $2 returning id',
    [clientId, id]
  );
  return rows[0] || null;
}

module.exports = {
  listByClientId,
  create,
  listAll,
  countRecentCategoryChanges,
  findById,
  findByNameAndClient,
  findActiveByNameAndLanguage,
  createFromMetaSync,
  updateFromMetaSync,
  applyMetaCategory,
  setUpcomingCategory,
  setStatus,
  markOrphaned,
  updateContent,
  remove,
};
