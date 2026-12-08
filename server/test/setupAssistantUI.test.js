// Setup assistant drawer (build-docs/features/agentic-onboarding.md, step 3).
// Test names carry the acceptance criterion they cover. Uses :4000 like every
// UI suite; run serially, against a LOCAL Postgres (the DB guard refuses the
// shared one). Nothing reaches Anthropic or Meta: model.callTools and the
// business profile service are stubbed on their module objects (the app runs
// in this process).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const PORT = 4000;
process.env.ALLOWED_ORIGINS = `http://localhost:${PORT}`;
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const model = require('../src/services/aiAgent/model');
const businessProfile = require('../src/services/businessProfileService');

const BASE = `http://localhost:${PORT}`;
const stamp = Date.now();
const PASSWORD = 'test-suite-password-12345';
let server, browser, client;
const original = { callTools: model.callTools, getProfile: businessProfile.getProfile, updateProfile: businessProfile.updateProfile };
const profileUpdates = [];

let toolSeq = 0;
const toolUse = (name, input) => ({ type: 'tool_use', id: `toolu_ui_${++toolSeq}`, name, input });
function stubModel(...answers) {
  model.callTools = async () => {
    const a = answers.length > 1 ? answers.shift() : answers[0];
    return { content: a.content, stopReason: a.stop, tokensIn: 3000, tokensOut: 300, costPaise: 79 };
  };
}

