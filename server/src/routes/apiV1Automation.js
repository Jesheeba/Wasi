// Hub API: list and switch automation rules and flows from outside Wasi
// (build-docs/features/hub-api-automation-toggle.md). Same switches as the
// CRM's Automation page (routes/automationRules.js, automationFlows.js), same
// repos and the same activation check, so the two can never disagree.
// requireApiKey + privileged `pool` like every other /api/v1 router: every
// query below is scoped by req.clientId explicitly.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const automationRulesRepo = require('../repositories/automationRulesRepo');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { validateFlow } = require('../services/flowValidation');
const { asyncHandler } = require('../utils/asyncHandler');
const { sendApiError } = require('../utils/apiError');
const { uuid } = require('../utils/validate');
const { requireApiKey } = require('../middleware/requireApiKey');

const router = Router();
router.use(requireApiKey);

// Only the accounts listed in AUTOMATION_API_CLIENT_IDS (comma-separated
// client ids) may use these routes; unset = nobody. Owner decision
// 2026-11-30: Sirah Digital only for now. Read per request so a change to the
// env takes effect on restart without a code change.
router.use((req, res, next) => {
  const allowed = (process.env.AUTOMATION_API_CLIENT_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowed.includes(req.clientId)) return next();
  return sendApiError(res, 403, 'feature_not_enabled', 'Switching automation through the API is not enabled for this account. Contact Wasi support.');
});

const ruleStatusSchema = z.object({ status: z.enum(['Enabled', 'Disabled']) }).strict();
const flowStatusSchema = z.object({ status: z.enum(['draft', 'active', 'archived']) }).strict();

function shapeFlow(f) {
  return { id: f.id, name: f.name, status: f.status, created_at: f.created_at, updated_at: f.updated_at };
}

function shapeRule(r, flowsById) {
  const flow = r.flow_id ? flowsById.get(r.flow_id) || null : null;
  return {
    id: r.id,
    title: r.title,
    trigger: r.trigger,
    trigger_type: r.trigger_type || 'keyword',
    match_mode: r.match_mode || 'whole_word',
    ad_id: r.ad_id || null,
    qr_code: r.qr_code || null,
    responds_with: r.flow_id ? 'flow' : 'text',
    reply_text: r.flow_id ? null : r.action,
    status: r.status,
    flow: flow && { id: flow.id, name: flow.name, status: flow.status },
    // What the engine will actually do: an enabled rule pointing at a flow
    // that is not active matches nothing (automationEngine starts active flows only).
    will_run: r.status === 'Enabled' && (!r.flow_id || flow?.status === 'active'),
    created_at: r.created_at,
  };
}

async function flowsMap(clientId) {
  const flows = await automationFlowsRepo.list(pool, clientId);
  return new Map(flows.map((f) => [f.id, f]));
}

function audit(req, action, target) {
  return auditLogRepo.record({
    actor_type: 'api_key', actor_id: req.apiKeyId, action, target: `${req.clientId}: ${target}`, actor_ip: req.ip,
  });
}

router.get('/rules', asyncHandler(async (req, res) => {
  const [rules, flows] = await Promise.all([automationRulesRepo.list(pool, req.clientId), flowsMap(req.clientId)]);
  res.json({ data: rules.map((r) => shapeRule(r, flows)) });
}));

router.patch('/rules/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const { status } = ruleStatusSchema.parse(req.body);
  const rule = await automationRulesRepo.update(pool, req.clientId, req.params.id, { status });
  if (!rule) return sendApiError(res, 404, 'not_found', 'Rule not found.');
  await audit(req, status === 'Enabled' ? 'automation_rule_enabled' : 'automation_rule_disabled', `rule ${rule.id} (${rule.title})`);

  const shaped = shapeRule(rule, await flowsMap(req.clientId));
  if (status === 'Enabled' && shaped.flow && shaped.flow.status !== 'active') {
    shaped.warning = `The flow "${shaped.flow.name}" is ${shaped.flow.status}. This rule does nothing until the flow is active.`;
  }
  res.json(shaped);
}));

router.get('/flows', asyncHandler(async (req, res) => {
  const flows = await automationFlowsRepo.list(pool, req.clientId);
  res.json({ data: flows.map(shapeFlow) });
}));

router.patch('/flows/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const { status } = flowStatusSchema.parse(req.body);
  const existing = await automationFlowsRepo.findById(pool, req.clientId, req.params.id);
  if (!existing) return sendApiError(res, 404, 'not_found', 'Flow not found.');

  // Same rule as the CRM: never activate a flow that is confirmed broken.
  if (status === 'active') {
    const [nodes, edges] = await Promise.all([
      flowNodesRepo.listByFlowId(pool, req.clientId, existing.id),
      flowEdgesRepo.listByFlowId(pool, req.clientId, existing.id),
    ]);
    const issues = await validateFlow(pool, req.clientId, nodes, edges, existing.channel);
    if (issues.length > 0) {
      return sendApiError(res, 400, 'flow_invalid', 'This flow has unresolved issues and cannot be activated. Fix them in Wasi first.', { issues });
    }
  }

  const flow = await automationFlowsRepo.update(pool, req.clientId, existing.id, { status });
  await audit(req, `automation_flow_${status}`, `flow ${flow.id} (${flow.name})`);
  res.json(shapeFlow(flow));
}));

module.exports = router;
