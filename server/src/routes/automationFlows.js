// Flow CRUD - the step-list editor's backend (build plan Stage 6). Mounted
// under requireClientAuth/withTenantContext, same as automation-rules and
// every other client-scoped resource - req.db is the RLS-restricted
// connection, so every query here is already tenant-isolated at the
// Postgres level, not just by these WHERE clauses.
const { Router } = require('express');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const {
  uuid, automationFlowCreateSchema, automationFlowUpdateSchema,
  flowNodeCreateSchema, flowNodeUpdateSchema, flowEdgeCreateSchema, flowEdgeUpdateSchema, flowGenerateSchema,
} = require('../utils/validate');
const aiFlowBuilder = require('../services/aiFlowBuilder');
const model = require('../services/aiAgent/model');
const { isEdgeTypeLegalForNode } = require('../services/flowEngine');
const { validateFlow } = require('../services/flowValidation');
const { requireRole } = require('../middleware/requireRole');

const router = Router();

router.use(requireRole('Admin', 'Manager'));

router.get('/', asyncHandler(async (req, res) => {
  res.json(await automationFlowsRepo.list(req.db, req.clientId));
}));

router.post('/', asyncHandler(async (req, res) => {
  const data = automationFlowCreateSchema.parse(req.body);
  const flow = await automationFlowsRepo.create(req.db, req.clientId, data);
  res.status(201).json(flow);
}));

// Whether the "Describe a flow" button shows, and this month's count.
router.get('/ai-builder', asyncHandler(async (req, res) => {
  if (!aiFlowBuilder.featureEnabled(req.clientId)) return res.json({ enabled: false });
  res.json({ enabled: true, ...(await aiFlowBuilder.monthlyUsage(req.db, req.clientId)) });
}));

