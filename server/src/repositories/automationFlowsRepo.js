// Every column but the draft itself: a draft can be large and holds encrypted webhook
// headers, so callers only learn that there is one (has_draft). services/igAutomationDrafts.js
// reads and writes it.
const COLUMNS = `id, client_id, name, status, channel, entry_node_id, created_at, updated_at,
  published_at, draft_version, (draft is not null) as has_draft`;

async function findById(db, clientId, id) {
  const { rows } = await db.query(
    `select ${COLUMNS} from automation_flows where client_id = $1 and id = $2`,
    [clientId, id]
  );
  return rows[0] || null;
}

async function list(db, clientId) {
  const { rows } = await db.query(
    `select ${COLUMNS} from automation_flows where client_id = $1 order by created_at desc`,
    [clientId]
  );
  return rows;
}

// With an id of the caller's own: undefined when that id is there already.
async function create(db, clientId, { name, channel = 'whatsapp', id = null }) {
  const { rows } = await db.query(
    `insert into automation_flows (client_id, name, channel, id) values ($1, $2, $3, coalesce($4::uuid, gen_random_uuid())) on conflict (id) do nothing returning ${COLUMNS}`,
    [clientId, name, channel, id]
  );
  return rows[0];
}

async function update(db, clientId, id, fields) {
  const columns = Object.keys(fields);
  if (columns.length === 0) return findById(db, clientId, id);

  const setClause = columns.map((col, i) => `${col} = $${i + 3}`).join(', ');
  const values = columns.map((col) => fields[col]);
  const { rows } = await db.query(
    `update automation_flows set ${setClause}, updated_at = now() where client_id = $1 and id = $2 returning ${COLUMNS}`,
    [clientId, id, ...values]
  );
  return rows[0] || null;
}

// Rules that start this flow are deleted with it. automation_rules.flow_id is
// ON DELETE SET NULL, but a rule with neither action nor flow_id violates
// automation_rules_action_xor_flow, so without this the flow delete failed
// outright for any flow a rule pointed at. req.db is one transaction, so the
// two deletes commit or roll back together.
async function remove(db, clientId, id) {
  await db.query('delete from automation_rules where client_id = $1 and flow_id = $2', [clientId, id]);
  const { rowCount } = await db.query(
    'delete from automation_flows where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rowCount > 0;
}

// An edit of the live steps from the old editor. Refused (false) while an Instagram flow has
// unpublished changes; otherwise a new version, so an open new editor cannot save over it.
async function allowLiveEdit(db, clientId, id) {
  const { rowCount } = await db.query(
    "update automation_flows set draft_version = draft_version + 1 where client_id = $1 and id = $2 and channel = 'instagram' and draft is null",
    [clientId, id]
  );
  return rowCount > 0 || !(await findById(db, clientId, id))?.has_draft;
}

module.exports = { findById, list, create, update, remove, allowLiveEdit };
