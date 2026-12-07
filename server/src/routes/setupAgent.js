// Setup assistant routes (build-docs/features/agentic-onboarding.md).
// Owner/Admin/Manager only, like the screens whose changes it suggests. Only
// for clients in AI_BUILDER_CLIENT_IDS (shared with the AI flow builder).
const { Router } = require('express');
const { asyncHandler } = require('../utils/asyncHandler');
const { uuid, setupAgentMessageSchema } = require('../utils/validate');
const { requireRole } = require('../middleware/requireRole');
const aiFlowBuilder = require('../services/aiFlowBuilder');
const setupAgent = require('../services/setupAgent');
const businessProfile = require('../services/businessProfileService');

const router = Router();
router.use(requireRole('Admin', 'Manager'));

const actorOf = (req) => ({ actorType: req.actorType, actorId: req.actorType === 'team_member' ? req.actorId : null });

router.get('/', asyncHandler(async (req, res) => {
  if (!aiFlowBuilder.featureEnabled(req.clientId)) return res.json({ enabled: false });
  const { rows: [last] } = await req.db.query(
    'select id from setup_agent_sessions where client_id = $1 order by updated_at desc limit 1', [req.clientId]
  );
  res.json({
    enabled: true,
    lastSessionId: last ? last.id : null,
    // Only the owner may change the WhatsApp business profile (same as Settings > WhatsApp).
    canApplyBusinessProfile: req.actorType === 'owner',
    ...(await aiFlowBuilder.monthlyUsage(req.db, req.clientId, 'setup')),
  });
}));

// Every other route needs the feature switched on for this account.
router.use((req, res, next) => {
  if (aiFlowBuilder.featureEnabled(req.clientId)) return next();
  res.status(403).json({ error: 'The setup assistant is not switched on for this account yet.', code: 'feature_not_enabled' });
});

router.post('/sessions', asyncHandler(async (req, res) => {
  const { actorType, actorId } = actorOf(req);
  const { rows: [s] } = await req.db.query(
    'insert into setup_agent_sessions (client_id, actor_type, actor_id) values ($1, $2, $3) returning id, created_at',
    [req.clientId, actorType, actorId]
  );
  res.status(201).json(s);
}));

router.get('/sessions/:id', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const { rows: [s] } = await req.db.query(
    'select id, messages, created_at, updated_at from setup_agent_sessions where id = $1 and client_id = $2', [req.params.id, req.clientId]
  );
  if (!s) return res.status(404).json({ error: 'Not found' });
  res.json({
    id: s.id,
    transcript: setupAgent.transcript(s.messages),
    proposals: await setupAgent.listProposals(req.db, req.clientId, s.id),
  });
}));

// One user message: claims the chat (short lease), runs the tool loop with the
// connection released during each model call, saves the history and the
// usage row, then answers. A model error still saves what was done so far.
router.post('/sessions/:id/messages', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const { message } = setupAgentMessageSchema.parse(req.body);
  const usage = await aiFlowBuilder.monthlyUsage(req.db, req.clientId, 'setup');
  if (usage.used >= usage.cap) {
    return res.status(429).json({ error: `You have used all ${usage.cap} setup assistant messages for this month.`, code: 'monthly_cap_reached', ...usage });
  }
  const apiKey = await aiFlowBuilder.resolveApiKey(req.db, req.clientId);
  if (!apiKey) return res.status(503).json({ error: 'No AI key is set up. Add one in Settings > AI Assistant.', code: 'no_ai_key' });

  const { rows: [s] } = await req.db.query(
    `update setup_agent_sessions set busy_until = now() + interval '3 minutes'
     where id = $1 and client_id = $2 and (busy_until is null or busy_until < now())
     returning messages`,
    [req.params.id, req.clientId]
  );
  if (!s) {
    const { rowCount } = await req.db.query('select 1 from setup_agent_sessions where id = $1 and client_id = $2', [req.params.id, req.clientId]);
    return rowCount ? res.status(409).json({ error: 'The assistant is still answering your last message.', code: 'busy' })
      : res.status(404).json({ error: 'Not found' });
  }
  if (s.messages.length >= setupAgent.MAX_HISTORY) {
    await req.db.query('update setup_agent_sessions set busy_until = null where id = $1 and client_id = $2', [req.params.id, req.clientId]);
    return res.status(409).json({ error: 'This chat is long. Start a new chat to continue.', code: 'session_full' });
  }

  const conn = { db: () => req.db, release: () => req.commitAndRelease(), reacquire: () => req.reacquireDb() };
  const turn = await setupAgent.runTurn(conn, { apiKey, clientId: req.clientId, sessionId: req.params.id, history: s.messages, text: message });

  await req.db.query(
    'update setup_agent_sessions set messages = $3, busy_until = null, updated_at = now() where id = $1 and client_id = $2',
    [req.params.id, req.clientId, JSON.stringify(turn.messages)]
  );
  if (turn.spent.calls > 0) {
    await aiFlowBuilder.recordCall(req.db, { clientId: req.clientId, ...actorOf(req), outcome: 'ok', feature: 'setup', ...turn.spent });
  }
  const proposals = await setupAgent.listProposals(req.db, req.clientId, req.params.id);
  const used = { used: usage.used + (turn.spent.calls > 0 ? 1 : 0), cap: usage.cap };
  if (turn.error) {
    console.error('setupAgent: model call failed:', turn.error);
    await req.commitAndRelease(); // keep what was saved; a 5xx response would roll it back
    return res.status(503).json({ error: "The AI service didn't answer. Try again in a minute.", code: turn.error, reply: turn.reply, proposals, usage: used });
  }
  res.json({ reply: turn.reply, proposals, usage: used });
}));

// The live profile, for the "now" side of a business profile card.
router.get('/business-profile', asyncHandler(async (req, res) => {
  try {
    res.json(await setupAgent.getBusinessProfile(req.clientId));
  } catch (err) {
    if (!(err instanceof businessProfile.BusinessProfileError)) throw err;
    res.status(err.status).json({ error: err.message });
  }
}));

router.post('/proposals/:id/apply', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const out = await setupAgent.apply(req.db, { clientId: req.clientId, proposalId: req.params.id, input: req.body && req.body.input, ...actorOf(req) });
  if (out.status === 404) return res.status(404).json({ error: 'Not found' });
  if (out.status !== 200) return res.status(out.status).json({ error: out.error, proposal: out.proposal });
  res.json(out.proposal);
}));

router.post('/proposals/:id/dismiss', asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const p = await setupAgent.dismiss(req.db, req.clientId, req.params.id);
  if (!p) return res.status(409).json({ error: 'Only an open suggestion can be skipped.' });
  res.json(p);
}));

module.exports = router;
