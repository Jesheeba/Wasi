// Sales leads, step 1 (build-docs/features/sales-leads.md, acceptance criteria
// 1, 2, 10, 11 and the edge cases that apply to this step). Local database only.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const repo = require('../src/repositories/salesLeadsRepo');
const { ADMIN_EMAIL, ADMIN_PASSWORD } = require('./helpers/adminCredentials');

const RUN = Date.now();
const mail = (tag) => `test-leads-${tag}-${RUN}@wasi.local`;
const numbers = { n: 0 };
const mobile = () => `9${String(RUN).slice(-6)}${String(numbers.n++).padStart(3, '0')}`;
let server, base, admin, support, billing;

async function api(path, { method = 'GET', body, token = admin } = {}) {
  const res = await fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
const L = '/api/admin/sales-leads';
const login = async (email, password) => (await api('/api/admin/auth/login', { method: 'POST', token: null, body: { email, password } })).body.token;
const add = (over = {}) => api(L, { method: 'POST', body: { name: 'Test Lead', phone: mobile(), source: 'phone', stage: 'new', ...over } });
async function account(tag, { status = 'pending_setup', age = '2 hours', partner = null } = {}) {
  const { rows: [c] } = await pool.query(
    `insert into clients (name, email, status, tenant_slug, created_at, signup_partner_app_id)
     values ($1, $2, $3, $4, now() - $5::interval, $6) returning id`,
    [`__test_suite__leads_${tag}`, mail(tag), status, `test-leads-${tag}-${RUN}`, age, partner]
  );
  return c.id;
}
const cardFor = async (clientId) => (await pool.query('select * from sales_leads where client_id = $1', [clientId])).rows;
const types = (events) => events.map((e) => e.type).reverse();

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = await login(ADMIN_EMAIL, ADMIN_PASSWORD);
  assert.ok(admin, 'admin login');
  for (const role of ['support', 'billing']) {
    await api('/api/admin/admin-users', { method: 'POST', body: { name: `Leads ${role}`, email: mail(role), password: 'test-suite-password-1', role } });
  }
  support = await login(mail('support'), 'test-suite-password-1');
  billing = await login(mail('billing'), 'test-suite-password-1');
});

