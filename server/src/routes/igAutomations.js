// Instagram > Automations: flows and rules in one list, and one document per automation that is
// saved as a draft and put live in one go (services/igAutomationDrafts.js). Mounted by
// routes/instagram.js, behind its "Instagram is switched on" check.
const express = require('express');
const { z } = require('zod');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const auditLogRepo = require('../repositories/auditLogRepo');
const drafts = require('../services/igAutomationDrafts');
const igPastComments = require('../services/igPastComments');
const igLive = require('../services/igLive');
const igOutcome = require('../services/igOutcome');
const { toCsv } = require('../utils/csvExport');

const router = express.Router();
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');
const versionSchema = z.object({ version: z.number().int().min(0) });
const commentIds = z.array(z.string().uuid()).max(igPastComments.MAX_PEOPLE);
const publishSchema = versionSchema.extend({ sendToPast: z.object({ commentIds: commentIds.min(1) }).nullish(), ruleVersion: z.string().max(40).nullish() });
const pastSchema = versionSchema.extend({ commentIds: commentIds.min(1) });
const pauseSchema = z.object({ stopInside: z.boolean().default(false) });

// A refusal is an answer, not a failure: the tenant transaction commits on a 4xx, so what was
// written before the refusal is undone here.
const handle = (fn) => asyncHandler(async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!(err instanceof drafts.Refusal)) throw err;
    await req.db.query('rollback');
    res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
  }
});
const send = async (req, res, id, more = {}) => res.json({ ...(await drafts.view(req.db, req.clientId, id)), ...more });
const idsOf = ({ id, saveId } = {}) => ({ id, saveId });
const isAgent = (req) => req.actorType === 'team_member' && !['Admin', 'Manager'].includes(req.actorRole);
const audit = (req, action, detail) => auditLogRepo.record({ actor_type: 'client', actor_id: req.clientId, action, target: `${req.clientId}: ${detail}`, actor_ip: req.ip });

// Asks storage whether the files are really there, without holding a database connection.
// It changes req.db: await it on its own line, before req.db is read for what comes next.
async function lostFiles(req, version) {
  const files = await drafts.filesToCheck(req.db, req.clientId, req.params.id, version);
  if (!files.size) return new Set();
  await req.commitAndRelease();
  try { return await drafts.lostFiles(files); } finally { await req.reacquireDb(); }
}

router.get('/', anyRole, handle(async (req, res) => {
  res.json(await drafts.list(req.db, req.clientId));
}));

router.get('/matching', anyRole, handle(async (req, res) => {
  res.json(await drafts.matching(req.db, req.clientId, { agent: isAgent(req) }));
}));

// The ads people came from, and what a link still needs.
router.get('/sources', anyRole, handle(async (req, res) => {
  res.json(await drafts.sources(req.db, req.clientId));
}));

// What happened with the newest comments and messages (services/igOutcome.js).
const activitySchema = z.object({
  show: z.enum(['all', 'missed', 'answered']).default('all'), automation: z.string().uuid().optional(),
  before: z.string().datetime().optional(), beforeId: z.string().uuid().optional(),
}).refine((q) => !q.before === !q.beforeId, 'before and beforeId go together');
router.get('/activity', anyRole, handle(async (req, res) => {
  const { show, automation, before, beforeId } = activitySchema.parse(req.query);
  res.json(await igOutcome.recent(req.db, req.clientId, { show, automation, before: before ? { at: before, id: beforeId } : null }));
}));

// How many people each automation or rule reached, for the list; and everything about one.
router.get('/results', anyRole, handle(async (req, res) => {
  const { rows } = await req.db.query("select id from automation_flows where client_id = $1 and channel = 'instagram' union select id from ig_rules where client_id = $1 and action <> 'start_flow'", [req.clientId]);
  const all = await igOutcome.results(req.db, req.clientId, rows.map((r) => r.id));
  res.json({ reached: Object.fromEntries([...all].map(([id, r]) => [id, r.reached])) });
}));
// Everybody who gave an email, with the automation that asked (instagram-ask-email.md). Excel runs
// a cell that starts like a formula, so those get a ' in front.
const plainCell = (v) => (/^[=+\-@\t\r]/.test(v || '') ? `'${v}` : v);
router.get('/emails', managers, handle(async (req, res) => {
  const { rows } = await req.db.query(
    `select c.email, c.handle, c.email_at, a.name from ig_conversations c
       left join lateral (select f.name from flow_events v join automation_flows f on f.id = v.flow_id where v.client_id = c.client_id and v.ig_conversation_id = c.id
         and v.event_type = 'reply_captured' and v.detail->'email'->>'address' = c.email order by v.created_at desc limit 1) a on true
     where c.client_id = $1 and c.email is not null order by c.email_at desc limit 50000`, [req.clientId]);
  await audit(req, 'instagram_emails_downloaded', `${rows.length} emails${req.actorType === 'team_member' ? `, by team member ${req.actorId}` : ''}`);
  const columns = [{ key: 'email', header: 'Email' }, { key: 'handle', header: 'Instagram name' }, { key: 'at', header: 'Date' }, { key: 'name', header: 'Automation' }];
  const data = rows.map((r) => ({ email: plainCell(r.email), handle: plainCell(r.handle), name: plainCell(r.name), at: new Date(r.email_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) }));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="instagram-emails.csv"', 'Cache-Control': 'no-store' });
  res.send(`\ufeff${toCsv(columns, data)}`);
}));
router.get('/:id/results', anyRole, handle(async (req, res) => {
  const { id } = req.params;
  const known = z.string().uuid().safeParse(id).success
    && (await req.db.query("select 1 from automation_flows where client_id = $1 and id = $2 and channel = 'instagram' union all select 1 from ig_rules where client_id = $1 and id = $2", [req.clientId, id])).rowCount;
  if (!known) return res.status(404).json({ error: 'Automation not found.' });
  res.json((await igOutcome.results(req.db, req.clientId, [id])).get(id));
}));

