// Google Sheets (build-docs/features/google-sheets.md). AC numbers are that
// doc's acceptance criteria. Google is faked in memory; the page part drives
// the real app in Chromium on :4000 (run serially, like every UI suite).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
process.env.APP_URL = `http://localhost:${PORT}`;
process.env.GOOGLE_CLIENT_ID = 'test-client-id';
process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const runner = require('../src/services/googleSheetsRunner');
const { signState } = require('../src/routes/ads');

const BASE = `http://localhost:${PORT}`;
const STAMP = Date.now();
const PASSWORD = 'test-suite-password-12345';
const emails = ['a', 'b'].map((x) => `test-suite-gsheets-${x}-${STAMP}@wasi.local`);
const A = {}; const B = {};
let server; let browser; let seq = 0;

// ---- fake Google ----
const DRIVE = 'https://www.googleapis.com/auth/drive.file';
const g = { sheets: new Map(), calls: [], tokens: 0, scope: `openid email ${DRIVE}`, mode: 'ok', revoked: [], refreshFails: null };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (status, message, code) => reply(status, { error: { code: status, message, status: code } });
function fakeGoogle(url, opts = {}) {
  const u = new URL(url);
  const auth = new Headers(opts.headers).get('authorization');
  g.calls.push(`${opts.method || 'GET'} ${u.pathname}`);
  if (u.hostname === 'oauth2.googleapis.com' && u.pathname === '/token') {
    const p = new URLSearchParams(opts.body);
    assert.equal(p.get('client_secret'), 'test-client-secret');
    if (p.get('grant_type') === 'refresh_token') {
      if (g.refreshFails) return reply(400, { error: g.refreshFails, error_description: 'Token has been expired or revoked.' });
      return reply(200, { access_token: `at-${p.get('refresh_token')}`, expires_in: 3600 });
    }
    if (p.get('code') === 'bad') return reply(400, { error: 'invalid_grant' });
    const rt = `rt-SECRET-${++g.tokens}`;
    const id = Buffer.from(JSON.stringify({ email: 'owner@example.com' })).toString('base64url');
    return reply(200, { access_token: `at-${rt}`, refresh_token: rt, expires_in: 3600, scope: g.scope, id_token: `x.${id}.y` });
  }
  if (u.pathname === '/revoke') { g.revoked.push(new URLSearchParams(opts.body).get('token')); return reply(200, {}); }
  assert.match(auth, /^Bearer at-rt-/);
  const body = opts.body ? JSON.parse(opts.body) : null;
  if (u.pathname === '/v4/spreadsheets') {
    const id = `sheet${STAMP}${g.sheets.size + 1}`;
    g.sheets.set(id, { title: body.properties.title, tabs: new Map(body.sheets.map((s) => [s.properties.sheetId, s.data[0].rowData.map((r) => r.values)])) });
    return reply(200, { spreadsheetId: id });
  }
  const [, id, op] = u.pathname.match(/^\/v4\/spreadsheets\/([^/:]+)(.*)$/);
  const sheet = g.sheets.get(id);
  if (!sheet) return refuse(404, 'Requested entity was not found.', 'NOT_FOUND');
  if (!op) return reply(200, { sheets: [...sheet.tabs.keys()].map((sheetId) => ({ properties: { sheetId } })) });
  if (op === '/values:batchGetByDataFilter') {
    const tab = sheet.tabs.get(body.dataFilters[0].gridRange.sheetId);
    return reply(200, { valueRanges: [{ valueRange: { values: tab.map((r) => r.map((c) => c.userEnteredValue.stringValue ?? '26 Dec 2026')) } }] });
  }
  assert.equal(op, ':batchUpdate');
  if (g.mode === '429') return refuse(429, 'Quota exceeded', 'RESOURCE_EXHAUSTED');
  if (g.mode === '503') return refuse(503, 'Unavailable', 'UNAVAILABLE');
  const { sheetId, rows } = body.requests[0].appendCells;
  if (!sheet.tabs.has(sheetId)) return refuse(400, `Invalid requests[0].appendCells: No grid with id: ${sheetId}`, 'INVALID_ARGUMENT');
  sheet.tabs.get(sheetId).push(...rows.map((r) => r.values));
  if (g.mode === 'lost') throw new TypeError('socket hang up'); // saved, but the answer is lost
  return reply(200, {});
}
const realFetch = global.fetch;
global.fetch = async (url, opts) => (/^https:\/\/(oauth2|sheets)\.googleapis\.com/.test(String(url)) ? fakeGoogle(String(url), opts) : realFetch(url, opts));

