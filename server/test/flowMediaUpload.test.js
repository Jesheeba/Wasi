// flow-media-upload.md AC1-AC7. LOCAL Postgres; uses :4000 like every UI suite
// and needs flow-editor/dist. File storage is faked in-process, WhatsApp and
// Instagram sends are stubbed: nothing leaves this machine.
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
process.env.SUPABASE_URL = 'https://storage.example.test';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-key';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const flowEngine = require('../src/services/flowEngine');
const messagingService = require('../src/services/messagingService');
const chatsRepo = require('../src/repositories/chatsRepo');
const flowFiles = require('../src/services/flowFiles');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
const PDF = Buffer.from('%PDF-1.4 test');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const MP4 = Buffer.from('\0\0\0\x18ftypmp42');
let server, browser;
const clients = [];
const sent = [];
const stored = [];
let storageDown = false;
const realFetch = global.fetch;
const realSend = messagingService.sendChatMessage;

global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (!u.startsWith(process.env.SUPABASE_URL)) return realFetch(url, opts);
  if (u.includes('/object/sign/')) return new Response(JSON.stringify({ signedURL: `/object/sign/x/${u.split('/').pop()}?token=t` }));
  if (u.endsWith('/bucket')) return new Response('{}');
  if (storageDown) return new Response('{"message":"down"}', { status: 500 });
  stored.push({ url: u, type: opts.headers['Content-Type'] });
  return new Response('{}');
};

async function register(tag) {
  const email = `test-suite-flowmedia-${tag}-${stamp}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `__test_suite__flowmedia_${tag}`, email, password: PASSWORD }) }).then((r) => r.json());
  const c = { id: reg.client.id, token: reg.token, email };
  clients.push(c);
  return c;
}
const call = (c, path, body, method = 'POST') => fetch(`${BASE}${path}`, {
  method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.token}` }, body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));
