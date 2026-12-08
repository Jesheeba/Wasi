// WhatsApp calling in a real browser (build-docs/features/whatsapp-calling.md).
// Real WebRTC end to end: a second Chromium page plays Meta's side (makes the
// SDP offer, takes the browser's SDP answer from the faked pre_accept call),
// so the CRM's RTCPeerConnection genuinely connects. Fake microphone via
// Chromium flags. Meta's Graph API is faked by stubbing global.fetch in this
// process (server via createApp). Port 4000 like every UI suite; run serially.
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
const PREFIX = '__test_suite__callui_';
const STAMP = Date.now();
const APP_SECRET = 'test-callui-app-secret';
const WABA_ID = `${PREFIX}waba_${STAMP}`;
const PHONE_ID = `${PREFIX}phone_${STAMP}`;
const CALLER = '919092766740';
let server, browser, context, token, clientId, metaPage, savedSecret;
let metaCalls = [];
let callingStatus = 'DISABLED';
let refuseCalling = false;
const realFetch = global.fetch;

before(async () => {
  savedSecret = process.env.META_APP_SECRET;
  process.env.META_APP_SECRET = APP_SECRET;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('graph.facebook.com')) return realFetch(url, opts);
    const body = opts.body && typeof opts.body === 'string' ? JSON.parse(opts.body) : null;
    metaCalls.push({ url: u, method: opts.method || 'GET', body });
    let reply = { messaging_product: 'whatsapp', success: true };
    if (u.includes(`/${PHONE_ID}/settings`)) {
      // Meta's answer for a number also in the WhatsApp Business app
      // (seen on production 2026-12-08).
      if (body?.calling && refuseCalling) {
        return new Response(JSON.stringify({ error: { message: '(#141000) The phone number is not a valid Cloud API number', code: 141000 } }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      if (body?.calling) callingStatus = body.calling.status;
      else reply = { calling: { status: callingStatus } };
    }
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const reg = await realFetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `${PREFIX}client`, email: `test-suite-callui-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  }).then((r) => r.json());
  token = reg.token;
  clientId = reg.client.id;
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted, display_phone_number, display_name, registration_is_on_biz_app)
     values ($1, $2, $3, 'connected', $4, '+91 73395 61631', 'Wasi Demo', false)`,
    [clientId, WABA_ID, PHONE_ID, encrypt('fake-token')]
  );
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
    await pool.query("delete from audit_log where target like $1", [`${clientId}:%`]);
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

async function webhook(value) {
  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: WABA_ID, changes: [{ field: 'calls', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, ...value } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex');
  const res = await realFetch(`${BASE}/webhooks/meta`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sig }, body });
  assert.equal(res.status, 200);
}

// Meta's side of the call: a real peer that offers audio. Returns the call id.
let seq = 0;
async function ring() {
  const offer = await metaPage.evaluate(async () => {
    window.metaPc?.close();
    const pc = new RTCPeerConnection();
    window.metaPc = pc;
    pc.addTransceiver('audio', { direction: 'sendrecv' });
    await pc.setLocalDescription(await pc.createOffer());
    await new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && resolve());
      setTimeout(resolve, 3000);
    });
    return pc.localDescription.sdp;
  });
  const callId = `wacid.ui.${STAMP}.${++seq}`;
  await webhook({
    contacts: [{ profile: { name: 'Kavya' }, wa_id: CALLER }],
    calls: [{ id: callId, from: CALLER, to: '15550001111', event: 'connect', direction: 'USER_INITIATED', timestamp: String(Math.floor(Date.now() / 1000)), session: { sdp_type: 'offer', sdp: offer } }],
  });
  return callId;
}

// Meta receives the browser's answer (pre_accept) and applies it.
async function metaAppliesAnswer(callId) {
  const pre = await waitFor(() => metaCalls.find((c) => c.body?.action === 'pre_accept' && c.body.call_id === callId));
  await metaPage.evaluate((sdp) => window.metaPc.setRemoteDescription({ type: 'answer', sdp }), pre.body.session.sdp);
  return pre;
}

const terminate = (callId, extra = {}) => webhook({ calls: [{ id: callId, from: CALLER, event: 'terminate', direction: 'USER_INITIATED', status: 'COMPLETED', ...extra }] });
const dbCall = async (callId) => (await pool.query('select * from whatsapp_calls where meta_call_id = $1', [callId])).rows[0];

