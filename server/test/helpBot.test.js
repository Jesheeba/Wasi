// Help bot matching and content (build-docs/features/help-bot.md). No database
// and no browser: the answers and the matcher are plain functions. Test names
// carry the acceptance criterion (AC) or edge case.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ANSWERS, findAnswers } = require('../../help-content');
const wordings = require('./helpBot.wordings.json');

const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');

function score(cases) {
  const missed = [];
  const wrong = [];
  cases.forEach(({ text, ok }) => {
    const found = findAnswers(text);
    if (found.matches.some((m) => ok.includes(m.id))) return;
    missed.push(text);
    if (found.kind === 'answer') wrong.push(`${text} -> ${found.matches[0].id}`);
  });
  return { found: 1 - missed.length / cases.length, wrong: wrong.length / cases.length, text: `missed: ${missed.join(' | ')}\nwrong: ${wrong.join(' | ')}` };
}

for (const set of ['tuning', 'blind']) {
  test(`AC1: ${set} wordings find the right answer (90% or more, 3% or less plainly wrong)`, () => {
    assert.ok(wordings[set].length >= 150);
    const s = score(wordings[set]);
    assert.ok(s.found >= 0.9, `${(s.found * 100).toFixed(1)}% found\n${s.text}`);
    assert.ok(s.wrong <= 0.03, `${(s.wrong * 100).toFixed(1)}% wrong\n${s.text}`);
  });
}

test('AC2: off-topic questions never get an answer, and at least 9 in 10 get "I don\'t know"', () => {
  const all = [...wordings.tuningOffTopic, ...wordings.blindOffTopic];
  const kinds = all.map((t) => findAnswers(t).kind);
  assert.deepEqual(all.filter((_, i) => kinds[i] === 'answer'), []);
  assert.ok(kinds.filter((k) => k === 'none').length / all.length >= 0.9);
});

test('AC3: every answer is complete and its button opens a page that exists', () => {
  assert.equal(new Set(ANSWERS.map((a) => a.id)).size, ANSWERS.length);
  ANSWERS.forEach((a) => {
    assert.ok(a.q && a.a.length && a.a.every((line) => line.trim()), a.id);
    assert.ok(['all', 'manager', 'admin', 'owner'].includes(a.who), a.id);
    assert.ok(['any', 'whatsapp', 'instagram'].includes(a.channel), a.id);
    if (!a.go) return;
    const [view, section] = a.go.split(',');
    assert.ok(a.goLabel, a.id);
    assert.ok(html.includes(`id="view-${view}"`) && html.includes(`data-view="${view}"`), `${a.id}: ${a.go}`);
    if (section) assert.ok(html.includes(`data-sec-view="${section}"`), `${a.id}: ${a.go}`);
  });
});

test('Every listed question finds itself first', () => {
  const lost = ANSWERS.filter((a) => findAnswers(a.q).matches[0]?.id !== a.id).map((a) => a.q);
  assert.deepEqual(lost, []);
});

test('Prices in the answers are the ones on the public site', () => {
  const plans = fs.readFileSync(path.join(__dirname, '../../marketing/plans.js'), 'utf8').replace(/[,_]/g, '');
  const price = ANSWERS.find((a) => a.id === 'bill-price').a.join(' ').replace(/,/g, '');
  ['2999', '944', '3943'].forEach((n) => assert.ok(price.includes(n), n));
  ['2999', '800', '3799'].forEach((n) => assert.ok(plans.includes(n) && price.includes(n), n));
});

test('Edge: greetings and thanks get a short reply, not an answer', () => {
  ['hi', 'Hello!', 'good morning', 'vanakkam', 'thanks', 'thank u so much', 'ok', 'okay got it', 'bye', 'how are you?'].forEach((t) => {
    assert.equal(findAnswers(t).kind, 'chat', t);
  });
  assert.notEqual(findAnswers('hi how do i send a campaign').kind, 'chat', 'a greeting with a question is a question');
});

test('Edge: empty, one letter, emoji, symbols, very long and HTML text are safe', () => {
  ['', ' ', 'a', '😀😀', '???', '<img src=x onerror=alert(1)>', null, undefined].forEach((t) => {
    assert.equal(findAnswers(t).kind, 'none', String(t));
  });
  const start = Date.now();
  assert.ok(findAnswers('how do i send a campaign '.repeat(4000)).matches.length);
  assert.ok(Date.now() - start < 1000, 'long text does not freeze the page');
});

test('Review: wordings that once gave a plainly wrong answer', () => {
  const first = { 'how to log out': 'logout', 'how to turn off instagram': 'ig-off', 'credit card': 'bill-pay' };
  Object.entries(first).forEach(([t, id]) => assert.equal(findAnswers(t).matches[0].id, id, t));
  const never = { 'delete a segment': 'con-delete', 'unsubscribe from wasi': 'con-stop', 'transfer ownership': 'chat-assign' };
  Object.entries(never).forEach(([t, id]) => {
    const found = findAnswers(t);
    assert.ok(found.kind !== 'answer' || found.matches[0].id !== id, t);
  });
});

test('Edge: a typing mistake still finds the answer', () => {
  assert.equal(findAnswers('how to send a campiagn').matches[0].id, 'camp-send');
  assert.equal(findAnswers('forgot my pasword').matches[0].id, 'login-forgot');
});
