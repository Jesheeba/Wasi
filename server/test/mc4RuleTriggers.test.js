// MC-4 rule triggers (build-docs/features/mc-4-triggers.md): match modes and
// the new chat / ad / QR code source triggers in automationEngine. No DB:
// repo calls are replaced on their module objects; nothing is sent.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const automationEngine = require('../src/services/automationEngine');
const automationRulesRepo = require('../src/repositories/automationRulesRepo');
const automationFlowsRepo = require('../src/repositories/automationFlowsRepo');
const chatsRepo = require('../src/repositories/chatsRepo');
const messagingService = require('../src/services/messagingService');
const flowEngine = require('../src/services/flowEngine');

const saved = {};
const keep = (obj, name) => { saved[`${name}`] = [obj, name.split('.').pop(), obj[name.split('.').pop()]]; };
let rules, sent, runs, firstInbound, flows, started;

beforeEach(() => {
  rules = []; sent = []; runs = new Set(); firstInbound = false; flows = {}; started = [];
  keep(automationRulesRepo, 'r.list'); keep(automationRulesRepo, 'r.claimRun'); keep(automationRulesRepo, 'r.releaseRun');
  keep(chatsRepo, 'c.isFirstInbound'); keep(chatsRepo, 'c.claimAutoReply'); keep(chatsRepo, 'c.releaseAutoReply');
  keep(messagingService, 'm.sendChatMessage'); keep(automationFlowsRepo, 'f.findById'); keep(flowEngine, 'e.startFlow');
  automationRulesRepo.list = async () => rules;
  automationRulesRepo.claimRun = async (db, c, ruleId, chatId) => {
    const k = `${ruleId}:${chatId}`; if (runs.has(k)) return false; runs.add(k); return true;
  };
  automationRulesRepo.releaseRun = async (db, c, ruleId, chatId) => { runs.delete(`${ruleId}:${chatId}`); };
  chatsRepo.isFirstInbound = async () => firstInbound;
  chatsRepo.claimAutoReply = async () => true;
  chatsRepo.releaseAutoReply = async () => {};
  messagingService.sendChatMessage = async (db, c, chat, msg) => { sent.push(msg.body); return {}; };
  automationFlowsRepo.findById = async (db, c, id) => flows[id] || null;
  flowEngine.startFlow = async (db, c, contact, chat, flow) => { started.push(flow.id); return { started: true }; };
});
afterEach(() => { for (const [obj, prop, fn] of Object.values(saved)) obj[prop] = fn; });

const rule = (o) => ({ id: o.id || `r${rules.length + 1}`, title: o.title || 'rule', status: 'Enabled', trigger_type: 'keyword', match_mode: 'whole_word', ...o });
const chat = { id: 'chat-1' };
const evaluate = (body, msg = {}, opts = {}) => automationEngine.evaluate({}, 'client-1', chat, body, { id: 'contact-1' }, { msg, ...opts });
const adMsg = (id, type = 'ad') => ({ type: 'text', referral: { source_type: type, source_id: id, headline: 'Ad' } });

test('AC4 match modes: whole word, exact and contains, including Tamil', () => {
  const m = (trigger, match_mode, text) => automationEngine.matchesRule({ trigger, match_mode }, text);
  const cases = [
    ['hi', 'whole_word', 'Hi there', true], ['hi', 'whole_word', 'this', false],
    ['fees', 'exact', '  FEES ', true], ['fees', 'exact', 'fees please', false],
    ['price list', 'exact', 'price   list', true],
    ['fee', 'contains', 'what are the fees?', true], ['fee', 'whole_word', 'what are the fees?', false],
    ['கட்டணம்', 'whole_word', 'கட்டணம் எவ்வளவு?', true],
    ['கட்டணம்', 'exact', 'கட்டணம்', true], ['கட்டணம்', 'exact', 'கட்டணம் எவ்வளவு?', false],
    ['கட்ட', 'contains', 'கட்டணம் எவ்வளவு?', true], ['கட்ட', 'whole_word', 'கட்டணம் எவ்வளவு?', false],
    // NFC: "é" typed as e + combining accent still matches the precomposed keyword.
    ['café', 'exact', 'café', true],
    ['*', 'contains', 'anything', false], ['', 'contains', 'anything', false],
  ];
  for (const [trigger, mode, text, want] of cases) assert.equal(m(trigger, mode, text), want, `${mode} "${trigger}" vs "${text}"`);
});

test('AC5 old rules (no trigger_type / match_mode) behave as before', async () => {
  rules = [{ id: 'old', title: 'old', status: 'Enabled', trigger: 'hours', action: 'We open at 9' }];
  assert.deepEqual(await evaluate('what are your hours?'), { handled: true, how: 'rule_text_reply' });
  assert.deepEqual(sent, ['We open at 9']);
  assert.deepEqual(await evaluate('ours'), { handled: false, how: null });
});

