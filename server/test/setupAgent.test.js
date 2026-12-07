// Setup assistant core (build-docs/features/agentic-onboarding.md). Test names
// start with the acceptance criterion (AC) they cover.
//
// Real Postgres (TEST_DATABASE_URL), disposable __test_suite__ clients deleted
// in after(). Nothing reaches Anthropic or Meta: model.callTools is stubbed on
// its module object, and messagingService.sendChatMessage throws if called.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createApp } = require('../src/app');
const { pool } = require('../src/db/pool');
const authTokensRepo = require('../src/repositories/authTokensRepo');
const messagingService = require('../src/services/messagingService');
const model = require('../src/services/aiAgent/model');

const SUITE = '__test_suite__setup_';
const PASSWORD = 'test-suite-password-12345';
const stamp = Date.now();
let server, base, token, clientId, otherToken, otherClientId;
const teamMemberIds = [];

const api = (p, opts = {}, t = token) => fetch(`${base}${p}`, {
  ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}`, ...(opts.headers || {}) },
});
const json = async (p, opts, t) => { const r = await api(p, opts, t); return { status: r.status, body: await r.json().catch(() => null) }; };
const post = (p, body, t) => json(p, { method: 'POST', body: JSON.stringify(body || {}) }, t);
const newSession = async (t) => (await post('/api/setup-agent/sessions', {}, t)).body.id;
const say = (sid, message, t) => post(`/api/setup-agent/sessions/${sid}/messages`, { message }, t);

async function register(email, name) {
  await fetch(`${base}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ businessName: name, email, password: PASSWORD }) });
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }).then((r) => r.json());
  const { rows } = await pool.query('select id from clients where email = $1', [email]);
  return { token: login.token, id: rows[0].id };
}

async function teamMemberToken(role) {
  const created = await post('/api/team-members', { name: `${SUITE}${role}`, email: `${SUITE}${role}-${Date.now()}@wasi.local`, role });
  teamMemberIds.push(created.body.id);
  const invite = await authTokensRepo.create('team_member', created.body.id, 'team_invite', 60);
  const res = await fetch(`${base}/api/auth/team/accept-invite`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite, password: PASSWORD }) });
  return (await res.json()).token;
}

const original = { callTools: model.callTools, send: messagingService.sendChatMessage };
let calls;
let toolSeq = 0;
const toolUse = (name, input = {}) => ({ type: 'tool_use', id: `toolu_${++toolSeq}`, name, input });
const text = (t) => ({ type: 'text', text: t });
// Each queued answer is { content, stop } or an Error (thrown). The last one repeats.
function stubModel(...answers) {
  model.callTools = async (args) => {
    calls.push(JSON.parse(JSON.stringify(args)));
    const a = answers.length > 1 ? answers.shift() : answers[0];
    if (a instanceof Error) throw a;
    return { content: a.content, stopReason: a.stop, tokensIn: 3000, tokensOut: 300, costPaise: 79 };
  };
}
const round = (stop, ...content) => ({ content, stop });
const usageRows = async () => (await pool.query("select outcome, tokens_in from ai_builder_calls where client_id = $1 and feature = 'setup'", [clientId])).rows;
const tagNames = async (id = clientId) => (await pool.query('select name from tags where client_id = $1 order by name', [id])).rows.map((r) => r.name);
const proposals = async (sid) => (await pool.query('select * from setup_agent_proposals where session_id = $1 order by created_at', [sid])).rows;

