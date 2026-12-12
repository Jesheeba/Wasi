// lead-ads (build-docs/features/lead-ads.md). Real embedded Postgres (never
// the shared DB); Meta faked by stubbing fetch for graph.facebook.com only.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SOCIAL_SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const realFetch = global.fetch;
let pgServer; let server; let base; let pool;
let clientA; let tokenA; let clientB; let tokenB; let agentToken; let apiKeyA; let apiKeyB;
let leadAds; let decrypt; let signState;

// --- fake Meta -------------------------------------------------------------
const graphCalls = [];
let failLeadFetch = false;
const LEADS = {
  L1: { field_data: [{ name: 'full_name', values: ['Asha Kumar'] }, { name: 'phone_number', values: ['+91 98765-43210'] }, { name: 'email', values: ['asha@example.com'] }, { name: 'budget', values: ['5 lakh'] }], created_time: '2026-12-10T10:00:00+0000', ad_id: 'AD1', ad_name: 'Winter bricks', campaign_id: 'C1', campaign_name: 'Winter', form_id: 'FORM1', platform: 'fb' },
  L2: { field_data: [{ name: 'first_name', values: ['Ravi'] }, { name: 'last_name', values: ['S'] }], created_time: '2026-12-10T11:00:00+0000', form_id: 'FORM1', platform: 'ig' },
  L3: { field_data: [{ name: 'full_name', values: ['=HYPERLINK("http://x")'] }, { name: 'phone_number', values: ['919800000003'] }], created_time: '2026-12-10T12:00:00+0000', form_id: 'FORM1', platform: 'fb' },
};
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  graphCalls.push({ method: opts.method || 'GET', path: p, search: url.search });
  if (p === '/oauth/access_token') return json(200, { access_token: url.searchParams.get('grant_type') ? 'long-user-token' : 'short-user-token' });
  if (p === '/me') return json(200, { id: 'FBUSER1' });
  if (p === '/me/accounts') return json(200, { data: [{ id: 'PAGE1', name: 'RD Bricks', access_token: 'page-token-1' }] });
  if (p === '/PAGE1/subscribed_apps') return json(200, { success: true });
  if (p === '/FORM1') return json(200, { name: 'Brick enquiry' });
  if (p === '/PAGE1/leadgen_forms') {
    return url.searchParams.get('after')
      ? json(200, { data: [] })
      : json(200, { data: [{ id: 'FORM1', name: 'Brick enquiry' }], paging: { next: 'https://graph.facebook.com/v21.0/PAGE1/leadgen_forms?after=x&access_token=t' } });
  }
  if (p === '/FORM1/leads') return json(200, { data: Object.entries(LEADS).map(([id, l]) => ({ id, ...l })) });
  const leadId = p.slice(1);
  if (LEADS[leadId]) return failLeadFetch ? json(500, { error: { message: 'Meta is down' } }) : json(200, LEADS[leadId]);
  return json(404, { error: { message: `unknown ${p}` } });
}

const sign = (raw) => `sha256=${crypto.createHmac('sha256', SOCIAL_SECRET).update(raw).digest('hex')}`;
async function postLeadgen(leadgenId, pageId = 'PAGE1') {
  const raw = JSON.stringify({ object: 'page', entry: [{ id: pageId, changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, page_id: pageId, form_id: 'FORM1' } }] }] });
  return realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
}
const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
const callback = (state) => realFetch(`${base}/api/lead-ads/callback?code=abc&state=${encodeURIComponent(state)}`, { redirect: 'manual' });
const countLeads = async (leadgenId) => Number((await pool.query('select count(*) from leads where leadgen_id = $1', [leadgenId])).rows[0].count);

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SOCIAL_SECRET, SOCIAL_META_VERIFY_TOKEN: 'v',
    APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('graph.facebook.com')) return fakeGraph(u, opts);
    if (u.startsWith('https://hooks.test')) return { ok: true, status: 200, text: async () => 'ok', json: async () => ({}) };
    return realFetch(url, opts);
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  leadAds = require('../src/services/leadAdsService');
  ({ decrypt } = require('../src/utils/encryption'));
  ({ signState } = require('../src/routes/ads'));
  const { signTeamMemberToken } = require('../src/utils/auth');
  const apiKeysRepo = require('../src/repositories/apiKeysRepo');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Lead test ${n}`, email: `lead-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); clientB = b.client.id; tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, clientB]]);
  await pool.query(
    `insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted)
     values ($1, 'test_lead_waba', 'test_lead_phone', 'connected', 'x')`, [clientA]
  );
  await pool.query(
    "insert into client_webhooks (client_id, callback_url, secret, events) values ($1, 'https://hooks.test/lead', 's', $2)",
    [clientA, ['lead.received']]
  );
  const agent = (await pool.query(
    "insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *",
    [clientA, `agent-${STAMP}@wasi.local`]
  )).rows[0];
  agentToken = signTeamMemberToken(agent);
  apiKeyA = (await apiKeysRepo.create(pool, clientA, 'crm')).rawKey;
  apiKeyB = (await apiKeysRepo.create(pool, clientB, 'crm')).rawKey;
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('mapLead: full_name / first+last, phone normalised, unusable phone dropped', () => {
  assert.deepEqual(leadAds.mapLead(LEADS.L1.field_data), { name: 'Asha Kumar', email: 'asha@example.com', phone: '919876543210' });
  assert.equal(leadAds.mapLead(LEADS.L2.field_data).name, 'Ravi S');
  assert.equal(leadAds.mapLead([{ name: 'phone_number', values: ['12345'] }]).phone, null);
});

