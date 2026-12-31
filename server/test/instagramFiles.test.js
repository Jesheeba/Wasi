// Instagram DM files, phase A (build-docs/features/instagram-dm-rich-messages.md):
// file checks, DM byte limit, PDF/image send through private storage + a signed
// link, captions, viewing a sent file, tenant isolation. Real embedded Postgres;
// Meta (graph.facebook.com) and Supabase Storage (storage.test) faked via fetch.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const SECRET = 'test-social-app-secret';
const STAMP = Date.now();
const IG = '17841400000000077';
const STORAGE = 'https://storage.test';
const realFetch = global.fetch;
let pgServer; let server; let base; let pool; let ig;
let clientA; let tokenA; let tokenB; let agentToken; let conv;

const graphCalls = [];
const storageCalls = [];
let sendError = null;
let follows = null; // what Instagram answers to "does this person follow us?"
const json = (status, b) => ({ ok: status < 300, status, json: async () => b, text: async () => JSON.stringify(b) });

function fakeGraph(u, opts) {
  const url = new URL(u);
  const p = url.pathname.replace(/^\/v[\d.]+/, '');
  const method = opts.method || 'GET';
  const body = opts.body ? JSON.parse(opts.body) : null;
  graphCalls.push({ method, path: p, body });
  if (method === 'GET' && /is_user_follow_business/.test(url.search)) return follows === null ? json(400, { error: { message: 'no consent', code: 36103 } }) : json(200, { is_user_follow_business: follows });
  if (method === 'GET' && /^\/IGSID/.test(p)) return json(200, { username: 'customer_one' });
  if (method === 'POST' && sendError) return json(400, { error: sendError });
  if (method === 'POST' && p === `/${IG}/messages`) return json(200, { recipient_id: 'x', message_id: `mid.out.${graphCalls.length}` });
  return json(404, { error: { message: `unknown ${method} ${p}` } });
}

function fakeStorage(u, opts) {
  const p = new URL(u).pathname;
  storageCalls.push({ path: p, headers: opts.headers || {}, bytes: opts.body?.length, body: typeof opts.body === 'string' ? opts.body : null });
  if (p === '/storage/v1/bucket') return json(200, { name: 'wasi-media' });
  if (p.startsWith('/storage/v1/object/sign/')) return json(200, { signedURL: `${p.replace('/storage/v1', '')}?token=signed` });
  if (p.startsWith('/storage/v1/object/')) return json(200, { Key: p });
  return json(404, { message: 'unknown' });
}

// Meta's CDN (phase B). /gone = an expired link; /hop redirects within the CDN.
const externalCalls = [];
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(800)]);
function fakeCdn(u) {
  const p = new URL(u).pathname;
  if (p === '/gone') return new Response('expired', { status: 403 });
  if (p === '/hop') return new Response(null, { status: 302, headers: { location: 'https://scontent.cdninstagram.com/photo.jpg' } });
  if (p === '/photo.jpg') return new Response(JPG, { status: 200, headers: { 'content-type': 'image/jpeg', 'content-length': String(JPG.length) } });
  if (p === '/doc') return new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf' } });
  return new Response('nope', { status: 404 });
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 0x20)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500)]);
const sign = (raw) => `sha256=${crypto.createHmac('sha256', SECRET).update(raw).digest('hex')}`;
async function webhook(entry) {
  const raw = JSON.stringify({ object: 'instagram', entry: [{ id: IG, time: Math.floor(Date.now() / 1000), ...entry }] });
  return realFetch(`${base}/webhooks/meta-social`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': sign(raw) }, body: raw });
}
const api = (path, token, opts = {}) => realFetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
function sendFile(token, conversationId, { buffer, name, text = '' }) {
  const form = new FormData();
  form.append('channel', 'dm');
  form.append('text', text);
  form.append('file', new Blob([buffer]), name);
  return realFetch(`${base}/api/instagram/conversations/${conversationId}/reply`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
}
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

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
    if (/^https:\/\/[^/]*(cdninstagram\.com|fbsbx\.com)\//.test(u)) return fakeCdn(u);
    if (!u.startsWith('http://127.0.0.1')) { externalCalls.push(u); throw new Error(`test: unexpected external fetch ${u}`); }
    return realFetch(url, opts);
  };
  const { createApp } = require('../src/app');
  pool = require('../src/db/pool').pool;
  await pool.query('alter table clients alter column instagram_enabled set default true'); // accounts here have Instagram
  ig = require('../src/services/instagramService');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (n) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG files ${n}`, email: `igf-${n}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, b.client.id]]);
  const agent = await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [clientA, `igf-agent-${STAMP}@wasi.local`]);
  agentToken = signTeamMemberToken(agent);
  await pool.query('insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted) values ($1, $2, $3, $4)', [clientA, IG, 'tnpsc_test', encrypt('system-user-token')]);
  await webhook({ messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: 'mid.in.1', text: 'Syllabus please' } }] });
  conv = (await one('select id from ig_conversations where client_id = $1', [clientA])).id;
});

after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});

test('checkFile: PDF/PNG accepted; renamed file, oversize image, unsupported type refused', () => {
  const f = (buffer, originalname) => ig.checkFile({ buffer, originalname, size: buffer.length });
  assert.deepEqual(f(PDF, 'Syllabus.PDF'), { kind: 'file', ext: 'pdf', mime: 'application/pdf' });
  assert.equal(f(PNG, 'a.png').kind, 'image');
  assert.equal(f(Buffer.from('MZ fake exe'), 'virus.pdf').error, 'This file is not a real .pdf file.');
  assert.match(f(Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]), 'big.png').error, /at most 8 MB/);
  assert.match(f(Buffer.from('x'), 'notes.docx').error, /accept PDF/);
  assert.equal(f(Buffer.alloc(0), 'a.pdf').error, 'The file is empty.');
});

test('DM byte limit: 1000 English characters send; 400 Tamil characters (1200 bytes) are refused by Wasi, not Meta', async () => {
  const before = graphCalls.length;
  const ok = await api(`/api/instagram/conversations/${conv}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'a'.repeat(1000) }) });
  assert.equal(ok.status, 200);
  const tamil = await api(`/api/instagram/conversations/${conv}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'த'.repeat(400) }) });
  assert.equal(tamil.status, 409);
  assert.match((await tamil.json()).error, /1000 bytes/);
  assert.equal(graphCalls.filter((c) => c.method === 'POST').length - graphCalls.slice(0, before).filter((c) => c.method === 'POST').length, 1, 'only the valid DM reached Meta');
});

