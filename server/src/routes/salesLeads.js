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
const messagesRepo = require('../repositories/salesLeadMessagesRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const sender = require('../services/salesLeadSender');
const clientNotifier = require('../services/clientNotifier');
const { report } = require('../services/salesLeadReport');
const { SEQUENCES, TEMPLATES } = require('../services/salesLeadTexts');
const { mapMetaCategory, mapMetaStatus } = require('../services/templateSyncService');
const metaClient = require('../utils/metaClient');
const { decrypt } = require('../utils/encryption');
const { pool } = require('../db/pool');
const salesCalls = require('../services/salesCalls');
const wasiGoogle = require('../services/wasiGoogle');
const { baseUrl } = require('../utils/googleAuth');
const { signState, readStateData } = require('./ads');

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
const stageSchema = z.object({
  stage: z.enum(TEAM_STAGES), lost_reason: text(300),
  // Only what the person chose to send with this move.
  send: z.object({
    whatsapp: z.boolean().optional(),
    email: z.object({ subject: z.string().trim().min(1, 'The email needs a subject').max(200), body: z.string().trim().min(1, 'The email is empty').max(5000) }).optional(),
  }).strict().optional(),
}).strict();
const callSchema = z.object({ at: z.string().datetime(), book_anyway: z.boolean().optional(), confirm: z.boolean().optional() }).strict();
const CALL_DAYS = 90;
const line = (max, message) => z.string().trim().min(1, message).max(max);
const settingsSchema = z.object({
  sequences: z.object(Object.fromEntries(Object.keys(SEQUENCES).map((k) => [k, z.boolean()]))).strict(),
  webinar: z.object({ open: z.boolean(), title: z.string().trim().max(120), when: z.string().trim().max(80), link: z.string().trim().max(500) }).strict()
    .refine((w) => !w.open || (w.title && w.when && /^https:\/\/\S+$/.test(w.link)), 'Webinar: enter the title, the date and time, and a joining link that starts with https://'),
  survey: z.object({
    open: z.boolean(), title: z.string().trim().max(120),
    questions: z.array(z.object({ text: line(200, 'Survey: a question is empty'), options: z.array(line(100, 'Survey: a choice is empty')).max(10) }).strict()).max(10, 'Survey: 10 questions at most'),
  }).strict().refine((s) => !s.open || (s.title && s.questions.length), 'Survey: enter a title and at least one question'),
}).strict();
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

/* Settings, report and message approval. Before '/:id', which would catch them. */

const FULL = ['super_admin', 'platform_admin'];

async function settingsView() {
  const settings = await messagesRepo.getSettings();
  const templates = await Promise.all(TEMPLATES.map(async (t) => {
    const found = await sender.findTemplate(t.name);
    const row = found.waba && await messageTemplatesRepo.findByNameAndClient(pool, found.waba.client_id, t.name);
    return { name: t.name, text: t.body || 'The WhatsApp code for the demo form. Meta writes the text.', status: row ? row.status : 'not_submitted' };
  }));
  return {
    sequences: Object.fromEntries(Object.entries(SEQUENCES).map(([id, s]) => [id, {
      on_since: settings.sequences[id] || null,
      steps: s.steps.map(({ key, afterHours, channel, subject, text: body }) => ({ key, afterHours, channel, subject, text: body })),
    }])),
    webinar: { open: false, title: '', when: '', link: '', ...settings.webinar },
    survey: { open: false, title: '', questions: [], ...settings.survey },
    email_ready: await sender.emailReady(),
    google: await wasiGoogle.status(),
    templates,
  };
}

router.get('/settings', asyncHandler(async (req, res) => res.json(await settingsView())));

router.put('/settings', requireAdminRole(...FULL), asyncHandler(async (req, res) => {
  const { sequences: wanted, webinar, survey } = settingsSchema.parse(req.body);
  const { sequences: before } = await messagesRepo.getSettings();
  const turnedOn = Object.keys(wanted).filter((id) => wanted[id] && !before[id]);
  // Every follow-up has emails in it; each one would be used up without going out.
  if (turnedOn.length && !await sender.emailReady()) {
    return res.status(409).json({ error: 'Email is not set up yet, so follow-ups cannot be switched on. Connect Google first. Nothing was saved.' });
  }
  const now = new Date().toISOString();
  const sequences = Object.fromEntries(Object.keys(wanted).filter((id) => wanted[id]).map((id) => [id, before[id] || now]));
  await messagesRepo.saveSettings({ sequences, webinar, survey });
  await audit(req, 'sales_leads_settings_saved', `follow-ups on: ${Object.keys(sequences).join(', ') || 'none'}`);
  return res.json(await settingsView());
}));

// Sends every text Meta has not seen yet for approval, from Wasi's own account.
router.post('/templates', requireAdminRole(...FULL), asyncHandler(async (req, res) => {
  const waba = await clientNotifier.resolveSenderWaba().catch((err) => { res.status(409).json({ error: err.message }); return null; });
  if (!waba) return undefined;
  const token = decrypt(waba.access_token_encrypted);
  const failed = [];
  for (const t of TEMPLATES) {
    if (await messageTemplatesRepo.findByNameAndClient(pool, waba.client_id, t.name)) continue;
    try {
      const meta = await metaClient.createMessageTemplate(waba.waba_id, token, t);
      const row = await messageTemplatesRepo.create(pool, { client_id: waba.client_id, ...t, status: mapMetaStatus(meta?.status), meta_template_id: meta?.id || null });
      const category = meta?.category && mapMetaCategory(meta.category);
      if (category && category !== row.category) await messageTemplatesRepo.applyMetaCategory(pool, row.id, category);
    } catch (err) {
      failed.push(`${t.name}: ${err.metaError?.error_user_msg || err.message}`);
    }
  }
  await audit(req, 'sales_leads_templates_submitted', `${failed.length} refused`);
  return res.json({ ...await settingsView(), failed });
}));

/* Wasi's own Google account: calendar and mail. Google sends the browser to
   callbackRouter (public), which only hands the one-time code to the admin page.
   `finish` runs logged in and wants the state this same person started with. */

router.get('/google', asyncHandler(async (req, res) => res.json(await wasiGoogle.status())));

router.post('/google/connect', requireAdminRole(...FULL), asyncHandler(async (req, res) => {
  if (!(await wasiGoogle.status()).configured) return res.status(503).json({ error: 'GOOGLE_CLIENT_SECRET is missing on the server, so Google cannot be connected yet.' });
  return res.json({ url: wasiGoogle.connectUrl(signState(req.adminId, { p: 'wasi_google' })) });
}));

router.post('/google/finish', requireAdminRole(...FULL), asyncHandler(async (req, res) => {
  const { code, state } = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(2000) }).strict().parse(req.body);
  const data = readStateData(state);
  if (!data || data.p !== 'wasi_google' || data.c !== req.adminId) {
    return res.status(400).json({ error: 'That sign-in has expired or was started by someone else. Please connect again.' });
  }
  let email;
  try {
    email = await wasiGoogle.connect(code);
  } catch (err) {
    console.error('salesLeads: Google not connected:', err.message);
    return res.status(err.status === 400 && !err.code ? 400 : 502).json({ error: `Google was not connected. ${err.message}` });
  }
  await audit(req, 'sales_leads_google_connected', email);
  return res.json(await wasiGoogle.status());
}));