test('AC1 ad trigger: the rule for that ad id wins over "any ad", other ads fall to "any ad"', async () => {
  rules = [rule({ id: 'any', trigger_type: 'ad', ad_id: null, action: 'any ad' }), rule({ id: 'a1', trigger_type: 'ad', ad_id: '111', action: 'ad 111' })];
  assert.equal((await evaluate('hello', adMsg('111'))).how, 'rule_text_reply');
  assert.deepEqual(sent, ['ad 111']);
  await evaluate('hello', adMsg('222', 'post'));
  assert.deepEqual(sent, ['ad 111', 'any ad'], 'a boosted post click counts as an ad');
  sent = []; rules = [rule({ id: 'a1', trigger_type: 'ad', ad_id: '111', action: 'ad 111' })];
  assert.deepEqual(await evaluate('hello', adMsg('333')), { handled: false, how: null }, 'no rule for this ad');
  assert.deepEqual(await evaluate('hello', { type: 'text' }), { handled: false, how: null }, 'no referral, no ad rule');
  assert.deepEqual(await evaluate('hello', { referral: { source_type: 'unknown', source_id: '111' } }), { handled: false, how: null });
});

test('AC1 ad trigger fires once per chat; ad + keyword in one message: the ad wins', async () => {
  rules = [rule({ id: 'kw', trigger: 'price', action: 'keyword reply' }), rule({ id: 'ad', trigger_type: 'ad', ad_id: '111', action: 'ad reply' })];
  await evaluate('price?', adMsg('111'));
  assert.deepEqual(sent, ['ad reply']);
  await evaluate('price?', adMsg('111'));
  assert.deepEqual(sent, ['ad reply', 'keyword reply'], 'second click of the same ad in this chat: the ad rule does not refire');
});

test('AC2 QR trigger: the exact prefilled message starts it, other text does not, a deleted QR never does', async () => {
  rules = [rule({ id: 'qr', trigger_type: 'qr_code', qr_code_id: 'q1', qr_message: 'Hi, I saw your poster', action: 'poster reply' })];
  assert.equal((await evaluate('hi, i saw your  poster ')).how, 'rule_text_reply');
  assert.equal((await evaluate('hi, i saw your poster')).how, 'rule_text_reply', 'QR rules fire every time');
  assert.deepEqual(await evaluate('I saw your poster yesterday'), { handled: false, how: null });
  rules = [rule({ id: 'qr', trigger_type: 'qr_code', qr_code_id: null, qr_message: null, action: 'x' })];
  assert.deepEqual(await evaluate('Hi, I saw your poster'), { handled: false, how: null });
});

test('AC3 new chat: request_welcome or the first message starts it, once', async () => {
  rules = [rule({ id: 'nc', trigger_type: 'new_chat', action: 'welcome!' }), rule({ id: 'kw', trigger: 'hello', action: 'kw' })];
  firstInbound = false;
  assert.equal((await evaluate('Opened the chat', { type: 'request_welcome' })).how, 'rule_text_reply');
  firstInbound = true;
  await evaluate('hello');
  assert.deepEqual(sent, ['welcome!', 'kw'], 'already welcomed: the first typed message goes to keywords');
  runs.clear(); sent = []; firstInbound = true;
  await evaluate('hello');
  assert.deepEqual(sent, ['welcome!'], 'first-ever message starts new chat');
  runs.clear(); sent = []; firstInbound = false;
  await evaluate('hello');
  assert.deepEqual(sent, ['kw'], 'not the first message: no new chat rule');
});

test('source triggers never interrupt an active flow; keyword rules still can', async () => {
  rules = [rule({ id: 'ad', trigger_type: 'ad', action: 'ad reply' }), rule({ id: 'kw', trigger: 'agent', action: 'connecting' })];
  assert.deepEqual(await evaluate('hi', adMsg('1'), { allowWildcard: false }), { handled: false, how: null });
  assert.equal((await evaluate('agent', adMsg('1'), { allowWildcard: false })).how, 'rule_text_reply');
  assert.deepEqual(sent, ['connecting']);
  assert.equal(runs.size, 0, 'no run claimed while in a flow');
});

test('a source rule that does nothing (flow not active) is released and the message falls to keywords', async () => {
  flows = { draft: { id: 'draft', status: 'draft' }, live: { id: 'live', status: 'active' } };
  rules = [rule({ id: 'nc', trigger_type: 'new_chat', flow_id: 'draft' }), rule({ id: 'kw', trigger: 'hi', flow_id: 'live' })];
  firstInbound = true;
  assert.deepEqual(await evaluate('hi'), { handled: true, how: 'rule_started_flow' });
  assert.deepEqual(started, ['live']);
  assert.equal(runs.size, 0, 'claim released so the new chat rule can fire once its flow is active');
});

test('a source rule whose send throws is still handled (AI stays silent) and releases its claim', async () => {
  messagingService.sendChatMessage = async () => { throw new Error('WABA disconnected'); };
  rules = [rule({ id: 'nc', trigger_type: 'new_chat', action: 'welcome' })];
  firstInbound = true;
  assert.deepEqual(await evaluate('hi'), { handled: true, how: 'rule_text_reply_failed' });
  assert.equal(runs.size, 0);
});

test('a disabled source rule never runs, and "*" stays last', async () => {
  rules = [rule({ id: 'star', trigger: '*', action: 'catch-all' }), { ...rule({ id: 'nc', trigger_type: 'new_chat', action: 'welcome' }), status: 'Disabled' }];
  firstInbound = true;
  await evaluate('hello');
  assert.deepEqual(sent, ['catch-all']);
});

test('adSourceId reads only ad/post referrals with an id', () => {
  assert.equal(automationEngine.adSourceId(adMsg('9')), '9');
  assert.equal(automationEngine.adSourceId({ referral: { source_type: 'ad' } }), null);
  assert.equal(automationEngine.adSourceId(null), null);
});