after(async () => {
  await pool.query("delete from sales_leads where email like $1 or name like 'Test Lead%'", [`test-leads-%-${RUN}@wasi.local`]);
  await pool.query('delete from clients where email like $1', [`test-leads-%-${RUN}@wasi.local`]);
  await pool.query('delete from admin_users where email like $1', [`test-leads-%-${RUN}@wasi.local`]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: a lead added by hand is saved in the chosen stage, with 91 added to the number', async () => {
  const phone = mobile();
  const r = await add({ phone: `${phone.slice(0, 5)} ${phone.slice(5)}`, email: mail('hand'), city: 'Salem', note: 'Asked about price', whatsapp_consent: true, follow_up_on: '2027-01-05' });
  assert.equal(r.status, 201);
  assert.equal(r.body.phone, `91${phone}`);
  assert.equal(r.body.stage, 'new');
  assert.equal(r.body.follow_up_on, '2027-01-05');
  assert.ok(r.body.whatsapp_consent_at);
  const { body } = await api(`${L}/${r.body.id}`);
  assert.deepEqual(types(body.events), ['created', 'note']);
  assert.ok(body.events[0].admin_name, 'says who added it');
});

test('AC1: the same number or email again is refused and points to the existing card', async () => {
  const phone = mobile();
  const first = await add({ phone, email: mail('dup') });
  const samePhone = await add({ phone: `+91 ${phone}` });
  assert.equal(samePhone.status, 409);
  assert.equal(samePhone.body.leadId, first.body.id);
  const sameEmail = await add({ email: mail('dup').toUpperCase() });
  assert.equal(sameEmail.status, 409);
  assert.equal(sameEmail.body.leadId, first.body.id);
});

test('edge: two adds of one number at the same moment give one card', async () => {
  const phone = mobile();
  const results = await Promise.all([add({ phone }), add({ phone }), add({ phone })]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
});

test('edge: bad input is refused with a reason', async () => {
  for (const [over, why] of [
    [{ name: ' ' }, 'no name'], [{ phone: '12345' }, 'short phone'], [{ phone: '', email: '' }, 'no contact'],
    [{ email: 'nope' }, 'bad email'], [{ stage: 'won' }, 'won not offered'], [{ stage: 'didnt_book' }, 'system stage'],
    [{ source: 'signup' }, 'system source'], [{ follow_up_on: '2027-02-31' }, 'no such day'], [{ client_id: 'x' }, 'unknown field'],
  ]) assert.equal((await add(over)).status, 400, why);
  assert.equal((await api(`${L}/not-a-uuid`)).status, 404);
  assert.equal((await api(`${L}/00000000-0000-4000-8000-000000000000`)).status, 404);
});

test('AC2: moves, edits and notes are on the timeline with who did them', async () => {
  const { body: lead } = await add();
  assert.equal((await api(`${L}/${lead.id}/stage`, { method: 'POST', body: { stage: 'demo_done' }, token: support })).body.stage, 'demo_done');
  await api(`${L}/${lead.id}/stage`, { method: 'POST', body: { stage: 'demo_done' } }); // no change, no event
  const lost = await api(`${L}/${lead.id}/stage`, { method: 'POST', body: { stage: 'lost', lost_reason: 'Too costly' } });
  assert.equal(lost.body.lost_reason, 'Too costly');
  const back = await api(`${L}/${lead.id}/stage`, { method: 'POST', body: { stage: 'nurturing' } });
  assert.equal(back.body.lost_reason, null);
  await api(`${L}/${lead.id}`, { method: 'PATCH', body: { city: 'Erode', follow_up_on: '2027-03-01' } });
  await api(`${L}/${lead.id}`, { method: 'PATCH', body: { city: 'Erode' } }); // same value, no event
  await api(`${L}/${lead.id}/notes`, { method: 'POST', body: { text: 'Call after Pongal' } });
  const { body } = await api(`${L}/${lead.id}`);
  assert.deepEqual(types(body.events), ['created', 'stage', 'stage', 'stage', 'edited', 'note']);
  const [note, edited, , toLost, toDemo] = body.events;
  assert.equal(note.detail.text, 'Call after Pongal');
  assert.deepEqual(edited.detail.fields.sort(), ['city', 'follow_up_on']);
  assert.deepEqual(toLost.detail, { from: 'demo_done', to: 'lost', reason: 'Too costly' });
  assert.equal(toDemo.admin_name, 'Leads support');
  assert.equal((await api(`${L}/${lead.id}/stage`, { method: 'POST', body: { stage: 'signed_up' } })).status, 400);
});

test('edge: an edit cannot take another lead\'s number or remove the last way to reach them', async () => {
  const { body: a } = await add();
  const { body: b } = await add();
  const taken = await api(`${L}/${b.id}`, { method: 'PATCH', body: { phone: a.phone } });
  assert.equal(taken.status, 409);
  assert.equal(taken.body.leadId, a.id);
  assert.equal((await api(`${L}/${b.id}`, { method: 'PATCH', body: { phone: '' } })).status, 400);
  // Saving the form unchanged sends "+91..." back and must not be a change.
  const same = await api(`${L}/${b.id}`, { method: 'PATCH', body: { phone: `+${b.phone}`, name: b.name } });
  assert.equal(same.status, 200);
  assert.deepEqual(types((await api(`${L}/${b.id}`)).body.events), ['created']);
});

test('AC1: an account unpaid for an hour becomes one card; newer, paid and partner accounts do not', async () => {
  const old = await account('old');
  const fresh = await account('fresh', { age: '10 minutes' });
  const paid = await account('paid', { status: 'active' });
  const zeedra = await account('zeedra', { partner: 'zeedra' });
  const zeedraPlan = await account('zeedraplan');
  await pool.query("insert into subscriptions (client_id, plan, status) values ($1, 'Zeedra', 'pending')", [zeedraPlan]);
  await Promise.all([api(L), api(L), api(L)]);
  const cards = await cardFor(old);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].stage, 'signed_up');
  assert.equal(cards[0].email, mail('old'));
  assert.equal(cards[0].whatsapp_consent_at, null);
  assert.deepEqual(await repo.listEvents(cards[0].id).then(types), ['created']);
  for (const id of [fresh, paid, zeedra, zeedraPlan]) assert.equal((await cardFor(id)).length, 0);
});

