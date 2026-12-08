'use strict';
// Found 2026-12-08: an OpenAI API key typed into Settings > AI Assistant was saved by
// Chrome as the login password and autofilled on the login page. Chrome ignores
// autocomplete="off" on type="password", so secret fields must not be password inputs.
// Source-level checks only, no DB or browser.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'design-system.css'), 'utf8');

const inputTag = (id) => {
  const m = html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
  assert.ok(m, `input #${id} exists`);
  return m[0];
};

test('only the two login password fields are type=password in the CRM', () => {
  const ids = [...html.matchAll(/<input[^>]*type="password"[^>]*>/g)]
    .map((m) => (m[0].match(/id="([^"]+)"/) || [])[1]).sort();
  assert.deepStrictEqual(ids, ['login-password', 'team-login-password']);
});

for (const id of ['ai-key-input', 'woo-key-cs']) {
  test(`#${id} is a masked text input the password manager ignores`, () => {
    const tag = inputTag(id);
    assert.match(tag, /type="text"/);
    assert.match(tag, /class="[^"]*\bsecret-input\b/);
    assert.match(tag, /autocomplete="off"/);
    assert.match(tag, /data-1p-ignore/);
    assert.match(tag, /data-lpignore="true"/);
  });
}

test('login fields tell the browser which saved credential belongs there', () => {
  for (const id of ['login-email', 'team-login-email']) assert.match(inputTag(id), /autocomplete="username"/);
  for (const id of ['login-password', 'team-login-password']) assert.match(inputTag(id), /autocomplete="current-password"/);
});

test('.secret-input masks what is typed', () => {
  assert.match(css, /\.secret-input\s*\{[^}]*-webkit-text-security:\s*disc/);
});
