// Delete contacts (build-docs/features/contacts-delete.md): API, chat re-link
// and the Contacts page buttons. LOCAL Postgres only; uses :4000 like every UI
// suite. No Meta call is reachable (no WABA, nothing is sent).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const chatsRepo = require('../src/repositories/chatsRepo');
const authTokensRepo = require('../src/repositories/authTokensRepo');

const BASE = `http://localhost:${PORT}`;
const PASSWORD = 'test-suite-password-12345';
const stamp = Date.now();
let server, browser, owner, otherToken, agentToken, agentMemberId;
let n = 0;
const phone = () => `9175${String(stamp).slice(-7)}${String(++n).padStart(2, '0')}`;

async function api(token, method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}
async function register(label) {
  const r = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `__test_suite__cdel_${label}`, email: `test-suite-cdel-${label}-${stamp}@wasi.local`, password: PASSWORD }),
  }).then((x) => x.json());
  return { token: r.token, id: r.client.id };
}
const newContact = async (name) => (await api(owner.token, 'POST', '/api/contacts', { name, phone: phone() })).data;
const exists = async (id) => (await pool.query('select 1 from contacts where id = $1', [id])).rowCount === 1;
const optOut = (id) => api(owner.token, 'POST', `/api/contacts/${id}/consent`, { event: 'opted_out', source: 'client_marked' });
const auditCount = async () => (await pool.query(
  "select count(*)::int as n from audit_log where actor_id = $1 and action = 'contacts_deleted'", [owner.id])).rows[0].n;

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  owner = await register('a');
  otherToken = (await register('b')).token;
  const member = (await api(owner.token, 'POST', '/api/team-members', {
    name: '__test_suite__cdel_agent', email: `test-suite-cdel-agent-${stamp}@wasi.local`, role: 'Agent',
  })).data;
  agentMemberId = member.id;
  const invite = await authTokensRepo.create('team_member', member.id, 'team_invite', 60);
  agentToken = (await fetch(`${BASE}/api/auth/team/accept-invite`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, password: PASSWORD }),
  }).then((r) => r.json())).token;
  browser = await chromium.launch();
});

after(async () => {
  if (browser) await browser.close();
  await pool.query('delete from auth_tokens where subject_id = $1', [agentMemberId]).catch(() => {});
  await pool.query("delete from audit_log where actor_id = $1 or target like $2", [owner.id, `${owner.id}%`]).catch(() => {});
  await pool.query("delete from clients where name like '__test_suite__cdel_%'");
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 single delete removes the contact and its tags/fields/list memberships, keeps the chat', async () => {
  const c = await newContact('Single');
  const tag = (await api(owner.token, 'POST', '/api/tags', { name: 'Course' })).data;
  await api(owner.token, 'POST', '/api/contacts/bulk-tags', { contactIds: [c.id], tagId: tag.id, action: 'add' });
  const attr = (await api(owner.token, 'POST', '/api/contact-attributes', { name: 'course_name', type: 'text' })).data;
  await api(owner.token, 'PUT', `/api/contacts/${c.id}/attributes/${attr.id}`, { value: 'Python' });
  const chat = await chatsRepo.findOrCreateByContact(pool, owner.id, c);
  const before = await auditCount();

  const res = await api(owner.token, 'DELETE', `/api/contacts/${c.id}`);
  assert.equal(res.status, 204);
  assert.equal(await exists(c.id), false);
  assert.equal((await pool.query('select 1 from contact_tags where contact_id = $1', [c.id])).rowCount, 0);
  assert.equal((await pool.query('select 1 from contact_attribute_values where contact_id = $1', [c.id])).rowCount, 0);
  const kept = (await pool.query('select contact_id from chats where id = $1', [chat.id])).rows[0];
  assert.ok(kept, 'chat is kept');
  assert.equal(kept.contact_id, null);
  assert.equal(await auditCount(), before + 1, 'AC7 one audit row');
  assert.equal((await api(owner.token, 'DELETE', `/api/contacts/${c.id}`)).status, 404, 'already gone');
});

test('AC2 + AC3 bulk delete removes every selected contact, keeps opted-out ones, dedupes', async () => {
  const a = await newContact('Bulk A');
  const b = await newContact('Bulk B');
  const out = await newContact('Bulk Out');
  assert.equal((await optOut(out.id)).status, 201);
  const before = await auditCount();

  const res = await api(owner.token, 'POST', '/api/contacts/bulk-delete', { contactIds: [a.id, b.id, b.id, out.id] });
  assert.equal(res.status, 200);
  assert.deepEqual(res.data, { selected: 3, deleted: 2, skippedOptedOut: 1 });
  assert.equal(await exists(a.id), false);
  assert.equal(await exists(b.id), false);
  assert.equal(await exists(out.id), true);
  assert.equal(await auditCount(), before + 1, 'AC7 one audit row for the whole request');
});

