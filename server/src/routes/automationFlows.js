// Flow CRUD - the step-list editor's backend (build plan Stage 6). Mounted
// under requireClientAuth/withTenantContext, same as automation-rules and
// every other client-scoped resource - req.db is the RLS-restricted
// connection, so every query here is already tenant-isolated at the
// Postgres level, not just by these WHERE clauses.
const { Router } = require('express');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const automationRulesRepo = require('../repositories/automationRulesRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const {
  uuid, automationFlowCreateSchema, automationFlowUpdateSchema,
  flowNodeCreateSchema, flowNodeUpdateSchema, flowEdgeCreateSchema, flowEdgeUpdateSchema, flowGenerateSchema,
} = require('../utils/validate');
const aiFlowBuilder = require('../services/aiFlowBuilder');
const model = require('../services/aiAgent/model');
const { isEdgeTypeLegalForNode } = require('../services/flowEngine');
const { validateFlow, NOT_ON_INSTAGRAM } = require('../services/flowValidation');
const { sealHeaders, maskNode } = require('../utils/flowHttp');
const { requireRole } = require('../middleware/requireRole');
const flowFiles = require('../services/flowFiles');

const router = Router();

router.use(requireRole('Admin', 'Manager'));

// Instagram rules (ig_rules) that start a flow, by flow id. The editor and the
// flow list show them, and they are deleted with the flow (migration 137).
async function instagramRulesByFlow(req, flowId = null) {
  const { rows } = await req.db.query(
    `select flow_id, id, name, applies_to, keywords, enabled from ig_rules
     where client_id = $1 and flow_id is not null and ($2::uuid is null or flow_id = $2) order by priority desc, created_at`,
    [req.clientId, flowId]
  );
  const byFlow = {};
  for (const { flow_id: id, ...rule } of rows) (byFlow[id] = byFlow[id] || []).push(rule);
  return byFlow;
}

router.get('/', asyncHandler(async (req, res) => {
  const flows = await automationFlowsRepo.list(req.db, req.clientId);
  const rules = await instagramRulesByFlow(req);
  res.json(flows.map((f) => ({ ...f, instagram_rules: rules[f.id] || [] })));
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = automationFlowCreateSchema.parse(req.body);
  const flow = await automationFlowsRepo.create(req.db, req.clientId, data);
  res.status(201).json(flow);
}));

// A file for a Send Media step (flow-media-upload.md).
router.post('/files', flowFiles.parseUpload, asyncHandler(flowFiles.handleUpload));

// Whether the "Describe a flow" button shows, and this month's count.
router.get('/ai-builder', asyncHandler(async (req, res) => {
  if (!aiFlowBuilder.featureEnabled(req.clientId)) return res.json({ enabled: false });
  res.json({ enabled: true, ...(await aiFlowBuilder.monthlyUsage(req.db, req.clientId)) });
}));

// Both AI routes: allowlist, monthly cap, key. Answers and returns null when
// the request cannot go ahead.
async function aiPreflight(req, res) {
  if (!aiFlowBuilder.featureEnabled(req.clientId)) {
    res.status(403).json({ error: 'The AI flow builder is not switched on for this account yet.', code: 'feature_not_enabled' });
    return null;
  }
  const usage = await aiFlowBuilder.monthlyUsage(req.db, req.clientId);
  if (usage.used >= usage.cap) {
    res.status(429).json({ error: `You have used all ${usage.cap} AI flow drafts for this month.`, code: 'monthly_cap_reached', ...usage });
    return null;
  }
  const apiKey = await aiFlowBuilder.resolveApiKey(req.db, req.clientId);
  if (!apiKey) {
    res.status(503).json({ error: 'No AI key is set up. Add one in Settings > AI Assistant.', code: 'no_ai_key' });
    return null;
  }
  return { usage, apiKey };
}

// The tenant connection is released while the model works (up to two calls,
// the second only to repair what checkDraft found). Answers 503 and returns
// null on a model error (nothing counted).
async function runModel(req, res, request) {
  await req.commitAndRelease();
  try {
    const result = await aiFlowBuilder.draftWithModel(request);
    await req.reacquireDb();
    return result;
  } catch (err) {
    console.error('aiFlowBuilder: model call failed:', model.describeError(err));
    await req.reacquireDb();
    res.status(503).json({ error: 'The AI service did not answer. Try again in a minute.', code: model.describeError(err) });
    return null;
  }
}

const aiActor = (req, spent) => ({ clientId: req.clientId, actorType: req.actorType, actorId: req.actorType === 'team_member' ? req.actorId : null, ...spent });

