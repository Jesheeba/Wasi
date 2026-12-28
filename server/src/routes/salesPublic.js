// The public demo, webinar and survey forms and the unsubscribe link
// (build-docs/features/sales-leads.md). No login. Answers never say whether a
// number or email is already known.
const { Router } = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const rateLimit = require('express-rate-limit');
const salesLeadsRepo = require('../repositories/salesLeadsRepo');
const messagesRepo = require('../repositories/salesLeadMessagesRepo');
const sender = require('../services/salesLeadSender');
const salesCalls = require('../services/salesCalls');
const { CODE_TEMPLATE, whenText } = require('../services/salesLeadTexts');
const ticketNotifier = require('../services/ticketNotifier');
const clientNotifier = require('../services/clientNotifier');
const { asyncHandler } = require('../utils/asyncHandler');
const { withIndiaCode, isValidPhone } = require('../utils/csvContacts');

const router = Router();
const limiter = (limit) => rateLimit({
  windowMs: 60 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many tries. Please wait an hour, or write to us.' },
});
router.use(limiter(200));
const formLimiter = limiter(20);

const HOUR = 3600_000;
const TOKEN_LIFE = 2 * HOUR;

const text = (max) => z.string().trim().max(max).transform((v) => v || null).nullish().transform((v) => v ?? null);
const phone = z.string({ required_error: 'Enter your mobile number' }).trim().max(30).transform(withIndiaCode)
  .refine(isValidPhone, 'Enter a full mobile number');
// Codes go to Indian numbers only: each one costs money, and far more abroad.
const indianPhone = phone.refine((v) => /^91[6-9]\d{9}$/.test(v), 'Enter a 10-digit Indian mobile number. From another country? Write to us instead');
const email = z.string().trim().max(200).email('Enter a valid email address');
const optionalEmail = z.union([z.literal('').transform(() => null), email]).nullish().transform((v) => v ?? null);
const person = { name: z.string({ required_error: 'Enter your name' }).trim().min(1, 'Enter your name').max(120), business_name: text(160) };
// Hidden from people; a form that fills it was filled by a program.
const website = z.string().max(200).optional();

const codeSchema = z.object({ phone: indianPhone, website });
const verifySchema = z.object({
  ...person, phone: indianPhone, email: optionalEmail, city: text(80), business_type: text(80), team_size: text(40),
  whatsapp_consent: z.boolean().optional(), code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code'), website,
});
const timeSchema = z.object({ token: z.string().max(300), at: z.string().datetime() });
const openForm = z.object({ ...person, phone, email, website });

const hashCode = (number, code) => sender.sign('code', `${number}:${code}`);
const bot = (res) => res.status(400).json({ error: 'This form could not be sent.' });

async function whatsappNumber() {
  const set = (process.env.SUPPORT_WHATSAPP_NUMBER || '').trim();
  const shown = set || (await clientNotifier.resolveSenderWaba().catch(() => null))?.display_phone_number || '';
  return shown.replace(/\D/g, '') || null;
}

router.get('/', asyncHandler(async (req, res) => {
  const { template } = await sender.findTemplate(CODE_TEMPLATE);
  res.json({ ready: Boolean(template), whatsapp: await whatsappNumber() });
}));

router.post('/code', asyncHandler(async (req, res) => {
  const body = codeSchema.parse(req.body);
  if (body.website) return bot(res);
  if (!(await sender.findTemplate(CODE_TEMPLATE)).template) return res.status(503).json({ error: 'We cannot send codes right now. Please write to us on WhatsApp.' });
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const added = await salesLeadsRepo.addCode({ phone: body.phone, codeHash: hashCode(body.phone, code), ip: req.ip });
  if (!added) return res.status(429).json({ error: 'Too many codes were asked for. Try again in an hour, or write to us on WhatsApp.' });
  try {
    await sender.sendCode(body.phone, code);
  } catch (err) {
    console.error('salesPublic: code not sent:', err.message);
    return res.status(502).json({ error: 'We could not send the code to this number. Check that it is on WhatsApp.' });
  }
  return res.json({ ok: true });
}));

router.post('/verify', asyncHandler(async (req, res) => {
  const { code, website: trap, whatsapp_consent: whatsappConsent, ...fields } = verifySchema.parse(req.body);
  if (trap) return bot(res);
  if (!await salesLeadsRepo.useCode(fields.phone, hashCode(fields.phone, code))) {
    return res.status(400).json({ error: 'That code is not right, or it is older than 10 minutes. Check it, or ask for a new one.', code: 'wrong_code' });
  }
  const id = await salesLeadsRepo.saveDemoForm(fields, { whatsappConsent });
  const value = `${id}.${Date.now() + TOKEN_LIFE}`;
  return res.json({ token: `${value}.${sender.sign('time', value)}`, ...await salesCalls.freeTimes(id) });
}));

