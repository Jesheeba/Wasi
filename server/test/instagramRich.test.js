// Instagram rich DMs, phases D + E (build-docs/features/instagram-dm-rich-messages.md):
// quick-reply buttons, heart sticker, post share, quoting, reactions both ways,
// button taps (postbacks), cards in rules, webhook field subscription.
// Real embedded Postgres; Meta and Supabase Storage faked via fetch.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000088';
const STORAGE = 'https://storage.test';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let ig;
let clientA; let tokenA; let tokenB; let conv;

const graphCalls = [];
let rejectFields = [];
let profileError = null;
const json = (status, b) => ({ ok: status < 300, status, json: async () => b, text: async () => JSON.stringify(b) });
function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  graphCalls.push({ method, path: p, body, query: url.searchParams });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: 'person' });
  if (method === 'POST' && p === `/${IG}/subscribed_apps`) {
    const fields = url.searchParams.get('subscribed_fields');
    if (rejectFields.some((f) => fields.split(',').includes(f))) return json(400, { error: { message: `(#100) Invalid field ${fields}`, code: 100 } });
    return json(200, { success: true });
  }
  if (p === `/${IG}/messenger_profile`) return profileError ? json(400, { error: { message: profileError, code: 100 } }) : json(200, { result: 'success' });
  if (method === 'POST' && p === `/${IG}/messages`) return json(200, body.sender_action ? { recipient_id: 'x' } : { recipient_id: 'x', message_id: `mid.out.${graphCalls.length}` });
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}
function fakeStorage(u) {
  const p = new URL(u).pathname;
  if (p === '/storage/v1/bucket') return json(200, { name: 'wasi-media' });
  if (p.startsWith('/storage/v1/object/sign/')) return json(200, { signedURL: `${p.replace('/storage/v1', '')}?token=signed` });
  if (p.startsWith('/storage/v1/object/')) return json(200, { Key: p });
  return json(404, { message: 'unknown' });
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(500, 0x20)]);
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  const r = await realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
  assert.equal(r.status, 200);
}
const dm = (sender, mid, text) => webhook({ messaging: [{ sender: { id: sender }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, text } }] });
const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
const reply = (body, token = tokenA, id = conv) => api(`/api/instagram/conversations/${id}/reply`, token, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: '', ...body }) });
const lastSend = () => graphCalls.filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`).at(-1);
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
async function upload(buffer, name) {
  const form = new FormData();
  form.append('file', new Blob([buffer]), name);
  return (await realFetch(`${base}/api/instagram/files`, { method: 'POST', headers: { Authorization: `Bearer ${tokenA}` }, body: form })).json();
}
const convOf = async (igsid) => (await one('select id from ig_conversations where client_id = $1 and ig_user_id = $2', [clientA, igsid])).id;

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_CLIENTS: '*', SOCIAL_META_APP_ID: '1671800907458020', SOCIAL_META_APP_SECRET: SECRET, SOCIAL_IG_CONFIG_ID: '3830667340420169',
    APP_URL: 'https://wasi.test', SUPABASE_URL: STORAGE, SUPABASE_SERVICE_ROLE_KEY: 'service-key',
  });
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('graph.facebook.com')) return fakeGraph(u, opts);
    if (u.startsWith(STORAGE)) return fakeStorage(u, opts);
    if (!u.startsWith('http://127.0.0.1')) throw new Error(`test: unexpected external fetch ${u}`);
    return realFetch(url, opts);
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  ig = require('../src/services/instagramService');
  const { encrypt } = require('../src/utils/encryption');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG rich ${n}`, email: `igr-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
  await pool.query('insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, $3, $4)', [clientA, IG, 'tnpsc_rich', encrypt('system-user-token')]);
  await dm('IGSID1', 'mid.in.1', 'Hello');
  conv = await convOf('IGSID1');
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('dmMessage: quick replies, heart, post share, cards (https link = web_url, anything else = postback)', () => {
  assert.deepEqual(ig.dmMessage({ body: 'Pick one', quickReplies: ['Fees', 'Batch'] }),
    { text: 'Pick one', quick_replies: [{ content_type: 'text', title: 'Fees', payload: 'Fees' }, { content_type: 'text', title: 'Batch', payload: 'Batch' }] });
  assert.deepEqual(ig.dmMessage({ heart: true }), { attachment: { type: 'like_heart' } });
  assert.deepEqual(ig.dmMessage({ mediaShareId: '123' }), { attachment: { type: 'MEDIA_SHARE', payload: { id: '123' } } });
  const cards = ig.dmMessage({ cards: [{ title: 'Group 4', subtitle: 'Weekend', imageUrl: 'https://s/x.png', buttons: [{ label: 'Join', value: 'https://tnpsc.example/join' }, { label: 'Fees', value: 'fees' }] }] });
  assert.deepEqual(cards.attachment.payload.elements[0], {
    title: 'Group 4', subtitle: 'Weekend', image_url: 'https://s/x.png',
    buttons: [{ type: 'web_url', url: 'https://tnpsc.example/join', title: 'Join' }, { type: 'postback', title: 'Fees', payload: 'fees' }],
  });
});

test('composer: quick-reply buttons reach Meta and show in the thread; too long / without text refused before Meta', async () => {
  const r = await reply({ text: 'Which batch?', quickReplies: ['Morning', 'Evening'] });
  assert.equal(r.status, 200);
  assert.deepEqual(lastSend().body.message.quick_replies.map((q) => q.title), ['Morning', 'Evening']);
  const t = await (await api(`/api/instagram/conversations/${conv}`, tokenA)).json();
  assert.deepEqual(t.timeline.at(-1).extra, { quickReplies: ['Morning', 'Evening'] });
  const n = graphCalls.length;
  assert.equal((await reply({ text: 'x', quickReplies: ['a'.repeat(21)] })).status, 400);
  assert.equal((await reply({ quickReplies: ['Yes'] })).status, 409);
  assert.equal((await reply({ text: 'x', quickReplies: Array.from({ length: 14 }, (_, i) => `b${i}`) })).status, 400);
  assert.equal(graphCalls.length, n, 'nothing refused reached Meta');
});

test('heart sticker and post share go as their own DM', async () => {
  assert.equal((await reply({ heart: true })).status, 200);
  assert.deepEqual(lastSend().body.message, { attachment: { type: 'like_heart' } });
  assert.equal((await reply({ mediaShareId: '17900000000000001' })).status, 200);
  assert.deepEqual(lastSend().body.message, { attachment: { type: 'MEDIA_SHARE', payload: { id: '17900000000000001' } } });
  assert.equal((await reply({ mediaShareId: 'not-a-post' })).status, 400);
});

test('quote: reply_to carries their message id; a message from another conversation cannot be quoted', async () => {
  const ev = await one("select id from ig_events where provider_id = 'mid.in.1'");
  assert.equal((await reply({ text: 'Yes, morning batch', replyToEventId: ev.id })).status, 200);
  assert.deepEqual(lastSend().body.reply_to, { mid: 'mid.in.1' });
  await dm('IGSID2', 'mid.in.2', 'Other person');
  const other = await one("select id from ig_events where provider_id = 'mid.in.2'");
  assert.equal((await reply({ text: 'x', replyToEventId: other.id })).status, 400);
});

test('react: our heart goes to Meta as sender_action and shows; taking it back unreacts; another client gets 404', async () => {
  const ev = await one("select id from ig_events where provider_id = 'mid.in.1'");
  const r = await api(`/api/instagram/conversations/${conv}/react`, tokenA, { method: 'POST', body: JSON.stringify({ eventId: ev.id, on: true }) });
  assert.equal(r.status, 200);
  assert.deepEqual(lastSend().body, { recipient: { id: 'IGSID1' }, sender_action: 'react', payload: { message_id: 'mid.in.1', reaction: 'love' } });
  let t = await (await api(`/api/instagram/conversations/${conv}`, tokenA)).json();
  assert.equal(t.timeline.find((x) => x.id === ev.id).ourReaction, 'love');
  await api(`/api/instagram/conversations/${conv}/react`, tokenA, { method: 'POST', body: JSON.stringify({ eventId: ev.id, on: false }) });
  assert.equal(lastSend().body.sender_action, 'unreact');
  t = await (await api(`/api/instagram/conversations/${conv}`, tokenA)).json();
  assert.equal(t.timeline.find((x) => x.id === ev.id).ourReaction, null);
  assert.equal((await api(`/api/instagram/conversations/${conv}/react`, tokenB, { method: 'POST', body: JSON.stringify({ eventId: ev.id, on: true }) })).status, 404);
});

test('react: refused after the 24-hour window, before Meta', async () => {
  await pool.query("update ig_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [conv]);
  const ev = await one("select id from ig_events where provider_id = 'mid.in.1'");
  const n = graphCalls.length;
  const r = await api(`/api/instagram/conversations/${conv}/react`, tokenA, { method: 'POST', body: JSON.stringify({ eventId: ev.id, on: true }) });
  assert.equal(r.status, 409);
  assert.equal(graphCalls.length, n);
  await pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv]);
});

test('their reaction on our message shows on it; unreact clears it; a reaction to an unknown message is ignored', async () => {
  const sent = await one("select provider_id from ig_sends where conversation_id = $1 and status = 'sent' and provider_id is not null order by created_at desc limit 1", [conv]);
  const react = (action, mid = sent.provider_id) => webhook({ messaging: [{ sender: { id: 'IGSID1' }, recipient: { id: IG }, timestamp: Date.now(), reaction: { mid, action, reaction: 'love', emoji: '❤️' } }] });
  await react('react');
  assert.equal((await one('select customer_reaction from ig_sends where provider_id = $1', [sent.provider_id])).customer_reaction, '❤️');
  await react('unreact');
  assert.equal((await one('select customer_reaction from ig_sends where provider_id = $1', [sent.provider_id])).customer_reaction, null);
  await react('react', 'mid.nobody');
  assert.equal((await one("select count(*)::int n from ig_events where provider_id = 'mid.nobody'")).n, 0);
});

test('button tap (postback) arrives as a DM with the label, a keyword rule answers it, a repeat is ignored', async () => {
  const rule = await api('/api/instagram/rules', tokenA, { method: 'POST', body: JSON.stringify({
    name: 'Fees', appliesTo: 'dm', keywords: ['fees'], action: 'dm_reply', replyText: 'Fees are 12000.',
  }) });
  assert.equal(rule.status, 201);
  const tap = () => webhook({ messaging: [{ sender: { id: 'IGSID3' }, recipient: { id: IG }, timestamp: Date.now(), postback: { mid: 'mid.pb.1', title: 'Fees', payload: 'fees' } }] });
  await tap(); await tap();
  const events = (await pool.query("select kind, text from ig_events where provider_id = 'mid.pb.1'")).rows;
  assert.deepEqual(events, [{ kind: 'dm', text: 'Fees' }]);
  const conv3 = await convOf('IGSID3');
  const sends = (await pool.query("select body, status from ig_sends where conversation_id = $1 and source = 'rule'", [conv3])).rows;
  assert.deepEqual(sends, [{ body: 'Fees are 12000.', status: 'sent' }]);
});

test('rules: buttons and cards validated (comment rule, no text, http link, foreign picture)', async () => {
  const post = (b) => api('/api/instagram/rules', tokenA, { method: 'POST', body: JSON.stringify({ name: 'R', keywords: ['x'], ...b }) });
  assert.equal((await post({ appliesTo: 'comment', action: 'public_reply', replyText: 'hi', cards: [{ title: 'A' }] })).status, 400);
  assert.equal((await post({ appliesTo: 'comment', action: 'public_reply', replyText: 'hi', quickReplies: ['A'] })).status, 400);
  assert.equal((await post({ appliesTo: 'dm', action: 'dm_reply', cards: [{ title: 'A' }], fileId: (await upload(PDF, 'a.pdf')).id })).status, 400, 'cards need reply text');
  assert.equal((await post({ appliesTo: 'dm', action: 'dm_reply', replyText: 'hi', cards: [{ title: 'A', buttons: [{ label: 'Go', value: 'http://insecure' }] }] })).status, 400);
  assert.equal((await post({ appliesTo: 'dm', action: 'dm_reply', replyText: 'hi', cards: Array.from({ length: 11 }, () => ({ title: 'A' })) })).status, 400);
  const pdf = await upload(PDF, 'b.pdf');
  assert.equal((await post({ appliesTo: 'dm', action: 'dm_reply', replyText: 'hi', cards: [{ title: 'A', imageFileId: pdf.id }] })).status, 400, 'card picture must be an image');
  assert.equal((await post({ appliesTo: 'dm', action: 'dm_reply', replyText: 'hi', cards: [{ title: 'A', imageFileId: crypto.randomUUID() }] })).status, 400);
});

test('rule with cards + buttons: cards go first with a signed picture link, text with buttons last', async () => {
  const pic = await upload(PNG, 'group4.png');
  const r = await api('/api/instagram/rules', tokenA, { method: 'POST', body: JSON.stringify({
    name: 'Courses', appliesTo: 'dm', keywords: ['courses'], action: 'dm_reply', replyText: 'Our courses:',
    quickReplies: ['Fees', 'Talk to a person'],
    cards: [{ title: 'Group 4', subtitle: 'Weekend batch', imageFileId: pic.id, buttons: [{ label: 'Join', value: 'https://tnpsc.example/join' }, { label: 'Fees', value: 'fees' }] }],
  }) });
  assert.equal(r.status, 201);
  const saved = await r.json();
  assert.deepEqual(saved.quickReplies, ['Fees', 'Talk to a person']);
  assert.equal(saved.cards[0].imageFileId, pic.id);
  const n = graphCalls.length;
  await dm('IGSID4', 'mid.in.4', 'Tell me about courses');
  const sends = graphCalls.slice(n).filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`);
  assert.equal(sends.length, 2);
  const el = sends[0].body.message.attachment.payload.elements[0];
  assert.equal(el.title, 'Group 4');
  assert.match(el.image_url, /^https:\/\/storage\.test\/storage\/v1\/object\/sign\/.*token=signed$/);
  assert.equal(sends[1].body.message.text, 'Our courses:');
  assert.deepEqual(sends[1].body.message.quick_replies.map((q) => q.title), ['Fees', 'Talk to a person']);
  const conv4 = await convOf('IGSID4');
  const t = await (await api(`/api/instagram/conversations/${conv4}`, tokenA)).json();
  const cardItem = t.timeline.find((x) => x.extra?.cards);
  assert.deepEqual(cardItem.extra.cards, [{ title: 'Group 4', subtitle: 'Weekend batch', buttons: ['Join', 'Fees'] }]);
  assert.ok(!JSON.stringify(t).includes('token=signed'), 'no signed link in the thread');
});