router.delete('/google', requireAdminRole(...FULL), asyncHandler(async (req, res) => {
  const { email } = await wasiGoogle.status();
  await wasiGoogle.disconnect();
  if (email) await audit(req, 'sales_leads_google_disconnected', email);
  return res.json(await wasiGoogle.status());
}));

router.get('/report', asyncHandler(async (req, res) => {
  const days = z.coerce.number().int().refine((d) => [7, 30, 90, 365].includes(d)).catch(30).parse(req.query.days);
  res.json(await report(days));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const lead = await salesLeadsRepo.findById(req.params.id);
  if (!lead) return notFound(res);
  const [events, messages] = await Promise.all([salesLeadsRepo.listEvents(lead.id), messagesRepo.listByLead(lead.id)]);
  return res.json({ ...lead, events, messages });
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

// What could be sent with this move, for the person to choose. null = nothing.
router.get('/:id/stage-message', asyncHandler(async (req, res) => {
  const stage = z.enum(TEAM_STAGES).parse(req.query.stage);
  const lead = await salesLeadsRepo.findById(req.params.id);
  if (!lead) return notFound(res);
  return res.json({ offer: await sender.stageOffer(lead, stage) });
}));

router.post('/:id/stage', asyncHandler(async (req, res) => {
  const { stage, lost_reason: lostReason, send } = stageSchema.parse(req.body);
  const lead = await salesLeadsRepo.findById(req.params.id);
  if (!lead) return notFound(res);
  // Looked up before the move: whether it is a step forward depends on where the card was.
  const offer = send ? await sender.stageOffer(lead, stage) : null;
  const result = await salesLeadsRepo.moveTo(req.params.id, stage, { adminId: req.adminId, lostReason });
  if (!result) return notFound(res);
  if (result.moved) await audit(req, `sales_lead_moved_${stage}`, req.params.id);
  const sent = result.moved && offer ? await sender.sendStage(lead, stage, offer, send, req.adminId) : [];
  return res.json({ ...await salesLeadsRepo.findById(req.params.id), sent });
}));

/* Booking and moving are one request: a lead has at most one coming call. */
router.post('/:id/call', asyncHandler(async (req, res) => {
  const { at, book_anyway: allowOverlap, confirm = true } = callSchema.parse(req.body);
  const wait = new Date(at) - Date.now();
  if (wait <= 0 || wait > CALL_DAYS * 86400_000) return res.status(400).json({ error: `Pick a time from now up to ${CALL_DAYS} days ahead.` });
  const before = await salesLeadsRepo.findById(req.params.id);
  if (!before) return notFound(res);
  if (before.stage === 'won') return res.status(409).json({ error: 'This lead is already a customer. Move the card to New first.' });
  let lead;
  try {
    lead = await salesCalls.book(before.id, at, { allowOverlap, adminId: req.adminId });
  } catch (err) {
    if (err.code === 'gone') return notFound(res);
    if (err.code === 'google') return res.status(502).json({ error: `The demo was not booked. ${err.message}` });
    if (['clash', 'overlap', 'wait'].includes(err.code)) return res.status(409).json({ error: err.message, code: err.code });
    throw err;
  }
  if (lead.call_no === before.call_no) return res.json({ ...lead, sent: [] }); // the same time again
  await audit(req, 'sales_lead_demo_booked', lead.id);
  return res.json({ ...lead, sent: confirm ? await sender.sendCall('call_booked', lead, { adminId: req.adminId }) : [] });
}));

router.delete('/:id/call', asyncHandler(async (req, res) => {
  const result = await salesCalls.cancel(req.params.id, req.adminId);
  if (!result) return res.status(409).json({ error: 'There is no coming demo to cancel.' });
  await audit(req, 'sales_lead_demo_cancelled', req.params.id);
  return res.json({ ...await salesLeadsRepo.findById(req.params.id), removed: result.removed });
}));

router.post('/:id/follow-ups', asyncHandler(async (req, res) => {
  const { paused } = z.object({ paused: z.boolean() }).strict().parse(req.body);
  if (!await salesLeadsRepo.setPaused(req.params.id, paused, req.adminId)) return notFound(res);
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
  if (lead.call_at && new Date(lead.call_at) > new Date()) return res.status(409).json({ error: 'This lead has a demo booked. Cancel the demo first.' });
  await salesLeadsRepo.remove(lead.id);
  await audit(req, 'sales_lead_deleted', lead.id);
  return res.json({ ok: true });
}));

const callbackRouter = Router();
callbackRouter.get('/', (req, res) => {
  const params = new URLSearchParams(req.query.code && req.query.state && !req.query.error
    ? { google: 'finish', code: String(req.query.code), state: String(req.query.state) }
    : { google: 'cancelled' });
  res.set('Referrer-Policy', 'no-referrer').redirect(`${baseUrl()}/admin/?${params}#leads`);
});

module.exports = router;
module.exports.callbackRouter = callbackRouter;
