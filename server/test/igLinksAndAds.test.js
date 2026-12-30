// Instagram automations started by a link, QR code or ad
// (build-docs/features/instagram-links-and-ads.md, acceptance criteria 1-6).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000173';
const realFetch = global.fetch;
const uid = () => crypto.randomUUID();
let pgServer; let server; let base; let pool; let auto; let ig; let line; let A; let B; let accountId;
let posts = [];
let refuse = () => null; // (path, search) => Meta error object, or null

function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if ((opts.method || 'GET') === 'GET') return json(200, { id: 'x', username: `h${p.slice(1)}` });
  const search = Object.fromEntries(url.searchParams);
  posts.push({ path: p, search, body: opts.body ? JSON.parse(opts.body) : null });
  const error = refuse(p, search);
  return error ? json(400, { error }) : json(200, { success: true, id: `out.${posts.length}`, message_id: `mid.${posts.length}` });
}
const sent = () => posts.filter((c) => c.path === `/${IG}/messages` && c.body.message).map((c) => c.body.message.text);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = A.token, method = 'GET', body } = {}) => {
  const r = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

async function messaging(item) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Date.now(), messaging: [{ recipient: { id: IG }, timestamp: Date.now(), ...item }] }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  assert.equal(r.status, 200);
  await auto.settle();
}
let n = 0;
const LINK = (ref) => ({ ref, source: 'SHORTLINKS', type: 'OPEN_THREAD' });
const AD = (id, title = `Ad ${id}`) => ({ ad_id: id, source: 'ADS', type: 'OPEN_THREAD', ads_context_data: { ad_title: title, photo_url: `https://cdn.test/${id}.jpg` } });
const dm = (who, text, referral) => { n += 1; return messaging({ sender: { id: who }, message: { mid: `m.${n}`, text, ...(referral && { referral }) } }); };
const open = (who, referral, timestamp = Date.now()) => messaging({ sender: { id: who }, timestamp, referral });

const start = (kind, over = {}) => ({ kind, mediaId: null, words: [], publicReply: { on: false, texts: [] }, ...over });
const doc = (name, starts, says = `Answer of ${name}`) => { const s = { id: uid(), type: 'send_text', config: { body: says } }; return { name, starts, entry: s.id, steps: [s], edges: [] }; };
async function create(d, token = A.token) { const r = await api('/automations', { method: 'POST', body: { doc: d }, token }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; }
const publish = (v, token = A.token) => api(`/automations/${v.id}/publish`, { method: 'POST', body: { version: v.version }, token });
async function live(d) { const r = await publish(await create(d)); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; }

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
  });
  global.fetch = async (url, opts = {}) => (String(url).includes('graph.facebook.com') ? fakeGraph(String(url), opts) : realFetch(url, opts));
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true');
  auto = require('../src/services/igAutomation');
  ig = require('../src/services/instagramService');
  line = require('../src/services/igWaitingLine');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (name) => {
    const r = await (await realFetch(`${base}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ businessName: name, email: `${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
    })).json();
    await pool.query("update clients set status = 'active' where id = $1", [r.client.id]);
    return { token: r.token, id: r.client.id };
  };
  A = await register('iglinks-a');
  B = await register('iglinks-b');
  accountId = (await one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [A.id, IG, encrypt('tok')])).id;
  await pool.query("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, '1784b', 'other', $2, true)", [B.id, encrypt('tok')]);
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => { server.close(r); server.closeAllConnections(); });
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  for (const t of ['ig_sends', 'contact_flow_state', 'ig_events', 'ig_conversations', 'ig_rules', 'ig_settings', 'automation_flows']) await pool.query(`delete from ${t} where client_id = any($1)`, [[A.id, B.id]]);
  await pool.query('update ig_accounts set ice_breakers = null, webhook_fields = null');
  posts = []; refuse = () => null;
});

