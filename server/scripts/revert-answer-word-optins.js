#!/usr/bin/env node
// Undoes opt-ins recorded only because a contact replied with an ordinary
// answer word ("yes", "aam", "resume" - utils/optOutKeywords.js
// RETIRED_OPT_IN_WORDS), which until 2026-12-21 counted as START
// (build-docs/features/consent-answer-words.md).
//
//   node scripts/revert-answer-word-optins.js           # dry run: lists what it would change
//   node scripts/revert-answer-word-optins.js --apply   # writes
//
// A contact is changed only if its LATEST consent event is one of those
// answer-word opt-ins (a later STOP, START, import or manual choice wins).
// It goes back to the state before that run of answer-word opt-ins:
// opted_out (a new opted_out event, source answer_word_revert) or no recorded
// choice (consentRepo.resetOptInToUnknown). An earlier real opt-in is left as is.
// Goes through src/db/pool.js's guard: against the shared production database
// it refuses unless NODE_ENV=production (the VPS container) or the explicit override.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { RETIRED_OPT_IN_WORDS, normalize } = require('../src/utils/optOutKeywords');

const isAnswerWordOptIn = (e) =>
  e.event === 'opted_in' && e.source === 'inbound_start_keyword' && RETIRED_OPT_IN_WORDS.includes(normalize(e.body));

// events: one contact's consent events, oldest first ({event, source, body}).
// Returns 'opted_out' | 'unknown' to restore, or null to leave the contact alone.
function stateToRestore(events) {
  let i = events.length;
  while (i > 0 && isAnswerWordOptIn(events[i - 1])) i -= 1;
  if (i === events.length) return null;      // latest event is not an answer-word opt-in
  if (i === 0) return 'unknown';             // nothing recorded before it
  return events[i - 1].event === 'opted_out' ? 'opted_out' : null; // earlier real opt-in stands
}

async function main() {
  const { pool } = require('../src/db/pool');
  const consentRepo = require('../src/repositories/consentRepo');
  const apply = process.argv.includes('--apply');
  const { rows } = await pool.query(
    `select ce.client_id, ce.contact_id, ce.event, ce.source, ce.evidence->>'body' as body
       from consent_events ce join contacts c on c.id = ce.contact_id
      where c.opt_in_status = 'opted_in'
        and ce.contact_id in (select contact_id from consent_events where source = 'inbound_start_keyword')
      order by ce.contact_id, ce.created_at, ce.id`
  );
  const byContact = new Map();
  for (const r of rows) {
    if (!byContact.has(r.contact_id)) byContact.set(r.contact_id, { clientId: r.client_id, events: [] });
    byContact.get(r.contact_id).events.push(r);
  }
  const counts = { opted_out: 0, unknown: 0, failed: 0 };
  for (const [contactId, { clientId, events }] of byContact) {
    const restore = stateToRestore(events);
    if (!restore) continue;
    console.log(`client ${clientId.slice(0, 8)} contact ${contactId.slice(0, 8)} -> ${restore}`);
    if (!apply) { counts[restore] += 1; continue; }
    try {
      if (restore === 'opted_out') {
        await consentRepo.recordEvent(clientId, contactId, {
          event: 'opted_out', source: 'answer_word_revert',
          evidence: { note: 'Restores an earlier STOP that a one-word "yes"-type reply had lifted (2026-12-21 fix)' },
        });
      } else {
        await consentRepo.resetOptInToUnknown(clientId, contactId, 'opt-in came only from a one-word answer such as "yes" (2026-12-21 fix)');
      }
      counts[restore] += 1;
    } catch (err) {
      counts.failed += 1;
      console.log(`FAILED contact ${contactId.slice(0, 8)}: ${err.message}`);
    }
  }
  console.log(`${apply ? 'Changed' : 'Dry run, would change'}: ${counts.opted_out} back to opted out, ${counts.unknown} back to no recorded choice${counts.failed ? `, ${counts.failed} failed` : ''}.`);
  await pool.end();
}

if (require.main === module) main().catch((err) => { console.error(err); process.exitCode = 1; });

module.exports = { stateToRestore };