test('PDF send: stored privately, Meta gets a signed link, caption follows, thread shows the file, link opens for the owner only', async () => {
  storageCalls.length = 0;
  const startCalls = graphCalls.length;
  const res = await sendFile(agentToken, conv, { buffer: PDF, name: 'பாடத்திட்டம் syllabus.pdf', text: 'Here is the syllabus' });
  const out = await res.json();
  assert.equal(res.status, 200, JSON.stringify(out));
  assert.equal(out.caption.status, 'sent');

  const upload = storageCalls.find((c) => c.path.startsWith('/storage/v1/object/wasi-media/'));
  assert.match(upload.path, new RegExp(`^/storage/v1/object/wasi-media/ig/${clientA}/[0-9a-f-]{36}\\.pdf$`));
  assert.equal(upload.headers['Content-Type'], 'application/pdf');
  assert.equal(upload.headers.Authorization, 'Bearer service-key');
  assert.equal(upload.bytes, PDF.length);
  assert.equal(JSON.parse(storageCalls.find((c) => c.path === '/storage/v1/bucket').body).public, false, 'bucket is private');

  const metaSends = graphCalls.slice(startCalls).filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`);
  assert.equal(metaSends.length, 2);
  assert.equal(metaSends[0].body.message.attachment.type, 'file');
  assert.match(metaSends[0].body.message.attachment.payload.url, /^https:\/\/storage\.test\/storage\/v1\/object\/sign\/wasi-media\/ig\/.+\.pdf\?token=signed$/);
  assert.equal(metaSends[0].body.recipient.id, 'IGSID9');
  assert.deepEqual(metaSends[1].body.message, { text: 'Here is the syllabus' });

  const fileRow = await one('select * from ig_files where client_id = $1 order by created_at desc limit 1', [clientA]);
  assert.equal(fileRow.file_name, 'பாடத்திட்டம் syllabus.pdf', 'UTF-8 file name kept');
  assert.equal(fileRow.kind, 'file');
  assert.equal((await one('select file_id, status from ig_sends where id = $1', [out.id])).file_id, fileRow.id);

  const thread = await (await api(`/api/instagram/conversations/${conv}`, tokenA)).json();
  const item = thread.timeline.find((t) => t.id === out.id);
  assert.deepEqual(item.file, { id: fileRow.id, name: fileRow.file_name, kind: 'file', bytes: PDF.length });
  assert.ok(!JSON.stringify(thread).includes('storage_path') && !JSON.stringify(thread).includes('token=signed'), 'no stored path or link in the thread');

  const link = await api(`/api/instagram/files/${fileRow.id}`, agentToken);
  assert.equal(link.status, 200);
  assert.match((await link.json()).url, /^https:\/\/storage\.test\/storage\/v1\/object\/sign\/.+\?token=signed$/);
  assert.equal(JSON.parse(storageCalls[storageCalls.length - 1].body).expiresIn, 600);
  assert.equal((await api(`/api/instagram/files/${fileRow.id}`, tokenB)).status, 404, 'another client cannot open it');
  assert.equal((await api('/api/instagram/files/not-a-uuid', tokenA)).status, 404);
});

test('refusals: wrong file 400, closed DM window 409, storage not set up 409; nothing is stored', async () => {
  storageCalls.length = 0;
  const bad = await sendFile(tokenA, conv, { buffer: Buffer.from('not a pdf'), name: 'fake.pdf' });
  assert.equal(bad.status, 400);

  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const off = await sendFile(tokenA, conv, { buffer: PDF, name: 'a.pdf' });
    assert.equal(off.status, 409);
    assert.match((await off.json()).error, /not set up/);
  } finally { process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }

  await pool.query("update ig_conversations set last_inbound_at = now() - interval '25 hours' where id = $1", [conv]);
  try {
    const late = await sendFile(tokenA, conv, { buffer: PDF, name: 'a.pdf' });
    assert.equal(late.status, 409);
    assert.match((await late.json()).error, /24 hours/);
  } finally { await pool.query('update ig_conversations set last_inbound_at = now() where id = $1', [conv]); }
  assert.equal(storageCalls.length, 0, 'no upload for a refused send');
});

test('Meta refuses the file: 502 with its reason, the failed send keeps its file; an image goes as type image', async () => {
  sendError = { message: 'Media download failed', code: 100 };
  try {
    const res = await sendFile(tokenA, conv, { buffer: PNG, name: 'poster.png' });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /Media download failed/);
  } finally { sendError = null; }
  const failed = await one("select s.status, f.kind from ig_sends s join ig_files f on f.id = s.file_id where s.client_id = $1 and s.status = 'failed' order by s.created_at desc limit 1", [clientA]);
  assert.deepEqual(failed, { status: 'failed', kind: 'image' });
  const last = graphCalls.filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`).pop();
  assert.equal(last.body.message.attachment.type, 'image');
});

