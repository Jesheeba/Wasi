const { pool } = require('../db/pool');

// Runs fn(db) in one transaction on the privileged pool. Never make an
// external call inside fn: it would hold the connection.
async function inTransaction(fn) {
  const db = await pool.connect();
  // A dropped connection also emits 'error', which would crash the process.
  let broken;
  const onError = (err) => { broken = err; };
  db.on('error', onError);
  try {
    await db.query('begin');
    const result = await fn(db);
    await db.query('commit');
    return result;
  } catch (err) {
    await db.query('rollback').catch((e) => { broken = broken || e; });
    throw err;
  } finally {
    db.removeListener('error', onError);
    db.release(broken);
  }
}

module.exports = { inTransaction };
