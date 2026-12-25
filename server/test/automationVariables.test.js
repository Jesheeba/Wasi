// Fix plan A4 (build-docs/features/automation-fix-plan.md): {{variables}} in
// rule replies, flow text, Set field, Notify and template parameters are
// filled from the contact and its fields, and a variable nothing can fill is
// caught before a flow goes live. Real webhook -> rule -> flow path on a
// throwaway embedded Postgres; sends are recorded, never sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startHarness } = require('./support/automationHarness');
const { renderVariables, contactVariables, cleanParam } = require('../src/utils/renderVariables');

let h;
test.after(async () => { await h?.stop(); });

const field = async (name, type = 'text') => h.one(
  'insert into contact_attributes (client_id, name, type) values ($1, $2, $3) returning *', [h.clientId, name, type]);
const setValue = (contactId, attr, value) => h.pool.query(
  'insert into contact_attribute_values (client_id, contact_id, attribute_id, value) values ($1, $2, $3, $4)', [h.clientId, contactId, attr.id, value]);
const template = (name, body, buttons = null) => h.one(
  `insert into message_templates (client_id, name, language, category, status, body, buttons)
   values ($1, $2, 'en', 'UTILITY', 'approved', $3, $4) returning *`, [h.clientId, name, body, buttons && JSON.stringify(buttons)]);
const issuesOf = async (flowId) => (await (await h.api(`/api/automation-flows/${flowId}`)).json()).issues || [];
// A contact (created by a first message) with the given fields set.
async function contactWith(values = []) {
  const phone = h.newPhone();
  await h.inbound(phone, 'hello there');
  const contact = await h.contact(phone);
  for (const [attr, value] of values) await setValue(contact.id, attr, value);
  return { phone, contact };
}

let orderId; let city; let age; let years;
test.before(async () => {
  h = await startHarness('vars');
  orderId = await field('Order ID'); city = await field('City');
  age = await field('Age', 'number'); years = await field('Years', 'number');
});

test('unit: case-insensitive names, "$&" printed as typed, fallback for a missing name, Meta-safe params', () => {
  const contact = { name: 'A$`B $& C', phone: '919000000001' };
  const vars = contactVariables(contact, [{ name: 'Order ID', value: 'X-$1' }]);
  assert.equal(renderVariables('Hi {{Customer_Name}}, {{ order_id }} ({{nope}})', vars, contact), 'Hi A$`B $& C, X-$1 ()');
  const noName = { name: '919000000002', phone: '919000000002' };
  assert.equal(renderVariables('Hi {{customer_name|there}}', contactVariables(noName), noName), 'Hi there');
  assert.equal(renderVariables('Hi {{customer_name}}', contactVariables(noName), noName), 'Hi 919000000002', 'no fallback: unchanged');
  assert.equal(cleanParam('  two\nlines\t and     spaces '), 'two lines and spaces');
});

test('TC-0075: a keyword rule reply fills {{customer_name}} and contact fields', async () => {
  await h.rule('rulevars', { action: 'Hi {{customer_name}}, order {{Order_ID}} is ready' });
  const { phone } = await contactWith([[orderId, 'A-77']]);
  await h.inbound(phone, 'rulevars');
  assert.deepEqual((await h.sentTo(phone)).slice(-1), ['Hi Test customer, order A-77 is ready']);
});

test('TC-0403/0404/0406/0405: flow text fills any-case field names, prints "$&" literally, and uses the fallback', async () => {
  const flow = await h.buildFlow('vars text', {
    a: { type: 'send_text', config: { body: 'Hi {{Customer_Name}}, your order {{order_id}} is ready' } },
    b: { type: 'send_text', config: { body: 'Bye {{customer_name|friend}}' } },
  }, [['a', 'b', 'always']]);
  await h.rule('flowvars', { flowId: flow.id });
  const { phone, contact } = await contactWith([[orderId, 'B-9']]);
  await h.pool.query('update contacts set name = $2 where id = $1', [contact.id, 'Ra$&vi']);
  await h.inbound(phone, 'flowvars');
  assert.deepEqual((await h.sentTo(phone)).slice(-2), ['Hi Ra$&vi, your order B-9 is ready', 'Bye Ra$&vi']);

  const other = await contactWith();
  await h.pool.query('update contacts set name = phone where id = $1', [other.contact.id]);
  await h.inbound(other.phone, 'flowvars');
  assert.equal((await h.sentTo(other.phone)).slice(-1)[0], 'Bye friend', 'a name that is only the phone uses the fallback');
});

test('TC-0538/0553: Set field copies another field; Notify fills the phone', async () => {
  const flow = await h.buildFlow('vars set notify', {
    a: { type: 'action', config: { kind: 'set_field', attribute_id: city.id, value: 'Near {{order_id}}' } },
    b: { type: 'notify_team', config: { message: '{{customer_phone}} wants a call' } },
  }, [['a', 'b', 'always']]);
  await h.rule('setvars', { flowId: flow.id });
  const { phone, contact } = await contactWith([[orderId, 'C-1']]);
  await h.inbound(phone, 'setvars');
  assert.equal((await h.one('select value from contact_attribute_values where contact_id = $1 and attribute_id = $2', [contact.id, city.id])).value, 'Near C-1');
  const note = await h.one('select n.body from chat_notes n join chats c on c.id = n.chat_id where c.contact_id = $1', [contact.id]);
  assert.equal(note.body, `Bot flow: ${phone} wants a call`);
});