const cells = (id, tab) => (g.sheets.get(id)?.tabs.get(tab) || []).slice(1).map((r) => r.map((c) => c.userEnteredValue.stringValue ?? c.userEnteredValue.numberValue));

// ---- helpers ----
const call = (who, path, method = 'GET', body) => fetch(`${BASE}/api/google-sheets${path}`, {
  method, headers: { Authorization: `Bearer ${who.token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
});
async function account(who, email) {
  const h = { 'Content-Type': 'application/json' };
  await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: h, body: JSON.stringify({ businessName: `__test_suite__gsheets ${email[18]}`, email, password: PASSWORD }) });
  who.email = email;
  who.token = (await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: h, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json())).token;
  who.id = (await pool.query('select id from clients where email = $1', [email])).rows[0].id;
}
const connect = async (who, code = 'ok') => call(who, '/finish', 'POST', { code, state: signState(who.id, { p: 'gsheets' }) });
const conn = async (who) => (await pool.query('select * from google_sheets_connections where client_id = $1', [who.id])).rows[0];
async function person(who, { name = 'Person', body = 'Hello', at = 'now()', referral = null, phone } = {}) {
  const p = phone || `9199${String(STAMP).slice(-6)}${String(++seq).padStart(4, '0')}`;
  const contact = (await pool.query('insert into contacts (client_id, name, phone) values ($1, $2, $3) returning id', [who.id, name, p])).rows[0].id;
  const chat = (await pool.query(`insert into chats (client_id, contact_id, name, phone, last_inbound_at) values ($1, $2, $3, $4, ${at}) returning id`, [who.id, contact, name, p])).rows[0].id;
  await message(who, chat, body, at, referral);
  return { contact, chat, phone: p };
}
const message = async (who, chat, body, at = 'now()', referral = null) => {
  await pool.query(`insert into messages (client_id, chat_id, direction, body, sent_at, referral) values ($1, $2, 'in', $3, ${at}, $4)`, [who.id, chat, body, referral && JSON.stringify(referral)]);
  await pool.query(`update chats set last_inbound_at = greatest(last_inbound_at, ${at}) where id = $1`, [chat]);
};
const due = (who) => pool.query("update google_sheets_connections set next_attempt_at = now() where client_id = $1", [who.id]);
const olderClaims = (who) => pool.query("update google_sheet_rows set claimed_at = now() - interval '5 minutes' where client_id = $1 and status = 'sending'", [who.id]);

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  await account(A, emails[0]);
  await account(B, emails[1]);
  browser = await chromium.launch();
});
beforeEach(() => { Object.assign(g, { mode: 'ok', scope: `openid email ${DRIVE}`, refreshFails: null }); });
after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
  await pool.query("delete from audit_log where actor_id = any($1::uuid[])", [[A.id, B.id].filter(Boolean)]).catch(() => {});
  await pool.query('delete from clients where email = any($1)', [emails]);
  await pool.end();
});

test('AC1: without the Google secret nothing is offered and the job does nothing', async () => {
  const secret = process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_CLIENT_SECRET;
  try {
    assert.deepEqual(await call(A, '/status').then((r) => r.json()), { configured: false, connected: false });
    assert.equal((await call(A, '/connect', 'POST')).status, 503);
    const n = g.calls.length;
    await runner.tick();
    assert.equal(g.calls.length, n);
  } finally { process.env.GOOGLE_CLIENT_SECRET = secret; }
});

test('connect asks Google only for the files Wasi makes, and for lasting access', async () => {
  const url = new URL((await call(A, '/connect', 'POST').then((r) => r.json())).url);
  assert.equal(url.searchParams.get('scope'), `openid email ${DRIVE}`);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('redirect_uri'), `${BASE}/api/google-sheets/callback`);
});

test('AC3: a state from another account, changed, or made for another feature is refused', async () => {
  const n = g.calls.length;
  const good = signState(A.id, { p: 'gsheets' });
  for (const state of [signState(B.id, { p: 'gsheets' }), `${good}x`, signState(A.id), signState(A.id, { p: 'gsheets', e: 1 }).replace(/^./, 'z')]) {
    assert.equal((await call(A, '/finish', 'POST', { code: 'ok', state })).status, 400);
  }
  assert.equal(g.calls.length, n, 'Google is not asked');
  assert.equal(await conn(A), undefined);
});

test('Google refuses the code, or the person unticks the permission: nothing is saved', async () => {
  assert.equal((await connect(A, 'bad')).status, 502);
  g.scope = 'openid email';
  const res = await connect(A);
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /tick the box/);
  assert.equal(await conn(A), undefined);
});

test('AC2: a Manager can look but not change; an Agent sees nothing', async () => {
  const { requireRole } = require('../src/middleware/requireRole');
  const src = require('fs').readFileSync(require.resolve('../src/routes/googleSheets'), 'utf8');
  for (const route of ["post('/connect', manage", "post('/finish', manage", "patch('/', manage", "delete('/', manage", "get('/status', requireRole('Admin', 'Manager')"]) assert.ok(src.includes(route), route);
  assert.ok(src.includes("const manage = requireRole('Admin')"));
  let status;
  requireRole('Admin')({ actorType: 'team_member', actorRole: 'Manager' }, { status: (s) => { status = s; return { json() {} }; } }, () => { status = 'passed'; });
  assert.equal(status, 403);
});

test('AC4, AC6: one row for a new person; none for a second message, an old customer or an import', async () => {
  const old = await person(A, { name: 'Old customer', at: "now() - interval '3 days'" });
  const res = await connect(A);
  assert.equal(res.status, 200);
  A.sheet = (await conn(A)).spreadsheet_id;
  assert.equal(g.sheets.get(A.sheet).title.startsWith('Wasi - '), true);

  const p = await person(A, { name: '=1+1', body: '=IMPORTXML("http://x","//a")' });
  const ad = await person(A, { name: 'From ad', referral: { headline: 'Diwali offer' } });
  const hidden = await person(A, { name: 'Hidden', phone: `IN.${STAMP}` });
  await message(A, old.chat, 'Hello again');
  await pool.query('insert into contacts (client_id, name, phone) values ($1, $2, $3)', [A.id, 'Imported', `9188${STAMP}`.slice(0, 12)]);
  await runner.tick();
  await message(A, p.chat, 'second message');
  await runner.tick();

  const rows = cells(A.sheet, 1);
  assert.deepEqual(rows.map((r) => r.slice(1)), [
    ['=1+1', p.phone, '=IMPORTXML("http://x","//a")', 'Direct', p.chat],
    ['From ad', ad.phone, 'Hello', 'Ad: Diwali offer', ad.chat],
    ['Hidden', '', 'Hello', 'Direct', hidden.chat],
  ]);
  // Every value but the date is text, so a formula is never run.
  for (const row of g.sheets.get(A.sheet).tabs.get(1).slice(1)) row.slice(1).forEach((c) => assert.ok('stringValue' in c.userEnteredValue && !('formulaValue' in c.userEnteredValue)));
  // The date is India time as a spreadsheet date.
  const shown = new Date((rows[0][0] - 25569) * 86_400_000).toISOString().slice(0, 16);
  assert.equal(shown, new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16).slice(0, shown.length));
});

test('AC5: leads and form answers get one row each; old imported leads and a tab that is off get none', async () => {
  const lead = (id, created) => pool.query(
    `insert into leads (client_id, source, leadgen_id, page_id, form_name, field_data, name, email, phone, created_time)
     values ($1, 'fb_lead_ads', $2, 'pg', 'Site visit', $3, 'Lead', 'l@example.com', '919812345678', ${created}) returning id`,
    [A.id, `${id}-${STAMP}`, JSON.stringify([{ name: 'full_name', values: ['Lead'] }, { name: 'budget', values: ['20 lakh'] }])]);
  const now = (await lead('new', 'now()')).rows[0].id;
  await lead('past', "now() - interval '40 days'");
  const form = (await pool.query(`insert into whatsapp_flows (client_id, name, kind, config) values ($1, 'Enquiry form', 'custom', $2) returning id`,
    [A.id, JSON.stringify({ fields: [{ key: 'q1', label: 'City', type: 'text' }] })])).rows[0].id;
  const answer = () => pool.query('insert into whatsapp_flow_responses (client_id, flow_id, response) values ($1, $2, $3) returning id', [A.id, form, JSON.stringify({ q1: 'Salem', flow_token: 'secret' })]);
  const first = (await answer()).rows[0].id;
  await runner.tick(); await runner.tick();
  assert.deepEqual(cells(A.sheet, 2).map((r) => r.slice(1)), [['Lead', '919812345678', 'l@example.com', 'Site visit', '', 'budget: 20 lakh', now]]);
  assert.deepEqual(cells(A.sheet, 3).map((r) => r.slice(1)), [['Enquiry form', '', '', 'City: Salem', first]]);

  assert.equal((await call(A, '', 'PATCH', { forms: false }).then((r) => r.json())).tabs.forms, false);
  await answer();
  await runner.tick();
  assert.equal((await call(A, '', 'PATCH', { forms: true }).then((r) => r.json())).tabs.forms, true);
  await runner.tick();
  assert.equal(cells(A.sheet, 3).length, 1, 'what came while it was off is not added later');
  await answer();
  await runner.tick();
  assert.equal(cells(A.sheet, 3).length, 2);
  assert.equal((await call(A, '', 'PATCH', { refresh_token_encrypted: 'x' })).status, 400);
});

test('AC7: Google saves the rows but the answer is lost: still one row each', async () => {
  const before = cells(A.sheet, 1).length;
  const p = await person(A, { name: 'Lost answer' });
  g.mode = 'lost';
  await runner.tick();
  g.mode = 'ok';
  assert.equal((await conn(A)).failures, 1);
  assert.equal((await call(A, '/status').then((r) => r.json())).failing, true);
  await due(A); await runner.tick();
  assert.equal(cells(A.sheet, 1).length, before + 1, 'a fresh claim is left alone');
  await olderClaims(A); await due(A); await runner.tick();
  assert.equal(cells(A.sheet, 1).filter((r) => r.includes(p.chat)).length, 1);
  assert.equal((await pool.query("select count(*)::int n from google_sheet_rows where client_id = $1 and status = 'sending'", [A.id])).rows[0].n, 0);
  assert.equal((await conn(A)).failures, 0);
});

test('AC7: Google was down and did not save: the row is sent later, once', async () => {
  const p = await person(A, { name: 'Outage' });
  g.mode = '503';
  await runner.tick();
  g.mode = 'ok';
  await olderClaims(A); await due(A); await runner.tick(); await runner.tick();
  assert.equal(cells(A.sheet, 1).filter((r) => r.includes(p.chat)).length, 1);
});

test('AC8: at the limit Wasi waits longer each time, then 500 people all arrive once', async () => {
  const before = cells(A.sheet, 1).length;
  await pool.query(
    `with c as (insert into chats (client_id, name, phone, last_inbound_at) select $1, 'Bulk ' || i, '9177' || lpad(i::text, 8, '0'), now() from generate_series(1, 500) i returning id)
     insert into messages (client_id, chat_id, direction, body) select $1, id, 'in', 'Hi' from c`, [A.id]);
  g.mode = '429';
  await runner.tick();
  const n = g.calls.length;
  await runner.tick();
  assert.equal(g.calls.length, n, 'not due yet');
  await due(A); await runner.tick();
  const c = await conn(A);
  assert.equal(c.failures, 2);
  assert.ok(c.next_attempt_at - Date.now() > 90_000);
  g.mode = 'ok';
  await due(A);
  for (let i = 0; i < 4; i++) await runner.tick();
  const ids = cells(A.sheet, 1).slice(before).map((r) => r.at(-1));
  assert.equal(ids.length, 500);
  assert.equal(new Set(ids).size, 500);
});

test('AC10: each account writes only to its own sheet', async () => {
  assert.equal((await connect(B)).status, 200);
  B.sheet = (await conn(B)).spreadsheet_id;
  assert.notEqual(B.sheet, A.sheet);
  const p = await person(B, { name: 'Belongs to B' });
  const before = cells(A.sheet, 1).length;
  await runner.tick();
  assert.deepEqual(cells(B.sheet, 1).map((r) => r.at(-1)), [p.chat]);
  assert.equal(cells(A.sheet, 1).length, before);
});

test('AC9: access removed, tab deleted or sheet deleted: stops, and reconnecting catches up', async () => {
  runner.forget(A.id);
  g.refreshFails = 'invalid_grant';
  await due(A); await runner.tick();
  assert.equal((await call(A, '/status').then((r) => r.json())).status, 'needs_reconnect');
  g.refreshFails = null;
  const missed = await person(A, { name: 'Missed' });
  const n = g.calls.length;
  await runner.tick();
  assert.equal(g.calls.filter((c, i) => i >= n && c.includes(A.sheet)).length, 0, 'stopped');
  const size = cells(A.sheet, 1).length;
  await connect(A); await runner.tick();
  assert.equal((await conn(A)).spreadsheet_id, A.sheet, 'the same sheet goes on');
  assert.deepEqual(cells(A.sheet, 1).slice(size).map((r) => r.at(-1)), [missed.chat]);

  g.sheets.get(A.sheet).tabs.delete(1);
  const p2 = await person(A, { name: 'After tab deleted' });
  await runner.tick();
  assert.equal((await conn(A)).status, 'needs_reconnect');
  await connect(A); await runner.tick();
  const fresh = (await conn(A)).spreadsheet_id;
  assert.notEqual(fresh, A.sheet);
  assert.deepEqual(cells(fresh, 1).map((r) => r.at(-1)), [p2.chat], 'only what was not sent before');

  g.sheets.delete(fresh);
  await person(A, { name: 'After sheet deleted' });
  await runner.tick();
  assert.equal((await conn(A)).status, 'needs_reconnect');
});

test('a suspended account is paused and continues when it is paid', async () => {
  const p = await person(B, { name: 'While suspended' });
  await pool.query("update clients set status = 'suspended' where id = $1", [B.id]);
  await runner.tick();
  assert.equal(cells(B.sheet, 1).length, 1);
  await pool.query("update clients set status = 'active' where id = $1", [B.id]);
  await runner.tick();
  assert.equal(cells(B.sheet, 1).at(-1).at(-1), p.chat);
});

test('AC11: the token is encrypted, never returned, unreadable to the tenant role, and gone after disconnect', async () => {
  assert.ok(!(await conn(B)).refresh_token_encrypted.includes('SECRET'));
  const text = await call(B, '/status').then((r) => r.text());
  assert.ok(!/SECRET|refresh|token/i.test(text), text);
  const c = await pool.connect();
  try {
    for (const sql of ['select refresh_token_encrypted from google_sheets_connections', 'select * from google_sheet_rows', "update google_sheets_connections set status = 'active'"]) {
      await c.query('begin'); await c.query('set local role wasi_app');
      await assert.rejects(c.query(sql), /permission denied/, sql);
      await c.query('rollback');
    }
  } finally { c.release(); }
  const n = g.revoked.length;
  assert.equal((await call(B, '', 'DELETE').then((r) => r.json())).connected, false);
  assert.equal(await conn(B), undefined);
  assert.match(g.revoked[n], /^rt-SECRET-/);
  assert.equal((await call(B, '', 'PATCH', { leads: true })).status, 404);
  const { rows } = await pool.query("select action from audit_log where actor_id = $1 order by created_at", [B.id]);
  assert.deepEqual(rows.map((r) => r.action).filter((a) => a.startsWith('google_sheets')), ['google_sheets_connected', 'google_sheets_disconnected']);
});

test('AC12: WhatsApp message handling does not touch Google Sheets at all', () => {
  const src = require('fs').readFileSync(require.resolve('../src/routes/metaWebhook'), 'utf8');
  assert.ok(!/googleSheets/i.test(src));
});

test('page: connect through Google, switch a tab, see "Stopped" on Integrations and Home, disconnect', async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://accounts.google.com/o/oauth2/**', (route) => {
    const u = new URL(route.request().url());
    return route.fulfill({ status: 302, headers: { location: `${u.searchParams.get('redirect_uri')}?code=ok&state=${encodeURIComponent(u.searchParams.get('state'))}` } });
  });
  await page.goto(`${BASE}/app#integrations`);
  await page.fill('#login-email', B.email);
  await page.fill('#login-password', PASSWORD);
  await page.press('#login-password', 'Enter');
  const card = page.locator('.integration-card', { hasText: 'Google Sheets' });
  await card.waitFor({ timeout: 20000 });
  assert.match(await card.innerText(), /Not set up/);
  await card.locator('button').click();
  await page.locator('#modal-google-sheets.open [data-gs="connect"]').click();
  await page.locator('#modal-google-sheets.open [data-gs="disconnect"]').waitFor({ timeout: 20000 });
  assert.ok(!page.url().includes('code='), page.url());
  assert.match(await page.locator('#google-sheets-body').innerText(), /owner@example\.com/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/gsheets.png` });

  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const bad = await page.evaluate(() => window.axe.run('#modal-google-sheets', { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] }).then((r) => r.violations.map((v) => `${v.id}: ${v.nodes[0].html}`)));
  assert.deepEqual(bad, []);

  await page.locator('[data-gs-tab="leads"]').evaluate((el) => el.click());
  await page.waitForFunction(() => { const e = document.querySelector('[data-gs-tab="leads"]'); return e && !e.disabled && !e.checked; });
  assert.equal((await conn(B)).leads_since, null);

  await pool.query("update google_sheets_connections set status = 'needs_reconnect' where client_id = $1", [B.id]);
  await page.goto(`${BASE}/app#home`); await page.reload();
  await page.locator('#home-attention', { hasText: 'not reaching your Google sheet' }).waitFor({ timeout: 20000 });
  await page.locator('#home-attention button').last().click();
  await card.waitFor();
  assert.match(await card.innerText(), /Stopped/);
  await card.locator('button').click();
  assert.match(await page.locator('#google-sheets-body').innerText(), /Connect again/);
  if (process.env.SHOTS) { await page.setViewportSize({ width: 375, height: 800 }); await page.waitForTimeout(400); await page.screenshot({ path: `${process.env.SHOTS}/gsheets-phone.png` }); await page.setViewportSize({ width: 1280, height: 800 }); }
  await page.locator('[data-gs="disconnect"]').click();
  await page.locator('#modal-confirm.open #modal-confirm-action-btn').click();
  await page.waitForFunction(() => !document.getElementById('modal-google-sheets').classList.contains('open'));
  assert.equal(await conn(B), undefined);
  assert.deepEqual(errors, []);
  await page.close();
});