test('AC3 single delete of an opted-out contact is refused and its consent history stays', async () => {
  const c = await newContact('Opted out');
  await optOut(c.id);
  const res = await api(owner.token, 'DELETE', `/api/contacts/${c.id}`);
  assert.equal(res.status, 409);
  assert.match(res.data.error, /opted out/);
  assert.equal(await exists(c.id), true);
  assert.equal((await pool.query('select 1 from consent_events where contact_id = $1', [c.id])).rowCount, 1);
});

test('AC4 an Agent gets 403 on both routes', async () => {
  const c = await newContact('Agent target');
  assert.equal((await api(agentToken, 'DELETE', `/api/contacts/${c.id}`)).status, 403);
  assert.equal((await api(agentToken, 'POST', '/api/contacts/bulk-delete', { contactIds: [c.id] })).status, 403);
  assert.equal(await exists(c.id), true);
});

test('AC5 another client cannot delete these contacts; bad input is 400', async () => {
  const c = await newContact('Other client target');
  assert.equal((await api(otherToken, 'DELETE', `/api/contacts/${c.id}`)).status, 404);
  const bulk = await api(otherToken, 'POST', '/api/contacts/bulk-delete', { contactIds: [c.id] });
  assert.deepEqual(bulk.data, { selected: 1, deleted: 0, skippedOptedOut: 0 });
  assert.equal(await exists(c.id), true);
  assert.equal((await api(owner.token, 'POST', '/api/contacts/bulk-delete', { contactIds: [] })).status, 400);
  assert.equal((await api(owner.token, 'POST', '/api/contacts/bulk-delete', { contactIds: ['nope'] })).status, 400);
});

test('AC6 a deleted contact who writes again gets their old chat back, not a second one', async () => {
  const c = await newContact('Returning');
  const chat = await chatsRepo.findOrCreateByContact(pool, owner.id, c);
  await api(owner.token, 'DELETE', `/api/contacts/${c.id}`);
  const again = (await pool.query(
    'insert into contacts (client_id, name, phone) values ($1, $2, $3) returning *', [owner.id, 'Returning', c.phone])).rows[0];
  const relinked = await chatsRepo.findOrCreateByContact(pool, owner.id, again);
  assert.equal(relinked.id, chat.id);
  assert.equal(relinked.contact_id, again.id);
  assert.equal((await pool.query('select count(*)::int as n from chats where client_id = $1 and phone = $2', [owner.id, c.phone])).rows[0].n, 1);
});

async function openContacts(token, actorType) {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${BASE}/app`);
  await page.evaluate(([t, a]) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', a); }, [token, actorType]);
  await page.goto(`${BASE}/app#contacts`);
  await page.reload();
  await page.waitForSelector('#contacts-select-all');
  return page;
}

test('UI AC1 + AC2 + AC3: panel Delete contact and bulk Delete, with confirm, opted-out kept', async () => {
  await pool.query('delete from contacts where client_id = $1', [owner.id]);
  const one = await newContact('Panel Delete');
  const two = await newContact('Bulk Two');
  const out = await newContact('Bulk Opted Out');
  await optOut(out.id);
  const page = await openContacts(owner.token, 'owner');

  await page.click(`tr[data-contact-id="${one.id}"]`);
  await page.waitForSelector('#modal-contact-detail.open');
  await page.waitForSelector('#contact-detail-delete-btn', { state: 'visible' });
  await page.click('#contact-detail-delete-btn');
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.textContent('#modal-confirm-body'), /Panel Delete/);
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector(`tr[data-contact-id="${one.id}"]`, { state: 'detached' });
  assert.equal(await page.evaluate(() => document.getElementById('modal-contact-detail').classList.contains('open')), false);
  assert.equal(await exists(one.id), false);

  await page.check('#contacts-select-all');
  await page.waitForSelector('#contacts-bulk-delete-btn:not([hidden])');
  await page.click('#contacts-bulk-delete-btn');
  await page.waitForSelector('#modal-confirm.open');
  assert.match(await page.textContent('#modal-confirm-title'), /Delete 2 contacts/);
  await page.click('#modal-confirm-action-btn');
  await page.waitForSelector('.toast:has-text("1 opted-out kept")');
  assert.equal(await exists(two.id), false);
  assert.equal(await exists(out.id), true);
  assert.equal(await page.isHidden('#contacts-bulk-bar'), true, 'selection cleared');
  await page.close();
});

test('UI AC4: an Agent sees neither delete button', async () => {
  const c = await newContact('Agent View');
  const page = await openContacts(agentToken, 'team_member');
  await page.waitForSelector(`tr[data-contact-id="${c.id}"]`);
  await page.check(`.contacts-row-checkbox[data-contact-id="${c.id}"]`);
  await page.waitForSelector('#contacts-bulk-bar:not([hidden])');
  assert.equal(await page.isHidden('#contacts-bulk-delete-btn'), true);
  await page.click(`tr[data-contact-id="${c.id}"] td:nth-child(2)`);
  await page.waitForSelector('#modal-contact-detail.open');
  assert.equal(await page.isHidden('#contact-detail-danger'), true);
  await page.close();
});
