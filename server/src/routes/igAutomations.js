// Instagram > Automations: flows and rules in one list, and one document per automation that is
// saved as a draft and put live in one go (services/igAutomationDrafts.js). Mounted by
// routes/instagram.js, behind its "Instagram is switched on" check.
const express = require('express');
const { z } = require('zod');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const auditLogRepo = require('../repositories/auditLogRepo');
const drafts = require('../services/igAutomationDrafts');

const router = express.Router();
const anyRole = requireRole('Admin', 'Manager', 'Agent');
const managers = requireRole('Admin', 'Manager');
const versionSchema = z.object({ version: z.number().int().min(0) });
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
const audit = (req, action, detail) => auditLogRepo.record({ actor_type: 'client', actor_id: req.clientId, action, target: `${req.clientId}: ${detail}`, actor_ip: req.ip });

// Asks storage whether the files are really there, without holding a database connection.
async function lostFiles(req, version) {
  const files = await drafts.filesToCheck(req.db, req.clientId, req.params.id, version);
  if (!files.size) return new Set();
  await req.commitAndRelease();
  try { return await drafts.lostFiles(files); } finally { await req.reacquireDb(); }
}

router.get('/', anyRole, handle(async (req, res) => {
  res.json(await drafts.list(req.db, req.clientId));
}));

router.get('/:id', anyRole, handle(async (req, res) => {
  const agent = req.actorType === 'team_member' && !['Admin', 'Manager'].includes(req.actorRole);
  res.json(await drafts.view(req.db, req.clientId, req.params.id, { agent }));
}));

router.post('/', managers, handle(async (req, res) => {
  const id = await drafts.create(req.db, req.clientId, req.body?.doc);
  res.status(201);
  await send(req, res, id);
}));

router.put('/:id', managers, handle(async (req, res) => {
  const { version } = versionSchema.parse(req.body);
  await drafts.save(req.db, req.clientId, req.params.id, version, req.body.doc);
  await send(req, res, req.params.id);
}));

router.post('/:id/publish', managers, handle(async (req, res) => {
  const { version } = versionSchema.parse(req.body);
  await drafts.publish(req.db, req.clientId, req.params.id, version, await lostFiles(req, version));
  await audit(req, 'instagram_automation_published', req.params.id);
  await send(req, res, req.params.id);
}));

router.post('/:id/pause', managers, handle(async (req, res) => {
  const { stopInside } = pauseSchema.parse(req.body || {});
  const stopped = await drafts.pause(req.db, req.clientId, req.params.id, stopInside);
  await audit(req, 'instagram_automation_paused', `${req.params.id}${stopInside ? `, ${stopped} people taken out` : ''}`);
  await send(req, res, req.params.id, { stopped });
}));

router.post('/:id/resume', managers, handle(async (req, res) => {
  await drafts.resume(req.db, req.clientId, req.params.id, await lostFiles(req));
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