// AI flow builder (build-docs/features/agentic-flow-builder.md): a plain
// description in, a DRAFT flow out. Up to two model calls (the second only to
// repair what checkDraft found); the tenant connection is released while the
// model works, then the draft and the usage row are written in one
// transaction. Never activates, sends or creates a keyword rule.
router.post('/generate', asyncHandler(async (req, res) => {
  const { description } = flowGenerateSchema.parse(req.body);
  if (!aiFlowBuilder.featureEnabled(req.clientId)) {
    return res.status(403).json({ error: 'The AI flow builder is not switched on for this account yet.', code: 'feature_not_enabled' });
  }
  const usage = await aiFlowBuilder.monthlyUsage(req.db, req.clientId);
  if (usage.used >= usage.cap) {
    return res.status(429).json({ error: `You have used all ${usage.cap} AI flow drafts for this month.`, code: 'monthly_cap_reached', ...usage });
  }
  const apiKey = await aiFlowBuilder.resolveApiKey(req.db, req.clientId);
  if (!apiKey) {
    return res.status(503).json({ error: 'No AI key is set up. Add one in Settings > AI Assistant.', code: 'no_ai_key' });
  }
  const ctx = await aiFlowBuilder.loadContext(req.db, req.clientId);
  const { system, messages } = aiFlowBuilder.buildRequest(ctx, description);

  await req.commitAndRelease();
  const spent = { tokensIn: 0, tokensOut: 0, costPaise: 0 };
  let draft = null;
  let errors = [];
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const out = await model.callStructured({ apiKey, model: aiFlowBuilder.MODEL, system, messages, schema: aiFlowBuilder.SCHEMA });
      spent.tokensIn += out.tokensIn; spent.tokensOut += out.tokensOut; spent.costPaise += out.costPaise;
      if (!out.json) {
        errors = [out.stopReason === 'refusal' ? 'The AI declined to build this flow.' : 'The AI did not return a complete flow.'];
        break;
      }
      draft = out.json;
      errors = aiFlowBuilder.checkDraft(draft, ctx);
      if (errors.length === 0) break;
      messages.push({ role: 'assistant', content: out.text });
      messages.push({ role: 'user', content: `The flow has these problems:\n- ${errors.join('\n- ')}\nReturn the whole corrected flow.` });
    }
  } catch (err) {
    console.error('aiFlowBuilder: model call failed:', model.describeError(err));
    await req.reacquireDb();
    return res.status(503).json({ error: 'The AI service did not answer. Try again in a minute.', code: model.describeError(err) });
  }
  await req.reacquireDb();

  const actor = { clientId: req.clientId, actorType: req.actorType, actorId: req.actorType === 'team_member' ? req.actorId : null, ...spent };
  if (errors.length > 0) {
    await aiFlowBuilder.recordCall(req.db, { ...actor, outcome: 'invalid' });
    return res.status(422).json({ error: 'The AI draft did not pass our checks, so nothing was saved. Try describing the flow differently.', details: errors });
  }
  const { flowId, issues } = await aiFlowBuilder.saveDraft(req.db, req.clientId, draft);
  await aiFlowBuilder.recordCall(req.db, { ...actor, outcome: 'ok', flowId });
  const keyword = draft.trigger_keyword ? String(draft.trigger_keyword).trim().toLowerCase() : null;
  res.status(201).json({
    flowId,
    name: draft.name,
    issues,
    notSupported: draft.not_supported || [],
    triggerKeyword: keyword,
    keywordInUse: Boolean(keyword && ctx.keywords.includes(keyword)),
    usage: { used: usage.used + 1, cap: usage.cap },
  });
}));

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
  const issues = await validateFlow(req.db, req.clientId, nodes, edges);
  res.json({ ...flow, nodes, edges, issues });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = automationFlowUpdateSchema.parse(req.body);

  // Activation is the one transition that must not be allowed to save
  // something that's confirmed broken - draft edits and archiving are
  // unrestricted (a flow under construction is expected to be transiently
  // incomplete). Re-validates against the CURRENT nodes/edges rather than
  // trusting the client's last-fetched copy, since node/edge state could
  // have changed since this modal was opened.
  if (data.status === 'active') {
    const nodes = await flowNodesRepo.listByFlowId(req.db, req.clientId, req.params.id);
    const edges = await flowEdgesRepo.listByFlowId(req.db, req.clientId, req.params.id);
    const issues = await validateFlow(req.db, req.clientId, nodes, edges);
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
  res.status(201).json(node);
}));

router.patch('/:id/nodes/:nodeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.nodeId);
  const data = flowNodeUpdateSchema.parse(req.body);
  const node = await flowNodesRepo.update(req.db, req.clientId, req.params.nodeId, data);
  if (!node) return res.status(404).json({ error: 'Not found' });
  res.json(node);
}));

router.delete('/:id/nodes/:nodeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.nodeId);
  // flow_edges rows referencing this node cascade-delete (migration 023:
  // both from_node_id and to_node_id are ON DELETE CASCADE) - no manual
  // edge cleanup needed here.
  const deleted = await flowNodesRepo.remove(req.db, req.clientId, req.params.nodeId);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

router.post('/:id/edges', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const data = flowEdgeCreateSchema.parse(req.body);

  const fromNode = await flowNodesRepo.findById(req.db, req.clientId, data.from_node_id);
  if (!fromNode || fromNode.flow_id !== req.params.id) {
    return res.status(400).json({ error: 'from_node_id must belong to this flow' });
  }
  const toNode = await flowNodesRepo.findById(req.db, req.clientId, data.to_node_id);
  if (!toNode || toNode.flow_id !== req.params.id) {
    return res.status(400).json({ error: 'to_node_id must belong to this flow' });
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
  const edge = await flowEdgesRepo.update(req.db, req.clientId, req.params.edgeId, data);
  if (!edge) return res.status(404).json({ error: 'Not found' });
  res.json(edge);
}));

router.delete('/:id/edges/:edgeId', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  uuid.parse(req.params.edgeId);
  const deleted = await flowEdgesRepo.remove(req.db, req.clientId, req.params.edgeId);
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  res.status(204).send();
}));

module.exports = router;