// AI flow builder (build-docs/features/agentic-flow-builder.md): a plain
// description in, a DRAFT flow out; the draft and the usage row are written
// in one transaction. Never activates, sends or creates a keyword rule.
router.post('/generate', asyncHandler(async (req, res) => {
  const { description } = flowGenerateSchema.parse(req.body);
  const pre = await aiPreflight(req, res);
  if (!pre) return;
  const ctx = await aiFlowBuilder.loadContext(req.db, req.clientId);
  const out = await runModel(req, res, { apiKey: pre.apiKey, ctx, ...aiFlowBuilder.buildRequest(ctx, description) });
  if (!out) return;
  const { draft, errors, spent } = out;
  if (errors.length > 0) {
    await aiFlowBuilder.recordCall(req.db, { ...aiActor(req, spent), outcome: 'invalid' });
    return res.status(422).json({ error: 'The AI draft did not pass our checks, so nothing was saved. Try describing the flow differently.', details: errors });
  }
  const { flowId, issues } = await aiFlowBuilder.saveDraft(req.db, req.clientId, draft);
  await aiFlowBuilder.recordCall(req.db, { ...aiActor(req, spent), outcome: 'ok', flowId });
  const keyword = draft.trigger_keyword ? String(draft.trigger_keyword).trim().toLowerCase() : null;
  res.status(201).json({
    flowId,
    name: draft.name,
    issues,
    notSupported: draft.not_supported || [],
    triggerKeyword: keyword,
    keywordInUse: Boolean(keyword && ctx.keywords.includes(keyword)),
    usage: { used: pre.usage.used + 1, cap: pre.usage.cap },
  });
}));

// Change with AI (agentic-flow-builder.md, step 4): the change is saved as a
// NEW draft "<name> (AI edit)"; the original flow (often active, with
// contacts mid-flow and rules pointing at it) is never touched. The response
// lists what changed, worked out by comparing the two graphs.
router.post('/:id/ai-change', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const { description } = flowGenerateSchema.parse(req.body);
  const flow = await automationFlowsRepo.findById(req.db, req.clientId, req.params.id);
  if (!flow) return res.status(404).json({ error: 'Not found' });
  if (flow.channel === 'instagram') return res.status(400).json({ error: 'Change with AI works on WhatsApp flows only. Edit this Instagram flow by hand.' });
  const nodes = await flowNodesRepo.listByFlowId(req.db, req.clientId, flow.id);
  // Sequence actions (mc-5) are action steps the builder doesn't know either.
  const stepName = (n) => (n.type === 'action' && /_sequence$/.test(n.config?.kind || '') ? n.config.kind : n.type);
  const unsupported = [...new Set(nodes.map(stepName).filter((t) => !aiFlowBuilder.NODE_TYPES.includes(t)))];
  if (unsupported.length) {
    return res.status(400).json({ error: `Change with AI can't edit flows with these steps yet: ${unsupported.join(', ')}. Edit this flow by hand.` });
  }
  const pre = await aiPreflight(req, res);
  if (!pre) return;
  const edges = await flowEdgesRepo.listByFlowId(req.db, req.clientId, flow.id);
  const { current, stored } = aiFlowBuilder.flowAsDraft(flow, nodes, edges);
  const ctx = await aiFlowBuilder.loadContext(req.db, req.clientId);
  const out = await runModel(req, res, { apiKey: pre.apiKey, ctx, ...aiFlowBuilder.buildChangeRequest(ctx, current, description) });
  if (!out) return;
  const { draft, spent } = out;
  let { errors } = out;
  const changes = errors.length ? [] : aiFlowBuilder.diffDrafts(current, draft);
  if (!errors.length && !changes.length) {
    errors = ['The AI made no changes to the flow.', ...(draft.not_supported || [])];
  }
  if (errors.length > 0) {
    await aiFlowBuilder.recordCall(req.db, { ...aiActor(req, spent), outcome: 'invalid' });
    return res.status(422).json({ error: 'The AI change did not pass our checks, so nothing was saved. Your flow is unchanged.', details: errors });
  }
  const name = `${flow.name.slice(0, 110)} (AI edit)`;
  const { flowId, issues } = await aiFlowBuilder.saveDraft(req.db, req.clientId, draft, { name, stored });
  await aiFlowBuilder.recordCall(req.db, { ...aiActor(req, spent), outcome: 'ok', flowId });
  const rules = await automationRulesRepo.list(req.db, req.clientId, { flowId: flow.id });
  res.status(201).json({
    flowId,
    name,
    originalFlowId: flow.id,
    changes,
    issues,
    notSupported: draft.not_supported || [],
    rulesUsingOriginal: rules.map((r) => ({ id: r.id, title: r.title, trigger: r.trigger })),
    usage: { used: pre.usage.used + 1, cap: pre.usage.cap },
  });
}));

