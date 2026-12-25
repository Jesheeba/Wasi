// Merges a contact saved without the country code into its WhatsApp twin
// (build-docs/features/phone-duplicates.md). The caller owns the transaction:
// pass a client inside BEGIN, so a conflict rolls the whole pair back.

// Pairs: XXXXXXXXXX (or 0XXXXXXXXXX) next to 91XXXXXXXXXX in the same account.
// The short copy must have been typed (wa_id null): one that came from
// WhatsApp, like +65 9123 0000 saved as 6591230000, is a different person.
// Lone short numbers are never touched.
async function findPairs(db) {
  const { rows } = await db.query(
    `select s.client_id, s.id as drop_id, k.id as keep_id
     from contacts s
     join contacts k on k.client_id = s.client_id and k.phone = '91' || right(s.phone, 10)
     where s.phone ~ '^0?[0-9]{10}$' and s.wa_id is null and k.id <> s.id
     order by s.client_id, s.created_at`
  );
  return rows;
}

// Moves rows of `table` from one parent id to another, skipping any row that
// would collide with a unique key the kept parent already has (`keys` are the
// other columns of that key). Skipped rows go with the deleted parent.
async function move(db, table, col, from, to, keys = []) {
  const clash = keys.length
    ? `and not exists (select 1 from ${table} k where k.${col} = $2 and ${keys.map((c) => `k.${c} = m.${c}`).join(' and ')})`
    : '';
  const { rowCount } = await db.query(`update ${table} m set ${col} = $2 where m.${col} = $1 ${clash}`, [from, to]);
  return rowCount;
}

const CONSENT_RANK = { opted_out: 2, opted_in: 1, unknown: 0 };

// keepName: the kept contact's own name wins (whatsappContact.js), unless it has none.
async function mergeContacts(db, clientId, dropId, keepId, { keepName = false } = {}) {
  const { rows } = await db.query(
    'select * from contacts where client_id = $1 and id = any($2::uuid[]) for update', [clientId, [dropId, keepId]]
  );
  const drop = rows.find((r) => r.id === dropId);
  const keep = rows.find((r) => r.id === keepId);
  if (!drop || !keep) throw new Error('contact not found in this account');

  const moved = {
    tags: await move(db, 'contact_tags', 'contact_id', dropId, keepId, ['tag_id']),
    fields: await move(db, 'contact_attribute_values', 'contact_id', dropId, keepId, ['attribute_id']),
    lists: await move(db, 'contact_list_members', 'contact_id', dropId, keepId, ['contact_list_id']),
    consentEvents: await move(db, 'consent_events', 'contact_id', dropId, keepId),
  };
  for (const t of ['broadcast_recipients', 'leads', 'whatsapp_calls', 'whatsapp_flow_responses', 'ig_conversations']) {
    await move(db, t, 'contact_id', dropId, keepId);
  }

  // A running flow or sequence moves too, unless the kept contact has its own:
  // only one live row per contact (and sequence) is allowed. Then the dropped
  // one ends with a record and its history moves (fix plan B8, TC-0342/0343).
  const { rows: [keepLive] } = await db.query(
    "select 1 from contact_flow_state where contact_id = $1 and status in ('active', 'processing') limit 1", [keepId]
  );
  if (keepLive) await require('../repositories/contactFlowStateRepo').endActive(db, clientId, { contactId: dropId }, 'merged');
  await db.query(
    `update sequence_enrolments m set status = 'stopped', reason = 'Merged into a contact already in this sequence', next_due_at = null, updated_at = now()
     where m.contact_id = $1 and m.status in ('active', 'paused') and exists (select 1 from sequence_enrolments k
       where k.contact_id = $2 and k.sequence_id = m.sequence_id and k.status in ('active', 'paused'))`,
    [dropId, keepId]
  );
  await db.query(
    `update contact_flow_state m set contact_id = $2 where m.contact_id = $1 and (m.status not in ('active', 'processing')
       or not exists (select 1 from contact_flow_state k where k.contact_id = $2 and k.status in ('active', 'processing')))`,
    [dropId, keepId]
  );
  await move(db, 'flow_events', 'contact_id', dropId, keepId);
  await db.query(
    `update sequence_enrolments m set contact_id = $2 where m.contact_id = $1 and (m.status not in ('active', 'paused')
       or not exists (select 1 from sequence_enrolments k
                      where k.contact_id = $2 and k.sequence_id = m.sequence_id and k.status in ('active', 'paused')))`,
    [dropId, keepId]
  );

  // Chats: fold the short copy's chat into the kept one, or hand it over.
  const { rows: chats } = await db.query(
    'select * from chats where client_id = $1 and contact_id = any($2::uuid[]) order by last_message_at desc',
    [clientId, [dropId, keepId]]
  );
  const keepChat = chats.find((c) => c.contact_id === keepId);
  moved.messages = 0;
  for (const dropChat of chats.filter((c) => c.contact_id === dropId)) {
    if (!keepChat) {
      await db.query('update chats set contact_id = $2, phone = $3 where id = $1', [dropChat.id, keepId, keep.phone]);
      continue;
    }
    moved.messages += await move(db, 'messages', 'chat_id', dropChat.id, keepChat.id);
    for (const t of ['chat_notes', 'whatsapp_calls', 'whatsapp_flow_bookings', 'whatsapp_flow_responses']) {
      await move(db, t, 'chat_id', dropChat.id, keepChat.id);
    }
    await move(db, 'chat_sla_logs', 'chat_id', dropChat.id, keepChat.id, ['inbound_message_id']);
    await move(db, 'ctwa_conversions', 'chat_id', dropChat.id, keepChat.id, ['event_name']);
    await move(db, 'automation_rule_runs', 'chat_id', dropChat.id, keepChat.id, ['rule_id']);
    for (const t of ['ai_jobs', 'ai_replies', 'ai_gate_log']) {
      await move(db, t, 'conversation_id', dropChat.id, keepChat.id);
    }
    await db.query(
      `update chats k set last_message_at = greatest(k.last_message_at, d.last_message_at),
         last_inbound_at = greatest(k.last_inbound_at, d.last_inbound_at),
         last_agent_reply_at = greatest(k.last_agent_reply_at, d.last_agent_reply_at),
         unread_count = k.unread_count + d.unread_count
       from chats d where k.id = $1 and d.id = $2`,
      [keepChat.id, dropChat.id]
    );
    await db.query('delete from chats where id = $1', [dropChat.id]);
  }

  // The name someone saved beats the WhatsApp profile name; opt-out always wins.
  const consent = (CONSENT_RANK[drop.opt_in_status] || 0) > (CONSENT_RANK[keep.opt_in_status] || 0) ? drop : keep;
  const [first, second] = keepName ? [keep, drop] : [drop, keep];
  const savedName = first.name && !/^\+?\d+$/.test(first.name.trim()) ? first.name : second.name;
  await db.query('delete from contacts where id = $1', [dropId]);
  await db.query(
    `update contacts set name = $2, tag_id = coalesce(tag_id, $3), opt_in_status = $4, opt_in_source = $5,
       opt_in_at = $6, opt_out_at = $7 where id = $1`,
    [keepId, savedName, drop.tag_id, consent.opt_in_status, consent.opt_in_source, consent.opt_in_at, consent.opt_out_at]
  );
  return moved;
}

module.exports = { findPairs, mergeContacts };