test('1. Opening the link in an existing chat starts its automation once; the same event again starts nothing', async () => {
  await live(doc('Prices', [start('link', { key: 'prices' })]));
  await dm('p1', 'hello');
  const at = Date.now();
  await open('p1', LINK('prices'), at);
  assert.deepEqual(sent(), ['Answer of Prices']);
  await open('p1', LINK('prices'), at); // Meta sends the same event again
  await open('p1', LINK('prices'), at + 5000); // and the person taps it again
  assert.deepEqual(sent(), ['Answer of Prices'], 'once a day');
  const e = await one("select kind, referral, text from ig_events where kind = 'link_open' order by created_at limit 1");
  assert.deepEqual(e, { kind: 'link_open', referral: { type: 'link', key: 'prices' }, text: null });
  const c = await one("select id from ig_conversations where ig_user_id = 'p1'");
  const { timeline } = (await api(`/conversations/${c.id}`)).body;
  assert.ok(timeline.some((t) => t.kind === 'link_open' && t.from.name === 'prices'), 'shown in the inbox');
});

test('1. A visit opens the 24-hour window, as Meta says; the next day the link works again', async () => {
  await live(doc('Prices', [start('link', { key: 'prices' })]));
  await dm('p2', 'hello');
  await pool.query("update ig_conversations set last_inbound_at = now() - interval '3 days'");
  await open('p2', LINK('prices'));
  assert.equal(sent().length, 1);
  await pool.query("update contact_flow_state set created_at = now() - interval '25 hours'");
  await pool.query("update ig_sends set created_at = now() - interval '25 hours'");
  await open('p2', LINK('PRICES'), Date.now() + 9000); // capital letters are the same link
  assert.equal(sent().length, 2);
});

test('2. A first message that carries a link or ad starts that automation, not the word rule', async () => {
  await live(doc('Word', [start('dm', { words: ['price'] })]));
  await live(doc('Link', [start('link', { key: 'bio' })]));
  await live(doc('Ad', [start('ad', { key: '555' })]));
  await dm('p3', 'price', LINK('bio'));
  await dm('p4', 'price', AD('555'));
  await dm('p5', 'price');
  await dm('p6', 'price', LINK('old-name')); // an unknown link is an ordinary message
  assert.deepEqual(sent(), ['Answer of Link', 'Answer of Ad', 'Answer of Word', 'Answer of Word']);
  // A starter question tapped after opening the link.
  await messaging({ sender: { id: 'p7' }, postback: { mid: 'pb.1', title: 'What do you offer?', payload: 'x', referral: LINK('bio') } });
  assert.equal(sent().at(-1), 'Answer of Link');
});

test('2. STOP and blocked words come before the link; an opted-out person gets nothing', async () => {
  await live(doc('Link', [start('link', { key: 'bio' })]));
  await pool.query("insert into ig_settings (client_id, blocklist) values ($1, '{scam}')", [A.id]);
  await dm('s1', 'this is a scam', LINK('bio'));
  assert.deepEqual(sent(), []);
  await dm('s2', 'STOP', LINK('bio'));
  posts = [];
  await open('s2', LINK('bio'));
  assert.deepEqual(sent(), []);
  assert.match((await one("select reason from ig_sends where status = 'skipped' order by created_at desc limit 1")).reason, /STOP/);
});

test('2. Somebody inside the automation of the link answers it, also when the answer carries the link again', async () => {
  const q = { id: uid(), type: 'send_interactive_buttons', config: { body: 'Which one?', buttons: [{ id: 'r', title: 'Red' }, { id: 'b', title: 'Blue' }] } };
  const [r, b] = ['Red it is', 'Blue it is'].map((body) => ({ id: uid(), type: 'send_text', config: { body } }));
  await live({ name: 'Choice', starts: [start('link', { key: 'pick' })], entry: q.id, steps: [q, r, b], edges: [{ from: q.id, to: r.id, type: 'button_id', value: 'r' }, { from: q.id, to: b.id, type: 'button_id', value: 'b' }] });
  await dm('i1', 'hi', LINK('pick'));
  await dm('i1', 'Blue', LINK('pick'));
  assert.equal(sent().length, 2);
  assert.equal(sent()[1], 'Blue it is');
});