test('TC-0417/0632/0435/0440: a template gets contact-field values, a cleaned static value and its URL button value', async () => {
  await template('vars_tpl', 'Hi {{city}}, note: {{note}}', [{ type: 'URL', text: 'Track', url: 'https://x.example/t/{{1}}' }]);
  const flow = await h.buildFlow('vars template', {
    a: { type: 'send_template', config: { templateName: 'vars_tpl', paramMappings: {
      city: { source: 'contact_attribute', attributeId: city.id },
      note: { source: 'static', value: 'line one\nline   two     end' },
      button_0: { source: 'contact_attribute', attributeId: orderId.id },
    } } },
  });
  await h.rule('tplvars', { flowId: flow.id });
  const { phone } = await contactWith([[city, 'Madurai'], [orderId, 'D-42']]);
  await h.inbound(phone, 'tplvars');
  const sent = h.sends.filter((s) => s.templateName === 'vars_tpl').pop();
  const body = sent.templateComponents.find((c) => c.type === 'body');
  assert.deepEqual(body.parameters.map((p) => [p.parameter_name, p.text]), [['city', 'Madurai'], ['note', 'line one line two end']]);
  assert.deepEqual(sent.templateComponents.find((c) => c.type === 'button'),
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'D-42' }] });
});

test('TC-0393/0419/0420/0421/0435: go-live refuses a template with an unmapped, half-mapped, bad-field or button parameter', async () => {
  await template('vars_two', 'Hi {{name}}, {{course}}', [{ type: 'URL', text: 'Open', url: 'https://x.example/{{1}}' }]);
  const flow = await h.buildFlow('vars unmapped', {
    a: { type: 'send_template', config: { templateName: 'vars_two', paramMappings: {
      name: { source: 'contact_field', field: 'email' },
      course: { source: 'static', value: '   ' },
    } } },
  }, [], { status: 'draft' });
  const unmapped = (await issuesOf(flow.id)).find((i) => i.code === 'template_param_unmapped');
  assert.ok(unmapped, 'flagged');
  for (const name of ['name', 'course', 'button_0']) assert.match(unmapped.message, new RegExp(`\\{\\{${name}\\}\\}`));
  const res = await h.api(`/api/automation-flows/${flow.id}`, { method: 'PATCH', body: JSON.stringify({ status: 'active' }) });
  assert.equal(res.status, 400, 'activation refused');
});

test('TC-0425: a live flow whose template gained a variable shows the check, and the send stalls with a clear reason', async () => {
  await template('vars_edit', 'Hello');
  const flow = await h.buildFlow('vars edited', { a: { type: 'send_template', config: { templateName: 'vars_edit', paramMappings: {} } } });
  await h.pool.query("update message_templates set body = 'Hello {{city}}' where client_id = $1 and name = 'vars_edit'", [h.clientId]);
  assert.ok((await issuesOf(flow.id)).some((i) => i.code === 'template_param_unmapped'));
  await h.rule('editvars', { flowId: flow.id });
  const { phone } = await contactWith();
  await h.inbound(phone, 'editvars');
  assert.equal(h.sends.filter((s) => s.templateName === 'vars_edit').length, 0, 'nothing sent with a blank parameter');
  const stalled = (await h.events(phone)).find((e) => e.event_type === 'stalled');
  assert.match(stalled.detail.error, /no value for \{\{city\}\}/);
});

test('TC-0404/0537: unknown variables and a number field filled from text are refused before go live; a number from a number is fine', async () => {
  const flow = await h.buildFlow('vars checks', {
    a: { type: 'send_text', config: { body: 'Order {{order_number}}' } },
    b: { type: 'action', config: { kind: 'set_field', attribute_id: age.id, value: '{{customer_name}}' } },
    c: { type: 'action', config: { kind: 'set_field', attribute_id: age.id, value: '{{years}}' } },
  }, [['a', 'b', 'always'], ['b', 'c', 'always']], { status: 'draft' });
  const issues = await issuesOf(flow.id);
  const at = (key, code) => issues.some((i) => i.nodeId === flow.nodes[key] && i.code === code);
  assert.ok(at('a', 'unknown_variable'));
  assert.ok(at('b', 'action_value_variable_type'));
  assert.ok(!issues.some((i) => i.nodeId === flow.nodes.c), 'number from a number field passes');
});

test('rule API refuses a reply with an unknown variable, accepts known ones', async () => {
  const post = (action) => h.api('/api/automation-rules', { method: 'POST', body: JSON.stringify({ title: 'r', trigger: `kw${Date.now()}`, action }) });
  const bad = await post('Hi {{first_name}}');
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /first_name/);
  assert.equal((await post('Hi {{customer_name}}, {{City}}')).status, 201);
});

test('no regression: text with no variables is sent unchanged', async () => {
  await h.rule('plainvars', { action: 'Thanks, {we} got it {{ }}' });
  const { phone } = await contactWith();
  await h.inbound(phone, 'plainvars');
  assert.equal((await h.sentTo(phone)).slice(-1)[0], 'Thanks, {we} got it {{ }}');
});