// --- Phase C: a DM rule sends a file ---
const uploadRuleFile = (token, buffer, name) => {
  const form = new FormData();
  form.append('file', new Blob([buffer]), name);
  return realFetch(`${base}/api/instagram/files`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
};
const rule = (token, body, id) => api(id ? `/api/instagram/rules/${id}` : '/api/instagram/rules', token, { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });

test('C: rule files: Agent cannot upload; manager upload is stored once; public-reply rules and foreign files are refused; DM byte limit applies to rules', async () => {
  assert.equal((await uploadRuleFile(agentToken, PDF, 'a.pdf')).status, 403);
  assert.equal((await uploadRuleFile(tokenA, Buffer.from('nope'), 'a.pdf')).status, 400);
  const up = await uploadRuleFile(tokenA, PDF, 'TNPSC Group 4 syllabus.pdf');
  assert.equal(up.status, 201);
  const file = await up.json();
  assert.deepEqual(Object.keys(file).sort(), ['bytes', 'id', 'kind', 'name']);
  const base1 = { name: 'Syllabus', appliesTo: 'dm', keywords: ['syllabus'], action: 'dm_reply', replyText: null, fileId: file.id };
  const ok = await rule(tokenA, base1);
  assert.equal(ok.status, 201, 'a DM rule may be file-only');
  assert.deepEqual((await ok.json()).file, { id: file.id, name: 'TNPSC Group 4 syllabus.pdf', kind: 'file', bytes: PDF.length });
  const commentRule = await rule(tokenA, { name: 'c', appliesTo: 'comment', keywords: ['x'], action: 'public_reply', replyText: 'hi', fileId: file.id });
  assert.equal(commentRule.status, 400, 'a public reply cannot carry a file');
  const otherFile = await (await uploadRuleFile(tokenB, PDF, 'b.pdf')).json();
  assert.equal(otherFile.id === undefined, false);
  // Client B has no ig account but may upload; using B's file in A's rule is refused.
  const foreign = await rule(tokenA, { ...base1, name: 'foreign', keywords: ['foreign'], fileId: otherFile.id });
  assert.equal(foreign.status, 400);
  assert.match((await foreign.json()).error, /not found/);
  const tooLong = await rule(tokenA, { ...base1, name: 'long', keywords: ['long'], replyText: 'த'.repeat(400) });
  assert.equal(tooLong.status, 400);
  assert.equal((await rule(tokenA, { name: 'empty', appliesTo: 'dm', keywords: ['empty'], action: 'dm_reply' })).status, 400, 'no text and no file');
  const listed = (await (await api('/api/instagram/rules', tokenA)).json()).rules.find((r) => r.name === 'Syllabus');
  assert.equal(listed.file.id, file.id);
});

test('C: a DM "SYLLABUS" gets the rule reply, then its PDF through a fresh signed link', async () => {
  const file = await (await uploadRuleFile(tokenA, PDF, 'Fees.pdf')).json();
  const made = await (await rule(tokenA, { name: 'Fees', appliesTo: 'dm', keywords: ['fees'], action: 'dm_reply', replyText: 'Here are our fees', fileId: file.id, priority: 50 })).json();
  const start = graphCalls.length;
  await webhook({ messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: `mid.fees.${STAMP}`, text: 'FEES' } }] });
  const sends = graphCalls.slice(start).filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`);
  assert.equal(sends.length, 2, JSON.stringify(sends));
  assert.deepEqual(sends[0].body.message, { text: 'Here are our fees' });
  assert.equal(sends[1].body.message.attachment.type, 'file');
  assert.match(sends[1].body.message.attachment.payload.url, /^https:\/\/storage\.test\/storage\/v1\/object\/sign\/wasi-media\/ig\/.+\.pdf\?token=signed$/);
  const rows = (await pool.query("select body, file_id, status, source from ig_sends where rule_id = $1 order by created_at", [made.id])).rows;
  assert.deepEqual(rows.map((r) => [r.body, r.file_id, r.status, r.source]), [['Here are our fees', null, 'sent', 'rule'], ['', file.id, 'sent', 'rule']]);
});

// --- Files on comment rules (build-docs/features/instagram-comment-rule-files.md) ---
const comment = (id, from, text) => webhook({ changes: [{ field: 'comments', value: { id, text, from: { id: from, username: from.toLowerCase() }, media: { id: '1801' } } }] });
const dm = (mid, from, message) => webhook({ messaging: [{ sender: { id: from }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, ...message } }] });
const posts = (start) => graphCalls.slice(start).filter((c) => c.method === 'POST' && c.path === `/${IG}/messages`);
async function commentRule(name, extra = {}, buffer = PDF, fileName = `${name}.pdf`) {
  const file = await (await uploadRuleFile(tokenA, buffer, fileName)).json();
  const r = await rule(tokenA, { name, appliesTo: 'comment', keywords: [name], action: 'private_reply', dmText: 'Thanks for asking!', fileId: file.id, ...extra });
  return { r, body: await r.json(), file };
}

test('Comment file AC1+AC2: the comment gets text + button, the tap gets a card that opens the PDF', async () => {
  const { r, body: made, file } = await commentRule('notes');
  assert.equal(r.status, 201, JSON.stringify(made));
  let start = graphCalls.length;
  await comment('c.notes', 'IGC1', 'notes please');
  let sent = posts(start);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body, {
    recipient: { comment_id: 'c.notes' },
    message: { text: 'Thanks for asking!\n\nTap the button or reply "PDF" to get it.', quick_replies: [{ content_type: 'text', title: 'Send me the PDF', payload: `wasi_file:${made.id}` }] },
  });
  start = graphCalls.length;
  await dm('mid.tap1', 'IGC1', { text: 'Send me the PDF', quick_reply: { payload: `wasi_file:${made.id}` } });
  sent = posts(start);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.recipient, { id: 'IGC1' });
  const card = sent[0].body.message.attachment.payload.elements[0];
  assert.equal(card.title, 'notes');
  assert.deepEqual(card.buttons.map((b) => [b.type, b.title]), [['web_url', 'Open PDF']]);
  assert.match(card.buttons[0].url, new RegExp(`^https://wasi\\.test/f/${file.id}\\.[0-9a-f]{32}$`));
  const row = await one("select file_id, status from ig_sends where rule_id = $1 and channel = 'dm'", [made.id]);
  assert.deepEqual(row, { file_id: file.id, status: 'sent' });
});

test('Comment file AC3: typing the word sends it once; another message does not; a photo uses "photo"', async () => {
  await commentRule('poster', { dmText: 'Reply photo to get the poster' }, PNG, 'poster.png');
  let start = graphCalls.length;
  await comment('c.poster', 'IGC2', 'poster');
  assert.equal(posts(start)[0].body.message.text, 'Reply photo to get the poster', 'the word is already in the text');
  start = graphCalls.length;
  await dm('mid.t1', 'IGC2', { text: 'where are you located' });
  assert.equal(posts(start).length, 0);
  await dm('mid.t2', 'IGC2', { text: 'Photo pls' });
  assert.equal(posts(start).length, 1);
  assert.equal(posts(start)[0].body.message.attachment.type, 'image');
  await dm('mid.t3', 'IGC2', { text: 'nice photo' });
  assert.equal(posts(start).length, 1, 'already delivered');
});