router.get('/:id', anyRole, handle(async (req, res) => {
  res.json(await drafts.view(req.db, req.clientId, req.params.id, { agent: isAgent(req) }));
}));

// The latest live video: how many got an answer, who missed it and why.
router.get('/:id/live', anyRole, handle(async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: 'Automation not found.' });
  res.json({ live: await igLive.summary(req.db, req.clientId, req.params.id) });
}));

// A plain rule opened here, and the draft that takes its place when it goes live.
router.get('/rule/:ruleId', anyRole, handle(async (req, res) => {
  res.json(await drafts.viewRule(req.db, req.clientId, req.params.ruleId, { agent: isAgent(req) }));
}));

router.post('/rule/:ruleId/convert', managers, handle(async (req, res) => {
  const id = await drafts.convertRule(req.db, req.clientId, req.params.ruleId, req.body?.doc, idsOf(req.body));
  res.status(201);
  await send(req, res, id);
}));

router.post('/', managers, handle(async (req, res) => {
  const id = await drafts.create(req.db, req.clientId, req.body?.doc, idsOf(req.body));
  res.status(201);
  await send(req, res, id);
}));

router.put('/:id', managers, handle(async (req, res) => {
  const { version } = versionSchema.parse(req.body);
  await drafts.save(req.db, req.clientId, req.params.id, version, req.body.doc, idsOf(req.body));
  await send(req, res, req.params.id);
}));

router.post('/:id/publish', managers, handle(async (req, res) => {
  const { version, sendToPast, ruleVersion } = publishSchema.parse(req.body);
  const lost = await lostFiles(req, version);
  const past = await drafts.publish(req.db, req.clientId, req.params.id, version, lost, {
    ruleSeen: ruleVersion, sendToPast: sendToPast && { ...sendToPast, by: req.actorId || null },
  });
  await audit(req, 'instagram_automation_published', req.params.id);
  if (past?.runId) await auditPast(req, past);
  await send(req, res, req.params.id, past ? { past } : {});
}));

// People who already commented. The list talks to Instagram, so its connection is freed first.
const auditPast = (req, past) => audit(req, 'ig_past_run_started', `Instagram automation ${req.params.id} to ${past.queued} past comment(s), run ${past.runId}`);
router.get('/:id/past-comments', managers, handle(async (req, res) => {
  const { rule, preview, version } = await drafts.pastList(req.db, req.clientId, req.params.id);
  await req.commitAndRelease();
  res.json({ ...(await igPastComments.overview(req.clientId, rule, { refresh: req.query.refresh === '1', preview })), version });
}));

router.post('/:id/past-comments', managers, handle(async (req, res) => {
  const { version, commentIds: ids } = pastSchema.parse(req.body);
  const past = await drafts.sendToPast(req.db, req.clientId, req.params.id, version, { commentIds: ids, by: req.actorId || null });
  if (past.runId) await auditPast(req, past);
  await send(req, res, req.params.id, { past });
}));

router.post('/:id/pause', managers, handle(async (req, res) => {
  const { stopInside } = pauseSchema.parse(req.body || {});
  const stopped = await drafts.pause(req.db, req.clientId, req.params.id, stopInside);
  await audit(req, 'instagram_automation_paused', `${req.params.id}${stopInside ? `, ${stopped} people taken out` : ''}`);
  await send(req, res, req.params.id, { stopped });
}));

router.post('/:id/resume', managers, handle(async (req, res) => {
  const lost = await lostFiles(req);
  await drafts.resume(req.db, req.clientId, req.params.id, lost);
  await audit(req, 'instagram_automation_resumed', req.params.id);
  await send(req, res, req.params.id);
}));

router.post('/:id/discard-draft', managers, handle(async (req, res) => {
  const { version } = versionSchema.parse(req.body);
  await drafts.discard(req.db, req.clientId, req.params.id, version);
  await send(req, res, req.params.id);
}));

router.post('/:id/duplicate', managers, handle(async (req, res) => {
  const id = await drafts.duplicate(req.db, req.clientId, req.params.id);
  res.status(201);
  await send(req, res, id);
}));

router.delete('/:id', managers, handle(async (req, res) => {
  const usedBy = await drafts.remove(req.db, req.clientId, req.params.id);
  await audit(req, 'instagram_automation_deleted', req.params.id);
  res.json({ deleted: true, usedBy });
}));

module.exports = router;