test('AC7: an Agent cannot connect Pages (403); the owner gets a Facebook Login URL on the social app', async () => {
  assert.equal((await api('/api/lead-ads/connect', agentToken, { method: 'POST' })).status, 403);
  const res = await api('/api/lead-ads/connect', tokenA, { method: 'POST' });
  assert.equal(res.status, 200);
  const url = new URL((await res.json()).url);
  assert.equal(url.searchParams.get('client_id'), '1671800907458020');
  assert.match(url.searchParams.get('scope'), /leads_retrieval/);
  assert.match(url.searchParams.get('scope'), /pages_manage_ads/);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://wasi.test/api/lead-ads/callback');
});

test('connect callback: Page stored with an encrypted token, subscribed to leadgen; token never returned', async () => {
  const res = await callback(signState(clientA));
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /leadads=connected&n=1#ctwa$/);
  const row = (await pool.query("select * from meta_lead_pages where page_id = 'PAGE1'")).rows[0];
  assert.equal(row.client_id, clientA);
  assert.notEqual(row.access_token_encrypted, 'page-token-1');
  assert.equal(decrypt(row.access_token_encrypted), 'page-token-1');
  assert.equal(row.subscribed, true);
  assert.equal(row.fb_user_id, 'FBUSER1');
  assert.ok(graphCalls.some((c) => c.method === 'POST' && c.path === '/PAGE1/subscribed_apps' && c.search.includes('leadgen')));
  const status = await (await api('/api/lead-ads/status', tokenA)).text();
  assert.ok(!status.includes('page-token-1') && !status.includes('access_token'));
});

test('edge: another client cannot take a connected Page; bad state -> expired', async () => {
  const res = await callback(signState(clientB));
  assert.match(res.headers.get('location'), /leadads=taken/);
  assert.equal((await pool.query("select client_id from meta_lead_pages where page_id = 'PAGE1'")).rows[0].client_id, clientA);
  assert.match((await callback('forged.state')).headers.get('location'), /leadads=expired/);
});

test('AC1+AC3: signed leadgen -> one mapped lead, contact tagged "Lead Ads", opt-in untouched, lead.received queued; replay adds nothing', async () => {
  assert.equal((await postLeadgen('L1')).status, 200);
  const lead = (await pool.query("select * from leads where leadgen_id = 'L1'")).rows[0];
  assert.equal(lead.client_id, clientA);
  assert.equal(lead.source, 'fb_lead_ads');
  assert.equal(lead.name, 'Asha Kumar');
  assert.equal(lead.phone, '919876543210');
  assert.equal(lead.form_name, 'Brick enquiry');
  assert.equal(lead.ad_name, 'Winter bricks');
  const contact = (await pool.query('select * from contacts where id = $1', [lead.contact_id])).rows[0];
  assert.equal(contact.phone, '919876543210');
  assert.equal(contact.opt_in_status, 'unknown');
  const tags = (await pool.query('select t.name from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1', [contact.id])).rows;
  assert.deepEqual(tags.map((t) => t.name), ['Lead Ads']);
  const deliveries = (await pool.query("select payload from webhook_deliveries where client_id = $1 and event = 'lead.received'", [clientA])).rows;
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].payload.lead.leadgen_id, 'L1');
  assert.equal(deliveries[0].payload.lead.answers.budget, '5 lakh');

  assert.equal((await postLeadgen('L1')).status, 200);
  assert.equal(await countLeads('L1'), 1);
});