let app;
// The whole browser context is logged in once (init script, before any page
// loads), so every page opens straight at its view. Loading /app first and
// then changing the hash raced the first load's own switch to Home.
async function openApp(hash = 'home', init) {
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  if (init) await page.addInitScript(init);
  await page.goto(`${BASE}/app#${hash}`);
  await page.waitForSelector(`#view-${hash}.active`);
  return page;
}

test('AC2/AC3/AC5: a call rings on a non-chat page, is answered over real WebRTC, muted, and hung up', async () => {
  app = await openApp('home');
  metaCalls = [];
  const callId = await ring();
  await app.waitForSelector('#call-bar:not([hidden])', { timeout: 3000 });
  assert.equal(await app.textContent('#call-bar-title'), 'Kavya (+919092766740)');
  assert.equal(await app.textContent('#call-bar-sub'), 'Incoming WhatsApp call');
  assert.match(await app.textContent('#call-announcer'), /Incoming WhatsApp call from Kavya/);
  assert.match(await app.title(), /^Incoming call/);
  assert.equal(await app.evaluate(() => document.activeElement?.closest('#call-bar') !== null), false, 'never steals focus');

  await app.click('[data-call-action="answer"]');
  const pre = await metaAppliesAnswer(callId);
  assert.match(pre.url, new RegExp(`/v24\\.0/${PHONE_ID}/calls$`));
  const accept = await waitFor(() => metaCalls.find((c) => c.body?.action === 'accept' && c.body.call_id === callId));
  assert.equal(accept.body.session.sdp, pre.body.session.sdp, 'accept carries the same SDP as pre_accept');
  await app.waitForFunction(() => /On call/.test(document.getElementById('call-bar-sub').textContent));
  assert.equal((await dbCall(callId)).status, 'in_progress');
  assert.equal(await app.title().then((t) => t.startsWith('Incoming call')), false);

  await app.click('[data-call-action="mute"]');
  await app.waitForSelector('[data-call-action="mute"][aria-pressed="true"]');
  assert.equal(await app.evaluate(() => document.getElementById('call-remote-audio').srcObject !== null), true, 'customer audio is attached');

  await app.click('[data-call-action="hangup"]');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'terminate' && c.body.call_id === callId));
  await app.waitForSelector('#call-bar', { state: 'hidden' });
  assert.equal((await dbCall(callId)).status, 'completed');
  await terminate(callId, { duration: 7 });
});

test('The customer hanging up ends the call in the browser', async () => {
  metaCalls = [];
  const callId = await ring();
  await app.waitForSelector('[data-call-action="answer"]');
  await app.click('[data-call-action="answer"]');
  await metaAppliesAnswer(callId);
  await app.waitForFunction(() => /On call/.test(document.getElementById('call-bar-sub').textContent));
  await terminate(callId, { duration: 3 });
  await app.waitForSelector('#call-bar', { state: 'hidden' });
  await app.waitForFunction(() => /Call ended/.test(document.getElementById('toast-container').innerText));
  assert.equal(metaCalls.some((c) => c.body?.action === 'terminate'), false, 'no second terminate sent to Meta');
});

test('AC5: Decline rejects the call on Meta and clears the bar', async () => {
  metaCalls = [];
  const callId = await ring();
  await app.waitForSelector('[data-call-action="decline"]');
  await app.click('[data-call-action="decline"]');
  await waitFor(() => metaCalls.find((c) => c.body?.action === 'reject' && c.body.call_id === callId));
  await app.waitForSelector('#call-bar', { state: 'hidden' });
  assert.equal((await dbCall(callId)).status, 'rejected');
});

test('AC6: a call nobody answers disappears when Meta ends it', async () => {
  const callId = await ring();
  await app.waitForSelector('#call-bar:not([hidden])');
  await terminate(callId, { status: 'FAILED' });
  await app.waitForSelector('#call-bar', { state: 'hidden', timeout: 4000 });
  assert.equal((await dbCall(callId)).status, 'missed');
});

test('Microphone blocked: a clear message, and the call keeps ringing for the team', async () => {
  const blocked = await openApp('home', () => {
    navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
  });
  const callId = await ring();
  await blocked.waitForSelector('[data-call-action="answer"]');
  await blocked.click('[data-call-action="answer"]');
  await blocked.waitForSelector('#modal-error-dialog.open');
  assert.match(await blocked.textContent('#modal-error-dialog'), /Microphone blocked/);
  assert.equal((await dbCall(callId)).status, 'ringing');
  assert.equal(metaCalls.some((c) => c.body?.call_id === callId), false);
  await blocked.close();
  await terminate(callId, { status: 'FAILED' });
});

