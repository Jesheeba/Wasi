// A step taken out by a publish keeps its row (removed_at), because runs and history point
// at it: found by id, never listed or edited.
async function findById(db, clientId, id) {
  const { rows } = await db.query(
    'select * from flow_nodes where client_id = $1 and id = $2',
    [clientId, id]
  );
  return rows[0] || null;
}

async function listByFlowId(db, clientId, flowId) {
  const { rows } = await db.query(
    'select * from flow_nodes where client_id = $1 and flow_id = $2 and removed_at is null order by created_at asc',
    [clientId, flowId]
  );
  return rows;
}

async function create(db, clientId, flowId, { type, config, position }) {
  const { rows } = await db.query(
    `insert into flow_nodes (flow_id, client_id, type, config, position)
     values ($1, $2, $3, $4, $5)
     returning *`,
    [flowId, clientId, type, JSON.stringify(config || {}), position ? JSON.stringify(position) : null]
  );
  return rows[0];
}

// Both writes take the flow too: a step of another flow is not found.
async function update(db, clientId, flowId, id, { config, position }) {
  const { rows } = await db.query(
    `update flow_nodes set config = coalesce($4, config), position = coalesce($5, position)
     where client_id = $1 and flow_id = $2 and id = $3 and removed_at is null
     returning *`,
    [clientId, flowId, id, config ? JSON.stringify(config) : null, position ? JSON.stringify(position) : null]
  );
  return rows[0] || null;
}

async function remove(db, clientId, flowId, id) {
  const { rowCount } = await db.query(
    'delete from flow_nodes where client_id = $1 and flow_id = $2 and id = $3 and removed_at is null',
    [clientId, flowId, id]
  );
  return rowCount > 0;
}

module.exports = { findById, listByFlowId, create, update, remove };
