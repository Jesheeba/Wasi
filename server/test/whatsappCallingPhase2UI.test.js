// WhatsApp calling phase 2 in a real browser: the business calls the
// customer (build-docs/features/whatsapp-calling-phase2.md). Real WebRTC end
// to end: the CRM page makes the SDP offer, a second Chromium page plays
// Meta's side (takes the offer from the faked "connect" call, answers it,
// and the test delivers that answer through the real `calls` webhook).
// Fake microphone via Chromium flags. Meta's Graph API is faked by stubbing
// global.fetch in this process. Port 4000 like every UI suite; run serially.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const { encrypt } = require('../src/utils/encryption');

const BASE = `http://localhost:${PORT}`;
const PREFIX = '__test_suite__callui2_';
const STAMP = Date.now();
const APP_SECRET = 'test-callui2-app-secret';
const WABA_ID = `${PREFIX}waba_${STAMP}`;
const PHONE_ID = `${PREFIX}phone_${STAMP}`;
const CUSTOMER = '919092766740';
let server, browser, context, token, clientId, metaPage, savedSecret, chatId;
let metaCalls = [];
let fakeId = 0;
const meta = { calling: 'ENABLED', callback: 'DISABLED', permission: 'no_permission', requestAllowed: true };
const realFetch = global.fetch;

function fakeMeta(u, method, body) {
  if (u.includes(`/${PHONE_ID}/settings`)) {
    if (method === 'POST') {
      if (body?.calling?.status) meta.calling = body.calling.status;
      if (body?.calling?.callback_permission_status) meta.callback = body.calling.callback_permission_status;
      return { success: true };
    }
    return { calling: { status: meta.calling, callback_permission_status: meta.callback } };
  }
  if (u.includes('/call_permissions')) {
    // Real Meta refuses this read while calling is not switched on.
    if (meta.calling !== 'ENABLED') return { __status: 400, ...{ error: { message: 'Calling API not enabled.', code: 138000, error_subcode: 2593051, error_user_title: 'Calling not enabled', error_user_msg: 'WhatsApp Cloud API calling not enabled for this phone number.' } } };
    return {
      messaging_product: 'whatsapp',
      permission: { status: meta.permission, ...(meta.permission === 'temporary' ? { expiration_time: Math.floor(Date.now() / 1000) + 7 * 86400 } : {}) },
      actions: [
        { action_name: 'send_call_permission_request', can_perform_action: meta.requestAllowed, limits: [{ time_period: 'PT24H', max_allowed: 1, current_usage: meta.requestAllowed ? 0 : 1 }] },
        { action_name: 'start_call', can_perform_action: true, limits: [{ time_period: 'PT24H', max_allowed: 100, current_usage: 0 }] },
      ],
    };
  }
  if (u.includes('/messages') && method === 'POST') return { messaging_product: 'whatsapp', messages: [{ id: `wamid.ui2.${STAMP}.${++fakeId}` }] };
  if (u.includes('/calls') && body?.action === 'connect') return { messaging_product: 'whatsapp', calls: [{ id: `wacid.ui2.${STAMP}.${++fakeId}` }] };
  return { messaging_product: 'whatsapp', success: true };
}

async function signedWebhook(field, value) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: WABA_ID, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex');
  const res = await realFetch(`${BASE}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body });
  assert.equal(res.status, 200);
}

const customerSays = (text) => signedWebhook('messages', {
  contacts: [{ profile: { name: 'Kavya' }, wa_id: CUSTOMER }],
  messages: [{ from: CUSTOMER, id: `wamid.in.ui2.${STAMP}.${++fakeId}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
});

before(async () => {
  savedSecret = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = APP_SECRET;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    const body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : null;
    const method = opts.method || 'GET';
    metaCalls.push({ url: u, method, body });
    const { __status = 200, ...reply } = fakeMeta(u, method, body);
    return new Response(JSON.stringify(reply), { status: __status, headers: { 'Content-Type': 'application/json' } });
  };
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}client`, email: `test-suite-callui2-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  token = reg.token;
  clientId = reg.client.id;
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, display_phone_number, display_name, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, '+91 73395 61631', 'Wasi Demo', false)`,
    [clientId, WABA_ID, PHONE_ID, encrypt('fake-token')]
  );
  await customerSays('Hello, I have a question');
  chatId = (await pool.query('select id from chats where client_id = $1 and phone = $2', [clientId, CUSTOMER])).rows[0].id;
  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  context = await browser.newContext({ permissions: ['microphone'] });
  await context.addInitScript((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, token);
  metaPage = await context.newPage();
  await metaPage.goto(`${BASE}/`);
});

after(async () => {
  global.fetch = realFetch;
  if (savedSecret === undefined) delete process.env.META_APP_SECRET;
  else process.env.META_APP_SECRET = savedSecret;
  await browser?.close();
  await new Promise((r) => server.close(r));
  if (clientId) {
    await pool.query('delete from audit_log where target like $1', [`${clientId}:%`]);
    await pool.query('delete from clients where id = $1', [clientId]);
  }
  await pool.end();
});

async function waitFor(fn, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('waitFor timed out');
}

async function openChat(init) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  if (init) await page.addInitScript(init);
  await page.goto(`${BASE}/app#chat`);
  await page.waitForSelector('#view-chat.active');
  await page.waitForSelector(`[data-chat-id="${chatId}"]`);
  await page.click(`[data-chat-id="${chatId}"]`);
  return page;
}