test('3. This ad comes before any ad; another ad gets "any ad"; two automations for one ad are refused', async () => {
  await live(doc('Any', [start('ad')]));
  await live(doc('This', [start('ad', { key: '555' })]));
  await dm('a1', 'hi', AD('555'));
  await dm('a2', 'hi', AD('777'));
  await dm('a3', 'hi', { source: 'ADS', type: 'OPEN_THREAD' }); // an ad Meta gives no id for
  assert.deepEqual(sent(), ['Answer of This', 'Answer of Any', 'Answer of Any']);
  for (const [kind, key, says] of [['ad', '555', /already answers this ad/], ['ad', null, /already answers people from any ad/]]) {
    const r = await publish(await create(doc('Second', [start(kind, { key })])));
    assert.equal(r.status, 400);
    assert.equal(r.body.problems[0].code, 'source_taken');
    assert.match(r.body.problems[0].message, says);
  }
  const src = (await api('/automations/sources')).body;
  assert.deepEqual(src.ads.map((a) => [a.id, a.title, a.photo, a.people]), [['777', 'Ad 777', 'https://cdn.test/777.jpg', 1], ['555', 'Ad 555', 'https://cdn.test/555.jpg', 1]]);
  assert.deepEqual((await api('/automations/sources', { token: B.token })).body.ads, [], 'another account sees none of it');
});

test('3. A link name is unique in one account, needed to go live, and free again when the other is paused', async () => {
  const first = await live(doc('First', [start('link', { key: 'menu' })]));
  const v = await create(doc('Second', [start('link', { key: 'menu' })]));
  let r = await publish(v);
  assert.match(r.body.problems[0].message, /"First" already uses a link with this name/);
  await api(`/automations/${first.id}/pause`, { method: 'POST', body: {} });
  r = await publish(v);
  assert.equal(r.status, 200);
  assert.equal((await api(`/automations/${first.id}/resume`, { method: 'POST' })).status, 400, 'and the first cannot come back beside it');
  assert.equal((await publish(await create(doc('No name', [start('link')])))).body.problems[0].code, 'no_link_name');
  assert.equal((await api('/automations', { method: 'POST', body: { doc: doc('Bad', [start('link', { key: 'a b?' })]) } })).status, 400);
  assert.equal((await publish(await create(doc('Theirs', [start('link', { key: 'menu' })]), B.token), B.token)).status, 200, 'another account can use the same name');
  const copy = await api(`/automations/${v.id}/duplicate`, { method: 'POST' });
  assert.equal(copy.body.doc.starts[0].key, 'menu-copy');
});

test('3. A link beside a comment start: both start it, both are kept when it is published again', async () => {
  const a = await live(doc('Both', [start('comment', { mediaId: '9001', words: ['price'] }), start('link', { key: 'both' })]));
  assert.deepEqual(a.doc.starts.map((s) => [s.kind, s.key]), [['comment', undefined], ['link', 'both']]);
  await dm('b1', 'hi', LINK('both'));
  assert.equal(sent().length, 1);
  const again = await api(`/automations/${a.id}`, { method: 'PUT', body: { version: a.version, doc: { ...a.doc, starts: a.doc.starts.map((s) => (s.kind === 'link' ? { ...s, key: 'new' } : s)) } } });
  const p = await publish(again.body);
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.doc.starts[1].id, a.doc.starts[1].id);
  assert.equal(p.body.doc.starts[1].key, 'new');
});

test('2. A question that carries the link again, right after its automation was answered, is an ordinary message', async () => {
  await live(doc('Mine', [start('dm', { words: ['price'] }), start('link', { key: 'prices' })]));
  await live(doc('Delivery', [start('dm', { words: ['deliver'] })]));
  await dm('q1', 'price');
  await dm('q1', 'do you deliver?', LINK('prices'));
  assert.deepEqual(sent(), ['Answer of Mine', 'Answer of Delivery']);
});

test('The Rules tab cannot turn a link start into another kind of start', async () => {
  const v = await live(doc('Bio', [start('link', { key: 'bio' })]));
  const { body: { rules: [rule] } } = await api('/rules');
  const r = await api(`/rules/${rule.id}`, { method: 'PUT', body: { ...rule, appliesTo: 'dm' } });
  assert.deepEqual([r.status, r.body.code], [409, 'is_automation']);
  assert.deepEqual(await one('select applies_to, source_key, enabled from ig_rules where flow_id = $1', [v.id]), { applies_to: 'link', source_key: 'bio', enabled: true });
});

test('Paused: the link gets no answer, and the message is an ordinary one', async () => {
  const a = await live(doc('Prices', [start('link', { key: 'prices' })]));
  await api(`/automations/${a.id}/pause`, { method: 'POST', body: {} });
  await dm('z1', 'hi', LINK('prices'));
  await open('z1', LINK('prices'));
  assert.deepEqual(sent(), []);
});

