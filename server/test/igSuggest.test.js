// AI reply suggestions for Instagram comments and mentions
// (build-docs/features/instagram-comments-workspace.md, acceptance criterion 4 and its edge cases).
// Real embedded Postgres; the model and Meta are faked, nothing leaves this machine.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./support/embeddedPostgres');

const STAMP = Date.now();
const realFetch = global.fetch;
const KNOWLEDGE = 'Price: Rs 38 per brick. Delivery: Chennai in 3 days. Call 98765 43210.';
let pgServer; let server; let base; let pool; let model; let prompt; let igSuggest;
let clientA; let clientB; let tokenA; let tokenB; let agentToken; let accountId; let accountB;
let modelCalls; let modelReply; let metaCalls; let n = 0;

const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const api = async (path, { token = tokenA, method = 'GET', body } = {}) => {
  const r = await realFetch(`${base}/api/instagram${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const press = (id, token = agentToken) => api(`/engage/${id}/suggest`, { method: 'POST', token });
const event = (text, over = {}) => {
  const e = { client_id: clientA, account_id: accountId, kind: 'comment', provider_id: `c.${n += 1}`, author_id: 'u1', author_handle: 'priya.k', text, media_id: 'M1', parent_id: null, is_own: false, deleted_at: null, raw: '{}', ...over };
  const cols = Object.keys(e);
  return one(`insert into ig_events (${cols}) values (${cols.map((_, i) => `$${i + 1}`)}) returning *`, Object.values(e));
};
const used = async () => (await one('select replies_used from ai_agents where client_id = $1', [clientA])).replies_used;
const stored = (eventId) => one('select * from ig_suggestions where event_id = $1 order by created_at desc limit 1', [eventId]);
const answers = (text, more = {}) => { modelReply = async () => ({ text, tokensIn: 900, tokensOut: 20, costPaise: 9, model: 'claude-haiku-4-5', ...more }); };

before(async () => {
  pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: pgServer.url, TEST_DATABASE_URL: pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    SOCIAL_META_APP_ID: '1', SOCIAL_META_APP_SECRET: 's', SOCIAL_IG_CONFIG_ID: '1', APP_URL: 'https://wasi.test',
    ANTHROPIC_API_KEY: '', AI_PLATFORM_KEY_CLIENT_IDS: '',
  });
  global.fetch = async (url, opts) => {
    if (!String(url).startsWith('http://127.0.0.1')) { metaCalls.push(String(url)); throw new TypeError('fetch failed'); }
    return realFetch(url, opts);
  };
  const { createApp } = require('../src/app');
  const { encrypt } = require('../src/utils/encryption');
  const { signTeamMemberToken } = require('../src/utils/auth');
  pool = require('../src/db/pool').pool;
  model = require('../src/services/aiAgent/model');
  prompt = require('../src/services/aiAgent/prompt');
  igSuggest = require('../src/services/igSuggest');
  await pool.query('alter table clients alter column instagram_enabled set default true');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  const register = async (name) => (await realFetch(`${base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `IG suggest ${name}`, email: `igsuggest-${name}-${STAMP}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  const a = await register('a'); clientA = a.client.id; tokenA = a.token;
  const b = await register('b'); clientB = b.client.id; tokenB = b.token;
  await pool.query("update clients set status = 'active' where id = any($1)", [[clientA, clientB]]);
  agentToken = signTeamMemberToken(await one("insert into team_members (client_id, name, email, role, status) values ($1, 'Agent', $2, 'Agent', 'active') returning *", [clientA, `igsuggest-agent-${STAMP}@wasi.local`]));
  const account = (c, ig) => one("insert into ig_accounts (client_id, ig_user_id, username, access_token_encrypted, webhook_subscribed) values ($1, $2, 'rd_bricks', $3, true) returning id", [c, ig, encrypt('tok')]);
  accountId = (await account(clientA, '178414001')).id;
  accountB = (await account(clientB, '178414002')).id;
  await pool.query(
    `insert into ai_agents (client_id, is_enabled, ai_consent_at, mode, api_key_encrypted, api_key_last4, business_name, knowledge_md, schedule_mode)
     values ($1, false, now(), 'live', $2, 'test', 'RD Interlock Bricks', $3, 'outside_hours')`, [clientA, encrypt('sk-ant-test-key'), KNOWLEDGE]);
});
after(async () => {
  global.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
  await pool?.end().catch(() => {});
  if (pgServer) await pgServer.stop();
});
beforeEach(async () => {
  modelCalls = []; metaCalls = [];
  answers('It is Rs 38 per brick.');
  model.callModel = async (args) => { modelCalls.push(args); return modelReply(args); };
  process.env.AI_IG_LIVE_CLIENTS = clientA;
  await pool.query("update ai_agents set ai_consent_at = now(), knowledge_md = $2, monthly_cap = 1000, replies_used = 0, period_start = date_trunc('month', now())::date where client_id = $1", [clientA, KNOWLEDGE]);
  await pool.query('insert into ig_settings (client_id, suggest_replies) values ($1, true) on conflict (client_id) do update set suggest_replies = true', [clientA]);
});

test('AC4: each gate stops the suggestion with its own reason, and no model call', async () => {
  const e = await event('price?');
  const stop = async (why) => {
    assert.deepEqual(await igSuggest.availability(pool, clientA), { on: false, why });
    const r = await igSuggestDirect(e);
    assert.deepEqual([r.body.id, r.body.text, r.body.why], [null, null, why]);
    assert.ok(r.body.message.length > 10);
    assert.doesNotMatch(r.body.message, /please|\u2014/i);
  };
  assert.deepEqual(await igSuggest.availability(pool, clientA), { on: true, why: null });
  // Undone from the last gate to the first, so each reason wins over all that follow it.
  await pool.query('update ai_agents set replies_used = monthly_cap where client_id = $1', [clientA]);
  await stop('cap');
  await pool.query("update ai_agents set knowledge_md = ' ' where client_id = $1", [clientA]);
  await stop('no_knowledge');
  const { api_key_encrypted: key } = await one('select api_key_encrypted from ai_agents where client_id = $1', [clientA]);
  await pool.query('update ai_agents set api_key_encrypted = null where client_id = $1', [clientA]);
  try {
    await stop('no_key');
    await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]);
    await stop('no_consent');
    await pool.query('update ig_settings set suggest_replies = false where client_id = $1', [clientA]);
    await stop('off');
    await pool.query('delete from ig_settings where client_id = $1', [clientA]);
    await stop('off');
    process.env.AI_IG_LIVE_CLIENTS = '';
    await stop('not_open');
  } finally { await pool.query('update ai_agents set api_key_encrypted = $2 where client_id = $1', [clientA, key]); }
  assert.equal(modelCalls.length, 0);
  assert.equal(await stored(e.id), undefined);
});

test('AC4: a suggestion is stored, counted once with its cost, and never sent', async () => {
  const sends = (await one('select count(*)::int as n from ig_sends')).n;
  const e = await event('What is the price?');
  const r = await press(e.id);
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'It is Rs 38 per brick.');
  const row = await stored(e.id);
  assert.equal(row.id, r.body.id);
  assert.deepEqual([row.outcome, row.text, row.cost_paise, row.tokens_in, row.tokens_out, row.model, row.sent_as], ['suggested', r.body.text, 9, 900, 20, 'claude-haiku-4-5', null]);
  assert.ok(row.asked_by);
  assert.equal(await used(), 1);
  assert.equal(metaCalls.length, 0);
  assert.equal((await one('select count(*)::int as n from ig_sends')).n, sends);
});

test('AC4: a new month starts the meter again; a cap reached after the page was opened stops the next one', async () => {
  await pool.query("update ai_agents set replies_used = 1000, period_start = '2020-01-01' where client_id = $1", [clientA]);
  const e = await event('price?');
  assert.ok((await press(e.id)).body.text);
  assert.equal(await used(), 1);
  await pool.query('update ai_agents set monthly_cap = 1 where client_id = $1', [clientA]);
  assert.equal((await press(e.id)).body.why, 'cap');
  assert.equal(modelCalls.length, 1);
});

test('AC4: no username, phone number, email or profile link reaches the model', async () => {
  const parent = await event('@anbu_r call me 044-2345-6789 about bricks');
  const e = await event('@rd_bricks @மலர் price? I am priya@mail.com, +91 98765-43210, ९८७६५४३२१०, instagram.com/priya.k https://wa.me/919876543210 tell', { parent_id: parent.provider_id });
  await press(e.id);
  const sent = JSON.stringify(modelCalls[0].messages);
  assert.match(sent, /price\? I am/);
  assert.match(sent, /written under the comment: call me \(number\) about bricks/);
  assert.doesNotMatch(sent, /@|anbu|priya|மலர்|rd_bricks|mail\.com|9876|2345|९८७|wa\.me|instagram\.com/);
  assert.doesNotMatch(JSON.stringify(modelCalls[0].system), /priya|anbu/);
});

test('AC4: the comment above comes only from the same account; a deleted one is left out', async () => {
  await event('secret of another client', { client_id: clientB, account_id: accountB, provider_id: 'same.id' });
  await press((await event('ok and price?', { parent_id: 'same.id' })).id);
  const gone = await event('deleted words', { deleted_at: new Date() });
  await press((await event('and price?', { parent_id: gone.provider_id })).id);
  assert.doesNotMatch(JSON.stringify(modelCalls), /secret|deleted words/);
});

test('AC4: public rules are added for comments and mentions; other prompts stay byte-identical', async () => {
  await igSuggestDirect(await event('nice'));
  await igSuggestDirect(await event('nice', { kind: 'mention', raw: JSON.stringify({ comment_id: '1', media_id: '2' }) }));
  await igSuggestDirect(await event('nice', { kind: 'mention', raw: JSON.stringify({ media_id: '2' }) }));
  const rules = modelCalls.map((c) => c.system[2].text);
  assert.match(rules[0], /this business's own post/);
  assert.match(rules[1], /comment on someone else's post/);
  assert.match(rules[2], /caption of someone else's post/);
  for (const r of rules) assert.match(r, /At most 30 words/);
  // Fingerprints of both prompts as they were before this feature.
  const agent = { business_name: 'Acme', knowledge_md: 'Fee: Rs 100', languages: ['english', 'tamil'], tone: 'formal' };
  const print = (...a) => crypto.createHash('sha256').update(JSON.stringify(prompt.buildPrompt(agent, [{ direction: 'in', body: 'fees?' }], ...a))).digest('hex');
  assert.equal(print(), '6a4ba74ec46ed95f98c1c5bec5f9e82ebe93487b6335e5a5df4117dbdfba79f8');
  assert.equal(print({ channel: 'Instagram' }), '8cb6971625d3751530f8021bed8b49c7899fbbcc4eed23439d82559317fbfed2');
});

test('AC4: an unusable answer is no answer: stored with its cost, not counted, not shown', async () => {
  const cases = ['NEEDS_HUMAN', 'Sorry. NEEDS_HUMAN', '', 'x'.repeat(301), 'Call 91234 56789', 'Call +91-91234-56789', '""'];
  for (const text of cases) {
    answers(text);
    const e = await event('hello');
    const { body } = await igSuggestDirect(e);
    assert.deepEqual([body.id, body.text, body.why], [null, null, 'no_answer'], text);
    const row = await stored(e.id);
    assert.deepEqual([row.outcome, row.text, row.cost_paise], ['refused_out_of_scope', null, 9], text);
  }
  answers('Half an ans', { stopReason: 'max_tokens' });
  assert.equal((await igSuggestDirect(await event('hello'))).body.why, 'no_answer');
  assert.equal(await used(), 0);
  for (const [text, shown] of [['"Thank you!"', 'Thank you!'], ['“நன்றி!”', 'நன்றி!'], ["'It's Rs 38'", "It's Rs 38"], ['Call +91 98765 43210', 'Call +91 98765 43210'], ['Say "hi" or "hello"', 'Say "hi" or "hello"']]) {
    answers(text);
    assert.equal((await igSuggestDirect(await event('hello'))).body.text, shown);
  }
});
// Past the per-minute limit of the route, on one pooled connection.
async function igSuggestDirect(e) {
  const noop = async () => {};
  return { body: await igSuggest.suggest(pool, clientA, e, { askedBy: 'test', release: noop, reacquire: async () => pool }) };
}

test('AC4: numbers, emails and links written in other ways are left out too; prices stay', () => {
  const out = igSuggest.withoutPersonalData;
  const keys = [...'9876543210'].map((d) => `${d}\uFE0F\u20E3`);
  for (const t of ['98765 - 43210', '98765/43210', '98765,43210', '98765_43210', '98765 \u2013 43210', '(98765) . 43210', keys.join(''), keys.join(' ')]) {
    assert.match(out(`call ${t} now`), /^call \(? ?\(number\) now$/, t); assert.doesNotMatch(out(`call ${t} now`), /\d/, t);
  }
  for (const t of ['priya @ gmail.com', 'priya@ gmail.com', 'priya @gmail.com', 'priya@gmail.com', 'priya@gmail', 'linktr.ee/priya', 'see.my-shop.co.in/priya?x=1']) assert.equal(out(`mail ${t} now`), 'mail now', t);
  for (const t of ['Is it Rs 38,000?', '5000 bricks for Rs 38,000', 'Rs.38/brick', 'price @ 38.50 per brick', 'rate per sq.ft/piece', '10/12 mm, 6-8 days']) assert.equal(out(t), t);
  assert.equal(out('Price? @rd.bricks'), 'Price?');
});

test('AC4: an answer with an unknown number is not shown, however it is written; a price is', async () => {
  for (const [text, shown] of [['Call 91234 - 56789', null], ['Call 91234/56789', null], ['Call 98765 - 43210', 'Call 98765 - 43210'], ['Rs 38,000 for 1000 bricks', 'Rs 38,000 for 1000 bricks'], ['Rs\u0000 38', 'Rs 38']]) {
    answers(text);
    assert.equal((await igSuggestDirect(await event('hello'))).body.text, shown, text);
  }
});

test('AC4: many presses at once never pass the monthly number; one without an answer is given back', async () => {
  await pool.query('update ai_agents set monthly_cap = 2 where client_id = $1', [clientA]);
  let open; const gate = new Promise((r) => { open = r; });
  modelReply = async () => { await gate; return { text: 'Rs 38.', tokensIn: 1, tokensOut: 1, costPaise: 1 }; };
  const events = []; for (let i = 0; i < 6; i += 1) events.push(await event('price?'));
  const all = events.map(igSuggestDirect);
  setTimeout(open, 500);
  const got = (await Promise.all(all)).map((r) => r.body.why || 'ok').sort();
  assert.deepEqual([got, modelCalls.length, await used()], [['cap', 'cap', 'cap', 'cap', 'ok', 'ok'], 2, 2]);
  await pool.query('update ai_agents set replies_used = 1 where client_id = $1', [clientA]);
  answers('NEEDS_HUMAN'); await igSuggestDirect(events[0]);
  modelReply = async () => { throw new TypeError('fetch failed'); }; await igSuggestDirect(events[0]);
  answers('Rs 38.');
  await pool.query("alter table ig_suggestions add constraint broken check (text <> 'Rs 38.') not valid");
  try { await assert.rejects(igSuggestDirect(events[0])); } finally { await pool.query('alter table ig_suggestions drop constraint broken'); }
  assert.equal(await used(), 1);
});

test('AC4: a model error is stored and said plainly; an unreadable key too, without losing a connection', async () => {
  modelReply = async () => { throw new TypeError('fetch failed'); };
  const e = await event('price?');
  const r = await press(e.id);
  assert.deepEqual([r.status, r.body.why, r.body.message], [200, 'error', 'The assistant could not answer just now. Try again.']);
  assert.equal((await stored(e.id)).outcome, 'model_error');
  assert.equal(await used(), 0);
  const { api_key_encrypted: key } = await one('select api_key_encrypted from ai_agents where client_id = $1', [clientA]);
  await pool.query("update ai_agents set api_key_encrypted = 'broken' where client_id = $1", [clientA]);
  try {
    assert.equal((await press(e.id)).body.why, 'error');
    assert.equal(pool.totalCount - pool.idleCount, 0, 'every connection was given back');
  } finally { await pool.query('update ai_agents set api_key_encrypted = $2 where client_id = $1', [clientA, key]); }
  answers('Rs 38.');
  assert.equal((await press(e.id)).body.text, 'Rs 38.', 'the comment is free again after an error');
});

test('AC4: a double press runs one model call, and no connection is held during it', async () => {
  let open; let started;
  const gate = new Promise((r) => { open = r; });
  const begun = new Promise((r) => { started = r; });
  modelReply = async () => { started(); await gate; return { text: 'Rs 38.', tokensIn: 1, tokensOut: 1, costPaise: 1 }; };
  const e = await event('price?');
  const first = press(e.id);
  await begun;
  assert.equal(pool.totalCount - pool.idleCount, 0);
  assert.equal((await press(e.id)).body.why, 'busy');
  open();
  assert.equal((await first).body.text, 'Rs 38.');
  assert.equal(modelCalls.length, 1);
  assert.equal(await used(), 1);
});

test('AC4: only a person\'s own comment or mention with text can be asked about', async () => {
  for (const over of [{ is_own: true }, { kind: 'dm' }, { client_id: clientB, account_id: accountB }]) {
    assert.equal((await press((await event('price?', over)).id, tokenA)).status, 404, JSON.stringify(over));
  }
  assert.equal((await press('not-an-id')).status, 404);
  assert.equal((await press((await event('price?', { deleted_at: new Date() })).id)).status, 409);
  assert.equal((await igSuggestDirect(await event(null, { kind: 'mention' }))).body.why, 'no_text');
  assert.equal((await igSuggestDirect(await event('@friend @other'))).body.why, 'no_text');
  assert.equal(modelCalls.length, 0);
});

test('AC4: pressing it all day is stopped, for that client only', async () => {
  const e = await event('price?', { client_id: clientB, account_id: accountB });
  const seen = [];
  for (let i = 0; i < 21; i += 1) seen.push(await press(e.id, tokenB));
  assert.deepEqual(seen.slice(0, 20).map((r) => r.body.why), Array(20).fill('not_open'));
  assert.equal(seen[20].status, 429);
  assert.match(seen[20].body.error, /Wait a minute/);
});

test('AC4: markSent tells written from edited and ignores ids of another comment or client', async () => {
  const e = await event('price?'); const other = await event('price?');
  const { body } = await igSuggestDirect(e);
  const as = async () => (await stored(e.id)).sent_as;
  await igSuggest.markSent(pool, clientB, e.id, body.id, body.text);
  await igSuggest.markSent(pool, clientA, other.id, body.id, body.text);
  await igSuggest.markSent(pool, clientA, e.id, 'not-an-id', body.text);
  assert.equal(await as(), null);
  await igSuggest.markSent(pool, clientA, e.id, body.id, `${body.text}\n`);
  assert.equal(await as(), 'written');
  await igSuggest.markSent(pool, clientA, e.id, body.id, 'My own words');
  assert.equal(await as(), 'edited');
});

test('AC4: the switch is off by default, needs recorded consent and a manager, and is kept when left out', async () => {
  await pool.query('delete from ig_settings where client_id = $1', [clientA]);
  const { ai, suggestReplies, ...rest } = (await api('/settings')).body;
  assert.equal(suggestReplies, false);
  const put = (body, token) => api('/settings', { method: 'PUT', body: { ...rest, ...body }, token });
  await pool.query('update ai_agents set ai_consent_at = null where client_id = $1', [clientA]);
  const refused = await put({ suggestReplies: true });
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /agreement/);
  assert.equal((await put({})).status, 200, 'the other settings still save');
  await pool.query('update ai_agents set ai_consent_at = now() where client_id = $1', [clientA]);
  assert.equal((await put({ suggestReplies: true }, agentToken)).status, 403);
  assert.equal((await put({ suggestReplies: true })).body.suggestReplies, true);
  assert.equal((await put({})).body.suggestReplies, true);
  assert.equal((await put({ suggestReplies: false })).body.suggestReplies, false);
});
