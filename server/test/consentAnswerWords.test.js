// Ordinary answer words are not consent (build-docs/features/consent-answer-words.md).
// AC numbers map to that doc. No database: pure functions only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isOptInMessage, isOptOutMessage, OPT_IN_KEYWORDS, OPT_OUT_KEYWORDS, RETIRED_OPT_IN_WORDS } = require('../src/utils/optOutKeywords');
const { stateToRestore } = require('../scripts/revert-answer-word-optins');

test('AC1: a one-word "yes" / "aam" / "ஆம்" / "resume" (typed or a button tap) is not an opt-in', () => {
  for (const w of ['yes', 'Yes', 'YES.', ' yes! ', 'aam', 'ஆம்', 'resume', 'Resume']) assert.equal(isOptInMessage(w), false, w);
});

test('AC2: "cancel" (typed or a Cancel button) is not an opt-out', () => {
  for (const w of ['cancel', 'Cancel', 'CANCEL.']) assert.equal(isOptOutMessage(w), false, w);
});

test('AC3: real opt-in and opt-out words still work, whole message only', () => {
  for (const w of ['START', 'start.', 'subscribe', 'opt in', 'thodangu', 'தொடங்கு']) assert.equal(isOptInMessage(w), true, w);
  for (const w of ['STOP', 'stop!', 'unsubscribe', 'stop all', 'நிறுத்து']) assert.equal(isOptOutMessage(w), true, w);
  assert.equal(isOptOutMessage('please do not stop my order'), false);
  assert.equal(isOptInMessage('yes please start'), false);
});

test('AC4: the two lists never overlap and retired words stay out of the live list', () => {
  assert.deepEqual(OPT_IN_KEYWORDS.filter((w) => OPT_OUT_KEYWORDS.includes(w)), []);
  for (const w of RETIRED_OPT_IN_WORDS) assert.equal(OPT_IN_KEYWORDS.includes(w), false, w);
  assert.equal(OPT_OUT_KEYWORDS.includes('cancel'), false);
});

const yes = (body = 'Yes') => ({ event: 'opted_in', source: 'inbound_start_keyword', body });
test('AC5: revert restores the state before a run of answer-word opt-ins, and leaves anything else alone', () => {
  assert.equal(stateToRestore([yes()]), 'unknown');
  assert.equal(stateToRestore([yes(), yes('yes.')]), 'unknown');
  assert.equal(stateToRestore([{ event: 'opted_out', source: 'inbound_stop_keyword', body: 'STOP' }, yes()]), 'opted_out');
  assert.equal(stateToRestore([{ event: 'opted_out', source: 'inbound_stop_keyword', body: 'STOP' }, yes(), yes('aam')]), 'opted_out');
  // an earlier real opt-in (import, manual, START) stands
  assert.equal(stateToRestore([{ event: 'opted_in', source: 'csv_import', body: null }, yes()]), null);
  assert.equal(stateToRestore([{ event: 'opted_in', source: 'inbound_start_keyword', body: 'START' }, yes()]), null);
  // a later real event wins
  assert.equal(stateToRestore([yes(), { event: 'opted_in', source: 'inbound_start_keyword', body: 'start' }]), null);
  assert.equal(stateToRestore([yes(), { event: 'opted_out', source: 'inbound_stop_keyword', body: 'stop' }]), null);
  assert.equal(stateToRestore([]), null);
});
