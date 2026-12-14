// MC-5 sequences through the real API, the real runner on a real database, and
// the Sequences tab / drawer / Contacts bulk bar (build-docs/features/mc-5-sequences.md).
// Uses :4000 like every UI suite; LOCAL Postgres only, with migration 136
// applied. Sends are captured in-process and graph.facebook.com is stubbed:
// nothing reaches Meta or WhatsApp.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');
const messagingService = require('../src/services/messagingService');
const sequenceRunner = require('../src/services/sequenceRunner');
const sequencesRepo = require('../src/repositories/sequencesRepo');
const consentRepo = require('../src/repositories/consentRepo');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client, contactA, contactB, seqId;
const sent = [];
const realSend = messagingService.sendChatMessage;
const realFetch = global.fetch;

const call = (path, body, method = 'POST') => realFetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${client.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: r.status === 204 ? null : await r.json() }));

const enrolmentOf = (contactId) => pool.query(
  'select * from sequence_enrolments where sequence_id = $1 and contact_id = $2 order by enrolled_at desc limit 1', [seqId, contactId]
).then((r) => r.rows[0]);

before(async () => {
  messagingService.sendChatMessage = async (db, clientId, chat, msg) => {
    sent.push({ chat: chat.id, template: msg.templateName, components: msg.templateComponents });
    const { rows } = await pool.query(
      `insert into messages (client_id, chat_id, direction, body, status) values ($1, $2, 'out', $3, 'sent') returning id`,
      [clientId, chat.id, msg.templateName]
    );
    return { id: rows[0].id };
  };
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
    ? new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    : realFetch(url, opts));
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-mc5ui-${stamp}@wasi.local`;
  await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__mc5ui', email, password: PASSWORD }),
  });
  const login = await realFetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  client = { email, id: rows[0].id, token: login.token };
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, false)`,
    [client.id, `waba-mc5-${stamp}`, `phone-mc5-${stamp}`, encrypt('fake-token')]
  );
  await pool.query(
    `insert into message_templates (client_id, name, language, category, status, body) values
     ($1, 'mc5_welcome', 'en', 'UTILITY', 'approved', 'Hi {{name}}, welcome aboard.'),
     ($1, 'mc5_tips', 'en', 'UTILITY', 'approved', 'Here are three tips to get started.'),
     ($1, 'mc5_pending', 'en', 'MARKETING', 'pending', 'Pending one')`,
    [client.id]
  );
  const contact = (name, phone) => pool.query(
    'insert into contacts (client_id, name, phone) values ($1, $2, $3) returning id', [client.id, name, phone]
  ).then((r) => r.rows[0].id);
  contactA = await contact('Asha MC5', `91909276${String(stamp).slice(-4)}`);
  contactB = await contact('Bala MC5', `91909277${String(stamp).slice(-4)}`);
  browser = await chromium.launch();
});

