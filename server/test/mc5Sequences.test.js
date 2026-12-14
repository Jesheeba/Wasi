// MC-5 sequence runner (build-docs/features/mc-5-sequences.md), no DB: repo
// calls are replaced on their module objects and the clock is passed in.
// Nothing is sent to Meta.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const sequenceRunner = require('../src/services/sequenceRunner');
const sequencesRepo = require('../src/repositories/sequencesRepo');
const contactsRepo = require('../src/repositories/contactsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const messageTemplatesRepo = require('../src/repositories/messageTemplatesRepo');
const contactAttributeValuesRepo = require('../src/repositories/contactAttributeValuesRepo');
const messagingService = require('../src/services/messagingService');

const { MessagingError } = messagingService;
const HOUR = 3600000;
const saved = [];
const swap = (obj, name, fn) => { saved.push([obj, name, obj[name]]); obj[name] = fn; };
let sequence, steps, contact, sends, enrolment, sent, sendImpl;

// 10:00 India time on 2026-12-14 = 04:30 UTC.
const T10 = new Date('2026-12-14T04:30:00Z');

beforeEach(() => {
  sequence = { id: 'seq', client_id: 'c1', name: 'Follow-up', status: 'active' };
  steps = [
    { id: 's1', position: 1, delay_minutes: 0, template_name: 'welcome', param_mappings: { name: { source: 'contact_field', field: 'name' } } },
    { id: 's2', position: 2, delay_minutes: 2 * 1440, template_name: 'tips', param_mappings: {} },
    { id: 's3', position: 3, delay_minutes: 4 * 1440, template_name: 'offer', param_mappings: {} },
  ];
  contact = { id: 'k1', name: 'Asha', phone: '919000000000', opt_in_status: 'opted_in' };
  sends = new Map();
  enrolment = null;
  sent = [];
  sendImpl = async (db, clientId, chat, msg) => { sent.push(msg); return { id: `m${sent.length}` }; };
  swap(sequencesRepo, 'findById', async () => sequence);
  swap(sequencesRepo, 'findStep', async (db, c, seqId, position) => steps.find((s) => s.position === position) || null);
  swap(sequencesRepo, 'setEnrolment', async (db, c, id, fields) => { enrolment = { ...enrolment, ...fields }; });
  swap(sequencesRepo, 'claimSend', async (db, c, enrolmentId, stepId) => {
    const cur = sends.get(stepId);
    if (cur && cur.status !== 'failed') return false;
    sends.set(stepId, { status: 'sending' });
    return true;
  });
  swap(sequencesRepo, 'markSend', async (db, c, enrolmentId, stepId, row) => { sends.set(stepId, row); });
  swap(contactsRepo, 'findById', async () => contact);
  swap(chatsRepo, 'findOrCreateByContact', async () => ({ id: 'chat1' }));
  swap(messageTemplatesRepo, 'findByNameAndClient', async (db, c, name) => ({ name, language: 'en', body: name === 'welcome' ? 'Hi {{name}}' : 'Hello', status: 'approved' }));
  swap(contactAttributeValuesRepo, 'listForContact', async () => []);
  swap(messagingService, 'sendChatMessage', (...args) => sendImpl(...args));
});
afterEach(() => { while (saved.length) { const [o, n, f] = saved.pop(); o[n] = f; } });

const row = (o = {}) => ({ id: 'e1', client_id: 'c1', sequence_id: 'seq', contact_id: 'k1', next_position: 1, attempts: 0, due_at: T10, ...o });

test('AC1 a 3-step sequence sends each step when due, then completes', async () => {
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].templateName, 'welcome');
  assert.equal(sent[0].type, 'template');
  assert.match(JSON.stringify(sent[0].templateComponents), /Asha/, 'param mapped from the contact');
  assert.equal(enrolment.next_position, 2);
  assert.equal(enrolment.next_due_at.getTime(), T10.getTime() + 2 * 24 * HOUR, 'next step due its delay after this one');
  assert.equal(sends.get('s1').status, 'sent');

  const t2 = enrolment.next_due_at;
  await sequenceRunner.processEnrolment(row({ next_position: 2, due_at: t2 }), t2);
  const t3 = enrolment.next_due_at;
  await sequenceRunner.processEnrolment(row({ next_position: 3, due_at: t3 }), t3);
  assert.deepEqual(sent.map((m) => m.templateName), ['welcome', 'tips', 'offer']);
  assert.equal(enrolment.status, 'completed');
  assert.equal(enrolment.next_due_at, null);
});

test('AC3 a step already claimed or sent is never sent again', async () => {
  sends.set('s1', { status: 'sent' });
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(sent.length, 0);
  assert.equal(enrolment.next_position, 2, 'moves on instead');
  sends.set('s2', { status: 'sending' });
  await sequenceRunner.processEnrolment(row({ next_position: 2 }), T10);
  assert.equal(sent.length, 0, 'an in-flight (or crashed mid-send) claim is not retried');
});

test('AC4 a step more than 24h overdue is skipped and logged, not sent', async () => {
  await sequenceRunner.processEnrolment(row({ due_at: new Date(T10.getTime() - 25 * HOUR) }), T10);
  assert.equal(sent.length, 0);
  assert.equal(sends.get('s1').status, 'skipped');
  assert.match(sends.get('s1').error, /24 hours overdue/);
  assert.equal(enrolment.next_position, 2);
  sends.clear(); // a fresh enrolment
  await sequenceRunner.processEnrolment(row({ due_at: new Date(T10.getTime() - 23 * HOUR) }), T10);
  assert.equal(sent.length, 1, '23h late still sends');
});

