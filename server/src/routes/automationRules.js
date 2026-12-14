const { Router } = require('express');
const automationRulesRepo = require('../repositories/automationRulesRepo');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const { uuid, automationRuleCreateSchema, automationRuleUpdateSchema, ruleTriggerSchema } = require('../utils/validate');
const { requireRole } = require('../middleware/requireRole');

const router = Router();

const TRIGGER_KEYS = ['trigger', 'trigger_type', 'match_mode', 'ad_id', 'qr_code_id'];

// A complete, normalised trigger (MC-4). Fields that don't belong to the
// type are cleared; source triggers get a readable label as `trigger`
// (shown in lists and the Hub API, never matched).
function normaliseTrigger(t) {
  const checked = ruleTriggerSchema.parse(t);
  const type = checked.trigger_type;
  const ad_id = type === 'ad' ? checked.ad_id || null : null;
  const qr_code_id = type === 'qr_code' ? checked.qr_code_id : null;
  const labels = { new_chat: 'New chat', qr_code: 'QR code', ad: ad_id ? `Ad ${ad_id}` : 'Any ad' };
  return {
    trigger_type: type,
    match_mode: type === 'keyword' ? checked.match_mode : 'whole_word',
    trigger: type === 'keyword' ? checked.trigger : labels[type],
    ad_id,
    qr_code_id,
  };
}

const DUPLICATE_MESSAGES = {
  new_chat: 'Another rule already starts when a customer opens a new chat. Edit that rule instead.',
  ad: 'Another rule already starts from this ad. Edit that rule instead.',
  qr_code: 'Another rule already starts from this QR code. Edit that rule instead.',
};

// Refuses what the DB would refuse or silently mishandle: a flow or QR code
// of another client (FK checks bypass RLS) and a second rule for the same
// source trigger (only one would ever run). Returns an error body or null.
async function checkRule(req, { flow_id, trigger }, ruleId) {
  if (flow_id) {
    const flow = await automationFlowsRepo.findById(req.db, req.clientId, flow_id);
    if (!flow) return { status: 400, error: 'Flow not found' };
    if (flow.channel === 'instagram') return { status: 400, error: `"${flow.name}" is an Instagram flow. Start it from an Instagram rule.` };
  }
  if (!trigger) return null;
  if (trigger.qr_code_id) {
    const { rows } = await req.db.query('select 1 from whatsapp_qr_codes where id = $1 and client_id = $2', [trigger.qr_code_id, req.clientId]);
    if (!rows.length) return { status: 400, error: 'QR code not found' };
  }
  if (trigger.trigger_type !== 'keyword') {
    const rules = await automationRulesRepo.list(req.db, req.clientId);
    const clash = rules.find((r) => r.id !== ruleId && r.trigger_type === trigger.trigger_type
      && (r.ad_id || null) === trigger.ad_id && (r.qr_code_id || null) === trigger.qr_code_id);
    if (clash) return { status: 409, error: DUPLICATE_MESSAGES[trigger.trigger_type] };
  }
  return null;
}

// A concurrent save can still hit the unique index after checkRule passed.
function duplicateFromDb(err, trigger) {
  return err.code === '23505' && err.constraint === 'automation_rules_one_source_rule'
    ? { status: 409, error: DUPLICATE_MESSAGES[trigger.trigger_type] } : null;
}

router.get('/', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  res.json(await automationRulesRepo.list(req.db, req.clientId, { flowId: req.query.flow_id }));
}));

// Ads customers actually arrived from (Click-to-WhatsApp referrals), for the
// ad trigger picker. Needs no Meta Marketing API access.
router.get('/ads', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const { rows } = await req.db.query(
    `select referral->>'source_id' as ad_id, max(referral->>'headline') as headline,
            count(distinct chat_id)::int as chats, max(sent_at) as last_at
     from messages
     where client_id = $1 and direction = 'in' and referral->>'source_type' in ('ad', 'post')
       and coalesce(referral->>'source_id', '') <> ''
     group by referral->>'source_id'
     order by max(sent_at) desc
     limit 100`,
    [req.clientId]
  );
  res.json(rows);
}));

router.post('/', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const data = automationRuleCreateSchema.parse(req.body);
  const trigger = normaliseTrigger({
    trigger: data.trigger, trigger_type: data.trigger_type || 'keyword', match_mode: data.match_mode || 'whole_word',
    ad_id: data.ad_id, qr_code_id: data.qr_code_id,
  });
  const refused = await checkRule(req, { flow_id: data.flow_id, trigger });
  if (refused) return res.status(refused.status).json({ error: refused.error });
  try {
    const rule = await automationRulesRepo.create(req.db, req.clientId, { ...data, ...trigger });
    res.status(201).json(rule);
  } catch (err) {
    const dup = duplicateFromDb(err, trigger);
    if (dup) return res.status(dup.status).json({ error: dup.error });
    throw err;
  }
}));

router.patch('/:id', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = automationRuleUpdateSchema.parse(req.body);
  let trigger = null;
  if (TRIGGER_KEYS.some((k) => data[k] !== undefined)) {
    const existing = await automationRulesRepo.findById(req.db, req.clientId, req.params.id);
    if (!existing) return res.status(404).json({ error: 'Rule not found' });
    const type = data.trigger_type || existing.trigger_type;
    trigger = normaliseTrigger({
      trigger_type: type,
      match_mode: data.match_mode || existing.match_mode,
      // A source rule's stored trigger is only a label: never reuse it as a keyword.
      trigger: data.trigger ?? (existing.trigger_type === 'keyword' ? existing.trigger : null),
      ad_id: data.ad_id !== undefined ? data.ad_id : existing.ad_id,
      qr_code_id: data.qr_code_id !== undefined ? data.qr_code_id : existing.qr_code_id,
    });
  }
  const refused = await checkRule(req, { flow_id: data.flow_id, trigger }, req.params.id);
  if (refused) return res.status(refused.status).json({ error: refused.error });
  let rule;
  try {
    rule = await automationRulesRepo.update(req.db, req.clientId, req.params.id, { ...data, ...(trigger || {}) });
  } catch (err) {
    const dup = trigger && duplicateFromDb(err, trigger);
    if (dup) return res.status(dup.status).json({ error: dup.error });
    throw err;
  }
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  res.json(rule);
}));

router.delete('/:id', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const deleted = await automationRulesRepo.remove(req.db, req.clientId, req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Rule not found' });
  res.status(204).send();
}));

module.exports = router;
