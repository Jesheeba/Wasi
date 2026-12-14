// Rows carry the linked QR code's prefilled message (qr_message) and code, so
// the engine can match a qr_code rule and the UI can name the QR code.
const SELECT = `select r.*, q.prefilled_message as qr_message, q.code as qr_code
  from automation_rules r
  left join whatsapp_qr_codes q on q.id = r.qr_code_id and q.client_id = r.client_id`;

async function list(db, clientId, { flowId } = {}) {
  const { rows } = flowId
    ? await db.query(`${SELECT} where r.client_id = $1 and r.flow_id = $2 order by r.created_at desc`, [clientId, flowId])
    : await db.query(`${SELECT} where r.client_id = $1 order by r.created_at desc`, [clientId]);
  return rows;
}

async function findById(db, clientId, id) {
  const { rows } = await db.query(`${SELECT} where r.id = $1 and r.client_id = $2`, [id, clientId]);
  return rows[0] || null;
}

async function create(db, clientId, { title, trigger, action, flow_id, trigger_type, match_mode, ad_id, qr_code_id, intent_examples, status }) {
  const { rows } = await db.query(
    `insert into automation_rules (client_id, title, trigger, action, flow_id, trigger_type, match_mode, ad_id, qr_code_id, intent_examples, status)
     values ($1, $2, $3, $4, $5, coalesce($6, 'keyword'), coalesce($7, 'whole_word'), $8, $9, $10, coalesce($11, 'Enabled'))
     returning id`,
    [clientId, title, trigger, action || null, flow_id || null, trigger_type || null, match_mode || null, ad_id || null, qr_code_id || null,
      intent_examples || null, status || null]
  );
  return findById(db, clientId, rows[0].id);
}

// action and flow_id are mutually exclusive (DB constraint): setting one
// clears the other; passing neither leaves the rule's kind unchanged.
// Passing trigger_type replaces the whole trigger (ad_id / qr_code_id are
// set from the call, null when absent); without it they are kept.
async function update(db, clientId, id, { title, trigger, action, flow_id, status, trigger_type, match_mode, ad_id, qr_code_id, intent_examples }) {
  const { rows } = await db.query(
    `update automation_rules set
       title = coalesce($3, title),
       trigger = coalesce($4, trigger),
       action = case when $5::text is not null then $5
                     when $6::uuid is not null then null else action end,
       flow_id = case when $6::uuid is not null then $6
                      when $5::text is not null then null else flow_id end,
       status = coalesce($7, status),
       trigger_type = coalesce($8, trigger_type),
       match_mode = coalesce($9, match_mode),
       ad_id = case when $8::text is not null then $10 else ad_id end,
       qr_code_id = case when $8::text is not null then $11::uuid else qr_code_id end,
       intent_examples = case when $8::text is not null then $12::text[] else intent_examples end
     where id = $1 and client_id = $2
     returning id`,
    [id, clientId, title || null, trigger || null, action || null, flow_id || null, status || null,
      trigger_type || null, match_mode || null, ad_id || null, qr_code_id || null, intent_examples || null]
  );
  return rows[0] ? findById(db, clientId, id) : undefined;
}

async function remove(db, clientId, id) {
  const { rowCount } = await db.query('delete from automation_rules where id = $1 and client_id = $2', [id, clientId]);
  return rowCount > 0;
}

// Once-per-chat triggers (ad, new_chat): true if this call claimed the run.
async function claimRun(db, clientId, ruleId, chatId) {
  const { rowCount } = await db.query(
    `insert into automation_rule_runs (rule_id, chat_id, client_id) values ($1, $2, $3)
     on conflict do nothing`,
    [ruleId, chatId, clientId]
  );
  return rowCount === 1;
}

// Undo a claim when nothing was done, so the trigger can fire next time.
async function releaseRun(db, clientId, ruleId, chatId) {
  await db.query('delete from automation_rule_runs where rule_id = $1 and chat_id = $2 and client_id = $3', [ruleId, chatId, clientId]);
}

module.exports = { list, findById, create, update, remove, claimRun, releaseRun };