async function upload(c, buffer, name) {
  const form = new FormData();
  if (buffer) form.append('file', new Blob([buffer]), name);
  const r = await fetch(`${BASE}/api/automation-flows/files`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}` }, body: form });
  return { status: r.status, body: await r.json() };
}
async function mediaFlow(c, name, config) {
  const flow = (await call(c, '/api/automation-flows', { name })).body;
  const node = (await call(c, `/api/automation-flows/${flow.id}/nodes`, { type: 'send_media', config })).body;
  await call(c, `/api/automation-flows/${flow.id}`, { entry_node_id: node.id }, 'PATCH');
  return { flow, node, activate: () => call(c, `/api/automation-flows/${flow.id}`, { status: 'active' }, 'PATCH') };
}

let a, b;
before(async () => {
  messagingService.sendChatMessage = async (db, clientId, chat, msg) => { sent.push(msg); return {}; };
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  a = await register('a');
  b = await register('b');
  browser = await chromium.launch();
});
after(async () => {
  messagingService.sendChatMessage = realSend;
  global.fetch = realFetch;
  if (browser) await browser.close();
  for (const c of clients) await pool.query('delete from clients where id = $1', [c.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1: PDF, photo and video are stored privately; the type comes from the file', async () => {
  for (const [buf, name, mediaType, mime] of [[PDF, 'விலை list.pdf', 'document', 'application/pdf'], [PNG, 'a.PNG', 'image', 'image/png'], [MP4, 'v.mp4', 'video', 'video/mp4']]) {
    const r = await upload(a, buf, name);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.mediaType, mediaType);
    assert.equal(r.body.name, name);
    assert.equal(stored.at(-1).type, mime);
  }
});

test('AC2: wrong, fake, empty, too large or missing files are refused with a reason', async () => {
  const before = stored.length;
  for (const [buf, name, re] of [[PDF, 'a.docx', /PDF, a JPG or PNG/], [Buffer.from('<html>'), 'a.pdf', /not a real \.pdf/], [Buffer.alloc(0), 'a.pdf', /empty/],
    [Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]), 'big.png', /at most 5 MB/], [Buffer.concat([PDF, Buffer.alloc(25 * 1024 * 1024)]), 'big.pdf', /at most 25 MB/],
    [PDF, 'constructor', /PDF, a JPG/], [null, null, /Choose a file/]]) {
    const r = await upload(a, buf, name);
    assert.equal(r.status, 400, name);
    assert.match(r.body.error, re);
  }
  assert.equal(stored.length, before);
  storageDown = true;
  const r = await upload(a, PDF, 'a.pdf');
  storageDown = false;
  assert.equal(r.status, 502);
});

test('AC3: an uploaded file is sent with a fresh private link, name and caption', async () => {
  const file = (await upload(a, PDF, 'guide.pdf')).body;
  const { flow, activate } = await mediaFlow(a, 'Sends upload', { media_type: 'document', file_id: file.id, file_name: file.name, filename: 'NUSI guide.pdf', caption: 'Hi {{customer_name}}\n\nSecond paragraph.' });
  const active = await activate();
  assert.equal(active.status, 200, JSON.stringify(active.body));
  const contact = (await call(a, '/api/contacts', { name: 'Priya', phone: `9197${String(stamp).slice(-8)}` })).body;
  const chat = await chatsRepo.findOrCreateByContact(pool, a.id, contact);
  await flowEngine.startFlow(pool, a.id, contact, chat, active.body);
  assert.equal(sent.length, 1);
  assert.match(sent[0].mediaUrl, /^https:\/\/storage\.example\.test\/storage\/v1\/object\/sign\/.*\.pdf\?token=t$/);
  assert.deepEqual({ ...sent[0], mediaUrl: null }, { type: 'document', mediaUrl: null, caption: 'Hi Priya\n\nSecond paragraph.', filename: 'NUSI guide.pdf', retryTransient: false });
  assert.ok(flow.id);
});

test('AC4: a link still works, and neither file nor link blocks activation', async () => {
  assert.equal((await (await mediaFlow(a, 'Link', { media_type: 'document', media_url: 'https://cdn.example.com/a.pdf' })).activate()).status, 200);
  assert.equal((await flowFiles.mediaForSend(a.id, { media_type: 'document', media_url: 'https://cdn.example.com/a.pdf' })).url, 'https://cdn.example.com/a.pdf');
  const none = await (await mediaFlow(a, 'None', { media_type: 'document', media_url: '' })).activate();
  assert.match(none.body.issues[0].message, /Upload a file, or enter a file link/);
});

test('AC5: another account\'s file, a missing file or the wrong type cannot be activated or sent', async () => {
  const file = (await upload(a, PDF, 'secret.pdf')).body;
  for (const [c, config, re] of [[b, { media_type: 'document', file_id: file.id }, /no longer exists/], [a, { media_type: 'image', file_id: file.id }, /does not match/], [a, { media_type: 'document', file_id: 'not-an-id' }, /no longer exists/]]) {
    const r = await (await mediaFlow(c, 'Bad file', config)).activate();
    assert.equal(r.status, 400);
    assert.match(r.body.issues[0].message, re);
  }
  await assert.rejects(flowFiles.mediaForSend(b.id, { media_type: 'document', file_id: file.id }), /no longer exists/);
});

async function openFlow(page, flowId) {
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', a.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.evaluate(() => { location.hash = '#automation'; });
  await page.click('#automation-tab-flows');
  await page.click(`[data-flow-id="${flowId}"]`);
  await page.waitForSelector('#bot-flow-editor-add-node-btn', { state: 'visible' });
}

test('AC6: Visual Editor uploads, replaces and removes a file, and shows why one is refused', async () => {
  const { flow, node } = await mediaFlow(a, 'Canvas upload', { media_type: 'image', media_url: '' });
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  await openFlow(page, flow.id);
  await page.click('[data-flow-view="canvas"]');
  assert.equal(await page.locator('#bot-flow-editor-ai-note').isVisible(), false);
  assert.equal(await page.locator('.flow-editor-subbar').isVisible(), false);
  assert.equal(await page.locator('#bot-flow-editor-issues-banner').isVisible(), false);
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  const input = frame.locator('input[type="file"]');
  const config = async () => (await call(a, `/api/automation-flows/${flow.id}`, undefined, 'GET')).body.nodes.find((n) => n.id === node.id).config;
  await input.setInputFiles({ name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('nope') });
  await frame.getByText('Upload failed: This file is not a real .pdf file.').waitFor();
  await input.setInputFiles({ name: 'NUSI guide.pdf', mimeType: 'application/pdf', buffer: PDF });
  await frame.locator('.wf-file-name', { hasText: 'NUSI guide.pdf' }).waitFor();
  assert.equal(await frame.locator('input[aria-label="File name"]').inputValue(), 'NUSI guide.pdf');
  assert.equal(await frame.locator('input[aria-label="File link"]').count(), 0);
  await page.waitForTimeout(900);
  const saved = await config();
  assert.equal(saved.media_type, 'document');
  assert.ok(saved.file_id && !('media_url' in saved));
  await frame.locator('.wf-issue-box').waitFor({ state: 'detached' });
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-canvas.png` });
  await frame.getByRole('button', { name: 'Remove' }).click();
  await frame.locator('input[aria-label="File link"]').waitFor();
  await page.waitForTimeout(900);
  assert.equal((await config()).file_id, undefined);
  await page.context().close();
});