test('AC1: a lead who signs up keeps their card, and one being worked on is not moved', async () => {
  const { body: worked } = await add({ email: mail('worked'), stage: 'demo_done' });
  const { body: gone } = await add({ email: mail('gone') });
  await api(`${L}/${gone.id}/stage`, { method: 'POST', body: { stage: 'lost' } });
  const [w, g] = [await account('worked'), await account('gone')];
  await api(L);
  const [wc] = await cardFor(w);
  const [gc] = await cardFor(g);
  assert.equal(wc.id, worked.id);
  assert.equal(wc.stage, 'demo_done');
  assert.equal(gc.id, gone.id);
  assert.equal(gc.stage, 'signed_up');
});

test('AC10: paying moves the card to Won once; a later move by the team stays', async () => {
  const id = await account('payer');
  await api(L);
  await pool.query("update clients set status = 'active' where id = $1", [id]);
  await api(L);
  let [card] = await cardFor(id);
  assert.equal(card.stage, 'won');
  await api(`${L}/${card.id}/stage`, { method: 'POST', body: { stage: 'lost' } });
  await api(L);
  [card] = await cardFor(id);
  assert.equal(card.stage, 'lost');
  // Added by hand, then signed up and paid within the hour.
  const { body: quick } = await add({ email: mail('quick') });
  await account('quick', { status: 'active', age: '5 minutes' });
  await api(L);
  assert.equal((await api(`${L}/${quick.id}`)).body.stage, 'won');
});

test('AC11: billing admins and clients have no access; only full-access admins delete', async () => {
  const { body: lead } = await add();
  assert.equal((await api(L, { token: billing })).status, 403);
  assert.equal((await api(L, { token: null })).status, 401);
  assert.equal((await api(L, { token: support })).status, 200);
  assert.equal((await api(`${L}/${lead.id}`, { method: 'DELETE', token: support })).status, 403);
  assert.equal((await api(`${L}/${lead.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await api(`${L}/${lead.id}`)).status, 404);
  const { rows } = await pool.query("select action from audit_log where target = $1 order by created_at", [lead.id]);
  assert.deepEqual(rows.map((r) => r.action), ['sales_lead_added', 'sales_lead_deleted']);
});

test('edge: a card with a Wasi account is not deleted; deleting the account keeps the card', async () => {
  const id = await account('keeps');
  await api(L);
  const [card] = await cardFor(id);
  assert.equal((await api(`${L}/${card.id}`, { method: 'DELETE' })).status, 409);
  await pool.query('delete from clients where id = $1', [id]);
  assert.equal((await api(`${L}/${card.id}`)).body.client_id, null);
});

test('edge: signing up on a partner page marks the account; an unknown partner is ignored', async () => {
  for (const [tag, partner, expected] of [['viaz', 'zeedra', 'zeedra'], ['viax', 'nobody', null], ['direct', undefined, null]]) {
    const r = await api('/api/auth/register', { method: 'POST', token: null, body: { businessName: `__test_suite__leads_${tag}`, email: mail(tag), password: 'test-suite-password-1', partner } });
    assert.equal(r.status, 201);
    const { rows: [c] } = await pool.query('select signup_partner_app_id from clients where id = $1', [r.body.client.id]);
    assert.equal(c.signup_partner_app_id, expected, tag);
  }
});

test('the client role cannot read sales leads', async () => {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await db.query('set local role wasi_app');
    await assert.rejects(db.query('select 1 from sales_leads'), /permission denied/);
  } finally {
    await db.query('rollback');
    db.release();
  }
});