// Meta's side: take the browser's offer from the faked connect call, answer
// it with a real peer, and deliver the answer through the calls webhook.
async function metaAnswers(connect, { accepted = true } = {}) {
  const answer = await metaPage.evaluate(async (offer) => {
    window.metaPc?.close();
    const pc = new RTCPeerConnection();
    window.metaPc = pc;
    await pc.setRemoteDescription({ type: 'offer', sdp: offer });
    // Meta sends the customer's audio back: answer sendrecv, so the CRM
    // receives a remote track.
    pc.getTransceivers().forEach((t) => { t.direction = 'sendrecv'; });
    await pc.setLocalDescription(await pc.createAnswer());
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && resolve());
      setTimeout(resolve, 3000);
    });
    return pc.localDescription.sdp;
  }, connect.body.session.sdp);
  const callId = await waitFor(async () => (await pool.query("select meta_call_id from whatsapp_calls where client_id = $1 and direction = 'outbound' and meta_call_id like 'wacid.%' order by created_at desc limit 1", [clientId])).rows[0]?.meta_call_id);
  await signedWebhook('calls', { calls: [{ id: callId, to: CUSTOMER, from: '15550001111', event: 'connect', direction: 'BUSINESS_INITIATED', timestamp: '1', session: { sdp_type: 'answer', sdp: answer } }] });
  if (accepted) await signedWebhook('calls', { statuses: [{ id: callId, type: 'call', status: 'ACCEPTED', recipient_id: CUSTOMER, timestamp: '2' }] });
  return callId;
}

const dbCall = async (metaCallId) => (await pool.query('select * from whatsapp_calls where meta_call_id = $1', [metaCallId])).rows[0];

let page;