// A step of the flow in the URL (and of this client), or null.
async function stepOfFlow(req, nodeId) {
  const node = await flowNodesRepo.findById(req.db, req.clientId, nodeId);
  return node && !node.removed_at && node.flow_id === req.params.id.toLowerCase() ? node : null;
}

// Full graph in one call - the editor needs the flow, every node, and
// every edge to render the step list; fetching them as three separate
// round trips from the client would just be slower for no benefit.
// `issues` (server/src/services/flowValidation.js) rides along on every
// fetch, not just at activation time, so the editor can show problems live
// while a flow is still being built, not just when someone tries to
// activate it.
router.get('/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const flow = await automationFlowsRepo.findById(req.db, req.clientId, req.params.id);
  if (!flow) return res.status(404).json({ error: 'Not found' });
  const nodes = await flowNodesRepo.listByFlowId(req.db, req.clientId, flow.id);
  const edges = await flowEdgesRepo.listByFlowId(req.db, req.clientId, flow.id);
  const issues = await validateFlow(req.db, req.clientId, nodes, edges, flow.channel);
  const rules = await instagramRulesByFlow(req, flow.id);
  res.json({ ...flow, nodes: nodes.map(maskNode), edges, issues, instagram_rules: rules[flow.id] || [] });
}));

// An Instagram automation with unpublished changes is edited in one place only: publishing
// them would silently undo an edit made here.
const liveEdit = asyncHandler(async (req, res, next) => {
  if (!uuid.safeParse(req.params.id).success || await automationFlowsRepo.allowLiveEdit(req.db, req.clientId, req.params.id)) return next();
  return res.status(409).json({
    error: 'This automation has changes that are not published yet. Open it in Instagram, Automations to publish them or throw them away first.',
    code: 'has_unpublished_changes',
  });
});
router.use(['/:id/nodes', '/:id/edges'], liveEdit);

router.patch('/:id', liveEdit, asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = automationFlowUpdateSchema.parse(req.body);
  if (data.entry_node_id && !(await stepOfFlow(req, data.entry_node_id))) return res.status(404).json({ error: 'Not found' });

  // Activation is the one transition that must not be allowed to save
  // something that's confirmed broken - draft edits and archiving are
  // unrestricted (a flow under construction is expected to be transiently
  // incomplete). Re-validates against the CURRENT nodes/edges rather than
  // trusting the client's last-fetched copy, since node/edge state could
  // have changed since this modal was opened.
  if (data.status === 'active') {
    const current = await automationFlowsRepo.findById(req.db, req.clientId, req.params.id);
    if (!current) return res.status(404).json({ error: 'Not found' });
    const nodes = await flowNodesRepo.listByFlowId(req.db, req.clientId, req.params.id);
    const edges = await flowEdgesRepo.listByFlowId(req.db, req.clientId, req.params.id);
    const issues = await validateFlow(req.db, req.clientId, nodes, edges, current.channel);
    if (issues.length > 0) {
      return res.status(400).json({
        error: 'This flow has unresolved issues and cannot be activated.',
        issues,
      });
    }
  }

  const flow = await automationFlowsRepo.update(req.db, req.clientId, req.params.id, data);
  if (!flow) return res.status(404).json({ error: 'Not found' });
  res.json(flow);
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const deleted = await automationFlowsRepo.remove(req.db, req.clientId, req.params.id);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

router.post('/:id/nodes', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const flow = await automationFlowsRepo.findById(req.db, req.clientId, req.params.id);
  if (!flow) return res.status(404).json({ error: 'Not found' });
  const data = flowNodeCreateSchema.parse(req.body);
  if (flow.channel === 'instagram' && NOT_ON_INSTAGRAM[data.type]) {
    return res.status(400).json({ error: `${NOT_ON_INSTAGRAM[data.type]} is a WhatsApp step and can't be added to an Instagram flow.` });
  }
  if (flow.channel !== 'instagram' && data.type === 'ask_whatsapp_number') {
    return res.status(400).json({ error: 'Ask for WhatsApp number is an Instagram step: on WhatsApp the number is already known.' });
  }
  if (data.type === 'http_request') data.config = { ...(data.config || {}), headers: sealHeaders(data.config?.headers) };
  const node = await flowNodesRepo.create(req.db, req.clientId, flow.id, data);
  // The first node created on a flow becomes its entry point automatically
  // - a flow with nodes but no entry_node_id can never run (flowEngine.js's
  // startFlow returns immediately if it's null), and there's no reason to
  // make the author take a second explicit step for the common case of
  // building a flow node-by-node from the start. Still editable afterward
  // via PATCH .../:id { entry_node_id }.
  if (!flow.entry_node_id) {
    await automationFlowsRepo.update(req.db, req.clientId, flow.id, { entry_node_id: node.id });
  }
  res.status(201).json(maskNode(node));
}));

