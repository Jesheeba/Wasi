// "What happened" with every Instagram comment and message, and results per automation
// (build-docs/features/instagram-what-happened.md, acceptance criteria 1-5).
// Real embedded Postgres; Meta faked by stubbing fetch for graph.facebook.com.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000176';
const realFetch = global.fetch;
const uid = () => crypto.randomUUID();
let pgServer; let server; let base; let pool; let auto; let ig; let line_; let igLive; let A; let B; let accountId;
let silent = false; // Meta does not answer a send
let posts = []; let running = []; let asked = 0; // running: the live videos Meta lists, null when it refuses to say
let refuse = () => null; // (path, search) => Meta error object, or null

function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const json = (status, b) => ({ ok: status < 300, status, json: async () => b });
  if (p.endsWith('/live_media')) { asked += 1; return running ? json(200, { data: running.map((id) => ({ id })) }) : json(400, { error: { message: 'No permission', code: 10 } }); }
  if ((opts.method || 'GET') === 'GET') return json(200, { id: 'x', username: `h${p.slice(1)}` });
  const search = Object.fromEntries(url.searchParams);
  if (silent && p.endsWith('/messages')) throw new TypeError('fetch failed');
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

let n = 0; let slowest = 0; let live0 = 'live0'; // another live video in each test
// One webhook delivery with these entries' changes; answers are not waited for.
async function deliver(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Date.now(), ...entry }] });
  const from = Date.now();
  const r = await realFetch(`${base}/webhooks/meta-social`, {
    method: 'POST', body: raw,
    headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}` },
  });
  slowest = Math.max(slowest, Date.now() - from);
  assert.equal(r.status, 200);
}
const settle = async () => { await igLive.settle(); await auto.settle(); };
const comment = (field, who, text, { media = live0, id, type } = {}) => { n += 1; return { field, value: { id: id || `c.${n}`, text, from: { id: who, username: `h${who}` }, media: { id: media, ...(type && { media_product_type: type }) } } }; };
const onLive = async (who, text, more) => { await deliver({ changes: [comment('live_comments', who, text, { type: 'LIVE', ...more })] }); await settle(); };
const onPost = async (who, text, more) => { await deliver({ changes: [comment('comments', who, text, { media: 'post1', type: 'FEED', ...more })] }); await settle(); };
const dm = async (who, text) => { n += 1; await deliver({ messaging: [{ recipient: { id: IG }, timestamp: Date.now(), sender: { id: who }, message: { mid: `m.${n}`, text } }] }); await settle(); };
const reasons = async () => (await pool.query("select reason from ig_sends where status <> 'sent' order by created_at")).rows.map((r) => r.reason);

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
  line_ = require('../src/services/igWaitingLine');
  igLive = require('../src/services/igLive');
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
  A = await register('igwhat-a');
  B = await register('igwhat-b');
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
  posts = []; refuse = () => null; live0 = `live${uid()}`; running = [live0]; asked = 0; slowest = 0;
});

const GONE = { message: 'The requested user cannot be found.', code: 100, error_subcode: 2534014 };
const liveOf = async (v) => (await api(`/automations/${v.id}/live`)).body.live;
const words = (...w) => [start('live', { words: w })];

const activity = async (q = '', token) => (await api(`/automations/activity${q}`, { token })).body;
// What the newest event of this person says: in the list and, the same, in the inbox.
async function line(who) {
  const item = (await activity()).items.find((i) => i.handle === `h${who}`);
  const thread = await api(`/conversations/${item.conversationId}`);
  assert.deepEqual(thread.body.timeline.find((t) => t.id === item.id).outcome, item.outcome, 'inbox and list agree');
  return item.outcome && `${item.outcome.state}: ${item.outcome.text}`;
}
const post = (words, over = {}) => start('comment', { words, ...over });
const both = (words) => post(words, { publicReply: { on: true, texts: ['Sent you a message!'] } });
const rule = async (over) => { const r = await api('/rules', { method: 'POST', body: { name: 'Old rule', appliesTo: 'comment', keywords: ['price'], action: 'both', replyText: 'Sent!', dmText: 'It is Rs 38.', ...over } }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body; };
const settings = (over) => { const k = Object.keys(over); return pool.query(`insert into ig_settings (client_id, ${k.join(', ')}) values ($1, ${k.map((_, i) => `$${i + 2}`).join(', ')}) on conflict (client_id) do update set ${k.map((x) => `${x} = excluded.${x}`).join(', ')}`, [A.id, ...Object.values(over)]); };
const results = async (v) => (await api(`/automations/${v.id}/results`)).body;
const REFUSED = { message: 'This person cannot receive messages', code: 551 };

test('1. A comment: answered, no such word, nothing on, switched off', async () => {
  await onPost('p1', 'price');
  assert.equal(await line('p1'), 'missed: Not answered: no automation is on for comments.');
  const v = await live(doc('Bricks', [both(['price'])]));
  await onPost('p2', 'Price please');
  assert.equal(await line('p2'), 'answered: Answered by "Bricks".');
  await onPost('p3', 'nice');
  assert.equal(await line('p3'), 'missed: Not answered: no automation listens for these words.');
  await onPost('p2', 'price');
  assert.match(await line('p2'), /^other: Not answered again: this person already got this automation/);
  await api(`/automations/${v.id}/pause`, { method: 'POST', body: {} });
  await onPost('p4', 'price');
  assert.equal(await line('p4'), 'missed: Not answered: "Bricks" is switched off.');
  await pool.query("update automation_flows set name = 'Red bricks' where id = $1", [v.id]);
  assert.equal(await line('p4'), 'missed: Not answered: "Red bricks" is switched off.', 'the present name');
});

test('1. A plain rule: answered, already answered, switched off', async () => {
  const r = await rule();
  await onPost('p1', 'price');
  assert.equal(await line('p1'), 'answered: Answered by "Old rule".');
  await onPost('p1', 'price');
  assert.match(await line('p1'), /^other: Not answered again: already auto-replied/);
  await pool.query('update ig_rules set enabled = false where client_id = $1', [A.id]);
  await onPost('p2', 'price');
  assert.equal(await line('p2'), 'missed: Not answered: "Old rule" is switched off.');
  assert.ok(r);
});

test('3. Reply under the comment went out, the message did not: not answered, with the reason', async () => {
  await rule();
  refuse = (p, s) => (p.endsWith('/messages') ? REFUSED : null);
  await onPost('p1', 'price');
  const said = await line('p1');
  assert.match(said, /^missed: Replied under the comment, but the private message did not go out: .*cannot receive messages/);
  assert.equal((await activity('?show=missed')).items.length, 1);
  assert.equal((await activity('?show=answered')).items.length, 0);
  // Sent by hand later, in the same place.
  const { rows: [e] } = await pool.query("select * from ig_events where client_id = $1", [A.id]);
  await pool.query("insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, status) values ($1, $2, $3, $4, 'private', 'x', 'human', 'sent')", [A.id, accountId, e.conversation_id, e.id]);
  assert.equal(await line('p1'), 'team: Your team replied.');
});

test('3. A failed try that was made good is answered; a silent Instagram counts as sent', async () => {
  await live(doc('Bricks', [post(['price'])]));
  silent = true;
  try { await onPost('p1', 'price'); } finally { silent = false; }
  assert.equal(await line('p1'), 'answered: Answered by "Bricks".');
  refuse = (p) => (p.endsWith('/messages') ? REFUSED : null);
  await onPost('p2', 'price');
  assert.match(await line('p2'), /^missed: Not answered by "Bricks": .*cannot receive/);
  const { rows: [e] } = await pool.query("select * from ig_events where author_handle = 'hp2'");
  await pool.query("insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, status) values ($1, $2, $3, $4, 'private', 'x', 'rule', 'sent')", [A.id, accountId, e.conversation_id, e.id]);
  assert.match(await line('p2'), /^answered/);
});

test('1. Messages: STOP, START, blocked word, a person, "*" once a day, in an automation', async () => {
  await settings({ blocklist: ['casino'] });
  await live(doc('Any', [start('dm', { words: ['*'] })]));
  await dm('p1', 'hello');
  assert.equal(await line('p1'), 'answered: Answered by "Any".');
  await pool.query("update contact_flow_state set created_at = now() - interval '1 hour', updated_at = now() - interval '1 hour'");
  await pool.query("update ig_sends set created_at = now() - interval '1 hour'");
  await dm('p1', 'hello again');
  assert.equal(await line('p1'), 'other: Not answered again: they already got your reply to any message today.');
  await dm('p1', 'STOP');
  assert.equal(await line('p1'), 'other: They wrote STOP: no more automatic messages.');
  await dm('p1', 'hello?');
  assert.equal(await line('p1'), 'other: Not answered: they wrote STOP before.');
  await dm('p1', 'START');
  assert.equal(await line('p1'), 'other: They wrote START: automatic messages are on again.');
  await dm('p2', 'try my casino');
  assert.equal(await line('p2'), 'missed: Not answered: "casino" is on your list of blocked words.');
  await dm('p3', 'talk to a person');
  assert.equal(await line('p3'), 'missed: They asked for a person. Your team was told.');
});

const asks = (name, starts) => {
  const q = { id: uid(), type: 'ask_whatsapp_number', config: { body: 'Your number?' } }; const t = { id: uid(), type: 'send_text', config: { body: 'Thank you' } };
  return { name, starts, entry: q.id, steps: [q, t], edges: [{ from: q.id, to: t.id, type: 'always' }] };
};
test('1, 4. An automation with a question: went on, number, end; results count people', async () => {
  const v = await live(asks('Quote', [start('dm', { words: ['quote'] })]));
  await dm('p1', 'quote');
  await dm('p1', '9840000001');
  assert.equal(await line('p1'), 'answered: Went on in "Quote".');
  await dm('p2', 'quote');
  refuse = (p) => (p.endsWith('/messages') ? REFUSED : null);
  await dm('p3', 'quote'); await dm('p3', 'quote');
  assert.match(await line('p3'), /^missed: Not answered by "Quote": .*cannot receive/);
  const r = await results(v);
  assert.deepEqual([r.days, r.reached, r.wroteBack, r.finished, r.numbers], [30, 2, 1, 1, 1]);
  assert.equal(r.missed.length, 1); assert.equal(r.missed[0].people, 1, 'two tries, one person'); assert.match(r.missed[0].reason, /cannot receive/);
  assert.equal((await api('/automations/results')).body.reached[v.id], 2);
});

test('1. A later message that fails: started, but not everything went out', async () => {
  const f = { id: uid(), type: 'send_text', config: { body: 'One' } }; const g = { id: uid(), type: 'send_text', config: { body: 'Two' } };
  await live({ name: 'Two', starts: [start('dm', { words: ['go'] })], entry: f.id, steps: [f, g], edges: [{ from: f.id, to: g.id, type: 'always' }] });
  let k = 0;
  refuse = (p) => (p.endsWith('/messages') && posts.at(-1).body.message && (k += 1) > 1 ? REFUSED : null);
  await dm('p1', 'go');
  assert.match(await line('p1'), /^missed: "Two" started, but a message did not go out: .*cannot receive/);
});

test('1. Limits: waits in line, then answered; nothing owed when a person was faster', async () => {
  await live(doc('Bricks', [post(['price'])]));
  await settings({ hourly_cap: 1 });
  await onPost('p0', 'price');
  await onPost('p1', 'price'); await onPost('p2', 'price');
  assert.match(await line('p1'), /^waiting: Hourly limit reached.*waits in line/);
  assert.equal((await activity('?show=missed')).items.length, 0);
  await pool.query("update ig_conversations set last_human_reply_at = now() where handle = 'hp2'");
  await settings({ hourly_cap: 100 });
  await line_.runOnce();
  assert.equal(await line('p1'), 'answered: Answered by "Bricks".');
  assert.equal(await line('p2'), 'team: Your team replied.');
});

test('1. Live comments, clean-up, a link with no automation, events from before', async () => {
  await live(doc('Sale', words('price')));
  await onLive('p1', 'price');
  assert.equal(await line('p1'), 'answered: Answered by "Sale".');
  await onLive('p2', 'hi');
  assert.equal(await line('p2'), 'missed: Not answered: no automation listens for these words.');
  await onPost('p3', 'x');
  await pool.query("update ig_events set auto_note = null, hidden_at = now(), hidden_reason = 'link' where author_handle = 'hp3'");
  assert.equal(await line('p3'), 'other: Hidden by clean-up, so not answered.');
  await onPost('p4', 'x');
  await pool.query("update ig_events set auto_note = null where author_handle = 'hp4'");
  assert.equal(await line('p4'), null, 'no guess');
});

test('2. A note that cannot be written stops no answer', async () => {
  await live(doc('Bricks', [post(['price'])]));
  await pool.query("alter table ig_events add constraint t_no_note check (auto_note is null) not valid");
  const quiet = console.error; console.error = () => {};
  try { await onPost('p1', 'price'); await onPost('p2', 'nice'); } finally { console.error = quiet; await pool.query('alter table ig_events drop constraint t_no_note'); }
  assert.deepEqual(sent(), ['Answer of Bricks']);
  assert.equal((await one("select count(*)::int as n from ig_events where auto_state is not null")).n, 0, 'both are finished');
});

test('4. Results: old rule turned automation, public only, "Go to", nobody else counted', async () => {
  const r = await rule({ name: 'Public', action: 'public_reply', dmText: undefined, keywords: ['hi'] });
  await onPost('p1', 'hi');
  const id = (await one("select id from ig_rules where name = 'Public'")).id;
  assert.equal((await results({ id })).reached, 1, 'a rule that only replies in public');
  const target = await live(doc('Second', [start('dm', { words: ['zzz'] })]));
  const s = { id: uid(), type: 'send_text', config: { body: 'First' } }; const go = { id: uid(), type: 'go_to_flow', config: { flow_id: target.id } };
  const first = await live({ name: 'First', starts: [start('dm', { words: ['go'] })], entry: s.id, steps: [s, go], edges: [{ from: s.id, to: go.id, type: 'always' }] });
  await dm('p2', 'go');
  assert.deepEqual(sent(), ['First', 'Answer of Second']);
  assert.deepEqual([(await results(first)).reached, (await results(target)).reached], [1, 1]);
  assert.deepEqual((await activity(`?automation=${first.id}`)).items.map((i) => i.handle), ['hp2']);
  assert.deepEqual((await activity(`?automation=${id}`)).items.map((i) => i.handle), ['hp1']);
  await pool.query("update ig_sends set created_at = now() - interval '31 days'"); await pool.query("update contact_flow_state set created_at = now() - interval '31 days'");
  assert.equal((await results(first)).reached, 0, 'only 30 days');
  assert.ok(r);
});

// --- Found by the review ---
test('1. The next message of somebody who came by a link: that automation is on', async () => {
  const v = await live(doc('Prices', [start('link', { key: 'prices' })]));
  const say = async (text, referral) => { n += 1; await deliver({ messaging: [{ recipient: { id: IG }, timestamp: Date.now(), sender: { id: 'p1' }, message: { mid: `m.${n}`, text, referral } }] }); await settle(); };
  const ref = { ref: v.doc.starts[0].key, source: 'IGME-SOURCE-LINK', type: 'OPEN_THREAD' };
  await say('hi', ref); assert.equal(await line('p1'), 'answered: Answered by "Prices".');
  await say('do you deliver?', ref);
  assert.equal(await line('p1'), 'missed: Not answered: no automation is on for messages.');
});

test('1. In an automation: not understood, or its next message is refused', async () => {
  await live(asks('Quote', [start('dm', { words: ['quote'] })]));
  await dm('p1', 'quote'); await dm('p1', 'how much is delivery to Salem?');
  assert.match(await line('p1'), /^missed: Not answered: they are in "Quote", and it was waiting/);
  await dm('p2', 'quote');
  refuse = (p) => (p.endsWith('/messages') ? REFUSED : null);
  await dm('p2', '9840000002');
  assert.match(await line('p2'), /^missed: The next message of "Quote" did not go out: .*cannot receive/);
});

test('3, 4. A step that fails before anything is sent is not an answer', async () => {
  const lost = async (name, before) => {
    const w = { id: uid(), type: 'send_text', config: { body: 'Here it comes' } }; const s = { id: uid(), type: 'send_text', config: { body: 'x' } };
    const v = await live({ name, starts: [start('dm', { words: [name] })], entry: before ? w.id : s.id, steps: before ? [w, s] : [s], edges: before ? [{ from: w.id, to: s.id, type: 'always' }] : [] });
    await pool.query("update flow_nodes set type = 'send_media', config = jsonb_build_object('file_id', gen_random_uuid(), 'media_type', 'image') where flow_id = $1 and config->>'body' = 'x'", [v.id]);
    return v;
  };
  const a = await lost('fees', false); const b = await lost('menu', true);
  await dm('p1', 'fees'); await dm('p2', 'menu');
  assert.match(await line('p1'), /^missed: Not answered by "fees": the file of this step was deleted/);
  assert.match(await line('p2'), /^missed: "menu" started, but a message did not go out: the file of this step/);
  const r = await results(a);
  assert.deepEqual([r.reached, r.missed.map((m) => m.people), (await results(b)).reached], [0, [1], 1]);
});

test('3, 4. The next automation does not make good what the one before it could not send', async () => {
  const first = await live(doc('First', [start('dm', { words: ['one'] })])); const second = await live(doc('Second', [start('dm', { words: ['two'] })]));
  refuse = (p) => (p.endsWith('/messages') ? REFUSED : null);
  await dm('p1', 'one');
  refuse = () => null;
  await dm('p1', 'two');
  const { items } = await activity();
  assert.deepEqual(items.map((i) => i.outcome.state), ['answered', 'missed']);
  const [r, t] = [await results(first), await results(second)];
  assert.deepEqual([r.reached, r.missed[0].people, t.reached, t.missed.length], [0, 1, 1, 0]);
});

test('3. A text does not make up for a file that was not sent', async () => {
  await rule({ name: 'Menu', appliesTo: 'dm', keywords: ['menu'], action: 'private_reply', replyText: 'Here is the menu', dmText: undefined }).catch(() => null);
  if (!(await one("select 1 from ig_rules where name = 'Menu'"))) await pool.query("insert into ig_rules (client_id, name, applies_to, keywords, action, reply_text) values ($1, 'Menu', 'dm', array['menu'], 'dm_reply', 'Here is the menu')", [A.id]);
  await dm('p1', 'menu');
  assert.equal(await line('p1'), 'answered: Answered by "Menu".');
  const e = await one("select * from ig_events where author_handle = 'hp1'"); const r = await one("select id from ig_rules where name = 'Menu'");
  await pool.query("insert into ig_sends (client_id, account_id, conversation_id, event_id, channel, body, source, rule_id, status, reason, created_at) values ($1, $2, $3, $4, 'dm', '', 'rule', $5, 'failed', 'Could not prepare the file: gone', now() - interval '1 minute')", [A.id, accountId, e.conversation_id, e.id, r.id]);
  assert.match(await line('p1'), /^missed: "Menu" started, but a message did not go out: could not prepare the file/);
});

test('1. "Go to": each automation has its own part', async () => {
  const second = await live(doc('Second', [start('dm', { words: ['zzz'] })]));
  const s = { id: uid(), type: 'send_text', config: { body: 'First' } }; const go = { id: uid(), type: 'go_to_flow', config: { flow_id: second.id } };
  const first = await live({ name: 'First', starts: [start('dm', { words: ['go'] })], entry: s.id, steps: [s, go], edges: [{ from: s.id, to: go.id, type: 'always' }] });
  await dm('p1', 'go');
  assert.equal(await line('p1'), 'answered: Answered by "First".');
  let k = 0; refuse = (p) => (p.endsWith('/messages') && posts.at(-1).body.message && (k += 1) > 1 ? REFUSED : null);
  await dm('p2', 'go');
  assert.match(await line('p2'), /^missed: "First" started, but a message did not go out/);
  const [a, b] = [await results(first), await results(second)];
  assert.deepEqual([a.reached, a.missed.length, b.reached, b.missed.map((m) => m.people)], [2, 0, 1, [1]]);
});

test('1. The AI assistant: answered, called the team, only offered help', () => {
  const { outcomeOf } = require('../src/services/igOutcome');
  const sends = [{ channel: 'dm', ok: true, status: 'sent', source: 'ai' }];
  assert.equal(outcomeOf({ kind: 'dm', sends, auto_note: { code: 'no_words' } }).text, 'Answered by the AI assistant.');
  assert.deepEqual(outcomeOf({ kind: 'dm', sends, auto_note: { code: 'ai_refused' } }), { state: 'missed', text: 'The AI assistant could not answer this and told your team.' });
  assert.equal(outcomeOf({ kind: 'dm', sends, auto_note: { code: 'ai_offered' } }).state, 'other');
  assert.match(outcomeOf({ kind: 'dm', auto_note: { code: 'no_words', ai: 'cap_reached' } }).text, /stayed quiet: its monthly limit is reached/);
  assert.equal(outcomeOf({ kind: 'dm', auto_note: { code: 'no_words', ai: 'agent_off' } }).text, 'Not answered: no automation listens for these words.');
});

test('5. "Not answered" pages without loss or repeats, and nobody sees another client\'s', async () => {
  const v = await live(doc('Bricks', [post(['price'])]));
  const c = await one("insert into ig_conversations (client_id, account_id, ig_user_id, handle) values ($1, $2, 'many', 'hmany') returning id", [A.id, accountId]);
  // 3 of 4 are missed; many share one moment.
  await pool.query(`insert into ig_events (client_id, account_id, conversation_id, kind, provider_id, author_id, author_handle, text, created_at, auto_note)
     select $1, $2, $3, 'comment', 'x' || i, 'many', 'hmany', 'c' || i, now() - make_interval(mins => i / 50), case when i % 4 = 0 then '{"code":"stop"}'::jsonb else '{"code":"no_words"}'::jsonb end from generate_series(1, 1500) i`, [A.id, accountId, c.id]);
  const seen = []; let q = '?show=missed'; let pages = 0;
  for (;;) { const r = await activity(q); seen.push(...r.items.map((i) => i.text)); pages += 1; if (!r.next) break; q = `?show=missed&before=${encodeURIComponent(r.next.at)}&beforeId=${r.next.id}`; }
  assert.deepEqual([seen.length, new Set(seen).size, pages], [1125, 1125, 38]);
  const none = await activity('?show=answered');
  assert.deepEqual([none.items.length, Boolean(none.next)], [0, true], 'looks at 1,000, then says there is more');
  assert.equal((await activity('', B.token)).items.length, 0);
  assert.equal((await activity(`?automation=${v.id}`, B.token)).items.length, 0);
  assert.equal((await api(`/automations/${v.id}/results`, { token: B.token })).status, 404);
  assert.deepEqual((await api('/automations/results', { token: B.token })).body.reached, {});
  for (const bad of ['?show=x', '?automation=1', '?before=2026-01-01T00:00:00Z', "?before=x&beforeId=1"]) assert.equal((await api(`/automations/activity${bad}`)).status, 400, bad);
  assert.equal((await api('/automations/nope/results')).status, 404);
});