test('AC1/AC2: Ask to call sends the request after a confirm; the customer allowing it turns the button into Call', async () => {
  page = await openChat();
  await page.waitForSelector('#chat-call-btn:not([hidden])');
  assert.equal((await page.textContent('#chat-call-label')).trim(), 'Ask to call');
  metaCalls = [];
  await page.click('#chat-call-btn');
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.textContent('#modal-confirm'), /May we call you on WhatsApp/);
  assert.equal(metaCalls.filter((c) => c.url.includes('/messages')).length, 0, 'nothing sent before confirming');
  await page.click('#modal-confirm-action-btn');
  const sent = await waitFor(() => metaCalls.find((c) => c.url.includes('/messages') && c.body?.interactive?.type === 'call_permission_request'));
  assert.equal(sent.body.to, CUSTOMER);

  meta.permission = 'temporary';
  // Meta's timestamps are whole seconds and the chat poll asks for messages
  // after the last one, so the reply must not share a second with the request.
  await new Promise((r) => setTimeout(r, 1100));
  await signedWebhook('messages', {
    contacts: [{ profile: { name: 'Kavya' }, wa_id: CUSTOMER }],
    messages: [{ from: CUSTOMER, id: `wamid.perm.ui2.${STAMP}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'interactive', interactive: { type: 'call_permission_reply', call_permission_reply: { response: 'accept', is_permanent: false, expiration_timestamp: String(Math.floor(Date.now() / 1000) + 7 * 86400), response_source: 'user_action' } } }],
  });
  await page.waitForFunction(() => /Allowed calls from you for 7 days/.test(document.getElementById('chat-messages-container').textContent), null, { timeout: 15000 });
  await page.waitForFunction(() => document.getElementById('chat-call-label').textContent.trim() === 'Call', null, { timeout: 15000 });
  assert.match(await page.getAttribute('#chat-call-btn', 'title'), /allowed until/);
});

test('AC4/AC5: Call places a real WebRTC call through Meta, connects, and hangs up; the timeline shows it', async () => {
  metaCalls = [];
  await page.click('#chat-call-btn');
  const connect = await waitFor(() => metaCalls.find((c) => c.body?.action === 'connect'));
  assert.equal(connect.body.to, CUSTOMER);
  assert.match(connect.body.session.sdp, /^v=0/);
  await page.waitForSelector('#call-bar:not([hidden])');
  assert.match(await page.textContent('#call-bar-sub'), /Calling on WhatsApp/);
  assert.match(await page.textContent('#call-bar-title'), /Kavya/);
  assert.equal(await page.$('[data-call-action="answer"]'), null, 'no Answer button on an outgoing call');

  const callId = await metaAnswers(connect);
  await page.waitForFunction(() => /On call/.test(document.getElementById('call-bar-sub').textContent), null, { timeout: 15000 });
  assert.equal((await dbCall(callId)).status, 'in_progress');
  assert.equal(await page.evaluate(() => document.getElementById('call-remote-audio').srcObject !== null), true);

  await page.click('[data-call-action="hangup"]');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'terminate' && c.body.call_id === callId));
  await page.waitForSelector('#call-bar', { state: 'hidden' });
  await signedWebhook('calls', { calls: [{ id: callId, event: 'terminate', direction: 'BUSINESS_INITIATED', status: 'COMPLETED', duration: 12 }] });
  assert.equal((await dbCall(callId)).status, 'completed');
  await page.waitForFunction(() => /Outgoing call, 0:1\d by/.test(document.getElementById('chat-messages-container').textContent), null, { timeout: 15000 });
});

test('AC5: the customer declining ends the call in the browser with a clear message', async () => {
  metaCalls = [];
  await page.click('#chat-call-btn');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'connect'));
  const callId = await waitFor(async () => (await pool.query("select meta_call_id from whatsapp_calls where client_id = $1 and direction = 'outbound' and status = 'ringing' and meta_call_id like 'wacid.%'", [clientId])).rows[0]?.meta_call_id);
  await signedWebhook('calls', { statuses: [{ id: callId, type: 'call', status: 'REJECTED', recipient_id: CUSTOMER, timestamp: '1' }] });
  await page.waitForSelector('#call-bar', { state: 'hidden', timeout: 6000 });
  await page.waitForFunction(() => /declined the call/.test(document.getElementById('toast-container').innerText));
  assert.equal((await dbCall(callId)).status, 'rejected');
  await page.waitForFunction(() => /Outgoing call declined by the customer/.test(document.getElementById('chat-messages-container').textContent), null, { timeout: 15000 });
});

test('AC7: "Call back" on a missed customer call places a call; cancelling while it rings terminates it', async () => {
  const missedId = `wacid.missed.ui2.${STAMP}`;
  await signedWebhook('calls', { contacts: [{ profile: { name: 'Kavya' }, wa_id: CUSTOMER }], calls: [{ id: missedId, from: CUSTOMER, event: 'connect', direction: 'USER_INITIATED', timestamp: String(Math.floor(Date.now() / 1000)), session: { sdp_type: 'offer', sdp: 'v=0\r\n' } }] });
  // A real missed call rings first (Meta gives 30-60 s); the CRM sees it ring.
  await page.waitForSelector('[data-call-action="answer"]', { timeout: 10000 });
  await signedWebhook('calls', { calls: [{ id: missedId, from: CUSTOMER, event: 'terminate', direction: 'USER_INITIATED', status: 'COMPLETED' }] });
  await page.waitForSelector('[data-call-back]', { timeout: 15000 });
  metaCalls = [];
  await page.click('[data-call-back]');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'connect'));
  await page.waitForSelector('[data-call-action="hangup"]');
  const callId = await waitFor(async () => (await pool.query("select meta_call_id from whatsapp_calls where client_id = $1 and direction = 'outbound' and status = 'ringing' and meta_call_id like 'wacid.%'", [clientId])).rows[0]?.meta_call_id);
  await page.click('[data-call-action="hangup"]');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'terminate' && c.body.call_id === callId));
  const row = await dbCall(callId);
  assert.equal(row.status, 'missed');
  assert.match(row.end_reason, /^Cancelled/);
});

test('When neither calling nor asking is possible, the button says why instead of doing anything', async () => {
  meta.permission = 'no_permission';
  meta.requestAllowed = false;
  const p = await openChat();
  try {
    await p.waitForSelector('#chat-call-btn[aria-disabled="true"]');
    metaCalls = [];
    // aria-disabled keeps the button focusable so a keyboard user can still
    // reach it and hear why (Playwright's click() refuses aria-disabled).
    await p.focus('#chat-call-btn');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => /Limit reached: 1 call requests today/.test(document.getElementById('toast-container').innerText));
    assert.equal(metaCalls.filter((c) => c.method === 'POST').length, 0);
  } finally {
    await p.close();
    meta.permission = 'temporary';
    meta.requestAllowed = true;
  }
});

test('Calling not switched on for the number: no Call button is shown at all', async () => {
  meta.calling = 'NOT_SET';
  metaCalls = [];
  const p = await openChat();
  try {
    await waitFor(() => metaCalls.some((c) => c.url.includes(`/${PHONE_ID}/settings`) && c.method === 'GET'));
    await p.waitForFunction(() => !document.getElementById('chat-call-btn').checkVisibility());
    await p.waitForTimeout(500);
    assert.equal(await p.isVisible('#chat-call-btn'), false);
  } finally {
    await p.close();
    meta.calling = 'ENABLED';
  }
});

test('Microphone blocked: nothing is placed and the person is told how to fix it', async () => {
  const p = await openChat(() => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  await p.waitForFunction(() => document.getElementById('chat-call-label').textContent.trim() === 'Call');
  metaCalls = [];
  await p.click('#chat-call-btn');
  await p.waitForSelector('#modal-error-dialog.open');
  assert.match(await p.textContent('#modal-error-dialog'), /Microphone blocked/);
  assert.equal(metaCalls.some((c) => c.body?.action === 'connect'), false);
  await p.close();
});

test('AC8 + decision 1: Settings shows the call back and Agents switches once calls are on, and saves them', async () => {
  const p = await context.newPage();
  p.setDefaultTimeout(10000);
  await p.goto(`${BASE}/app#settings`);
  await p.waitForSelector('#view-settings.active');
  await p.evaluate(() => document.querySelector('[data-sec="whatsapp"], [data-section="whatsapp"]')?.click());
  await p.waitForSelector('#calling-outbound:not([hidden])');
  assert.match(await p.textContent('#calling-outbound'), /charged by WhatsApp per minute/);
  metaCalls = [];
  await p.click('label[for="calling-callback-toggle"]');
  await waitFor(() => metaCalls.find((c) => c.body?.calling?.callback_permission_status === 'ENABLED'));
  await p.waitForFunction(() => document.getElementById('calling-callback-label').textContent === 'On');
  await p.click('label[for="calling-agents-toggle"]');
  await p.waitForFunction(() => document.getElementById('calling-agents-label').textContent === 'On');
  assert.equal((await pool.query('select calling_agents_can_call from wabas where client_id = $1', [clientId])).rows[0].calling_agents_can_call, true);
  await p.close();
});

test('Accessibility: the chat Call button and an outgoing call pass axe (WCAG 2.2 AA), light and dark, desktop and phone', async () => {
  const fs = require('fs');
  const path = require('path');
  const AXE = fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
  const shots = process.env.CALL_UI_SHOTS;
  const problems = [];
  for (const theme of ['light', 'dark']) {
    for (const viewport of [{ width: 1360, height: 860 }, { width: 390, height: 800 }]) {
      const p = await openChat(`localStorage.setItem('wasi-theme', '${theme}')`);
      await p.setViewportSize(viewport);
      await p.waitForFunction(() => document.getElementById('chat-call-label').textContent.trim() === 'Call');
      await p.addScriptTag({ content: AXE });
      const check = async (selector, label) => {
        const v = await p.evaluate(async ({ tags, sel }) => (await window.axe.run(document.querySelector(sel), { runOnly: { type: 'tag', values: tags } }))
          .violations.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), { tags: TAGS, sel: selector });
        v.forEach((x) => problems.push(`${theme} ${viewport.width} ${label}: ${x}`));
        if (shots) await p.screenshot({ path: path.join(shots, `call2-${label}-${theme}-${viewport.width}.png`) });
      };
      await check('.chat-header', 'header');
      await check('#chat-messages-container', 'timeline');
      metaCalls = [];
      await p.click('#chat-call-btn');
      await waitFor(() => metaCalls.find((c) => c.body?.action === 'connect'));
      await p.waitForSelector('[data-call-action="hangup"]');
      await check('#call-bar', 'dialing');
      const box = await p.locator('#call-bar').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `call bar fits a ${viewport.width}px screen`);
      await p.click('[data-call-action="hangup"]');
      await p.waitForSelector('#call-bar', { state: 'hidden' });
      await p.close();
    }
  }
  assert.deepEqual(problems, []);
});
