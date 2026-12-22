// The AI settings page must use the same rule as the reply check. Reported
// 2026-12-22: Sirah Digital saw "Available for this account" while every real
// customer got "not in the pilot" (AI_LIVE_ALLOWLIST listed only a test number).
// No database.
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const config = require('../src/services/aiAgent/config');

const saved = process.env.AI_LIVE_ALLOWLIST;
afterEach(() => { if (saved === undefined) delete process.env.AI_LIVE_ALLOWLIST; else process.env.AI_LIVE_ALLOWLIST = saved; });

test('pilot scope: test numbers only, and the reply check agrees', () => {
  process.env.AI_LIVE_ALLOWLIST = 'c1:9092766740, c2:*';
  assert.deepEqual(config.pilotScope('c1'), ['9092766740']);
  assert.equal(config.pilotAllows('c1', '919999999999'), false, 'other customer is silent');
  assert.equal(config.pilotAllows('c1', '919092766740'), true);
});

test('pilot scope: clientId:* means every customer', () => {
  process.env.AI_LIVE_ALLOWLIST = 'c1:9092766740,c2:*';
  assert.equal(config.pilotScope('c2'), 'all');
  assert.equal(config.pilotAllows('c2', '919999999999'), true);
});

test('pilot scope: * for everyone, and unset or unlisted means nobody', () => {
  process.env.AI_LIVE_ALLOWLIST = '*';
  assert.equal(config.pilotScope('anyone'), 'all');
  delete process.env.AI_LIVE_ALLOWLIST;
  assert.deepEqual(config.pilotScope('c1'), []);
  process.env.AI_LIVE_ALLOWLIST = 'c1:9092766740';
  assert.deepEqual(config.pilotScope('c3'), []);
  assert.equal(config.pilotIncludesClient('c3'), false);
});