test('send window: outside it the step waits for the next window start (India time)', async () => {
  steps[0].window_start_hour = 11; steps[0].window_end_hour = 13;
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(sent.length, 0);
  assert.equal(enrolment.next_due_at.toISOString(), '2026-12-14T05:30:00.000Z', '11:00 IST today');
  const t14 = new Date('2026-12-14T08:30:00Z'); // 14:00 IST
  assert.equal(sequenceRunner.nextWindowStart(steps[0], t14).toISOString(), '2026-12-15T05:30:00.000Z', 'after the window: tomorrow 11:00 IST');
  assert.equal(sequenceRunner.nextWindowStart(steps[0], new Date('2026-12-14T06:00:00Z')), null, '11:30 IST is inside');
  assert.equal(sequenceRunner.nextWindowStart({}, T10), null, 'no window = any time');
});

test('AC2 an opted-out contact is stopped and never sent to', async () => {
  contact.opt_in_status = 'opted_out';
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(sent.length, 0);
  assert.deepEqual([enrolment.status, enrolment.reason], ['stopped', 'Contact opted out']);
  contact.opt_in_status = 'opted_in';
  sendImpl = async () => { throw new MessagingError('This contact opted out', 'contact_opted_out'); };
  await sequenceRunner.processEnrolment(row({ next_position: 2 }), T10);
  assert.equal(enrolment.status, 'stopped', 'the send guard refusing also stops it');
});

test('unapproved or missing template pauses the enrolment with the reason', async () => {
  sendImpl = async () => { throw new MessagingError('Template "welcome" is pending', 'template_not_approved'); };
  await sequenceRunner.processEnrolment(row(), T10);
  assert.deepEqual([enrolment.status, enrolment.reason], ['paused', 'Template "welcome" is pending']);
  assert.equal(sends.get('s1').status, 'failed', 'failed, so a resume can try the step again');
  messageTemplatesRepo.findByNameAndClient = async () => null;
  enrolment = null;
  await sequenceRunner.processEnrolment(row({ next_position: 2 }), T10);
  assert.equal(enrolment.status, 'paused');
  assert.match(enrolment.reason, /no longer exists/);
});

test('other errors retry after an hour, up to 3 tries, then the step is skipped', async () => {
  sendImpl = async () => { throw new MessagingError('(#131049) held back', 'send_failed'); };
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(enrolment.attempts, 1);
  assert.equal(enrolment.next_due_at.getTime(), T10.getTime() + HOUR);
  assert.match(enrolment.reason, /Retrying/);
  await sequenceRunner.processEnrolment(row({ attempts: 1 }), T10);
  assert.equal(enrolment.attempts, 2);
  await sequenceRunner.processEnrolment(row({ attempts: 2 }), T10);
  assert.equal(sends.get('s1').status, 'skipped');
  assert.match(sends.get('s1').error, /after 3 tries/);
  assert.equal(enrolment.next_position, 2);
});

test('paused sequence holds, archived sequence stops, missing step completes', async () => {
  sequence.status = 'paused';
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(sent.length, 0);
  assert.equal(enrolment.next_due_at.getTime(), T10.getTime() + HOUR);
  sequence.status = 'archived';
  await sequenceRunner.processEnrolment(row(), T10);
  assert.equal(enrolment.status, 'stopped');
  sequence.status = 'active';
  await sequenceRunner.processEnrolment(row({ next_position: 9 }), T10);
  assert.equal(enrolment.status, 'completed');
});

// AC5 (flow half): the "Add to / Remove from Sequence" flow steps.
const flowEngine = require('../src/services/flowEngine');
const { validateFlow } = require('../src/services/flowValidation');

test('AC5 flow step enrols into an active sequence, removes, and refuses a non-active one', async () => {
  const calls = [];
  swap(sequencesRepo, 'enrol', async (db, c, seqId, ids, source) => { calls.push(['enrol', seqId, ids, source]); return 1; });
  swap(sequencesRepo, 'unenrol', async (db, c, seqId, ids) => { calls.push(['unenrol', seqId, ids]); return 1; });
  const act = (config, who = { id: 'k1' }) => flowEngine.executeAction({}, 'c1', who, { id: 'n1', type: 'action', config });
  await act({ kind: 'subscribe_sequence', sequence_id: 'seq' });
  await act({ kind: 'unsubscribe_sequence', sequence_id: 'seq' });
  assert.deepEqual(calls, [['enrol', 'seq', ['k1'], 'flow'], ['unenrol', 'seq', ['k1']]]);
  sequence.status = 'draft';
  await assert.rejects(act({ kind: 'subscribe_sequence', sequence_id: 'seq' }), /not active/);
  await assert.rejects(act({ kind: 'subscribe_sequence', sequence_id: 'seq' }, null), /no contact/);
  sequencesRepo.findById = async () => null;
  await assert.rejects(act({ kind: 'subscribe_sequence', sequence_id: 'gone' }), /no longer exists/);
  assert.equal(calls.length, 2, 'nothing enrolled on a refusal');
});

test('flow validation flags a missing, deleted or archived sequence before activation', async () => {
  const codes = async (config) => (await validateFlow({}, 'c1', [{ id: 'n1', type: 'action', is_entry: true, config }], [])).map((i) => i.code);
  assert.ok((await codes({ kind: 'subscribe_sequence' })).includes('action_sequence_missing'));
  sequence.status = 'archived';
  assert.ok((await codes({ kind: 'subscribe_sequence', sequence_id: 'seq' })).includes('action_sequence_archived'));
  assert.ok(!(await codes({ kind: 'unsubscribe_sequence', sequence_id: 'seq' })).includes('action_sequence_archived'), 'removing from an archived one is fine');
  sequencesRepo.findById = async () => null;
  assert.ok((await codes({ kind: 'unsubscribe_sequence', sequence_id: 'gone' })).includes('action_sequence_not_found'));
});