test('webhook fields: falls back when Meta rejects a field name, stores what was accepted, resubscribe from Wasi', async () => {
  const acc = await one('select id from ig_accounts where ig_user_id = $1', [IG]);
  rejectFields = ['message_reactions'];
  const r1 = await ig.subscribeAccount(acc.id, IG, 'token');
  assert.equal(r1.fields, 'comments,mentions,messages,messaging_postbacks,messaging_reactions,messaging_referral,live_comments');
  let st = await (await api('/api/instagram/status', tokenA)).json();
  assert.equal(st.accounts[0].webhookCurrent, false);
  rejectFields = [];
  const r = await api(`/api/instagram/accounts/${IG}/resubscribe`, tokenA, { method: 'POST' });
  // pageCheck: no linked Page in this fake (instagramPage.test.js covers the Page).
  assert.deepEqual(await r.json(), { fields: ig.FIELD_SETS[0], current: true, pageCheck: 'no_page' });
  st = await (await api('/api/instagram/status', tokenA)).json();
  assert.equal(st.accounts[0].webhookCurrent, true);
  assert.equal((await api(`/api/instagram/accounts/${IG}/resubscribe`, tokenB, { method: 'POST' })).status, 404);
  rejectFields = ['messages'];
  assert.match((await ig.subscribeAccount(acc.id, IG, 'token')).error, /Invalid field/);
  assert.equal((await one('select webhook_subscribed from ig_accounts where id = $1', [acc.id])).webhook_subscribed, false);
  rejectFields = [];
});