test('AC2: a Graph failure answers 500 and stores nothing; Meta\'s retry then succeeds', async () => {
  failLeadFetch = true;
  try { assert.equal((await postLeadgen('L2')).status, 500); } finally { failLeadFetch = false; }
  assert.equal(await countLeads('L2'), 0);
  assert.equal((await postLeadgen('L2')).status, 200);
  const lead = (await pool.query("select * from leads where leadgen_id = 'L2'")).rows[0];
  assert.equal(lead.source, 'ig_lead_ads');
  assert.equal(lead.contact_id, null); // no phone -> no contact
});

test('edge: a disabled Page stores nothing; an unknown Page stores nothing', async () => {
  await pool.query("update meta_lead_pages set is_enabled = false where page_id = 'PAGE1'");
  try { assert.equal((await postLeadgen('L3')).status, 200); } finally {
    await pool.query("update meta_lead_pages set is_enabled = true where page_id = 'PAGE1'");
  }
  assert.equal(await countLeads('L3'), 0);
  assert.equal((await postLeadgen('L3', 'PAGE_UNKNOWN')).status, 200);
  assert.equal(await countLeads('L3'), 0);
});

test('AC4: import adds only missing leads (follows paging); a second run adds none', async () => {
  const first = await (await api('/api/lead-ads/pages/PAGE1/import', tokenA, { method: 'POST' })).json();
  assert.deepEqual(first, { forms: 1, imported: 1, skipped: 2 }); // L1, L2 exist; L3 new
  const second = await (await api('/api/lead-ads/pages/PAGE1/import', tokenA, { method: 'POST' })).json();
  assert.deepEqual(second, { forms: 1, imported: 0, skipped: 3 });
  assert.equal((await api('/api/lead-ads/pages/PAGE1/import', tokenB, { method: 'POST' })).status, 404);
});

test('AC5: Hub API pull is scoped to the key\'s client and pages by since without repeats', async () => {
  const one = await (await api('/api/v1/leads?limit=2', apiKeyA)).json();
  assert.equal(one.leads.length, 2);
  assert.ok(one.next_since);
  const two = await (await api(`/api/v1/leads?limit=2&since=${encodeURIComponent(one.next_since)}`, apiKeyA)).json();
  const ids = [...one.leads, ...two.leads].map((l) => l.leadgen_id).sort();
  assert.deepEqual(ids, ['L1', 'L2', 'L3']);
  assert.equal(two.next_since, null);
  const other = await (await api('/api/v1/leads', apiKeyB)).json();
  assert.deepEqual(other.leads, []);
});

test('leads list + CSV: owner sees own leads; CSV neutralises formulas; Agent refused', async () => {
  const list = await (await api('/api/lead-ads/leads', tokenA)).json();
  assert.equal(list.leads.length, 3);
  assert.deepEqual(list.forms.map((f) => f.form_name), ['Brick enquiry']);
  assert.equal((await (await api('/api/lead-ads/leads', tokenB)).json()).leads.length, 0);
  const csv = await (await api('/api/lead-ads/leads/export', tokenA)).text();
  assert.ok(!/(^|,)=HYPERLINK/m.test(csv), 'formula must not start a cell');
  assert.match(csv, /Asha Kumar/);
  assert.equal((await api('/api/lead-ads/leads', agentToken)).status, 403);
});

test('deauthorize disables the person\'s Pages; disconnect removes the Page and unsubscribes it', async () => {
  const b64url = (x) => Buffer.from(x).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const payload = b64url(JSON.stringify({ user_id: 'FBUSER1' }));
  const sr = `${b64url(crypto.createHmac('sha256', SOCIAL_SECRET).update(payload).digest())}.${payload}`;
  await realFetch(`${base}/webhooks/meta-social/deauthorize`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ signed_request: sr }) });
  assert.equal((await pool.query("select subscribed from meta_lead_pages where page_id = 'PAGE1'")).rows[0].subscribed, false);

  assert.equal((await api('/api/lead-ads/pages/PAGE1', tokenB, { method: 'DELETE' })).status, 404);
  assert.equal((await api('/api/lead-ads/pages/PAGE1', tokenA, { method: 'DELETE' })).status, 204);
  assert.ok(graphCalls.some((c) => c.method === 'DELETE' && c.path === '/PAGE1/subscribed_apps'));
  assert.equal((await pool.query("select count(*) from meta_lead_pages where page_id = 'PAGE1'")).rows[0].count, '0');
  assert.equal(await countLeads('L1'), 1); // leads stay after a disconnect
});
