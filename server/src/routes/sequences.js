// MC-5 sequences (build-docs/features/mc-5-sequences.md): manage drip
// sequences, their steps, and who is enrolled. Owner/Admin/Manager only, like
// rules and flows. Sends happen in services/sequenceRunner.js.
const { Router } = require('express');
const sequencesRepo = require('../repositories/sequencesRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const { uuid, sequenceCreateSchema, sequenceUpdateSchema, sequenceStepsSchema, sequenceEnrolSchema } = require('../utils/validate');
const { requireRole } = require('../middleware/requireRole');
const { requiredParamNames } = require('../utils/templateParamMapping');
const { isTemplateSendable } = require('../services/messagingService');

const router = Router();
router.use(requireRole('Admin', 'Manager'));

async function loadSequence(req, res) {
  uuid.parse(req.params.id);
  const sequence = await sequencesRepo.findById(req.db, req.clientId, req.params.id);
  if (!sequence) res.status(404).json({ error: 'Sequence not found' });
  return sequence;
}

// Problems that would make a step fail for every contact: a missing or
// unapproved template, or a {{param}} with no value source.
async function stepProblems(req, steps) {
  const problems = [];
  for (const [i, step] of steps.entries()) {
    const at = `Step ${i + 1}`;
    const template = await messageTemplatesRepo.findByNameAndClient(req.db, req.clientId, step.template_name);
    if (!template) { problems.push(`${at}: template "${step.template_name}" not found.`); continue; }
    if (!isTemplateSendable(template)) problems.push(`${at}: template "${template.name}" is ${template.status}, not approved by Meta yet.`);
    const missing = requiredParamNames(template).filter((n) => !step.param_mappings?.[n]);
    if (missing.length) problems.push(`${at}: ${missing.map((n) => `{{${n}}}`).join(', ')} has no value.`);
  }
  return problems;
}

router.get('/', asyncHandler(async (req, res) => {
  res.json(await sequencesRepo.list(req.db, req.clientId));
}));

router.post('/', asyncHandler(async (req, res) => {
  const { name } = sequenceCreateSchema.parse(req.body);
  res.status(201).json(await sequencesRepo.create(req.db, req.clientId, name));
}));

router.get('/enrolments', asyncHandler(async (req, res) => {
  const contactId = req.query.contact_id ? uuid.parse(req.query.contact_id) : null;
  res.json(await sequencesRepo.listEnrolments(req.db, req.clientId, { contactId }));
}));

router.post('/enrolments/:enrolmentId/resume', asyncHandler(async (req, res) => {
  uuid.parse(req.params.enrolmentId);
  const row = await sequencesRepo.resume(req.db, req.clientId, req.params.enrolmentId);
  if (!row) return res.status(404).json({ error: 'No paused enrolment found' });
  res.json(row);
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  res.json({ ...sequence, steps: await sequencesRepo.listSteps(req.db, req.clientId, sequence.id) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  const data = sequenceUpdateSchema.parse(req.body);
  if (data.status === 'active') {
    const steps = await sequencesRepo.listSteps(req.db, req.clientId, sequence.id);
    if (!steps.length) return res.status(400).json({ error: 'Add at least one step before turning this sequence on.' });
    const problems = await stepProblems(req, steps);
    if (problems.length) return res.status(400).json({ error: 'Fix these steps before turning this sequence on.', details: problems });
  }
  res.json(await sequencesRepo.update(req.db, req.clientId, sequence.id, data));
}));

router.put('/:id/steps', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  if (sequence.status === 'archived') return res.status(400).json({ error: 'An archived sequence cannot be changed.' });
  const { steps } = sequenceStepsSchema.parse(req.body);
  const problems = await stepProblems(req, steps);
  if (problems.length) return res.status(400).json({ error: 'Some steps cannot be sent.', details: problems });
  res.json(await sequencesRepo.saveSteps(req.db, req.clientId, sequence.id, steps));
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  await sequencesRepo.remove(req.db, req.clientId, sequence.id);
  res.status(204).send();
}));

router.get('/:id/enrolments', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  res.json(await sequencesRepo.listEnrolments(req.db, req.clientId, { sequenceId: sequence.id }));
}));

router.post('/:id/enrol', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  if (sequence.status !== 'active') return res.status(400).json({ error: 'Turn the sequence on before adding contacts.' });
  const { contactIds } = sequenceEnrolSchema.parse(req.body);
  const enrolled = await sequencesRepo.enrol(req.db, req.clientId, sequence.id, contactIds, 'manual');
  res.json({ enrolled, alreadyIn: contactIds.length - enrolled });
}));

router.post('/:id/unenrol', asyncHandler(async (req, res) => {
  const sequence = await loadSequence(req, res);
  if (!sequence) return;
  const { contactIds } = sequenceEnrolSchema.parse(req.body);
  res.json({ removed: await sequencesRepo.unenrol(req.db, req.clientId, sequence.id, contactIds) });
}));

module.exports = router;
