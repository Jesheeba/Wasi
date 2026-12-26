// Admin > Leads: Wasi's own sales leads (build-docs/features/sales-leads.md).
// Mounted behind requireAdminAuth. Full-access and support admins; delete is
// full-access only.
const { Router } = require('express');
const { z } = require('zod');
const salesLeadsRepo = require('../repositories/salesLeadsRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireAdminRole } = require('../middleware/requireAdminAuth');
const { withIndiaCode, isValidPhone } = require('../utils/csvContacts');

// Stages a person may choose. The rest (didnt_book, signed_up, webinar, survey)
// say how a lead arrived and are only set by the system.
const TEAM_STAGES = ['new', 'contacted', 'not_attended', 'demo_done', 'nurturing', 'won', 'lost'];
const ADD_STAGES = TEAM_STAGES.filter((s) => !['won', 'lost'].includes(s));
const MANUAL_SOURCES = ['phone', 'whatsapp', 'instagram', 'facebook', 'referral', 'event', 'walk_in', 'other'];

const text = (max) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-31')
  .refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); }, 'That date does not exist');
const phone = z.string().trim().max(30).transform((v) => (v ? withIndiaCode(v) : null))
  .refine((v) => v === null || isValidPhone(v), 'Enter a full mobile number, 10 to 15 digits');
const email = z.string().trim().max(200).transform((v) => v || null)
  .refine((v) => v === null || z.string().email().safeParse(v).success, 'Enter a valid email address');

const fields = {
  name: z.string().trim().min(1, 'Enter a name').max(120),
  business_name: text(160),
  phone: phone.nullable().optional(),
  email: email.nullable().optional(),
  city: text(80),
  business_type: text(80),
  team_size: text(40),
  follow_up_on: z.union([day, z.literal('').transform(() => null)]).nullable().optional(),
  whatsapp_consent: z.boolean().optional(),
};
const createSchema = z.object({ ...fields, source: z.enum(MANUAL_SOURCES), stage: z.enum(ADD_STAGES), note: text(2000) }).strict();
const updateSchema = z.object({ ...fields, name: fields.name.optional() }).strict();
const stageSchema = z.object({ stage: z.enum(TEAM_STAGES), lost_reason: text(300) }).strict();
const noteSchema = z.object({ text: z.string().trim().min(1, 'Write a note first').max(2000) }).strict();

const router = Router();
router.use(requireAdminRole('super_admin', 'platform_admin', 'support'));
router.param('id', (req, res, next, id) => (z.string().uuid().safeParse(id).success ? next() : res.status(404).json({ error: 'Lead not found' })));

const notFound = (res) => res.status(404).json({ error: 'Lead not found' });
const audit = (req, action, id) => auditLogRepo.record({
  actor_type: 'admin', actor_id: req.adminId, action, target: id, actor_ip: req.ip,
});
const duplicate = (res, match) => res.status(409).json({ error: `Already a lead: ${match.name}.`, code: 'duplicate_lead', leadId: match.id });

// Runs a write; a number taken by a request at the same moment answers like findMatch would.
async function orDuplicate(res, contact, exceptId, write) {
  try {
    return await write();
  } catch (err) {
    if (err.code !== '23505') throw err;
    const match = await salesLeadsRepo.findMatch(contact, exceptId);
    if (!match) throw err;
    duplicate(res, match);
    return undefined;
  }
}

router.get('/', asyncHandler(async (req, res) => {
  // A sync problem must not hide the leads that are already there.
  await salesLeadsRepo.syncAccounts().catch((err) => console.error('salesLeads: account sync failed:', err.message));
  res.json(await salesLeadsRepo.list());
}));

router.post('/', asyncHandler(async (req, res) => {
  const { stage, note, whatsapp_consent: whatsappConsent, ...lead } = createSchema.parse(req.body);
  if (!lead.phone && !lead.email) return res.status(400).json({ error: 'Enter a mobile number or an email address.' });
  const match = await salesLeadsRepo.findMatch(lead);
  if (match) return duplicate(res, match);
  const id = await orDuplicate(res, lead, null, () => salesLeadsRepo.create(lead, { stage, note, whatsappConsent, adminId: req.adminId }));
  if (!id) return undefined;
  await audit(req, 'sales_lead_added', id);
  return res.status(201).json(await salesLeadsRepo.findById(id));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const lead = await salesLeadsRepo.findById(req.params.id);
  if (!lead) return notFound(res);
  return res.json({ ...lead, events: await salesLeadsRepo.listEvents(lead.id) });
}));

router.patch('/:id', asyncHandler(async (req, res) => {
  const { whatsapp_consent: whatsappConsent, ...changes } = updateSchema.parse(req.body);
  const { id } = req.params;
  const current = await salesLeadsRepo.findById(id);
  if (!current) return notFound(res);
  const next = { ...current, ...changes };
  if (!next.phone && !next.email) return res.status(400).json({ error: 'Keep a mobile number or an email address.' });
  const contact = { phone: changes.phone, email: changes.email };
  const match = await salesLeadsRepo.findMatch(contact, id);
  if (match) return duplicate(res, match);
  const ok = await orDuplicate(res, contact, id, () => salesLeadsRepo.update(id, changes, { whatsappConsent, adminId: req.adminId }));
  if (ok === undefined) return undefined;
  if (!ok) return notFound(res);
  await audit(req, 'sales_lead_edited', id);
  return res.json(await salesLeadsRepo.findById(id));
}));

router.post('/:id/stage', asyncHandler(async (req, res) => {
  const { stage, lost_reason: lostReason } = stageSchema.parse(req.body);
  const result = await salesLeadsRepo.moveTo(req.params.id, stage, { adminId: req.adminId, lostReason });
  if (!result) return notFound(res);
  if (result.moved) await audit(req, `sales_lead_moved_${stage}`, req.params.id);
  return res.json(await salesLeadsRepo.findById(req.params.id));
}));

router.post('/:id/notes', asyncHandler(async (req, res) => {
  const { text: note } = noteSchema.parse(req.body);
  if (!await salesLeadsRepo.addNote(req.params.id, note, req.adminId)) return notFound(res);
  return res.status(201).json(await salesLeadsRepo.listEvents(req.params.id));
}));

router.delete('/:id', requireAdminRole('super_admin', 'platform_admin'), asyncHandler(async (req, res) => {
  const lead = await salesLeadsRepo.findById(req.params.id);
  if (!lead) return notFound(res);
  // The account would bring the card straight back.
  if (lead.client_id) return res.status(409).json({ error: 'This lead has a Wasi account, so its card would come back. Move it to Lost instead.' });
  await salesLeadsRepo.remove(lead.id);
  await audit(req, 'sales_lead_deleted', lead.id);
  return res.json({ ok: true });
}));

module.exports = router;