test('AC7: the chat timeline shows answered, declined and missed calls', async () => {
  const chatId = (await pool.query('select chat_id from whatsapp_calls where client_id = $1 and chat_id is not null limit 1', [clientId])).rows[0].chat_id;
  const page = await openApp('chat');
  await page.waitForSelector(`[data-chat-id="${chatId}"]`);
  await page.click(`[data-chat-id="${chatId}"]`);
  await page.waitForSelector('.chat-call-event');
  const text = await page.textContent('#chat-messages-container');
  assert.match(text, /Voice call, 0:07, answered by/);
  assert.match(text, /Declined voice call/);
  assert.match(text, /Missed voice call/);
  assert.ok(await page.$('.chat-call-event.is-missed svg'), 'icons rendered');
  await page.close();
});

test('A number WhatsApp refuses: the switch stays off and the card says why in plain words', async () => {
  const page = await openApp('settings');
  refuseCalling = true;
  try {
    await page.evaluate(() => document.querySelector('[data-sec="whatsapp"], [data-section="whatsapp"]')?.click());
    await page.waitForSelector('#settings-calling-card:not([hidden])');
    await page.click('label[for="calling-toggle"]');
    await page.waitForFunction(() => /also in the WhatsApp Business app/.test(document.getElementById('calling-note').textContent) && !document.getElementById('calling-toggle').disabled);
    assert.equal(await page.isChecked('#calling-toggle'), false);
    assert.equal((await page.textContent('#calling-label')).trim(), 'Off');
    assert.doesNotMatch(await page.textContent('#calling-note'), /#141000/);
  } finally {
    refuseCalling = false;
    await page.close();
  }
});

test('AC8: Settings > WhatsApp shows the Voice calls switch and turns calling on', async () => {
  const page = await openApp('settings');
  await page.evaluate(() => document.querySelector('[data-sec="whatsapp"], [data-section="whatsapp"]')?.click());
  await page.waitForSelector('#settings-calling-card:not([hidden])');
  assert.equal(await page.isChecked('#calling-toggle'), false);
  metaCalls = [];
  await page.click('label[for="calling-toggle"]');
  await waitFor(() => metaCalls.find((c) => c.body?.calling?.status === 'ENABLED'));
  await page.waitForFunction(() => document.getElementById('calling-label').textContent === 'On');
  await page.close();
});

test('Accessibility: the call bar passes axe (WCAG 2.2 AA) ringing and on a call, light and dark, desktop and phone', async () => {
  const fs = require('fs');
  const path = require('path');
  const AXE = fs.readFileSync(path.join(__dirname, '..', '..', 'node_modules', 'axe-core', 'axe.min.js'), 'utf8');
  const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
  const shots = process.env.CALL_UI_SHOTS; // optional folder for screenshots
  const problems = [];
  for (const theme of ['light', 'dark']) {
    for (const viewport of [{ width: 1360, height: 860 }, { width: 390, height: 800 }]) {
      const page = await openApp('home', `localStorage.setItem('wasi-theme', '${theme}')`);
      await page.setViewportSize(viewport);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      const callId = await ring();
      await page.waitForSelector('[data-call-action="answer"]');
      await page.addScriptTag({ content: AXE });
      const check = async (label) => {
        const v = await page.evaluate(async (tags) => (await window.axe.run(document.getElementById('call-bar'), { runOnly: { type: 'tag', values: tags } }))
          .violations.map((x) => `${x.id}: ${x.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`), TAGS);
        v.forEach((x) => problems.push(`${theme} ${viewport.width} ${label}: ${x}`));
        if (shots) await page.screenshot({ path: path.join(shots, `call-${label}-${theme}-${viewport.width}.png`) });
      };
      await check('ringing');
      const box = await page.locator('#call-bar').boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width, `call bar fits a ${viewport.width}px screen`);
      await page.click('[data-call-action="answer"]');
      await metaAppliesAnswer(callId);
      await page.waitForFunction(() => /On call/.test(document.getElementById('call-bar-sub').textContent));
      await check('oncall');
      await page.click('[data-call-action="hangup"]');
      await page.waitForSelector('#call-bar', { state: 'hidden' });
      await page.close();
    }
  }
  assert.deepEqual(problems, []);
});
