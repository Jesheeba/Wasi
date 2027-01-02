// A picture's real type is checked on upload
// (build-docs/features/picture-type-check.md). Test names carry the criterion.
const PORT = 4038;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
process.env.META_APP_ID = 'app1';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { startHarness } = require('./support/automationHarness');
const media = require('../src/services/mediaHeaderService');

const bytes = (s) => Buffer.from(s.padEnd(40, 'x'), 'latin1');
const JPG = bytes('\xff\xd8\xff\xe0');
const PNG = bytes('\x89PNG\r\n\x1a\n');
const WEBP = bytes('RIFF\x42\x81\x03\x00WEBPVP8X');
const GIF = bytes('GIF89a');
const HEIC = bytes('\0\0\0\x18ftypheic');
const AVIF = bytes('\0\0\0\x1cftypavif');

let h, server, base, template, browser, page, uploads, sends, urlFile;
const realFetch = global.fetch;
const pageErrors = [];
const api = (path, form) => realFetch(`${base}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${h.token}` }, body: form });
const form = (field, buffer, name, type, data) => {
  const f = new FormData();
  if (data) f.append('data', JSON.stringify(data));
  f.append(field, new Blob([buffer], { type }), name);
  return f;
};

before(async () => {
  h = await startHarness('pictype');
  const { encrypt } = require('../src/utils/encryption');
  await h.pool.query('delete from wabas where client_id = $1', [h.clientId]);
  await h.pool.query(
    "insert into wabas (client_id, waba_id, phone_number_id, status, access_token_encrypted) values ($1, 'WPIC', 'PNPIC', 'connected', $2)",
    [h.clientId, encrypt('tok')]);
  template = (await h.pool.query(
    "insert into message_templates (client_id, name, language, category, status, body, header_type) values ($1, 'pic_tpl', 'en', 'Utility', 'approved', 'Hello.', 'IMAGE') returning id",
    [h.clientId])).rows[0];
  await h.pool.query("insert into contacts (client_id, name, phone) values ($1, 'Asha', $2)", [h.clientId, h.newPhone()]);
  global.fetch = async (url, options) => {
    const u = String(url);
    if (u.startsWith('https://93.184.216.34/')) return new Response(urlFile, { headers: { 'content-type': 'image/jpeg' } });
    if (!u.includes('graph.facebook.com')) return realFetch(url, options);
    if (u.endsWith('/media')) { uploads.push(options.body.get('type')); return Response.json({ id: `M${uploads.length}` }); }
    sends.push(u);
    return Response.json({ id: 'X', h: 'H', data: [] });
  };
  server = require('../src/app').createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${PORT}`;
});
beforeEach(() => { uploads = []; sends = []; });
after(async () => {
  global.fetch = realFetch;
  await browser?.close();
  if (server) { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }
  await h?.stop();
});

test('AC1: real JPG and PNG pass, everything else is refused by name', () => {
  assert.deepEqual(media.checkPicture(JPG), { mimeType: 'image/jpeg' });
  assert.deepEqual(media.checkPicture(PNG), { mimeType: 'image/png' });
  for (const [buf, name] of [[WEBP, 'WebP'], [GIF, 'GIF'], [HEIC, 'HEIC'], [AVIF, 'AVIF']]) {
    assert.match(media.checkPicture(buf).detail, new RegExp(`really a ${name} file`));
  }
  for (const buf of [bytes('<html>'), Buffer.alloc(0), Buffer.from([0xff])]) assert.match(media.checkPicture(buf).detail, /not a real JPG or PNG/);
});

test('AC1: video and PDF headers are checked as before', () => {
  assert.deepEqual(media.checkHeaderFile('DOCUMENT', { mimetype: 'application/pdf', size: 3, buffer: bytes('abc') }), { mimeType: 'application/pdf' });
  assert.deepEqual(media.checkHeaderFile('VIDEO', { mimetype: 'video/mp4', size: 3, buffer: bytes('abc') }), { mimeType: 'video/mp4' });
});

test('AC2: a WebP named .jpg is refused for a campaign/chat file, and never reaches Meta', async () => {
  const res = await api(`/api/templates/${template.id}/header-media`, form('file', WEBP, 'new year.jpg', 'image/jpeg'));
  assert.equal(res.status, 400);
  assert.match((await res.json()).detail, /really a WebP file.*renaming it is not enough/);
  assert.deepEqual(uploads, []);
  const { rows } = await h.pool.query('select 1 from template_media_cache where template_id = $1', [template.id]);
  assert.equal(rows.length, 0);
});

test('AC2: refused on create template, edit template, each carousel card and the profile picture', async () => {
  const data = { name: 'pic_new', category: 'Utility', language: 'en', body: 'Hello there.', header: { type: 'IMAGE' } };
  const card = { headerType: 'IMAGE', body: 'Card', buttons: [{ type: 'QUICK_REPLY', text: 'Ok' }] };
  const cards = form('cardFiles', JPG, 'a.jpg', 'image/jpeg', { name: 'pic_cards', category: 'Marketing', language: 'en', body: 'Hello there.', cards: [card, card] });
  cards.append('cardFiles', new Blob([WEBP], { type: 'image/jpeg' }), 'b.jpg');
  const edit = await realFetch(`${base}/api/templates/${template.id}`, {
    method: 'PUT', headers: { Authorization: `Bearer ${h.token}` }, body: form('headerFile', WEBP, 'a.jpg', 'image/jpeg', { body: 'Hello there.', header: { type: 'IMAGE' } }),
  });
  const results = [
    await api('/api/templates', form('headerFile', WEBP, 'a.jpg', 'image/jpeg', data)),
    await api('/api/templates', cards),
    edit,
    await api('/api/onboarding/whatsapp/business-profile/picture', form('file', WEBP, 'a.jpg', 'image/jpeg')),
  ];
  const details = [];
  for (const r of results) { assert.equal(r.status, 400); details.push((await r.json()).detail); }
  details.forEach((d) => assert.match(d, /really a WebP file/));
  assert.match(details[1], /^Card 2:/);
  assert.deepEqual([uploads, sends], [[], []]);
});

test('AC3: a PNG named .jpg is accepted and given to Meta as a PNG', async () => {
  const res = await api(`/api/templates/${template.id}/header-media`, form('file', PNG, 'poster.jpg', 'image/jpeg'));
  assert.equal(res.status, 201);
  assert.deepEqual(uploads, ['image/png']);
});

test('AC4: the same check covers a picture link from the API', async () => {
  const link = 'https://93.184.216.34/poster.jpg';
  urlFile = WEBP;
  await assert.rejects(media.fetchPublicMediaFile(link, 'IMAGE'), /headerMediaUrl: This picture is really a WebP file/);
  await assert.rejects(media.resolveMessageMediaFromUrl({ phone_number_id: 'P' }, 'tok', 'image', link), /mediaUrl: This picture/);
  assert.deepEqual(uploads, []);
  urlFile = PNG;
  assert.equal((await media.fetchPublicMediaFile(link, 'IMAGE')).mimetype, 'image/png');
});

const file = (name, buffer) => ({ name, mimeType: 'image/jpeg', buffer });
test('AC5: the campaign wizard shows why and will not go on with the default picture', async () => {
  browser = await chromium.launch();
  page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.route('http://localhost:4000/**', async (route) => route.fulfill({ response: await route.fetch({ url: route.request().url().replace('http://localhost:4000', base) }) }));
  await page.addInitScript((t) => { localStorage.setItem('client_token', t); localStorage.setItem('actor_type', 'owner'); }, h.token);
  await page.goto(`${base}/app#campaigns`);
  await page.waitForFunction(() => !document.documentElement.classList.contains('booting') && document.getElementById('view-campaigns').offsetParent !== null, null, { timeout: 20000 });
  await page.click('#open-create-broadcast-modal');
  await page.fill('#new-campaign-name', 'Pic');
  await page.evaluate(() => { const el = document.getElementById('new-campaign-template'); el.value = 'pic_tpl'; el.dispatchEvent(new Event('change', { bubbles: true })); });
  await page.click('#campaign-wizard-next');
  await page.click('#campaign-wizard-next');
  await page.setInputFiles('#new-campaign-media-file', file('a.jpg', WEBP));
  await page.waitForFunction(() => /Upload failed: This picture is really a WebP/.test(document.getElementById('new-campaign-media-status').textContent));
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/picture-refused.png` });
  await page.click('#campaign-wizard-next');
  assert.equal(await page.isVisible('#new-campaign-media-file'), true, 'stays on the content step');
  await page.setInputFiles('#new-campaign-media-file', file('a.jpg', JPG));
  await page.waitForFunction(() => /^Ready/.test(document.getElementById('new-campaign-media-status').textContent));
  await page.click('#campaign-wizard-next');
  await page.waitForSelector('#campaign-when-now', { state: 'visible' });
  assert.deepEqual(pageErrors, []);
});

test('AC5: with no new file chosen, the template default still goes through the wizard', async () => {
  await page.click('#campaign-wizard-back');
  await page.setInputFiles('#new-campaign-media-file', []);
  await page.click('#campaign-wizard-next');
  await page.waitForSelector('#campaign-when-now', { state: 'visible' });
});

test('AC5: the chat Send template box does not send after a refused picture', async () => {
  const contact = await h.one("select id, phone from contacts where client_id = $1 and name = 'Asha'", [h.clientId]);
  await h.pool.query("insert into chats (client_id, contact_id, name, phone, last_inbound_at, last_message_at) values ($1, $2, 'Asha', $3, now(), now())", [h.clientId, contact.id, contact.phone]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/app#chat`);
  await page.reload();
  await page.locator('#inbox-chat-list .chat-item', { hasText: 'Asha' }).first().click();
  await page.locator('#chat-message-input').pressSequentially('/pic');
  await page.click('.slash-picker-item[data-template-name="pic_tpl"]');
  await page.waitForSelector('#modal-send-chat-template.open');
  await page.setInputFiles('#send-chat-template-media-file', file('a.jpg', WEBP));
  await page.waitForFunction(() => /really a WebP/.test(document.getElementById('send-chat-template-media-status').textContent));
  const before = h.sends.length;
  await page.click('#send-chat-template-submit-btn');
  await page.waitForFunction(() => /is not uploaded/.test(document.getElementById('modal-send-chat-template').textContent));
  assert.equal(h.sends.length, before);
  assert.deepEqual(pageErrors, []);
});