test('AC8: message boxes keep paragraphs, also when pasted, and grow with the text', async () => {
  const text = 'Thanks for your enquiry.\n\nI have attached a short guide.\n\nThe last page has a button to book a free demo at a time that suits you, and on the call I will show you how it would work for your own clients.';
  const { flow, node } = await mediaFlow(a, 'Paragraphs', { media_type: 'document', media_url: 'https://cdn.example.com/a.pdf' });
  await call(a, `/api/automation-flows/${flow.id}/nodes`, { type: 'notify_team', config: {} });
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage();
  await openFlow(page, flow.id);
  await page.click('[data-flow-view="canvas"]');
  const frame = page.frameLocator('#bot-flow-editor-iframe');
  const caption = frame.getByLabel('Caption');
  await caption.click();
  const card = frame.locator('.wf-card', { has: caption });
  const width = (await card.boundingBox()).width;
  const before = (await caption.boundingBox()).height;
  await caption.evaluate((el, t) => { el.focus(); document.execCommand('insertText', false, t); }, text);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bye');
  await frame.getByLabel('Message for your team').fill('Call back\nToday');
  assert.ok((await caption.boundingBox()).height > before);
  assert.ok((await card.boundingBox()).width <= width + 2, 'a long line wraps, the card does not stretch');
  await page.waitForTimeout(900);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-text.png` });
  const { nodes } = (await call(a, `/api/automation-flows/${flow.id}`, undefined, 'GET')).body;
  assert.equal(nodes.find((n) => n.id === node.id).config.caption, `${text}\nBye`);
  assert.equal(nodes.find((n) => n.type === 'notify_team').config.message, 'Call back\nToday');
  await page.context().close();
});

test('AC7: List view uploads a file in Add Node', async () => {
  const flow = (await call(a, '/api/automation-flows', { name: 'List upload' })).body;
  const page = await (await browser.newContext({ viewport: { width: 1300, height: 900 } })).newPage();
  await openFlow(page, flow.id);
  await page.click('#bot-flow-editor-add-node-btn');
  await page.selectOption('#new-bot-flow-node-type', 'send_media');
  await page.setInputFiles('#new-bot-flow-node-file', { name: 'x.pdf', mimeType: 'application/pdf', buffer: Buffer.from('no') });
  await page.getByText('This file is not a real .pdf file.').waitFor();
  await page.setInputFiles('#new-bot-flow-node-file', { name: 'fees.pdf', mimeType: 'application/pdf', buffer: PDF });
  await page.getByText('Uploaded: fees.pdf').waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-list.png` });
  await page.click('#add-bot-flow-node-form button[type="submit"]');
  await page.locator('#bot-flow-editor-nodes').getByText('document: fees.pdf').waitFor();
  const { config } = (await call(a, `/api/automation-flows/${flow.id}`, undefined, 'GET')).body.nodes[0];
  assert.deepEqual({ ...config, file_id: typeof config.file_id }, { media_type: 'document', file_id: 'string', file_name: 'fees.pdf', filename: 'fees.pdf' });
  await page.context().close();
});
