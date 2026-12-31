// Campaign scheduling, server (build-docs/features/campaign-scheduling.md).
// Test names start with the acceptance criterion. Real embedded Postgres, the
// real routes and the real runner tick; sends are recorded, never sent.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');

let h, runner, repo, tag;
const MIN = 60000;
const iso = (ms) => new Date(Date.now() + ms).toISOString();
const call = async (path, method = 'POST', body, headers) => {
  const res = await h.api(`/api/broadcasts${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const row = (id) => h.one('select * from broadcasts where id = $1', [id]);
const setAt = (id, ago) => h.pool.query('update broadcasts set scheduled_at = now() - $2::interval where id = $1', [id, ago]);
const recipients = (id) => h.all('select status, error_reason from broadcast_recipients where broadcast_id = $1 order by status', [id]);
const sendsOf = (template) => h.sends.filter((s) => s.templateName === template).length;

// Each campaign gets its own template, so its sends can be counted alone.
let n = 0;
async function template(extra = {}) {
  const name = `sched_${n += 1}`;
  await h.pool.query(
    `insert into message_templates (client_id, name, language, category, status, body, limited_time_offer)
     values ($1, $2, 'en', 'Utility', $3, 'Your batch starts Monday.', $4)`,
    [h.clientId, name, extra.status || 'approved', extra.lto ? JSON.stringify(extra.lto) : null]
  );
  return name;
}
async function schedule(extra = {}, templateExtra) {
  const templateName = await template(templateExtra);
  const r = await call('', 'POST', { title: templateName, templateName, tag_id: tag.id, scheduledAt: iso(60 * MIN), ...extra });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { ...r.body, templateName };
}

before(async () => {
  h = await startHarness('campsched');
  runner = require('../src/services/broadcastRunner');
  repo = require('../src/repositories/broadcastsRepo');
  tag = await h.one("insert into contact_tags (client_id, name) values ($1, 'Clients') returning *", [h.clientId])
    .catch(() => h.one("insert into tags (client_id, name) values ($1, 'Clients') returning *", [h.clientId]));
  for (const name of ['Asha', 'Bala']) {
    const c = await h.one('insert into contacts (client_id, name, phone, tag_id) values ($1, $2, $3, $4) returning id', [h.clientId, name, h.newPhone(), tag.id]);
    await require('../src/repositories/contactTagsRepo').attach(h.pool, h.clientId, c.id, tag.id);
  }
});
after(async () => { await h?.stop(); });

test('AC1: without a time the campaign is Sending at once and goes out, as before', async () => {
  const templateName = await template();
  const r = await call('', 'POST', { title: 'now', templateName, tag_id: tag.id });
  assert.equal(r.status, 201);
  assert.deepEqual([r.body.status, r.body.scheduled_at], ['Sending', null]);
  await runner.tick();
  assert.equal(sendsOf(templateName), 2);
  assert.equal((await row(r.body.id)).status, 'Completed');
});

test('AC2: nothing is sent before the time; it goes out on the first tick after it', async () => {
  const b = await schedule();
  assert.equal(b.status, 'Scheduled');
  await runner.tick();
  assert.equal(sendsOf(b.templateName), 0);
  assert.equal((await row(b.id)).status, 'Scheduled');
  await setAt(b.id, '1 second');
  await runner.tick();
  assert.equal(sendsOf(b.templateName), 2);
  assert.equal((await row(b.id)).status, 'Completed');
});

test('AC2: the India day is stored too, so older code cannot start it early', async () => {
  const b = await schedule({ scheduledAt: iso(3 * 24 * 60 * MIN) });
  const r = await h.one("select scheduled_date = (scheduled_at at time zone 'Asia/Kolkata')::date as same, scheduled_date <= current_date as due from broadcasts where id = $1", [b.id]);
  assert.deepEqual(r, { same: true, due: false });
});

test('times in the past, too soon, over 30 days or malformed are refused in plain words', async () => {
  const templateName = await template();
  for (const [scheduledAt, wording] of [[iso(-MIN), /5 minutes/], [iso(2 * MIN), /5 minutes/], [iso(31 * 24 * 60 * MIN), /30 days/], ['tomorrow', /valid|time/i], ['2027-01-02T10:00', /valid|time/i]]) {
    const r = await call('', 'POST', { title: 'bad', templateName, tag_id: tag.id, scheduledAt });
    assert.equal(r.status, 400, scheduledAt);
    assert.match(JSON.stringify(r.body), wording);
  }
  assert.equal(await h.one('select 1 as x from broadcasts where template_name = $1', [templateName]), undefined);
});

test('AC4: change time moves it; send now starts it; both are audited', async () => {
  const b = await schedule();
  const at = iso(120 * MIN);
  const moved = await call(`/${b.id}/schedule`, 'PATCH', { scheduledAt: at });
  assert.equal(moved.status, 200);
  assert.equal((await row(b.id)).scheduled_at.toISOString(), at);
  assert.equal((await call(`/${b.id}/schedule`, 'PATCH', { scheduledAt: iso(-MIN) })).status, 400);
  assert.equal((await call(`/${b.id}/send-now`)).status, 200);
  await runner.tick();
  assert.equal(sendsOf(b.templateName), 2);
  const actions = (await h.all('select action from audit_log where target like $1 order by created_at', [`%${b.id}%`])).map((a) => a.action);
  assert.deepEqual(actions, ['campaign_time_changed', 'campaign_sent_now']);
});

test('AC4: once started, change time, send now and cancel answer 409', async () => {
  const b = await schedule();
  await setAt(b.id, '1 second');
  await runner.tick();
  for (const [path, method, body] of [['schedule', 'PATCH', { scheduledAt: iso(60 * MIN) }], ['send-now'], ['cancel']]) {
    const r = await call(`/${b.id}/${path}`, method, body);
    assert.equal(r.status, 409, path);
    assert.match(r.body.error, /already started/);
  }
  assert.equal(sendsOf(b.templateName), 2);
});

test('AC5: a cancelled campaign never sends and cannot be brought back', async () => {
  const b = await schedule();
  assert.equal((await call(`/${b.id}/cancel`)).status, 200);
  await setAt(b.id, '1 second');
  await runner.tick();
  assert.equal((await row(b.id)).status, 'Cancelled');
  assert.equal(sendsOf(b.templateName), 0);
  assert.equal((await call(`/${b.id}/send-now`)).status, 409);
});

test('AC5: a cancel, or a later time, that lands while the runner is starting it wins', async () => {
  const realList = repo.listDueScheduled;
  for (const change of [
    (id) => call(`/${id}/cancel`),
    (id) => call(`/${id}/schedule`, 'PATCH', { scheduledAt: iso(60 * MIN) }),
  ]) {
    const b = await schedule();
    await setAt(b.id, '1 second');
    repo.listDueScheduled = async (db) => { const due = await realList(db); assert.equal((await change(b.id)).status, 200); return due; };
    try { await runner.tick(); } finally { repo.listDueScheduled = realList; }
    assert.notEqual((await row(b.id)).status, 'Sending');
    assert.equal(sendsOf(b.templateName), 0);
    await call(`/${b.id}/cancel`);
  }
});

test('AC6: someone who opts out or is deleted after scheduling gets nothing; the rest still do', async () => {
  const people = {};
  for (const who of ['stays', 'optsout', 'deleted']) {
    people[who] = await h.one('insert into contacts (client_id, name, phone) values ($1, $2, $3) returning *', [h.clientId, who, h.newPhone()]);
  }
  const list = await h.one("insert into contact_lists (client_id, name) values ($1, 'l') returning id", [h.clientId]);
  for (const p of Object.values(people)) await h.pool.query('insert into contact_list_members (contact_list_id, contact_id) values ($1, $2)', [list.id, p.id]);
  const b = await schedule({ tag_id: undefined, contact_list_id: list.id });
  await h.pool.query("update message_templates set category = 'Marketing' where name = $1", [b.templateName]);
  await h.pool.query("update contacts set opt_in_status = 'opted_in' where id = $1", [people.stays.id]);
  await require('../src/repositories/consentRepo').recordEvent(h.clientId, people.optsout.id, { event: 'opted_out', source: 'inbound_keyword', evidence: {} });
  await h.pool.query('delete from contacts where id = $1', [people.deleted.id]);
  await setAt(b.id, '1 second');
  // The real consent rule, up to the point where it would call Meta.
  const recorded = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = async (db, clientId, chat, m) => {
    const c = await h.one('select opt_in_status from contacts where phone = $1 and client_id = $2', [chat.phone, clientId]);
    if (c.opt_in_status === 'opted_out') return h.realSend(db, clientId, chat, m);
    return recorded(db, clientId, chat, m);
  };
  try { await runner.tick(); } finally { h.messagingService.sendChatMessage = recorded; }
  assert.deepEqual(await h.sentTo(people.stays.phone), [b.templateName]);
  assert.deepEqual(await h.sentTo(people.optsout.phone), []);
  assert.equal(sendsOf(b.templateName), 1);
  assert.equal((await row(b.id)).status, 'Completed');
});

test('AC7: under 2 hours late still goes out; over 2 hours is Missed, and a new time brings it back', async () => {
  const late = await schedule();
  await setAt(late.id, '110 minutes');
  const tooLate = await schedule();
  await setAt(tooLate.id, '130 minutes');
  await runner.tick();
  assert.equal((await row(late.id)).status, 'Completed');
  const missed = await row(tooLate.id);
  assert.equal(missed.status, 'Missed');
  assert.match(missed.status_reason, /within 2 hours/);
  assert.equal(sendsOf(tooLate.templateName), 0);
  assert.equal((await call(`/${tooLate.id}/schedule`, 'PATCH', { scheduledAt: iso(60 * MIN) })).status, 200);
  const again = await row(tooLate.id);
  assert.deepEqual([again.status, again.status_reason], ['Scheduled', null]);
});

test('AC7: a suspended account is held, then Missed (not sent) when it comes back too late', async () => {
  const b = await schedule();
  await setAt(b.id, '3 hours');
  await h.pool.query("update clients set status = 'suspended' where id = $1", [h.clientId]);
  await runner.tick();
  assert.equal((await row(b.id)).status, 'Scheduled');
  await h.pool.query("update clients set status = 'active' where id = $1", [h.clientId]);
  await runner.tick();
  assert.equal((await row(b.id)).status, 'Missed');
  assert.equal(sendsOf(b.templateName), 0);
});

test('AC8: a template no longer approved, or deleted, gives Missed with the reason; other campaigns still start', async () => {
  const paused = await schedule();
  const gone = await schedule();
  const fine = await schedule();
  await h.pool.query("update message_templates set status = 'paused' where name = $1", [paused.templateName]);
  await h.pool.query('delete from message_templates where name = $1', [gone.templateName]);
  assert.equal((await call(`/${paused.id}/send-now`)).status, 400);
  for (const b of [paused, gone, fine]) await setAt(b.id, '1 second');
  await runner.tick();
  assert.match((await row(paused.id)).status_reason, /not approved/);
  assert.match((await row(gone.id)).status_reason, /no longer exists/);
  assert.equal((await row(paused.id)).status, 'Missed');
  assert.deepEqual(await recipients(paused.id), [{ status: 'pending', error_reason: null }, { status: 'pending', error_reason: null }]);
  assert.equal((await row(fine.id)).status, 'Completed');
});

test('AC9: a limited-time offer keeps its length when the time is changed or sent now', async () => {
  const at = Date.now() + 60 * MIN;
  const b = await schedule({ scheduledAt: new Date(at).toISOString(), limitedTimeOfferExpirationMs: at + 24 * 60 * MIN }, { lto: { text: 'Offer', hasExpiration: true } });
  const length = async () => { const r = await row(b.id); return Number(r.limited_time_offer_expiration_ms) - r.scheduled_at.getTime(); };
  await call(`/${b.id}/schedule`, 'PATCH', { scheduledAt: iso(300 * MIN) });
  assert.ok(Math.abs(await length() - 24 * 60 * MIN) <= 1);
  await call(`/${b.id}/send-now`);
  assert.ok(Math.abs(await length() - 24 * 60 * MIN) <= 1);
});

test('AC10: an Agent gets 403 and another client gets 404', async () => {
  const b = await schedule();
  const other = await (await h.realFetch(`${h.base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: 'Other', email: `other-${h.stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  await h.pool.query("update clients set status = 'active' where id = $1", [other.client.id]);
  const agent = await h.one("insert into team_members (client_id, name, email, role, status) values ($1, 'A', $2, 'Agent', 'active') returning *", [h.clientId, `agent-${h.stamp}@wasi.local`]);
  const agentToken = require('../src/utils/auth').signTeamMemberToken(agent);
  for (const [path, method, body] of [['schedule', 'PATCH', { scheduledAt: iso(90 * MIN) }], ['send-now'], ['cancel']]) {
    assert.equal((await call(`/${b.id}/${path}`, method, body, { Authorization: `Bearer ${other.token}` })).status, 404, path);
    assert.equal((await call(`/${b.id}/${path}`, method, body, { Authorization: `Bearer ${agentToken}` })).status, 403, path);
  }
  assert.equal((await row(b.id)).status, 'Scheduled');
});
