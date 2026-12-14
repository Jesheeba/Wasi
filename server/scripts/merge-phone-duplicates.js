#!/usr/bin/env node
// Merges contacts saved without the country code into their WhatsApp twin
// (build-docs/features/phone-duplicates.md, services/contactMerge.js).
//
//   node scripts/merge-phone-duplicates.js           # dry run: merges each pair, then rolls back
//   node scripts/merge-phone-duplicates.js --apply   # writes
//
// Each pair runs in its own transaction, so a conflict rolls back only that
// pair and is reported. Re-running after --apply finds nothing. Goes through
// src/db/pool.js's guard: against the shared production database it refuses
// unless NODE_ENV=production (the VPS container) or the explicit override.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { pool } = require('../src/db/pool');
const { findPairs, mergeContacts } = require('../src/services/contactMerge');

async function main() {
  const apply = process.argv.includes('--apply');
  const pairs = await findPairs(pool);
  console.log(`${pairs.length} pair(s) found. ${apply ? 'APPLYING' : 'Dry run (nothing is kept)'}`);
  let ok = 0;
  for (const p of pairs) {
    const db = await pool.connect();
    try {
      await db.query('begin');
      const moved = await mergeContacts(db, p.client_id, p.drop_id, p.keep_id);
      await db.query(apply ? 'commit' : 'rollback');
      ok += 1;
      console.log(`client ${p.client_id.slice(0, 8)} drop ${p.drop_id.slice(0, 8)} -> keep ${p.keep_id.slice(0, 8)}`, JSON.stringify(moved));
    } catch (err) {
      await db.query('rollback').catch(() => {});
      console.log(`FAILED client ${p.client_id.slice(0, 8)} drop ${p.drop_id.slice(0, 8)}: ${err.message}`);
    } finally {
      db.release();
    }
  }
  console.log(`${ok} of ${pairs.length} ${apply ? 'merged' : 'would merge'}.`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => pool.end());
