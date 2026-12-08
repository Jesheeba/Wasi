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
