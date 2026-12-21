const { pool } = require('../db/pool');

async function list() {
  const { rows } = await pool.query('select * from plans order by price_inr asc');
  return rows;
}

// Plans anyone may buy: not tied to a partner (build-docs/features/partner-plan.md).
async function listPublic() {
  const { rows } = await pool.query('select * from plans where partner_app_id is null order by price_inr asc');
  return rows;
}

async function findById(id) {
  const { rows } = await pool.query('select * from plans where id = $1', [id]);
  return rows[0] || null;
}

module.exports = { list, listPublic, findById };