after(async () => {
  messagingService.sendChatMessage = realSend;
  global.fetch = realFetch;
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('API: steps are checked against real templates, turning on needs valid steps, enrol only when on', async () => {
  const created = await call('/api/sequences', { name: 'Welcome series' });
  assert.equal(created.status, 201);
  seqId = created.body.id;
  assert.equal(created.body.status, 'draft');

  assert.equal((await call(`/api/sequences/${seqId}`, { status: 'active' }, 'PATCH')).status, 400, 'no steps yet');
  const bad = await call(`/api/sequences/${seqId}/steps`, { steps: [
    { delay_minutes: 0, template_name: 'mc5_welcome', param_mappings: {} },
    { delay_minutes: 60, template_name: 'mc5_pending', param_mappings: {} },
    { delay_minutes: 60, template_name: 'nope', param_mappings: {} },
  ] }, 'PUT');
  assert.equal(bad.status, 400);
  assert.match(bad.body.details.join(' '), /\{\{name\}\} has no value/);
  assert.match(bad.body.details.join(' '), /mc5_pending" is pending/);
  assert.match(bad.body.details.join(' '), /"nope" not found/);
  const badWindow = await call(`/api/sequences/${seqId}/steps`, { steps: [
    { delay_minutes: 0, template_name: 'mc5_tips', param_mappings: {}, window_start_hour: 18, window_end_hour: 9 },
  ] }, 'PUT');
  assert.equal(badWindow.status, 400, 'window start must be before end');

  const good = await call(`/api/sequences/${seqId}/steps`, { steps: [
    { delay_minutes: 0, template_name: 'mc5_welcome', param_mappings: { name: { source: 'contact_field', field: 'name' } } },
    { delay_minutes: 2 * 1440, template_name: 'mc5_tips', param_mappings: {} },
  ] }, 'PUT');
  assert.equal(good.status, 200);
  assert.equal(good.body.length, 2);

  assert.equal((await call(`/api/sequences/${seqId}/enrol`, { contactIds: [contactA] })).status, 400, 'draft takes no one');
  assert.equal((await call(`/api/sequences/${seqId}`, { status: 'active' }, 'PATCH')).body.status, 'active');
  const enrolled = await call(`/api/sequences/${seqId}/enrol`, { contactIds: [contactA, contactB] });
  assert.deepEqual(enrolled.body, { enrolled: 2, alreadyIn: 0 });
  assert.deepEqual((await call(`/api/sequences/${seqId}/enrol`, { contactIds: [contactA] })).body, { enrolled: 0, alreadyIn: 1 }, 'never enrolled twice');

  const list = (await call('/api/sequences', null, 'GET')).body.find((q) => q.id === seqId);
  assert.equal(Number(list.step_count), 2);
  assert.equal(Number(list.active_count), 2);
});

test('AC3 concurrent claims on the same step: exactly one wins', async () => {
  const e = await enrolmentOf(contactB);
  const step = await sequencesRepo.findStep(pool, client.id, seqId, 1);
  const results = await Promise.all(Array.from({ length: 6 }, () => sequencesRepo.claimSend(pool, client.id, e.id, step.id)));
  assert.equal(results.filter(Boolean).length, 1);
  await pool.query('delete from sequence_sends where enrolment_id = $1', [e.id]);
});

test('AC1 real runner sends step 1 from the claimed row, logs it, and schedules step 2', async () => {
  await pool.query('update sequence_enrolments set next_due_at = now() - interval \'1 minute\' where sequence_id = $1', [seqId]);
  const claimed = (await sequencesRepo.claimDue(pool, 100)).filter((r) => r.sequence_id === seqId);
  assert.equal(claimed.length, 2);
  assert.equal((await sequencesRepo.claimDue(pool, 100)).filter((r) => r.sequence_id === seqId).length, 0, 'leased rows are not claimed twice');
  for (const row of claimed) await sequenceRunner.processEnrolment(row, new Date());
  assert.equal(sent.length, 2);
  assert.match(JSON.stringify(sent.find((s) => s.template === 'mc5_welcome').components), /Asha MC5|Bala MC5/);
  const e = await enrolmentOf(contactA);
  assert.equal(e.next_position, 2);
  assert.ok(new Date(e.next_due_at) - Date.now() > 47 * 3600000, 'step 2 due about 2 days later');
  const { rows } = await pool.query('select status, message_id from sequence_sends where enrolment_id = $1', [e.id]);
  assert.equal(rows[0].status, 'sent');
  assert.ok(rows[0].message_id);

  // A second pass over the same step does not send again.
  await sequenceRunner.processEnrolment({ ...e, next_position: 1, due_at: new Date() }, new Date());
  assert.equal(sent.length, 2);
});

test('AC2 an opt-out stops the enrolment at once; the enrolments list shows why', async () => {
  await consentRepo.recordEvent(client.id, contactB, { event: 'opted_out', source: 'test' });
  const e = await enrolmentOf(contactB);
  assert.equal(e.status, 'stopped');
  assert.match(e.reason, /opted out/i);
  const forContact = (await call(`/api/sequences/enrolments?contact_id=${contactB}`, null, 'GET')).body;
  assert.equal(forContact[0].status, 'stopped');
  assert.equal(forContact[0].sequence_name, 'Welcome series');
});

test('pause and resume: a paused enrolment comes back due now', async () => {
  const e = await enrolmentOf(contactA);
  await pool.query(`update sequence_enrolments set status = 'paused', reason = 'Template pending' where id = $1`, [e.id]);
  const resumed = await call(`/api/sequences/enrolments/${e.id}/resume`, {});
  assert.equal(resumed.status, 200);
  assert.equal(resumed.body.status, 'active');
  assert.equal((await call(`/api/sequences/enrolments/${e.id}/resume`, {})).status, 404, 'only a paused one resumes');
});

test('UI: Sequences tab lists it, the drawer builds steps and saves, the Contacts bulk bar enrols', async () => {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, client.token);
  await page.goto(`${BASE}/app#automation`);
  await page.reload();
  await page.click('#automation-tab-sequences');
  await page.waitForSelector(`#sequences-grid [data-sequence-id="${seqId}"]`);
  assert.equal(await page.isVisible('#open-create-sequence-btn'), true);

  // Existing sequence: steps and enrolments load.
  await page.click(`#sequences-grid [data-sequence-id="${seqId}"]`);
  await page.waitForSelector('#modal-sequence.open');
  assert.equal(await page.inputValue('#sequence-name'), 'Welcome series');
  assert.equal(await page.$$eval('#sequence-steps .sequence-step', (els) => els.length), 2);
  assert.equal(await page.inputValue('#sequence-template-0'), 'mc5_welcome');
  assert.equal(await page.inputValue('#sequence-steps .sequence-step:nth-child(2) .sequence-delay-days'), '2');
  await page.waitForSelector('#sequence-enrolments-wrap:not([hidden])');
  assert.match(await page.textContent('#sequence-enrolments'), /Asha MC5/);
  await page.click('[data-close-modal="modal-sequence"]');
  await page.waitForFunction(() => !document.getElementById('modal-sequence').classList.contains('open'));

  // New sequence: one step with a param and a send window, turned on.
  await page.click('#open-create-sequence-btn');
  await page.waitForSelector('#modal-sequence.open');
  await page.fill('#sequence-name', 'Lead nurture');
  await page.click('#sequence-add-step');
  await page.selectOption('#sequence-template-0', 'mc5_welcome');
  await page.waitForSelector('#sequence-steps .param-map-row[data-param="name"]');
  await page.fill('#sequence-steps .sequence-delay-hours', '3');
  await page.selectOption('#sequence-window-start-0', '10');
  await page.selectOption('#sequence-steps .sequence-window-end', '18');
  await page.selectOption('#sequence-status', 'active');
  await page.click('#sequence-save-btn');
  await page.waitForFunction(() => !document.getElementById('modal-sequence').classList.contains('open'));
  const saved = (await call('/api/sequences', null, 'GET')).body.find((q) => q.name === 'Lead nurture');
  assert.equal(saved.status, 'active');
  const detail = (await call(`/api/sequences/${saved.id}`, null, 'GET')).body;
  assert.equal(detail.steps[0].delay_minutes, 180);
  assert.deepEqual([detail.steps[0].window_start_hour, detail.steps[0].window_end_hour], [10, 18]);
  assert.equal(detail.steps[0].param_mappings.name.source, 'contact_field');

  // A step with no template is refused in the browser.
  await page.click('#open-create-sequence-btn');
  await page.waitForSelector('#modal-sequence.open');
  await page.fill('#sequence-name', 'Half done');
  await page.click('#sequence-add-step');
  await page.click('#sequence-save-btn');
  await page.waitForSelector('.toast');
  assert.equal(await page.evaluate(() => document.getElementById('modal-sequence').classList.contains('open')), true);
  await page.click('[data-close-modal="modal-sequence"]');
  await page.waitForSelector('#modal-confirm.open'); // typed input: discard first
  await page.click('#modal-confirm-action-btn');
  await page.waitForFunction(() => !document.getElementById('modal-sequence').classList.contains('open'));

  // Contacts bulk bar: add both contacts to "Lead nurture".
  await page.goto(`${BASE}/app#contacts`);
  await page.waitForSelector('#contacts-select-all');
  await page.check('#contacts-select-all');
  await page.waitForSelector('#contacts-bulk-sequence-btn:not([hidden])');
  await page.click('#contacts-bulk-sequence-btn');
  await page.waitForSelector('#modal-bulk-sequence.open');
  await page.selectOption('#bulk-sequence-select', saved.id);
  await page.click('#modal-bulk-sequence [data-bulk-sequence-action="enrol"]');
  await page.waitForFunction(() => !document.getElementById('modal-bulk-sequence').classList.contains('open'));
  const enrolments = (await call(`/api/sequences/${saved.id}/enrolments`, null, 'GET')).body;
  assert.equal(enrolments.length, 2);
  await page.close();
});

test('UI: the flow List view offers Add to Sequence with the client\'s sequences', async () => {
  const flow = await call('/api/automation-flows', { name: `MC5 flow ${stamp}` });
  assert.equal(flow.status, 201);
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, client.token);
  await page.goto(`${BASE}/app#automation`);
  await page.reload();
  await page.click('#automation-tab-flows');
  await page.waitForSelector(`[data-flow-id="${flow.body.id}"]`);
  await page.click(`[data-flow-id="${flow.body.id}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
  await page.click('#bot-flow-editor-add-node-btn');
  await page.waitForSelector('#modal-add-bot-flow-node.open');
  await page.selectOption('#new-bot-flow-node-type', 'action');
  await page.selectOption('#new-bot-flow-node-action-kind', 'subscribe_sequence');
  await page.waitForSelector('#new-bot-flow-node-sequence-id');
  const options = await page.$$eval('#new-bot-flow-node-sequence-id option', (os) => os.map((o) => o.textContent));
  assert.ok(options.some((t) => t.includes('Welcome series')));
  assert.ok(options.some((t) => t.includes('Lead nurture')));
  await page.close();
});