before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}`;
  ({ token, id: clientId } = await register(`test-suite-setup-${stamp}@wasi.local`, `${SUITE}client`));
  ({ token: otherToken, id: otherClientId } = await register(`test-suite-setup-other-${stamp}@wasi.local`, `${SUITE}other`));
  await pool.query("insert into tags (client_id, name) values ($1, 'Admission lead')", [clientId]);
  await pool.query("insert into tags (client_id, name) values ($1, 'Other client secret tag')", [otherClientId]);
  await pool.query("insert into contacts (client_id, name, phone) values ($1, 'Private Person', '919876500002')", [clientId]);
});

beforeEach(async () => {
  calls = [];
  model.callTools = original.callTools;
  messagingService.sendChatMessage = async () => { throw new Error('the setup assistant must never send'); };
  process.env.AI_BUILDER_CLIENT_IDS = `${clientId},${otherClientId}`;
  process.env.ANTHROPIC_API_KEY = 'test-platform-key';
  delete process.env.AI_SETUP_AGENT_MONTHLY_CAP;
  await pool.query("delete from ai_builder_calls where client_id = $1 and feature = 'setup'", [clientId]);
});

after(async () => {
  model.callTools = original.callTools;
  messagingService.sendChatMessage = original.send;
  delete process.env.AI_BUILDER_CLIENT_IDS;
  delete process.env.ANTHROPIC_API_KEY;
  for (const id of teamMemberIds) await pool.query("delete from auth_tokens where subject_type = 'team_member' and subject_id = $1", [id]).catch(() => {});
  await pool.query('delete from audit_log where actor_id = any($1::uuid[]) or target = any($2::text[])', [[clientId, otherClientId], [clientId, otherClientId]]).catch(() => {});
  await pool.query('delete from clients where id = any($1::uuid[])', [[clientId, otherClientId]]);
  server.close();
  await pool.end();
});

test('AC1 a turn reads the account, suggests tags/fields/quick replies as cards, and applies nothing', async () => {
  stubModel(
    round('tool_use', text('Let me look at your account.'), toolUse('get_account')),
    round('tool_use',
      toolUse('propose_tags', { tags: [{ name: 'New enquiry' }, { name: 'Admission lead' }, { name: 'new enquiry' }] }),
      toolUse('propose_contact_fields', { fields: [{ name: 'Course', type: 'text' }, { name: 'Joining date', type: 'date' }] }),
      toolUse('propose_quick_replies', { replies: [{ shortcut: 'fees', body: 'Class 10 fees are Rs 12,000 a year.' }] })),
    round('end_turn', text('I suggested a tag, two contact fields and a quick reply. Apply the cards you want.')),
  );
  const sid = await newSession();
  const r = await say(sid, 'We are a coaching centre for class 10 and 12.');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.reply, /Let me look/);
  assert.match(r.body.reply, /Apply the cards/);
  assert.deepEqual(r.body.proposals.map((p) => [p.kind, p.status]), [
    ['tag', 'proposed'], ['contact_field', 'proposed'], ['contact_field', 'proposed'], ['quick_reply', 'proposed'],
  ]);
  assert.deepEqual(await tagNames(), ['Admission lead'], 'nothing applied by the model');
  assert.deepEqual(r.body.usage, { used: 1, cap: 60 });

  // Tool results go back with the matching ids; existing + duplicate items are skipped and explained.
  const results = calls[2].messages.at(-1).content;
  assert.deepEqual(results.map((b) => b.type), ['tool_result', 'tool_result', 'tool_result']);
  assert.deepEqual(results.map((b) => b.tool_use_id), calls[2].messages.at(-2).content.filter((b) => b.type === 'tool_use').map((b) => b.id));
  const tagResult = JSON.parse(results[0].content);
  assert.equal(tagResult.suggested, 1);
  assert.equal(tagResult.skipped.length, 2);

  // get_account: names and counts only, own data only (tenant isolation, no contacts).
  const account = calls[1].messages.at(-1).content[0].content;
  assert.match(account, /Admission lead/);
  assert.doesNotMatch(account, /Other client secret tag|Private Person|919876500002/);
  assert.equal(JSON.stringify(calls[0].system).includes('919876500002'), false);

  // The person's view: their text and the assistant's text, never tool calls.
  const view = await json(`/api/setup-agent/sessions/${sid}`);
  assert.deepEqual(view.body.transcript.map((m) => m.role), ['user', 'assistant', 'assistant']);
  assert.equal(view.body.proposals.length, 4);
  assert.equal((await usageRows()).length, 1);
});

test('AC3/AC5 apply goes through the manual schema and repo, is idempotent, and a failure writes nothing', async () => {
  stubModel(
    round('tool_use', toolUse('propose_tags', { tags: [{ name: 'VIP' }, { name: 'Walk-in' }] }), toolUse('propose_contact_fields', { fields: [{ name: 'City', type: 'text' }] })),
    round('end_turn', text('Done suggesting.')),
  );
  const sid = await newSession();
  const r = await say(sid, 'Suggest some tags');
  const [vip, walkIn, city] = r.body.proposals;

  const a1 = await post(`/api/setup-agent/proposals/${vip.id}/apply`);
  assert.equal(a1.status, 200);
  assert.equal(a1.body.status, 'applied');
  const again = await post(`/api/setup-agent/proposals/${vip.id}/apply`);
  assert.equal(again.status, 200);
  assert.equal(again.body.result_id, a1.body.result_id);
  assert.equal((await tagNames()).filter((n) => n === 'VIP').length, 1, 'second apply is a no-op');

  // Edited before applying: the edit is what gets created.
  const edited = await post(`/api/setup-agent/proposals/${walkIn.id}/apply`, { input: { name: 'Walk-in visitor' } });
  assert.equal(edited.status, 200);
  assert.ok((await tagNames()).includes('Walk-in visitor'));

  // Same bad input -> same validation text as the manual screen.
  const manual = await post('/api/contact-attributes', { name: 'City', type: 'colour' });
  const viaCard = await post(`/api/setup-agent/proposals/${city.id}/apply`, { input: { name: 'City', type: 'colour' } });
  assert.equal(manual.status, 400);
  assert.equal(viaCard.status, 422);
  assert.equal(viaCard.body.error, manual.body.details.join('; '));
  assert.equal(viaCard.body.proposal.status, 'failed');
  assert.equal((await pool.query("select count(*)::int as n from contact_attributes where client_id = $1 and name = 'City'", [clientId])).rows[0].n, 0);

  // Already exists -> failed card with a readable reason, nothing partial; retry after fixing works.
  await post('/api/contact-attributes', { name: 'City', type: 'text' });
  const dup = await post(`/api/setup-agent/proposals/${city.id}/apply`);
  assert.equal(dup.status, 422);
  assert.equal(dup.body.error, 'A contact field with this name already exists.');
  const fixed = await post(`/api/setup-agent/proposals/${city.id}/apply`, { input: { name: 'Town', type: 'text' } });
  assert.equal(fixed.status, 200);
});

test('AC5 a skipped card cannot be applied', async () => {
  stubModel(round('tool_use', toolUse('propose_quick_replies', { replies: [{ shortcut: 'hours', body: 'We are open 9 to 6.' }] })), round('end_turn', text('ok')));
  const sid = await newSession();
  const [p] = (await say(sid, 'quick replies please')).body.proposals;
  assert.equal((await post(`/api/setup-agent/proposals/${p.id}/dismiss`)).body.status, 'dismissed');
  assert.equal((await post(`/api/setup-agent/proposals/${p.id}/apply`)).status, 409);
  assert.equal((await pool.query("select count(*)::int as n from canned_responses where client_id = $1 and shortcut = 'hours'", [clientId])).rows[0].n, 0);
});

test('AC2 the assistant has no path to send, submit, activate or consent', async () => {
  const src = ['src/services/setupAgent.js', 'src/routes/setupAgent.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  // The one outward change (WhatsApp business profile) goes through businessProfileService, owner click only.
  for (const forbidden of ['messagingService', 'metaClient', 'sendChatMessage', 'automationRulesRepo', 'consentRepo', "'active'",
    'setEnabled', 'recordConsent', 'setKey', 'createMessageTemplate', 'saveDraft', 'callStructured']) {
    assert.equal(src.includes(forbidden), false, `setup assistant must not reference ${forbidden}`);
  }
  const { TOOLS } = require('../src/services/setupAgent');
  assert.deepEqual(TOOLS.map((t) => t.name), ['get_account', 'propose_tags', 'propose_contact_fields', 'propose_quick_replies',
    'get_business_profile', 'propose_templates', 'propose_flows', 'propose_business_profile', 'propose_ai_profile', 'propose_knowledge']);
  assert.ok(TOOLS.every((t) => t.strict === true));
});

test('AC4 Agent gets 403, Manager works, another client cannot see or apply', async () => {
  stubModel(round('tool_use', toolUse('propose_tags', { tags: [{ name: 'Mine only' }] })), round('end_turn', text('ok')));
  const agent = await teamMemberToken('Agent');
  assert.equal((await json('/api/setup-agent', {}, agent)).status, 403);
  assert.equal((await post('/api/setup-agent/sessions', {}, agent)).status, 403);

  const manager = await teamMemberToken('Manager');
  const sid = await newSession(manager);
  const r = await say(sid, 'suggest a tag', manager);
  assert.equal(r.status, 200);
  const [p] = r.body.proposals;

  assert.equal((await json(`/api/setup-agent/sessions/${sid}`, {}, otherToken)).status, 404);
  assert.equal((await say(sid, 'hello', otherToken)).status, 404);
  assert.equal((await post(`/api/setup-agent/proposals/${p.id}/apply`, {}, otherToken)).status, 404);
  assert.deepEqual(await tagNames(otherClientId), ['Other client secret tag']);
});

test('AC6 cap reached: 429 and no model call; a model error is not counted and keeps the chat usable', async () => {
  process.env.AI_SETUP_AGENT_MONTHLY_CAP = '1';
  stubModel(round('end_turn', text('Hello!')));
  const sid = await newSession();
  assert.equal((await say(sid, 'hi')).status, 200);
  calls = [];
  const capped = await say(sid, 'again');
  assert.equal(capped.status, 429);
  assert.equal(capped.body.code, 'monthly_cap_reached');
  assert.equal(calls.length, 0);

  delete process.env.AI_SETUP_AGENT_MONTHLY_CAP;
  await pool.query("delete from ai_builder_calls where client_id = $1 and feature = 'setup'", [clientId]);
  const err = new Error('boom');
  stubModel(err);
  const failed = await say(sid, 'are you there?');
  assert.equal(failed.status, 503);
  assert.equal((await usageRows()).length, 0, 'failed call not counted');

  // The chat still works: the failed user text and the next one become one user turn.
  stubModel(round('end_turn', text('Yes, here.')));
  const next = await say(sid, 'hello?');
  assert.equal(next.status, 200);
  const roles = calls.at(-1).messages.map((m) => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'user']);
  assert.deepEqual(calls.at(-1).messages.at(-1).content.map((b) => b.text), ['are you there?', 'hello?'], 'failed text kept, one user turn');
});

test('loop stops after 8 rounds and the next message continues the same user turn', async () => {
  stubModel(round('tool_use', toolUse('get_account')));
  const sid = await newSession();
  const r = await say(sid, 'set me up');
  assert.equal(r.status, 200);
  assert.equal(calls.length, 8);
  assert.match(r.body.reply, /I stopped after several steps/);

  stubModel(round('end_turn', text('Continuing.')));
  await say(sid, 'continue');
  const msgs = calls.at(-1).messages;
  for (let i = 1; i < msgs.length; i++) assert.notEqual(msgs[i].role, msgs[i - 1].role, 'roles alternate');
  assert.deepEqual(msgs.at(-1).content.map((b) => b.type), ['tool_result', 'text']);
});

test('a tool call cut off by max_tokens is dropped, so the next request stays valid', async () => {
  stubModel(round('max_tokens', text('Here are some'), toolUse('propose_tags', { tags: [] })));
  const sid = await newSession();
  await say(sid, 'tags');
  stubModel(round('end_turn', text('ok')));
  await say(sid, 'go on');
  const assistant = calls.at(-1).messages[1];
  assert.deepEqual(assistant.content.map((b) => b.type), ['text']);
});

test('busy chat answers 409; feature off hides it and blocks the routes', async () => {
  const sid = await newSession();
  await pool.query("update setup_agent_sessions set busy_until = now() + interval '1 minute' where id = $1", [sid]);
  stubModel(round('end_turn', text('x')));
  const busy = await say(sid, 'hi');
  assert.equal(busy.status, 409);
  assert.equal(busy.body.code, 'busy');
  assert.equal(calls.length, 0);

  process.env.AI_BUILDER_CLIENT_IDS = '';
  assert.deepEqual((await json('/api/setup-agent')).body, { enabled: false });
  assert.equal((await post('/api/setup-agent/sessions')).status, 403);
});

test('retention: chats untouched for 90 days are deleted with their cards; applied changes stay', async () => {
  stubModel(round('tool_use', toolUse('propose_tags', { tags: [{ name: 'Old chat tag' }] })), round('end_turn', text('ok')));
  const oldSid = await newSession();
  const [p] = (await say(oldSid, 'tag please')).body.proposals;
  await post(`/api/setup-agent/proposals/${p.id}/apply`);
  const freshSid = await newSession();
  await pool.query("update setup_agent_sessions set updated_at = now() - interval '91 days' where id = $1", [oldSid]);
  await require('../src/services/setupAgent').purgeOldSessions();
  assert.equal((await json(`/api/setup-agent/sessions/${oldSid}`)).status, 404);
  assert.equal((await proposals(oldSid)).length, 0);
  assert.equal((await json(`/api/setup-agent/sessions/${freshSid}`)).status, 200);
  assert.ok((await tagNames()).includes('Old chat tag'));
});

// ---- Step 3: more kinds of card --------------------------------------------

const toolResults = () => calls.at(-1).messages.at(-1).content.map((b) => JSON.parse(b.content));
const count = async (table) => (await pool.query(`select count(*)::int as n from ${table} where client_id = $1`, [clientId])).rows[0].n;

test('AC1/AC2 template and flow cards only open their screen: checked like the manual screen, never submitted or generated', async () => {
  stubModel(
    round('tool_use',
      toolUse('propose_templates', { templates: [
        { name: 'fee_reminder', category: 'Utility', language: 'en', body: 'Hello {{student_name}}, your fee for this term is due on {{due_date}}. Please pay at the office.', samples: [{ param: 'student_name', value: 'Priya' }, { param: 'due_date', value: '10 June' }] },
        { name: 'numbered', category: 'Utility', language: 'en', body: 'Hello {{1}}, your class starts tomorrow morning at nine.', samples: [] },
        { name: 'no_sample', category: 'Marketing', language: 'en', body: 'Hi {{name}}, join our new weekend batch starting this Saturday morning.', samples: [] },
        { name: 'otp_code', category: 'Utility', language: 'en', body: 'Your verification code is 1234. Do not share it with anyone.', samples: [] },
      ] }),
      toolUse('propose_flows', { flows: [{ description: 'When someone says hi, ask if they want fees or timings, then send the matching answer.' }, { description: 'short' }] })),
    round('end_turn', text('Open the cards to finish them.')),
  );
  const templatesBefore = await count('message_templates');
  const flowsBefore = await count('automation_flows');
  const sid = await newSession();
  const r = await say(sid, 'a fee reminder template and a welcome flow');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const [tpl, flow] = toolResults();
  assert.equal(tpl.suggested, 1);
  const reasons = tpl.skipped.map((x) => x.reason).join(' | ');
  assert.match(reasons, /numbered parameters/);
  assert.match(reasons, /sample value for \{\{name\}\}/);
  assert.match(reasons, /verification code/);
  assert.equal(flow.suggested, 1);
  assert.match(flow.skipped[0].reason, /Describe the flow/);
  assert.match(tpl.note, /Open button/);

  const cards = r.body.proposals;
  assert.deepEqual(cards.map((c) => c.kind), ['template', 'flow']);
  assert.equal(cards[0].input.name, 'fee_reminder');
  for (const c of cards) {
    const a = await post(`/api/setup-agent/proposals/${c.id}/apply`);
    assert.equal(a.status, 409);
    assert.match(a.body.error, /in its own screen/);
  }
  assert.equal(await count('message_templates'), templatesBefore, 'no template created or submitted');
  assert.equal(await count('automation_flows'), flowsBefore, 'no flow generated');
  assert.ok((await proposals(sid)).every((p) => p.status === 'proposed'));
});

test('business profile card: live profile read, a new suggestion replaces the old, owner-only apply, readable Meta failure', async () => {
  const bp = require('../src/services/businessProfileService');
  const orig = { get: bp.getProfile, update: bp.updateProfile };
  const updates = [];
  bp.getProfile = async () => ({ connected: true, profile: { about: 'Old about', description: 'Old description' } });
  bp.updateProfile = async (c, data) => { updates.push([c, data]); return { fields: Object.keys(data) }; };
  try {
    stubModel(
      round('tool_use', toolUse('get_business_profile')),
      round('tool_use', toolUse('propose_business_profile', { about: 'First idea', description: null })),
      round('tool_use', toolUse('propose_business_profile', { about: 'Class 10 and 12 coaching in Madurai', description: '' })),
      round('end_turn', text('Check the profile card.')),
    );
    const sid = await newSession();
    const r = await say(sid, 'improve my WhatsApp profile');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(JSON.parse(calls[1].messages.at(-1).content[0].content).about, 'Old about', 'model read the live profile');
    const cards = await proposals(sid);
    assert.deepEqual(cards.map((c) => c.status), ['dismissed', 'proposed'], 'the new suggestion replaced the old one');
    const card = cards[1];
    assert.deepEqual(card.input, { about: 'Class 10 and 12 coaching in Madurai' }, 'blank and null fields are left as they are');
    assert.equal((await json('/api/setup-agent/business-profile')).body.about, 'Old about');

    const manager = await teamMemberToken('Manager');
    assert.equal((await json('/api/setup-agent', {}, manager)).body.canApplyBusinessProfile, false);
    assert.equal((await json('/api/setup-agent')).body.canApplyBusinessProfile, true);
    const denied = await post(`/api/setup-agent/proposals/${card.id}/apply`, {}, manager);
    assert.equal(denied.status, 403);
    assert.equal(updates.length, 0);

    const ok = await post(`/api/setup-agent/proposals/${card.id}/apply`);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.status, 'applied');
    assert.deepEqual(updates, [[clientId, { about: 'Class 10 and 12 coaching in Madurai' }]]);

    stubModel(round('tool_use', toolUse('propose_business_profile', { about: null, description: 'We teach maths and science.' })), round('end_turn', text('ok')));
    const [next] = (await say(sid, 'and a description')).body.proposals.filter((p) => p.status === 'proposed');
    bp.updateProfile = async () => { throw new bp.BusinessProfileError(502, 'Could not update business profile', '(#100) Invalid parameter'); };
    const failed = await post(`/api/setup-agent/proposals/${next.id}/apply`);
    assert.equal(failed.status, 422);
    assert.equal(failed.body.error, 'Could not update business profile: (#100) Invalid parameter');
    assert.equal(failed.body.proposal.status, 'failed');
  } finally {
    bp.getProfile = orig.get;
    bp.updateProfile = orig.update;
  }
});

test('AI assistant profile and knowledge cards apply through the AI assistant code and never switch it on or consent', async () => {
  const origCount = model.countTokens;
  model.countTokens = async () => { throw new Error('no network in tests'); }; // falls back to the estimate
  const aiRoutes = require('../src/routes/aiAgent');
  const origAdd = aiRoutes.addKnowledgeSource;
  try {
    stubModel(
      round('tool_use',
        toolUse('propose_ai_profile', { business_name: 'Bright Tuition', business_type: 'coaching institute', description: null, areas_served: 'Madurai', hours: 'Mon-Sat 9am-7pm', languages: ['english', 'tamil'], tone: null }),
        toolUse('propose_knowledge', { answers: [{ question: 'What are the class 10 fees?', answer: 'Rs 12,000 a year, paid in two terms.' }, { question: '', answer: 'x' }] })),
      round('end_turn', text('ok')),
    );
    const sid = await newSession();
    const r = await say(sid, 'set up the AI assistant');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [, qaResult] = toolResults();
    assert.equal(qaResult.suggested, 1);
    const profile = r.body.proposals.find((p) => p.kind === 'ai_profile');
    const qa = r.body.proposals.find((p) => p.kind === 'knowledge_qa');
    assert.deepEqual(Object.keys(profile.input).sort(), ['areas_served', 'business_name', 'business_type', 'hours', 'languages']);

    assert.equal((await post(`/api/setup-agent/proposals/${profile.id}/apply`)).status, 200);
    assert.equal((await post(`/api/setup-agent/proposals/${qa.id}/apply`)).status, 200);
    const { rows: [agent] } = await pool.query('select * from ai_agents where client_id = $1', [clientId]);
    assert.equal(agent.business_name, 'Bright Tuition');
    assert.equal(agent.hours, 'Mon-Sat 9am-7pm');
    assert.equal(agent.is_enabled, false);
    assert.equal(agent.ai_consent_at, null);
    assert.match(agent.knowledge_md, /Rs 12,000 a year/);
    assert.ok(agent.knowledge_tokens > 0);
    assert.equal(await count('ai_agent_consent_events'), 0);

    // A knowledge change the budget refuses: readable failed card, nothing written.
    const { rows: [big] } = await pool.query(
      `insert into setup_agent_proposals (session_id, client_id, kind, input) values ($1, $2, 'knowledge_qa', $3) returning id`,
      [sid, clientId, JSON.stringify({ question: 'Too long?', answer: 'Yes.' })]
    );
    aiRoutes.addKnowledgeSource = async () => ({ error: "That would make the assistant's knowledge 2600 tokens; the limit is 2500." });
    const refused = await post(`/api/setup-agent/proposals/${big.id}/apply`);
    assert.equal(refused.status, 422);
    assert.match(refused.body.error, /the limit is 2500/);
    assert.equal((await pool.query("select count(*)::int as n from ai_knowledge_sources s join ai_agents a on a.id = s.agent_id where a.client_id = $1 and s.question = 'Too long?'", [clientId])).rows[0].n, 0);
  } finally {
    model.countTokens = origCount;
    aiRoutes.addKnowledgeSource = origAdd;
  }
});

test('business profile routes behave as before the move into a service (no WhatsApp connected)', async () => {
  assert.deepEqual((await json('/api/onboarding/whatsapp/business-profile')).body, { connected: false });
  const r = await post('/api/onboarding/whatsapp/business-profile', { about: 'Hi' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: 'No connected WhatsApp number for this client' });
  assert.equal((await post('/api/onboarding/whatsapp/business-profile', { nope: 1 })).status, 400);
});