router.post('/time', asyncHandler(async (req, res) => {
  const { token, at } = timeSchema.parse(req.body);
  const [id, until, signature] = token.split('.');
  if (!sender.signed('time', `${id}.${until}`, signature) || Number(until) < Date.now()) {
    return res.status(400).json({ error: 'This page was open for too long. Please fill in the form again.', code: 'expired' });
  }
  const lead = await salesLeadsRepo.findById(id);
  if (!lead) return res.status(400).json({ error: 'Please fill in the form again.', code: 'expired' });
  const booked = (l) => res.json({ booked: true, when: whenText(l.call_at), link: l.call_link });
  // One booking per form: pressing twice, or a lost answer, gives the same call.
  if (lead.call_link && new Date(lead.call_at) > new Date() && new Date(lead.call_booked_at) >= Number(until) - TOKEN_LIFE) return booked(lead);

  const wanted = new Date(at).toISOString();
  const taken = async () => {
    const { times } = await salesCalls.freeTimes(id);
    return res.status(409).json({ error: times.length ? 'That time was just taken. Please pick another.' : 'No free times are left. Please write to us and we will find one.', times });
  };
  const { books, times } = await salesCalls.freeTimes(id);
  if (!times.includes(wanted)) return taken();

  // After the answer: the person never waits for our own alert.
  const tellTeam = (l, isBooked) => ticketNotifier.notifyDemoRequest(l, whenText(wanted), isBooked)
    .catch((err) => console.error('salesPublic: team not told about a demo:', err.message));
  if (books) {
    try {
      const l = await salesCalls.book(id, wanted);
      booked(l);
      sender.sendCall('call_booked', l).catch((err) => console.error('salesPublic: confirmation not sent:', err.message));
      tellTeam(l, true);
      return undefined;
    } catch (err) {
      if (['clash', 'overlap'].includes(err.code)) return taken();
      if (err.code !== 'google' && err.code !== 'wait') throw err;
    }
  }
  // Google is not connected or did not book it: keep the wish, and say only that.
  if (!await salesLeadsRepo.requestCall(id, wanted)) return res.status(400).json({ error: 'Please fill in the form again.', code: 'expired' });
  res.json({ booked: false, when: whenText(wanted) });
  tellTeam(lead, false);
  return undefined;
}));

/* ------------------------------------------------------ webinar and survey */

router.get('/webinar', asyncHandler(async (req, res) => {
  const { webinar } = await messagesRepo.getSettings();
  // The joining link is given after registering.
  res.json(webinar.open ? { open: true, title: webinar.title, when: webinar.when } : { open: false });
}));

router.post('/webinar', formLimiter, asyncHandler(async (req, res) => {
  const { website: trap, ...fields } = openForm.parse(req.body);
  if (trap) return bot(res);
  const { webinar } = await messagesRepo.getSettings();
  if (!webinar.open) return res.status(409).json({ error: 'Registration is closed.' });
  await salesLeadsRepo.saveOpenForm('webinar', fields, { title: webinar.title, when: webinar.when });
  return res.json({ title: webinar.title, when: webinar.when, link: webinar.link });
}));

router.get('/survey', asyncHandler(async (req, res) => {
  const { survey } = await messagesRepo.getSettings();
  res.json(survey.open ? { open: true, title: survey.title, questions: survey.questions } : { open: false });
}));

router.post('/survey', formLimiter, asyncHandler(async (req, res) => {
  const { website: trap, answers, ...fields } = openForm.extend({ answers: z.array(z.string().trim().max(500)).max(10) }).parse(req.body);
  if (trap) return bot(res);
  const { survey } = await messagesRepo.getSettings();
  if (!survey.open) return res.status(409).json({ error: 'This survey is closed.' });
  const fits = answers.length === survey.questions.length
    && survey.questions.every((q, i) => !answers[i] || !q.options.length || q.options.includes(answers[i]));
  if (!fits) return res.status(409).json({ error: 'The questions have changed. Please load the page again.' });
  await salesLeadsRepo.saveOpenForm('survey', fields, {
    title: survey.title, answers: survey.questions.map((q, i) => ({ q: q.text, a: answers[i] || '' })),
  });
  return res.json({ ok: true });
}));

/* ------------------------------------------------------------ unsubscribe */

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title} - Wasi</title></head>
<body style="font-family:Arial,sans-serif;max-width:460px;margin:15vh auto;padding:0 20px;line-height:1.6;color:#1a1a1a;background:#fff"><main><h1 style="font-size:24px">${title}</h1>${body}</main></body></html>`;
const linkLead = (req) => {
  const lead = String(req.query.lead || '');
  return z.string().uuid().safeParse(lead).success && sender.signed('unsubscribe', lead, req.query.sig) ? lead : null;
};
const badLink = (res) => res.status(400).send(page('This link is not valid', '<p>Reply to any of our emails with the word "stop" and we will take you off the list.</p>'));

// Mail programs open links by themselves, so opening it only asks.
router.get('/unsubscribe', (req, res) => {
  if (!linkLead(req)) return badLink(res);
  return res.send(page('Stop messages from Wasi?', `<p>You will get no more follow-ups from us by email or WhatsApp.</p>
<form method="post"><button style="padding:12px 20px;font-size:16px;border:0;border-radius:8px;background:#14532d;color:#fff;cursor:pointer">Unsubscribe</button></form>`));
});
router.post('/unsubscribe', asyncHandler(async (req, res) => {
  const lead = linkLead(req);
  if (!lead) return badLink(res);
  await salesLeadsRepo.optOut({ id: lead }, 'email');
  return res.send(page('Done', '<p>You will get no more follow-ups from Wasi.</p>'));
}));

module.exports = router;