async function login() {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 1000 } });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/app`);
  await page.fill('#login-email', client.email);
  await page.fill('#login-password', PASSWORD);
  await page.click('#login-form button[type="submit"]');
  await page.waitForSelector('#app-shell', { state: 'visible' });
  await page.waitForFunction(() => location.hash === '#home');
  return { ctx, page };
}

before(async () => {
  server = createApp().listen(PORT);
  await new Promise((r) => server.once('listening', r));
  const email = `test-suite-setupui-${stamp}@wasi.local`;
  const reg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: '__test_suite__setupui', email, password: PASSWORD }),
  }).then((r) => r.json());
  client = { email, id: reg.client.id };
  process.env.AI_BUILDER_CLIENT_IDS = client.id;
  process.env.ANTHROPIC_API_KEY = 'test-platform-key';
  businessProfile.getProfile = async () => ({ connected: true, profile: { about: 'Old about line' } });
  businessProfile.updateProfile = async (c, data) => { profileUpdates.push(data); return { fields: Object.keys(data) }; };
  browser = await chromium.launch();
});

after(async () => {
  model.callTools = original.callTools;
  businessProfile.getProfile = original.getProfile;
  businessProfile.updateProfile = original.updateProfile;
  delete process.env.AI_BUILDER_CLIENT_IDS;
  delete process.env.ANTHROPIC_API_KEY;
  if (browser) await browser.close();
  await pool.query('delete from audit_log where actor_id = $1 or target = $2', [client.id, client.id]).catch(() => {});
  await pool.query('delete from clients where id = $1', [client.id]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test('AC1 chat on Home: suggestions arrive as cards; apply, edit+apply, owner profile apply, and a template opens prefilled', async () => {
  stubModel(
    {
      stop: 'tool_use',
      content: [
        toolUse('propose_tags', { tags: [{ name: 'New enquiry' }, { name: 'Class 10' }] }),
        toolUse('propose_templates', { templates: [{ name: 'fee_reminder', category: 'Utility', language: 'en', body: 'Hello {{student_name}}, your fee for this term is due soon. Please pay at the office.', samples: [{ param: 'student_name', value: 'Priya' }] }] }),
        toolUse('propose_business_profile', { about: 'Class 10 and 12 coaching in Madurai', description: null }),
      ],
    },
    { stop: 'end_turn', content: [{ type: 'text', text: 'I suggested two tags, a template and a profile line.' }] },
  );
  const { ctx, page } = await login();
  await page.waitForSelector('#home-setup-assistant:not([hidden])');
  await page.click('#open-setup-assistant');
  await page.waitForSelector('#modal-setup-assistant.open');
  await page.waitForFunction(() => document.querySelector('#setup-assistant-log').textContent.includes('Tell me about your business'));
  assert.match(await page.textContent('#setup-assistant-disclosure'), /processed by your AI provider \(Anthropic or OpenAI/);

  await page.fill('#setup-assistant-input', 'We run a coaching centre in Madurai.');
  await page.press('#setup-assistant-input', 'Enter');
  await page.waitForFunction(() => document.querySelector('#setup-assistant-log').textContent.includes('I suggested two tags'));
  await page.waitForSelector('.sa-card >> nth=3');
  const kinds = await page.$$eval('.sa-card-kind', (els) => els.map((e) => e.textContent));
  assert.deepEqual(kinds, ['Tag', 'Tag', 'Template', 'WhatsApp business profile']);
  assert.match(await page.textContent('#setup-assistant-usage'), /^1 of \d+ messages used this month$/);

  // Apply as suggested.
  await page.click('.sa-card:nth-child(1) [data-sa-act="apply"]');
  await page.waitForSelector('.sa-card:nth-child(1) .badge-success');
  // Edit, then apply the edited version.
  await page.click('.sa-card:nth-child(2) [data-sa-act="edit"]');
  await page.fill('.sa-card:nth-child(2) [data-key="name"]', 'Class 12');
  await page.click('.sa-card:nth-child(2) [data-sa-act="apply-edit"]');
  await page.waitForSelector('.sa-card:nth-child(2) .badge-success');
  const tags = (await pool.query('select name from tags where client_id = $1 order by name', [client.id])).rows.map((r) => r.name);
  assert.deepEqual(tags, ['Class 12', 'New enquiry']);

  // Business profile: the live text next to the suggestion; the owner applies it.
  await page.waitForFunction(() => document.querySelector('.sa-card:nth-child(4)').textContent.includes('Old about line'));
  await page.click('.sa-card:nth-child(4) [data-sa-act="apply"]');
  await page.waitForSelector('.sa-card:nth-child(4) .badge-success');
  assert.deepEqual(profileUpdates, [{ about: 'Class 10 and 12 coaching in Madurai' }]);

  // Template: opens the Create Template modal filled in; nothing is submitted.
  await page.click('.sa-card:nth-child(3) [data-sa-act="open"]');
  await page.waitForSelector('#modal-create-template.open');
  assert.equal(await page.isVisible('#modal-setup-assistant.open'), false);
  assert.equal(await page.inputValue('#new-template-name'), 'fee_reminder');
  assert.match(await page.inputValue('#new-template-body'), /Hello \{\{student_name\}\}/);
  assert.equal(await page.inputValue('#template-sample-values-list [data-param-name="student_name"]'), 'Priya');
  assert.equal((await pool.query('select count(*)::int as n from message_templates where client_id = $1', [client.id])).rows[0].n, 0);

  // Reopening continues the same chat with its cards.
  await page.evaluate(() => document.getElementById('modal-create-template').classList.remove('open'));
  await page.evaluate(() => { location.hash = '#home'; });
  await page.click('#open-setup-assistant');
  await page.waitForFunction(() => document.querySelector('#setup-assistant-log').textContent.includes('We run a coaching centre'));
  assert.equal(await page.locator('.sa-card .badge-success').count(), 3);
  await ctx.close();
});

test('AC7 feature off: no Home card', async () => {
  process.env.AI_BUILDER_CLIENT_IDS = '';
  try {
    const { ctx, page } = await login();
    await page.waitForFunction(() => document.getElementById('home-greeting').textContent.length > 0);
    await page.waitForTimeout(500);
    assert.equal(await page.isHidden('#home-setup-assistant'), true);
    await ctx.close();
  } finally {
    process.env.AI_BUILDER_CLIENT_IDS = client.id;
  }
});
