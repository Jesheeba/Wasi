// Condition step (build-docs/features/mc-2-flow-condition.md). Pure: no DB,
// no clock except the `now` passed in, so every operator is unit-testable.
//
// config: { match: 'all' | 'any', rules: [rule, ...] } (1-10 rules)
// rule:
//   { subject: 'tag',    op: 'has' | 'has_not', ref: <tag id> }
//   { subject: 'field',  op: 'is' | 'is_not' | 'contains' | 'gt' | 'lt' | 'is_set' | 'is_empty',
//                        ref: <contact attribute id>, value: <text> }
//   { subject: 'opt_in', op: 'is' | 'is_not', value: 'opted_in' | 'opted_out' | 'unknown' }
//   { subject: 'time',   op: 'inside' | 'outside', days: [0-6, 0 = Sunday], start: 'HH:MM', end: 'HH:MM' }
//   { subject: 'has_whatsapp_number', op: 'is_set' | 'is_empty' }
// "Shop open now" is a time rule. Time is read in Asia/Kolkata unless config.timezone is set.
const { withinStaffHours } = require('../services/aiAgent/gates');

const OPS = {
  tag: ['has', 'has_not'],
  field: ['is', 'is_not', 'contains', 'gt', 'lt', 'is_set', 'is_empty'],
  opt_in: ['is', 'is_not'],
  time: ['inside', 'outside'],
  has_whatsapp_number: ['is_set', 'is_empty'],
};
const OPT_IN = ['opted_in', 'opted_out', 'unknown'];
const NEEDS_VALUE = new Set(['is', 'is_not', 'contains', 'gt', 'lt']);
const MAX_RULES = 10;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const norm = (v) => String(v ?? '').trim().toLowerCase();

// Static check. `attributes`: Map id -> { name, type }; `tagIds`: Set.
// Returns plain-language problems; [] = valid.
function checkConditionConfig(config, { tagIds, attributes }) {
  const rules = config?.rules;
  if (!['all', 'any'].includes(config?.match)) return ['Choose whether all or any of the checks must be true.'];
  if (!Array.isArray(rules) || rules.length === 0) return ['Add at least one check.'];
  if (rules.length > MAX_RULES) return [`Use at most ${MAX_RULES} checks.`];
  const problems = [];
  rules.forEach((r, i) => {
    const at = `Check ${i + 1}`;
    if (!OPS[r?.subject]) { problems.push(`${at}: choose what to check.`); return; }
    if (!OPS[r.subject].includes(r.op)) { problems.push(`${at}: "${r.op || ''}" is not a valid comparison.`); return; }
    if (r.subject === 'tag' && !tagIds.has(r.ref)) problems.push(`${at}: the tag no longer exists.`);
    if (r.subject === 'field') {
      const attr = attributes.get(r.ref);
      if (!attr) { problems.push(`${at}: the contact field no longer exists.`); return; }
      const value = String(r.value ?? '').trim();
      if (NEEDS_VALUE.has(r.op) && !value) problems.push(`${at}: enter a value to compare "${attr.name}" with.`);
      if ((r.op === 'gt' || r.op === 'lt') && !['number', 'date'].includes(attr.type)) problems.push(`${at}: greater/less than works only on number or date fields.`);
      if (attr.type === 'number' && NEEDS_VALUE.has(r.op) && r.op !== 'contains' && value && !Number.isFinite(Number(value))) problems.push(`${at}: "${value}" is not a number.`);
      if (attr.type === 'date' && (r.op === 'gt' || r.op === 'lt') && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) problems.push(`${at}: write the date as YYYY-MM-DD.`);
    }
    if (r.subject === 'opt_in' && !OPT_IN.includes(r.value)) problems.push(`${at}: choose an opt-in status.`);
    if (r.subject === 'time') {
      const days = Array.isArray(r.days) ? r.days : [];
      if (!days.length || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) problems.push(`${at}: choose at least one day.`);
      if (!HHMM.test(r.start || '') || !HHMM.test(r.end || '')) problems.push(`${at}: write times as HH:MM.`);
      else if (r.start >= r.end) problems.push(`${at}: the end time must be after the start time.`);
    }
  });
  return problems;
}

function compareField(r, actual, type) {
  const has = actual !== undefined && actual !== null && String(actual).trim() !== '';
  if (r.op === 'is_set') return has;
  if (r.op === 'is_empty') return !has;
  if (!has || !type) return false; // unset value, or the field was deleted
  if (type === 'number' && r.op !== 'contains') {
    const a = Number(actual); const b = Number(r.value);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    return { is: a === b, is_not: a !== b, gt: a > b, lt: a < b }[r.op];
  }
  if (r.op === 'gt') return String(actual) > String(r.value).trim(); // dates: YYYY-MM-DD sorts as text
  if (r.op === 'lt') return String(actual) < String(r.value).trim();
  if (r.op === 'contains') return norm(actual).includes(norm(r.value));
  return r.op === 'is' ? norm(actual) === norm(r.value) : norm(actual) !== norm(r.value);
}

// facts: { tagIds: Set, fields: Map attributeId -> value, attributes: Map id -> {name, type}, optIn, hasWhatsappNumber }
// Returns { result, checks } - checks is stored on the flow event for debugging.
function evaluateCondition(config, facts, now = new Date()) {
  const checks = (config?.rules || []).map((r) => {
    let pass = false; let actual = null;
    if (r.subject === 'tag') {
      actual = facts.tagIds.has(r.ref);
      pass = r.op === 'has' ? actual : !actual;
    } else if (r.subject === 'field') {
      actual = facts.fields.get(r.ref) ?? null;
      pass = compareField(r, actual, facts.attributes.get(r.ref)?.type);
    } else if (r.subject === 'opt_in') {
      actual = facts.optIn || 'unknown';
      pass = r.op === 'is' ? actual === r.value : actual !== r.value;
    } else if (r.subject === 'time') {
      actual = withinStaffHours([{ days: r.days, start: r.start, end: r.end }], config.timezone || 'Asia/Kolkata', now);
      pass = r.op === 'inside' ? actual : !actual;
    } else if (r.subject === 'has_whatsapp_number') {
      actual = Boolean(facts.hasWhatsappNumber);
      pass = r.op === 'is_set' ? actual : !actual;
    }
    return { subject: r.subject, op: r.op, ref: r.ref ?? null, value: r.value ?? null, actual, pass: Boolean(pass) };
  });
  const result = checks.length > 0 && (config.match === 'any' ? checks.some((c) => c.pass) : checks.every((c) => c.pass));
  return { result, checks };
}

module.exports = { OPS, OPT_IN, MAX_RULES, checkConditionConfig, evaluateCondition };