test('phase E: seen and typing go to Meta as sender actions; outside the window nothing is sent', async () => {
  for (const [route, action] of [['seen', 'mark_seen'], ['typing', 'typing_on']]) {
    const r = await api(`/api/instagram/conversations/${conv}/${route}`, tokenA, { method: 'POST' });
    assert.deepEqual(await r.json(), { ok: true, reason: null });
    assert.deepEqual(lastSend().body, { recipient: { id: 'IGSID1' }, sender_action: action });
  }
  await pool.query("update ig_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [conv]);
  const n = graphCalls.length;
  const r = await api(`/api/instagram/conversations/${conv}/typing`, tokenA, { method: 'POST' });
  assert.equal((await r.json()).ok, false);
  assert.equal(graphCalls.length, n);
  await pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv]);
  assert.equal((await api(`/api/instagram/conversations/${conv}/seen`, tokenB, { method: 'POST' })).status, 404);
});

test('phase E: starters and menu saved on Instagram, shown back; clearing deletes; Meta refusal shown and nothing stored', async () => {
  const put = (b, token = tokenA) => api('/api/instagram/profile', token, { method: 'PUT', body: JSON.stringify(b) });
  const n = graphCalls.length;
  const r = await put({ iceBreakers: ['What are the fees?', 'Next batch?'], menu: [{ label: 'Website', value: 'https://tnpsc.example' }, { label: 'Fees', value: 'Fees' }] });
  assert.equal(r.status, 200);
  const calls = graphCalls.slice(n).filter((c) => c.path === `/${IG}/messenger_profile`);
  assert.deepEqual(calls.map((c) => c.method), ['POST']);
  assert.deepEqual(calls[0].body, {
    platform: 'instagram',
    ice_breakers: [{ locale: 'default', call_to_actions: [{ question: 'What are the fees?', payload: 'What are the fees?' }, { question: 'Next batch?', payload: 'Next batch?' }] }],
    persistent_menu: [{ locale: 'default', call_to_actions: [{ type: 'web_url', title: 'Website', url: 'https://tnpsc.example' }, { type: 'postback', title: 'Fees', payload: 'Fees' }] }],
  });
  let got = await (await api('/api/instagram/profile', tokenA)).json();
  assert.deepEqual(got.iceBreakers, ['What are the fees?', 'Next batch?']);
  const m = graphCalls.length;
  assert.equal((await put({ iceBreakers: ['Fees?'], menu: [] })).status, 200);
  const del = graphCalls.slice(m).find((c) => c.method === 'DELETE');
  assert.deepEqual(del.body, { platform: 'instagram', fields: ['persistent_menu'] });
  profileError = '(#100) Unsupported request';
  const bad = await put({ iceBreakers: ['Changed?'], menu: [] });
  assert.equal(bad.status, 502);
  assert.match((await bad.json()).error, /Instagram refused: \(#100\) Unsupported request/);
  profileError = null;
  got = await (await api('/api/instagram/profile', tokenA)).json();
  assert.deepEqual([got.iceBreakers, got.menu], [['Fees?'], []]);
  assert.equal((await put({ iceBreakers: ['a', 'b', 'c', 'd', 'e'], menu: [] })).status, 400);
  assert.equal((await put({ iceBreakers: [], menu: [{ label: 'Site', value: 'http://insecure' }] })).status, 400);
  assert.equal((await put({ iceBreakers: ['x'.repeat(81)], menu: [] })).status, 400);
  assert.equal((await put({ iceBreakers: ['Hi'], menu: [] }, tokenB)).status, 409, 'other client has no account');
});
