'use strict';
// 2026-12-08: production had no RESEND_API_KEY, so every team invite said
// "Invite sent" while no email ever left. The invite route now hands the link
// back when the email is not sent, the Team page can remove or re-invite a
// member, and roster reads no longer return password hashes.
// DB-free: repos and the email service are stubbed on their module objects.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const express = require('express');

const teamMembersRepo = require('../src/repositories/teamMembersRepo');
const clientsRepo = require('../src/repositories/clientsRepo');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const emailService = require('../src/utils/emailService');
const router = require('../src/routes/teamMembers');

const MEMBER_ID = '11111111-1111-4111-8111-111111111111';

function stub(obj, name, fn, restores) {
  const orig = obj[name];
  obj[name] = fn;
  restores.push(() => { obj[name] = orig; });
}

async function invite({ actorRole = null, member = { id: MEMBER_ID, email: 'a@b.in', status: 'invited' }, send }) {
  const restores = [];
  stub(teamMembersRepo, 'findById', async () => member, restores);
  stub(clientsRepo, 'findById', async () => ({ name: 'Acme', tenant_slug: 'acme' }), restores);
  stub(authTokensRepo, 'create', async () => 'tok123', restores);
  stub(emailService, 'sendEmail', send, restores);
  const app = express();
  app.use((req, _res, next) => {
    req.db = {};
    req.clientId = 'c1';
    req.actorType = actorRole ? 'team_member' : 'owner';
    req.actorRole = actorRole;
    next();
  });
  app.use('/', router);
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/${MEMBER_ID}/invite`, { method: 'POST' });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
    restores.forEach((r) => r());
  }
}

test('invite with email configured reports emailSent and no link', async () => {
  const { status, body } = await invite({ send: async () => ({ sent: true }) });
  assert.strictEqual(status, 200);
  assert.deepStrictEqual(body, { invited: true, emailSent: true });
});

test('invite without an email service returns the link and organization ID', async () => {
  const { status, body } = await invite({ send: async () => ({ sent: false, reason: 'not_configured' }) });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.emailSent, false);
  assert.match(body.inviteUrl, /\/marketing\/accept-team-invite\.html\?token=tok123$/);
  assert.strictEqual(body.tenantSlug, 'acme');
  assert.match(body.reason, /not set up/);
});

test('invite when the email provider refuses still returns the link', async () => {
  const { body } = await invite({ send: async () => { throw new Error('domain not verified'); } });
  assert.strictEqual(body.emailSent, false);
  assert.match(body.reason, /domain not verified/);
  assert.ok(body.inviteUrl);
});

test('re-inviting someone who already set a password is refused', async () => {
  const { status } = await invite({ member: { id: MEMBER_ID, email: 'a@b.in', status: 'active' }, send: async () => ({ sent: true }) });
  assert.strictEqual(status, 409);
});

test('an Agent cannot send invites', async () => {
  const { status } = await invite({ actorRole: 'Agent', send: async () => ({ sent: true }) });
  assert.strictEqual(status, 403);
});

test('roster list and create never select password_hash or token_version', async () => {
  const queries = [];
  const db = { query: async (sql) => { queries.push(sql); return { rows: [{}] }; } };
  await teamMembersRepo.list(db, 'c1');
  await teamMembersRepo.create(db, 'c1', { name: 'n', email: 'e@x.in', role: 'Agent' });
  for (const sql of queries) {
    assert.doesNotMatch(sql, /select \*|returning \*|password_hash|token_version/);
  }
});

test('Team page has Remove and Resend invite, and never claims an unsent invite was sent', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8');
  assert.match(app, /data-team-remove=/);
  assert.match(app, /data-team-resend=/);
  assert.match(app, /method: 'DELETE'/);
  assert.match(app, /invite\?\.emailSent !== false/);
  // the invite response must be read, not discarded
  assert.doesNotMatch(app, /^\s*await authFetch\(`\/api\/team-members\/\$\{created\.id\}\/invite`/m);
});

// --- accept-invite: second use of a link, and the Organization ID on success ---
async function acceptInvite({ consume, wasUsed, setPassword }) {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-secret';
  const authTeam = require('../src/routes/authTeam');
  const restores = [];
  stub(authTokensRepo, 'consume', consume, restores);
  stub(authTokensRepo, 'wasUsed', wasUsed, restores);
  stub(teamMembersRepo, 'setPassword', setPassword || (async () => null), restores);
  stub(clientsRepo, 'findById', async () => ({ tenant_slug: 'acme' }), restores);
  const app = express();
  app.use(express.json());
  app.use('/', authTeam);
  const server = app.listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/accept-invite`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'abc', password: 'longenough1' }),
    });
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
    restores.forEach((r) => r());
  }
}

test('opening a used invite link again says it was already used', async () => {
  const { status, body } = await acceptInvite({ consume: async () => null, wasUsed: async () => true });
  assert.strictEqual(status, 400);
  assert.strictEqual(body.code, 'invite_used');
  assert.match(body.error, /already been used/);
});

test('an unknown or expired invite link still says invalid', async () => {
  const { status, body } = await acceptInvite({ consume: async () => null, wasUsed: async () => false });
  assert.strictEqual(status, 400);
  assert.strictEqual(body.code, undefined);
  assert.match(body.error, /invalid or has expired/);
});

test('a successful activation returns the Organization ID', async () => {
  const { status, body } = await acceptInvite({
    consume: async () => ({ subject_type: 'team_member', subject_id: MEMBER_ID }),
    wasUsed: async () => { throw new Error('not called on success'); },
    setPassword: async () => ({ id: MEMBER_ID, client_id: 'c1', name: 'N', role: 'Admin', token_version: 0 }),
  });
  assert.strictEqual(status, 200);
  assert.strictEqual(body.tenantSlug, 'acme');
  assert.ok(body.token);
});

test('invite dialog offers Send on WhatsApp with the link, company and Organization ID', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8').replace(/\r/g, ''); // Windows checkouts have CRLF
  const start = src.indexOf('function inviteWhatsAppUrl');
  assert.ok(start > 0, 'inviteWhatsAppUrl exists');
  const body = src.slice(start, src.indexOf('\n  }\n', start) + 4);
  // eslint-disable-next-line no-new-func
  const fn = new Function(`${body}; return inviteWhatsAppUrl;`)();
  const url = fn({ inviteUrl: 'https://wasi.example/marketing/accept-team-invite.html?token=t1', tenantSlug: 'acme', clientName: 'Acme Ltd' }, 'Aakash');
  assert.match(url, /^https:\/\/wa\.me\/\?text=/);
  const text = decodeURIComponent(url.split('text=')[1]);
  assert.match(text, /^Hi Aakash, you've been invited to join Acme Ltd on Wasi\./);
  assert.match(text, /token=t1/);
  assert.match(text, /Organization ID for logging in: acme/);
  assert.match(src, /id="invite-whatsapp-btn"[^>]*rel="noopener noreferrer"/);
});

test('invite fallback includes the company name for the WhatsApp message', async () => {
  const { body } = await invite({ send: async () => ({ sent: false }) });
  assert.strictEqual(body.clientName, 'Acme');
});
