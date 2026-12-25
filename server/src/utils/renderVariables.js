// {{variables}} in automation text (fix plan A4): flow steps, Instagram steps,
// keyword rule replies and Set field values all fill them the same way.
// {{customer_name}} and {{customer_phone}} are built in; every contact field
// is available by its name ("Order ID" -> {{order_id}}), any capitals.
// {{name|fallback}} uses the fallback when the value is empty (or, for the
// name, when it is only the phone number Meta gave us).
const { phoneOnly } = require('./waAddress');

const TOKEN = /\{\{\s*([^{}|\s][^{}|]*?)\s*(?:\|([^{}]*))?\}\}/g; // "{{ }}" is left as typed
const BUILT_IN = ['customer_name', 'customer_phone'];

const keyOf = (name) => String(name || '').trim().toLowerCase().replace(/\s+/g, '_');

// `attributes`: [{ name, value }] (contactAttributeValuesRepo.listForContact).
function contactVariables(contact, attributes = []) {
  const vars = {};
  for (const a of attributes) vars[keyOf(a.name)] = a.value == null ? '' : String(a.value);
  const phone = phoneOnly(contact?.phone) || '';
  vars.customer_name = contact?.name || '';
  vars.customer_phone = phone;
  return vars;
}

// A replacer function, so "$&" or "$`" in a value is printed as typed.
// An unknown name becomes '' (or its fallback); go-live checks catch it first.
function renderVariables(text, vars, contact) {
  const phone = phoneOnly(contact?.phone) || '';
  return String(text || '').replace(TOKEN, (_, name, fallback) => {
    const key = keyOf(name);
    let value = vars[key] ?? '';
    if (fallback !== undefined && key === 'customer_name' && (value === phone || value === contact?.phone)) value = '';
    return value || (fallback ?? '').trim() || value;
  });
}

// Variable names used in a text, as keys.
function variablesIn(text) {
  return [...String(text || '').matchAll(TOKEN)].map((m) => keyOf(m[1]));
}

// Names in `text` that are neither built in nor one of `fieldNames`.
function unknownVariables(text, fieldNames) {
  const known = new Set([...BUILT_IN, ...fieldNames.map(keyOf)]);
  return [...new Set(variablesIn(text).filter((k) => !known.has(k)))];
}

// Meta refuses template parameters with new lines, tabs or more than four
// spaces in a row.
const cleanParam = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

module.exports = { contactVariables, renderVariables, variablesIn, unknownVariables, cleanParam, keyOf, BUILT_IN };