test('A visit held back by the hourly limit goes out later from the waiting line', async () => {
  await live(doc('Prices', [start('link', { key: 'prices' })]));
  await pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 1, 100)', [A.id]);
  await dm('w1', 'hi', LINK('prices'));
  await open('w2', LINK('prices'));
  assert.equal(sent().length, 1);
  await pool.query("update ig_sends set created_at = now() - interval '2 hours'");
  await line.runOnce();
  assert.equal(sent().length, 2);
});

test('4. Instagram refusing the link field keeps comments and messages', async () => {
  refuse = (p, s) => (/messaging_referral/.test(s.subscribed_fields || '') ? { message: 'Invalid field', code: 100 } : null);
  let r = await api(`/accounts/${IG}/resubscribe`, { method: 'POST' });
  assert.equal(r.body.fields, 'comments,mentions,messages,messaging_postbacks,message_reactions,live_comments');
  assert.equal(r.body.current, true, 'no notice that nobody can solve');
  assert.equal((await api('/automations/sources')).body.hearsLinks, false);
  refuse = () => null;
  r = await api(`/accounts/${IG}/resubscribe`, { method: 'POST' });
  assert.match(r.body.fields, /,messaging_referral,live_comments$/);
  assert.equal((await api('/automations/sources')).body.hearsLinks, true);
});

test('5. Without a starter question there is advice, with one there is none', async () => {
  const has = async () => (await create(doc('Link', [start('link', { key: `k${n += 1}` })]))).advice.some((a) => a.code === 'no_starters');
  assert.equal(await has(), true);
  assert.equal((await api('/automations/sources')).body.starters, 0);
  assert.equal((await api('/profile', { method: 'PUT', body: { iceBreakers: ['What do you offer?'], menu: [] } })).status, 200);
  assert.equal(await has(), false);
  assert.equal((await api('/automations/sources')).body.starters, 1);
});

test('6. An ad opened without a message more than 24 hours after their last one: nothing is sent, and the reason is shown', async () => {
  await live(doc('Ad', [start('ad')]));
  await dm('o1', 'hello');
  await pool.query("update ig_conversations set last_inbound_at = now() - interval '3 days'");
  await open('o1', AD('555'));
  assert.deepEqual(sent(), []);
  assert.match((await one("select reason from ig_sends where status <> 'sent' order by created_at desc limit 1")).reason, /24 hours/);
  assert.deepEqual(await one('select ai_handover_reason as why from ig_conversations'), { why: null }, 'a tap on an ad does not ask for a person');
  assert.equal((await one('select count(*)::int as n from contact_flow_state')).n, 0);
  await dm('o1', 'hi', AD('555'));
  assert.deepEqual(sent(), ['Answer of Ad'], 'their first message starts it');
});

test('Odd events: no name, no sender or our own account are left out', () => {
  const ev = (m) => ig.parseEntry({ id: IG, time: 1, messaging: [m] });
  assert.deepEqual(ev({ sender: { id: 'x' }, referral: {} }), []);
  assert.deepEqual(ev({ sender: { id: IG }, referral: LINK('a') }), []);
  assert.deepEqual(ev({ referral: LINK('a') }), []);
  assert.equal(ev({ sender: { id: 'x' }, message: { mid: 'q', text: 'hi', referral: 'nonsense' } })[0].referral, null);
});

test('Migration 173 refuses to roll back while a link start exists, else goes down and up', async () => {
  const { runner } = require('node-pg-migrate');
  const migrate = (direction, count = 1) => runner({
    databaseUrl: pgServer.url, dir: require('node:path').join(__dirname, '../src/db/migrations'), migrationsTable: 'pgmigrations', direction, count, log: () => {}, noLock: true,
  });
  await live(doc('Link', [start('link', { key: 'x' })]));
  const { newer } = await one("select count(*)::int as newer from pgmigrations where name > '173_ig_links_and_ads'");
  if (newer) await migrate('down', newer);
  await assert.rejects(migrate('down'), /173_ig_links_and_ads/);
  await pool.query('delete from ig_rules');
  assert.deepEqual((await migrate('down')).map((m) => m.name), ['173_ig_links_and_ads']);
  assert.equal((await migrate('up', 1 + newer)).length, 1 + newer);
});