router.patch('/:id/nodes/:nodeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.nodeId);
  const data = flowNodeUpdateSchema.parse(req.body);
  // Webhook header values: a header sent back without a value keeps its
  // stored (encrypted) one; the browser never receives them (maskNode).
  if (data.config) {
    const existing = await stepOfFlow(req, req.params.nodeId);
    if (existing?.type === 'http_request') data.config = { ...data.config, headers: sealHeaders(data.config.headers, existing.config?.headers) };
  }
  const node = await flowNodesRepo.update(req.db, req.clientId, req.params.id, req.params.nodeId, data);
  if (!node) return res.status(404).json({ error: 'Not found' });
  res.json(maskNode(node));
}));

router.delete('/:id/nodes/:nodeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.nodeId);
  // flow_edges rows referencing this node cascade-delete (migration 023:
  // both from_node_id and to_node_id are ON DELETE CASCADE) - no manual
  // edge cleanup needed here.
  const deleted = await flowNodesRepo.remove(req.db, req.clientId, req.params.id, req.params.nodeId);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

router.post('/:id/edges', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = flowEdgeCreateSchema.parse(req.body);

  const fromNode = await stepOfFlow(req, data.from_node_id);
  if (!fromNode) {
    return res.status(404).json({ error: 'from_node_id must belong to this flow' });
  }
  if (!(await stepOfFlow(req, data.to_node_id))) {
    return res.status(404).json({ error: 'to_node_id must belong to this flow' });
  }
  // Write-time half of flowEngine.js's edge-legality guarantee (see
  // isEdgeTypeLegalForNode's comment) - reject a keyword/button_id/default
  // edge off a node type that can never receive an inbound event to match
  // it against, and a timeout edge off anything but a waiting node, before
  // it's ever saved, rather than letting it sit dead in the graph.
  if (!isEdgeTypeLegalForNode(fromNode.type, data.condition_type)) {
    return res.status(400).json({
      error: `A "${data.condition_type}" edge cannot start from a "${fromNode.type}" node.`,
    });
  }
  // A condition (mc-2), a webhook (mc-3b) and an AI step (mc-7a; its outcome
  // paths are checked below) have exactly one branch per outcome.
  if (fromNode.type === 'condition' || fromNode.type === 'http_request' || (fromNode.type === 'ai_step' && data.condition_type !== 'path')) {
    const existing = await flowEdgesRepo.listForNode(req.db, req.clientId, fromNode.id);
    if (existing.some((e) => e.condition_type === data.condition_type)) {
      const name = { true: 'Yes', false: 'No', success: 'Succeeded', failure: 'Failed', always: 'Worked', default: 'No outcome fits' }[data.condition_type];
      return res.status(400).json({ error: `This step already has a "${name}" branch. Remove it first.` });
    }
  }
  // A randomizer path is one of its own paths, with one branch each (mc-3).
  if (data.condition_type === 'path') {
    const path = (fromNode.config?.paths || []).find((p) => p.id === data.condition_value);
    if (!path) return res.status(400).json({ error: fromNode.type === 'ai_step' ? 'That outcome is not one of this AI step\'s outcomes.' : 'That path is not one of this randomizer\'s paths.' });
    const existing = await flowEdgesRepo.listForNode(req.db, req.clientId, fromNode.id);
    if (existing.some((e) => e.condition_type === 'path' && e.condition_value === path.id)) {
      return res.status(400).json({ error: `Path "${path.label}" already has a branch. Remove it first.` });
    }
  }

  const edge = await flowEdgesRepo.create(req.db, req.clientId, req.params.id, data);
  res.status(201).json(edge);
}));

// Reordering only (priority) - see flowEdgesRepo.update's comment. The
// step editor's move-up/move-down controls call this twice per swap (once
// per edge).
router.patch('/:id/edges/:edgeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.edgeId);
  const data = flowEdgeUpdateSchema.parse(req.body);
  const edge = await flowEdgesRepo.update(req.db, req.clientId, req.params.id, req.params.edgeId, data);
  if (!edge) return res.status(404).json({ error: 'Not found' });
  res.json(edge);
}));

router.delete('/:id/edges/:edgeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.edgeId);
  const deleted = await flowEdgesRepo.remove(req.db, req.clientId, req.params.id, req.params.edgeId);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

module.exports = router;