test('Comment file AC4: Meta refuses the button: the text goes alone and "PDF" still works', async () => {
  await commentRule('guide');
  const fake = global.fetch;
  global.fetch = async (u, o = {}) => (String(u).includes('graph.facebook.com') && /quick_replies/.test(o.body || '')
    ? json(400, { error: { message: 'Invalid parameter', code: 100 } }) : fake(u, o));
  const start = graphCalls.length;
  try { await comment('c.guide', 'IGC3', 'guide'); } finally { global.fetch = fake; }
  assert.deepEqual(posts(start)[0].body.message, { text: 'Thanks for asking!\n\nTap the button or reply "PDF" to get it.' });
  await dm('mid.g1', 'IGC3', { text: 'pdf' });
  assert.match(posts(start)[1].body.message.text, /^guide\nhttps:\/\/wasi\.test\/f\//, 'typed: a link, because cards do not show on a computer');
});

test('Comment file AC8: Meta refuses the card: the PDF itself is sent, and nobody is flagged', async () => {
  const { body: made } = await commentRule('sheet');
  const fake = global.fetch;
  global.fetch = async (u, o = {}) => (String(u).includes('graph.facebook.com') && /generic/.test(o.body || '')
    ? json(400, { error: { message: 'Invalid parameter', code: 100 } }) : fake(u, o));
  const start = graphCalls.length;
  try { await dm('mid.s1', 'IGC7', { text: 'Send me the PDF', quick_reply: { payload: `wasi_file:${made.id}` } }); } finally { global.fetch = fake; }
  assert.equal(posts(start)[0].body.message.attachment.type, 'file');
  assert.equal((await one("select ai_handover_reason as why from ig_conversations where ig_user_id = 'IGC7'")).why, null);
});

test('PDF page AC9: opens without login, names the file and account; wrong signature, unknown file and a photo are 404; Download keeps the name', async () => {
  const { publicFileUrl } = require('../src/routes/publicFile');
  const pathOf = (id) => new URL(publicFileUrl(id)).pathname;
  const file = await (await uploadRuleFile(tokenA, PDF, 'Fee-list_<2027>.pdf')).json();
  const r = await realFetch(base + pathOf(file.id));
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(html, /<h1>Fee list &lt;2027&gt;<\/h1>/);
  assert.match(html, /@tnpsc_test/);
  assert.match(html, /noindex/);
  const p = pathOf(file.id);
  assert.equal((await realFetch(`${base}${p.slice(0, -1)}${p.endsWith('0') ? '1' : '0'}`)).status, 404);
  assert.equal((await realFetch(`${base}/f/${file.id}`)).status, 404);
  assert.equal((await realFetch(base + pathOf(crypto.randomUUID()))).status, 404);
  const photo = await (await uploadRuleFile(tokenA, PNG, 'a.png')).json();
  assert.equal((await realFetch(base + pathOf(photo.id))).status, 404);
  const d = await realFetch(`${base}${p}?download=1`, { redirect: 'manual' });
  assert.equal(d.status, 302);
  assert.match(d.headers.get('location'), /token=signed&download=Fee-list_%3C2027%3E\.pdf$/);
});

test('Comment file AC5: a failed file, a paused account and a removed rule each flag the person', async () => {
  const { body: made } = await commentRule('plan');
  const needs = async (id) => (await one('select ai_handover_reason as why from ig_conversations where client_id = $1 and ig_user_id = $2', [clientA, id])).why;
  const tap = (mid, from) => dm(mid, from, { text: 'Send me the PDF', quick_reply: { payload: `wasi_file:${made.id}` } });
  sendError = { message: 'Could not fetch the file', code: 100 };
  try { await tap('mid.p1', 'IGC4'); } finally { sendError = null; }
  assert.match(await needs('IGC4'), /could not be sent/);
  await pool.query('insert into ig_settings (client_id, auto_paused) values ($1, true) on conflict (client_id) do update set auto_paused = true', [clientA]);
  const start = graphCalls.length;
  try { await tap('mid.p2', 'IGC5'); } finally { await pool.query('update ig_settings set auto_paused = false where client_id = $1', [clientA]); }
  assert.equal(posts(start).length, 0);
  assert.match(await needs('IGC5'), /could not be sent/);
  await api(`/api/instagram/rules/${made.id}`, tokenA, { method: 'DELETE' });
  await tap('mid.p3', 'IGC6');
  assert.match(await needs('IGC6'), /removed/);
  assert.equal(posts(start).length, 0);
});

test('Comment file AC6: a DM that leaves no room for the added line is refused, unless it names the word', async () => {
  const long = await commentRule('long1', { dmText: 'a'.repeat(990) });
  assert.equal(long.r.status, 400);
  assert.match(long.body.error, /too long/);
  assert.equal((await commentRule('long2', { dmText: `PDF ${'a'.repeat(990)}` })).r.status, 201);
});

const texts = (start) => posts(start).map((c) => c.body.message.text || c.body.message.attachment?.payload?.text || c.body.message.attachment?.payload?.elements?.[0]?.title || c.body.message.attachment?.type);
const tapFile = (mid, from, id) => dm(mid, from, { text: 'tap', quick_reply: { payload: `wasi_file:${id}` } });

const invites = (start) => posts(start).filter((c) => c.body.message.attachment?.payload?.buttons?.[0]?.url === 'https://www.instagram.com/tnpsc_test/');
test('Invite AC1: the file always goes; then people who do not follow are invited, followers are not', async () => {
  // These tests send more than the default 30 automatic replies an hour.
  await pool.query('insert into ig_settings (client_id, hourly_cap, daily_cap) values ($1, 200, 1000) on conflict (client_id) do update set hourly_cap = 200, daily_cap = 1000', [clientA]);
  const { r, body: made } = await commentRule('gf', { inviteFollow: true, inviteText: 'Follow us please' });
  assert.equal(r.status, 201, JSON.stringify(made));
  follows = false;
  let start = graphCalls.length;
  await tapFile('g1', 'IGG1', made.id);
  assert.deepEqual(texts(start), ['gf', 'Follow us please']);
  assert.equal(invites(start).length, 1, 'the profile is the button');
  follows = true;
  start = graphCalls.length;
  await tapFile('g2', 'IGG2', made.id);
  assert.deepEqual(texts(start), ['gf']);
  follows = null; // Instagram won't say: inviting is harmless
  start = graphCalls.length;
  await tapFile('g3', 'IGG3', made.id);
  assert.equal(invites(start).length, 1);
});

test('Reminder AC2+AC3: goes once to people who went quiet; a message from them, a team reply, or a rule switched off stops it', async () => {
  const { sendDueReminders } = require('../src/services/igAutomation');
  const { body: made } = await commentRule('grem', { reminderHours: 20, reminderText: 'Any questions?' });
  assert.equal(made.reminderHours, 20);
  const conv = (id) => one('select *, extract(epoch from remind_at - now()) / 3600 as h from ig_conversations where ig_user_id = $1', [id]);
  const due = () => pool.query('update ig_conversations set remind_at = now() - interval \'1 minute\' where remind_at is not null');
  for (const id of ['IGR1', 'IGR2', 'IGR3']) await tapFile(`r${id}`, id, made.id);
  assert.ok(Math.abs(Number((await conv('IGR1')).h) - 20) < 0.1);
  let start = graphCalls.length;
  await sendDueReminders();
  assert.equal(posts(start).length, 0, 'not due yet');
  await dm('r2b', 'IGR2', { text: 'thanks' });
  assert.equal((await conv('IGR2')).remind_at, null);
  const reply = await api(`/api/instagram/conversations/${(await conv('IGR3')).id}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: 'Hello from the team' }) });
  assert.ok(reply.ok, await reply.text());
  assert.equal((await conv('IGR3')).remind_at, null);
  await due();
  start = graphCalls.length;
  await Promise.all([sendDueReminders(), sendDueReminders()]);
  assert.deepEqual(posts(start).map((c) => [c.body.recipient.id, c.body.message.text]), [['IGR1', 'Any questions?']]);
  await tapFile('r4', 'IGR4', made.id);
  await pool.query('update ig_rules set enabled = false where id = $1', [made.id]);
  await due();
  start = graphCalls.length;
  await sendDueReminders();
  assert.equal(posts(start).length, 0);
  assert.equal((await conv('IGR4')).remind_at, null);
});

test('Reminder AC4: over 24 hours after their last message nothing is sent, and the reason is recorded', async () => {
  const { sendDueReminders } = require('../src/services/igAutomation');
  const { body: made } = await commentRule('glate', { reminderHours: 22 });
  await tapFile('l1', 'IGL1', made.id);
  await pool.query("update ig_conversations set remind_at = now(), last_inbound_at = now() - interval '25 hours' where ig_user_id = 'IGL1'");
  const start = graphCalls.length;
  await sendDueReminders();
  assert.equal(posts(start).length, 0);
  assert.match((await one("select reason from ig_sends where rule_id = $1 and status = 'skipped'", [made.id])).reason, /24 hours/);
});

const readyBody = { kind: 'fees', intro: 'Which course?', question: 'Choose:', numberText: 'Your number?', thanks: 'Thank you!',
  options: [{ title: 'Spoken English', text: 'Rs 5,000' }, { title: 'Tally', text: 'Rs 8,000' }] };
const ready = (body, token = tokenA) => api('/api/instagram/ready-made', token, { method: 'POST', body: JSON.stringify(body) });
test('Ready-made AC5: a fees enquiry runs from a comment to the number, the thanks and the team alert', async () => {
  const res = await ready(readyBody);
  const { flow } = await res.json();
  assert.equal(res.status, 201, JSON.stringify(flow));
  assert.deepEqual(await one('select name, status, channel from automation_flows where id = $1', [flow.id]), { name: 'Fees enquiry', status: 'active', channel: 'instagram' });
  assert.equal((await rule(tokenA, { name: 'fees', appliesTo: 'comment', keywords: ['feesplease'], action: 'start_flow', flowId: flow.id, priority: 95 })).status, 201);
  const start = graphCalls.length;
  await comment('c.ready1', 'IGF1', 'feesplease');
  assert.deepEqual(texts(start), ['Which course?']);
  await dm('f1', 'IGF1', { text: 'hi' });
  assert.match(texts(start)[1], /^Choose:/);
  await dm('f2', 'IGF1', { text: 'Tally', quick_reply: { payload: 'opt_2' } });
  assert.deepEqual(texts(start).slice(2), ['Rs 8,000', 'Your number?']);
  await dm('f3', 'IGF1', { text: '98765 22222' });
  assert.deepEqual(texts(start).slice(4), ['Thank you!']);
  const c = await one("select v.ai_handover_reason as why, c.phone from ig_conversations v join contacts c on c.id = v.contact_id where v.ig_user_id = 'IGF1'");
  assert.equal(c.phone, '919876522222');
  assert.match(c.why, /fees enquiry/);
});

test('Ready-made AC6: a demo works without answers, and typing something else still reaches the number question', async () => {
  const { flow } = await (await ready({ ...readyBody, kind: 'demo', options: [{ title: 'Morning' }, { title: 'Evening' }] })).json();
  await rule(tokenA, { name: 'demo', appliesTo: 'comment', keywords: ['demoplease'], action: 'start_flow', flowId: flow.id, priority: 95 });
  const start = graphCalls.length;
  await comment('c.ready2', 'IGF2', 'demoplease');
  await dm('d1', 'IGF2', { text: 'yes' });
  await dm('d2', 'IGF2', { text: 'sunday is better' });
  assert.equal(texts(start)[2], 'Your number?');
});

test('Ready-made AC7: missing fees, two equal choices, a message too long and an unknown kind are refused', async () => {
  for (const bad of [{ options: [{ title: 'A' }] }, { options: [{ title: 'A', text: 'x' }, { title: 'a', text: 'y' }] }, { intro: 'த'.repeat(400) }, { kind: 'x' }, { options: [] }]) {
    assert.equal((await ready({ ...readyBody, ...bad })).status, 400, JSON.stringify(bad).slice(0, 80));
  }
});

test('Gates AC3+AC4: the WhatsApp number is saved as a contact, then the file; a bad answer is asked once more, then the file goes; known people are not asked', async () => {
  const { body: made } = await commentRule('gw', { askWhatsapp: true, whatsappText: 'Your WhatsApp number?' });
  let start = graphCalls.length;
  await tapFile('w1', 'IGW1', made.id);
  assert.deepEqual(texts(start), ['Your WhatsApp number?']);
  await dm('w2', 'IGW1', { text: '98765 43210' });
  assert.match(texts(start)[1], /^gw\nhttps:/);
  const c = await one("select c.phone, c.opt_in_status from ig_conversations v join contacts c on c.id = v.contact_id where v.ig_user_id = 'IGW1'");
  assert.deepEqual(c, { phone: '919876543210', opt_in_status: 'unknown' });
  start = graphCalls.length;
  await tapFile('w3', 'IGW1', made.id);
  assert.deepEqual(texts(start), ['gw'], 'not asked again');
  start = graphCalls.length;
  await tapFile('w4', 'IGW2', made.id);
  await dm('w5', 'IGW2', { text: 'no thanks' });
  assert.match(texts(start)[1], /doesn't look like a WhatsApp number/);
  await dm('w6', 'IGW2', { text: 'no' });
  assert.match(texts(start)[2], /^gw\nhttps:/);
});

test('Gates AC5: number, then file, then the cards with buttons, then the invitation', async () => {
  const cards = [{ title: 'What next?', buttons: [{ label: 'Free trial', value: 'https://auratel.in' }, { label: 'Chat on WhatsApp', value: 'https://wa.me/919000000000' }, { label: 'Talk to us', value: 'Talk to us' }] }];
  const { r, body: made } = await commentRule('gall', { inviteFollow: true, askWhatsapp: true, cards });
  assert.equal(r.status, 201, JSON.stringify(made));
  follows = false;
  const start = graphCalls.length;
  await tapFile('a1', 'IGA1', made.id);
  await dm('a3', 'IGA1', { text: '+91 98765 11111' });
  const t = texts(start);
  assert.equal(t.length, 4, JSON.stringify(t));
  assert.match(t[0], /WhatsApp number/);
  assert.match(t[1], /^gall\n/);
  assert.equal(t[2], 'What next?');
  assert.match(t[3], /^Follow us for more/);
  assert.deepEqual(posts(start)[2].body.message.attachment.payload.elements[0].buttons.map((b) => b.type), ['web_url', 'web_url', 'postback']);
  follows = null;
});

test('Gates AC6: number, invitation, reminder and cards on a comment rule need a file', async () => {
  const b = { name: 'nofile', appliesTo: 'comment', keywords: ['nofile'], action: 'private_reply', dmText: 'hi' };
  assert.equal((await rule(tokenA, { ...b, askWhatsapp: true })).status, 400);
  assert.equal((await rule(tokenA, { ...b, inviteFollow: true })).status, 400);
  assert.equal((await rule(tokenA, { ...b, reminderHours: 3 })).status, 400);
  assert.equal((await rule(tokenA, { ...b, cards: [{ title: 'x' }] })).status, 400);
});

test('Turns AC1+AC2: public reply and DM each rotate per person, then start again; a held-back reply uses no turn', async () => {
  const made = await (await rule(tokenA, { name: 'turns', appliesTo: 'comment', keywords: ['turns'], action: 'both', priority: 90,
    replyText: 'P1', replyVariants: ['P2', 'P3'], dmText: 'D1', dmVariants: ['D2'] })).json();
  assert.deepEqual([made.replyVariants, made.dmVariants], [['P2', 'P3'], ['D2']]);
  const says = async (n, who = `IGT${n}`) => {
    const start = graphCalls.length;
    await comment(`c.turn${n}`, who, 'turns');
    return posts(start).map((c) => c.body.message.text);
  };
  const dms = [];
  for (const n of [1, 2]) dms.push(...await says(n));
  assert.deepEqual(await says(3, 'IGT2'), [], 'the same person inside 10 minutes gets nothing');
  for (const n of [4, 5]) dms.push(...await says(n));
  assert.deepEqual(dms, ['D1', 'D2', 'D1', 'D2']);
  const pub = (await pool.query("select body from ig_sends where rule_id = $1 and channel = 'public' and status <> 'skipped' order by created_at", [made.id])).rows;
  assert.deepEqual(pub.map((r) => r.body), ['P1', 'P2', 'P3', 'P1']);
});

test('Turns AC3: extra replies are checked like the first: length, a missing first reply, more than 10', async () => {
  const b = { name: 'tv', appliesTo: 'comment', keywords: ['tv'], action: 'both', replyText: 'a', dmText: 'b' };
  assert.equal((await rule(tokenA, { ...b, dmVariants: ['த'.repeat(400)] })).status, 400);
  assert.equal((await rule(tokenA, { ...b, replyVariants: Array(10).fill('x') })).status, 400);
  assert.equal((await rule(tokenA, { ...b, action: 'public_reply', dmText: null, dmVariants: ['x'] })).status, 400);
  assert.equal((await rule(tokenA, { ...b, appliesTo: 'dm', action: 'dm_reply', dmText: null, replyText: null, replyVariants: ['x'] })).status, 400);
});

// --- Phase B: media a person sends ---
test('B: a DM with a photo, a PDF, a shared post, a view-once photo and a non-Meta link: media copied, links kept, bad link refused', async () => {
  const media = require('../src/services/igInboundMedia');
  storageCalls.length = 0;
  externalCalls.length = 0;
  const mid = `mid.media.${STAMP}`;
  await webhook({ messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid, attachments: [
    { type: 'image', payload: { url: 'https://lookaside.fbsbx.com/hop' } },
    { type: 'file', payload: { url: 'https://lookaside.fbsbx.com/doc' } },
    { type: 'share', payload: { url: 'https://www.instagram.com/p/ABC123/' } },
    { type: 'ephemeral' },
    { type: 'image', payload: { url: 'https://169.254.169.254/latest/meta-data' } },
  ] } }] });
  await media.settle();
  assert.deepEqual(externalCalls, [], 'the non-Meta link was never fetched');
  const ev = await one('select * from ig_events where provider_id = $1', [mid]);
  const [photo, doc, share, once, evil] = ev.attachments;
  assert.equal(photo.kind, 'image');
  assert.ok(photo.fileId && doc.fileId, JSON.stringify(ev.attachments));
  assert.equal(doc.kind, 'file');
  assert.deepEqual(share, { type: 'share', url: 'https://www.instagram.com/p/ABC123/' }, 'a shared post stays a link');
  assert.deepEqual(once, { type: 'ephemeral', url: null });
  assert.match(evil.error, /Not a Meta media link/);
  const files = (await pool.query("select storage_path, mime, kind, bytes, created_by from ig_files where id = any($1) order by kind desc", [[photo.fileId, doc.fileId]])).rows;
  assert.deepEqual(files.map((f) => [f.mime, f.kind, f.bytes, f.created_by]), [['image/jpeg', 'image', JPG.length, 'instagram'], ['application/pdf', 'file', PDF.length, 'instagram']]);
  assert.ok(files.every((f) => f.storage_path.startsWith(`ig/${clientA}/in/`)));

  const thread = await (await api(`/api/instagram/conversations/${conv}`, tokenA)).json();
  const item = thread.timeline.find((t) => t.id === ev.id);
  assert.equal(item.attachments[0].fileId, photo.fileId);
  assert.equal(item.attachments[0].url, null, 'stored media is not exposed by Meta link');
  assert.equal(item.attachments[2].url, 'https://www.instagram.com/p/ABC123/');
  assert.equal((await api(`/api/instagram/files/${photo.fileId}`, tokenA)).status, 200, 'received media opens through /files');
  const list = await (await api('/api/instagram/conversations', tokenA)).json();
  assert.match(list.conversations.find((c) => c.id === conv).lastText, /^Photo, File, Shared post/);
});

test('B: an expired Meta link is recorded as not saved; storage off leaves Meta links untouched', async () => {
  const media = require('../src/services/igInboundMedia');
  const mid1 = `mid.gone.${STAMP}`;
  await webhook({ messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: mid1, attachments: [{ type: 'audio', payload: { url: 'https://scontent.cdninstagram.com/gone' } }] } }] });
  await media.settle();
  assert.match((await one('select attachments from ig_events where provider_id = $1', [mid1])).attachments[0].error, /403/);
  const saved = process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  try {
    const mid2 = `mid.nostore.${STAMP}`;
    await webhook({ messaging: [{ sender: { id: 'IGSID9' }, recipient: { id: IG }, timestamp: Date.now(), message: { mid: mid2, attachments: [{ type: 'image', payload: { url: 'https://scontent.cdninstagram.com/photo.jpg' } }] } }] });
    await media.settle();
    assert.deepEqual((await one('select attachments from ig_events where provider_id = $1', [mid2])).attachments, [{ type: 'image', url: 'https://scontent.cdninstagram.com/photo.jpg' }]);
  } finally { process.env.SUPABASE_SERVICE_ROLE_KEY = saved; }
});

// --- A DM from a comment, with a file (build-docs/features/instagram-dm-from-comment.md) ---
const personOf = (igUser) => one('select * from ig_conversations where client_id = $1 and ig_user_id = $2', [clientA, igUser]);
const chatOf = async (id, token = tokenA) => (await api(`/api/instagram/conversations/${id}`, token)).json();

test('DM from comment AC1+AC2: the closed chat names the newest comment a DM can still answer, or none', async () => {
  await comment('c.dc1', 'DC1', 'first');
  await comment('c.dc2', 'DC1', 'second');
  const { id } = await personOf('DC1');
  const ids = Object.fromEntries((await pool.query('select id, text from ig_events where conversation_id = $1', [id])).rows.map((e) => [e.text, e.id]));
  assert.deepEqual((await chatOf(id)).dmComment, { eventId: ids.second, text: 'second' });
  await pool.query('update ig_events set deleted_at = now() where id = $1', [ids.second]);
  assert.equal((await chatOf(id)).dmComment.eventId, ids.first, 'a deleted comment is not offered');
  const reply = () => api(`/api/instagram/conversations/${id}/reply`, tokenA, { method: 'POST', body: JSON.stringify({ channel: 'private', eventId: ids.first, text: 'Hello' }) });
  assert.equal((await reply()).status, 200);
  assert.equal((await chatOf(id)).dmComment, null, 'one DM for each comment');
  await pool.query("delete from ig_sends where conversation_id = $1", [id]);
  await pool.query("update ig_events set occurred_at = now() - interval '8 days' where id = $1", [ids.first]);
  assert.equal((await chatOf(id)).dmComment, null, 'older than 7 days');
  await pool.query('update ig_events set occurred_at = now() where id = $1', [ids.first]);
  await dm('mid.dc1', 'DC1', { text: 'hi' });
  const open = await chatOf(id);
  assert.deepEqual([open.dmOpen, open.dmComment], [true, null], 'the open box needs no comment');
});

const LINE = (word) => `Tap the button or reply "${word}" to get it.`;
// Somebody comments and the team answers by DM with a file.
async function offerFile(person, { text = 'Our price list', buffer = PDF, name = `${person}.pdf`, token = tokenA, note = 'Link' } = {}) {
  await comment(`c.${person}`, person, note);
  const event = await one('select * from ig_events where provider_id = $1', [`c.${person}`]);
  const send = () => {
    const form = new FormData();
    form.append('channel', 'private'); form.append('eventId', event.id); form.append('text', text);
    form.append('file', new Blob([buffer]), name);
    return realFetch(`${base}/api/instagram/conversations/${event.conversation_id}/reply`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
  };
  const start = graphCalls.length;
  return { event, id: event.conversation_id, r: await send(), sent: posts(start), send, payload: `wasi_file:c:${event.id}` };
}
const tapFor = (o, person, mid) => dm(mid, person, { text: 'Send me the PDF', quick_reply: { payload: o.payload } });
const offerIn = (chat) => chat.timeline.filter((t) => t.channel === 'private').map((t) => t.offer);

test('DM from comment AC4+AC5+AC8: text and button go, never the file; a tap brings it once; the chat says so', async () => {
  const o = await offerFile('OF1');
  assert.equal(o.r.status, 200);
  assert.deepEqual(o.sent.map((c) => c.body), [{ recipient: { comment_id: 'c.OF1' }, message: { text: `Our price list\n\n${LINE('PDF')}`, quick_replies: [{ content_type: 'text', title: 'Send me the PDF', payload: o.payload }] } }]);
  assert.deepEqual(offerIn(await chatOf(o.id)), ['open']);
  await pool.query("update ig_conversations set last_human_reply_at = null, ai_handover_reason = 'waits' where id = $1", [o.id]);
  await comment('c.OF1b', 'OF1', 'and the colours?');
  const start = graphCalls.length;
  await Promise.all([tapFor(o, 'OF1', 'mid.of1'), tapFor(o, 'OF1', 'mid.of1b')]);
  await tapFor(o, 'OF1', 'mid.of1c');
  const sent = posts(start);
  assert.equal(sent.length, 1, 'tapped three times, one file');
  assert.deepEqual(sent[0].body.recipient, { id: 'OF1' });
  assert.equal(sent[0].body.message.attachment.payload.elements[0].title, 'OF1');
  assert.deepEqual(offerIn(await chatOf(o.id)), ['sent']);
  const p = await personOf('OF1');
  assert.deepEqual([p.last_human_reply_at, p.ai_handover_reason], [null, 'waits'], 'fetching a file is not a new action of the team');
  const { items } = await (await api('/api/instagram/engage?view=todo', tokenA)).json();
  assert.deepEqual(items.filter((i) => i.conversationId === o.id).map((i) => i.text), ['and the colours?'], 'a later comment still waits for an answer');
});

test('DM from comment AC5: the word brings the file as a link, other answers nothing; paused automations do not hold it back; no text is needed', async () => {
  const o = await offerFile('OF2', { text: '' });
  assert.equal(o.sent[0].body.message.text, `Here is the file for you.\n\n${LINE('PDF')}`);
  await pool.query('insert into ig_settings (client_id, auto_paused) values ($1, true) on conflict (client_id) do update set auto_paused = true', [clientA]);
  const start = graphCalls.length;
  try {
    await dm('mid.of2', 'OF2', { text: 'who are you?' });
    assert.equal(posts(start).length, 0);
    await dm('mid.of2b', 'OF2', { text: 'pdf please' });
    assert.match(posts(start)[0].body.message.text, /^OF2\nhttps:\/\/wasi\.test\/f\//);
    await dm('mid.of2c', 'OF2', { text: 'nice pdf' });
    assert.equal(posts(start).length, 1);
  } finally { await pool.query('update ig_settings set auto_paused = false where client_id = $1', [clientA]); }
});

test('DM from comment AC6: Meta refuses the button: the text goes alone and the word still works, here for a photo', async () => {
  const fake = global.fetch;
  global.fetch = async (u, o = {}) => (String(u).includes('graph.facebook.com') && /quick_replies/.test(o.body || '')
    ? json(400, { error: { message: 'Invalid parameter', code: 100 } }) : fake(u, o));
  let o; try { o = await offerFile('OF3', { buffer: PNG, name: 'colours.png' }); } finally { global.fetch = fake; }
  assert.equal(o.r.status, 200);
  assert.deepEqual(o.sent[0].body.message, { text: `Our price list\n\n${LINE('photo')}` });
  const start = graphCalls.length;
  await dm('mid.of3', 'OF3', { text: 'Photo' });
  assert.equal(posts(start)[0].body.message.attachment.type, 'image');
});

test('DM from comment AC7: with an offer of a rule and one of the team, each button brings its own file; the word brings the newest', async () => {
  const { body: made } = await commentRule('brochure');
  await comment('c.two', 'OF4', 'brochure');
  const o = await offerFile('OF4', { name: 'Team list.pdf', note: 'and prices' });
  const start = graphCalls.length;
  const titles = () => posts(start).map((c) => c.body.message.attachment?.payload.elements[0].title || c.body.message.text.split('\n')[0]);
  await dm('mid.of4', 'OF4', { text: 'pdf' });
  assert.deepEqual(titles(), ['Team list']);
  await dm('mid.of4b', 'OF4', { text: 'Send me the PDF', quick_reply: { payload: `wasi_file:${made.id}` } });
  assert.deepEqual(titles(), ['Team list', 'brochure']);
  await tapFor(o, 'OF4', 'mid.of4c');
  assert.equal(posts(start).length, 2);
});

test('DM from comment, edge cases: refused before the file is stored; STOP; a failed delivery and another chat', async () => {
  const uploads = () => storageCalls.filter((c) => c.path.startsWith('/storage/v1/object/ig')).length + storageCalls.filter((c) => /\/object\/wasi-media\//.test(c.path)).length;
  const o = await offerFile('OF5');
  let before = uploads();
  assert.ok(before > 0);
  const again = await o.send();
  assert.deepEqual([again.status, (await again.json()).error], [409, 'This comment already got its one private reply.']);
  const long = await offerFile('OF6', { text: 'x'.repeat(980) });
  assert.equal(long.r.status, 409, 'too long with the added line');
  assert.match((await long.r.json()).error, /Too long/);
  assert.equal(uploads(), before, 'nothing stored');
  assert.equal((await (await offerFile('OF7', { token: tokenB })).r).status, 404, "another client's chat");
  const start = graphCalls.length;
  await dm('mid.x', 'OF7', { text: 'Send me the PDF', quick_reply: { payload: o.payload } });
  assert.equal(posts(start).length, 0, 'the offer belongs to the chat it was made in');
  assert.match((await personOf('OF7')).ai_handover_reason, /not there any more/);
  // Refused by Meta on delivery: the team is told.
  sendError = { message: 'nope', code: 100 };
  try { await tapFor(o, 'OF5', 'mid.of5'); } finally { sendError = null; }
  assert.equal((await personOf('OF5')).ai_handover_reason, 'Asked for a file that could not be sent');
  assert.deepEqual(offerIn(await chatOf(o.id)), ['open']);
  // STOP, then the word: nothing goes out.
  await dm('mid.of5s', 'OF5', { text: 'STOP' });
  const after = graphCalls.length;
  await tapFor(o, 'OF5', 'mid.of5t');
  assert.equal(posts(after).length, 0);
});
