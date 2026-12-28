// Sends WhatsApp and email to Wasi's own sales leads, from Wasi's own number
// (build-docs/features/sales-leads.md). Texts: salesLeadTexts.js.
const crypto = require('crypto');
const { pool } = require('../db/pool');
const { decrypt } = require('../utils/encryption');
const metaClient = require('../utils/metaClient');
const emailService = require('../utils/emailService');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const messagesRepo = require('../repositories/salesLeadMessagesRepo');
const clientNotifier = require('./clientNotifier');
const { runPaced, isTransientMetaError } = require('../utils/metaSendThrottle');
const { SITE, STAGE_MESSAGES, CALL_MESSAGES, BY_KEY, CODE_TEMPLATE, fill, whenText } = require('./salesLeadTexts');

const REPLY_TO = 'support@sirahdigital.in';
const RETRY_MINUTES = [5, 15]; // after the first and second try

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shortName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 60) || 'there';
const emailReady = () => emailService.isReady();
const isCall = (key) => key.startsWith('call_'); // 'call_1h#3': the third booking of this lead
const paramsFor = (key, lead) => ({ name: shortName(lead.name), ...(isCall(key) ? { time: whenText(lead.call_at), link: lead.call_link } : {}) });

// Links that only this server can make: `purpose` keeps one kind from working as another.
function sign(purpose, value) {
  return crypto.createHmac('sha256', process.env.SERVER_SECRET || process.env.JWT_SECRET).update(`sales-lead:${purpose}:${value}`).digest('hex');
}
function signed(purpose, value, signature) {
  const want = Buffer.from(sign(purpose, value));
  const got = Buffer.from(String(signature || ''));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
const unsubscribeUrl = (leadId) => `${SITE}/api/book-demo/unsubscribe?lead=${leadId}&sig=${sign('unsubscribe', leadId)}`;

// The connected sender and the approved template, or a reason why not.
async function findTemplate(name) {
  let waba;
  try {
    waba = await clientNotifier.resolveSenderWaba();
  } catch {
    return { reason: "Wasi's own WhatsApp number is not connected" };
  }
  const template = await messageTemplatesRepo.findByNameAndClient(pool, waba.client_id, name);
  if (template?.status !== 'approved') return { waba, reason: 'Meta has not approved this message yet' };
  return { waba, template };
}

async function whatsappBlock(lead, templateName) {
  if (!lead.phone) return 'No mobile number';
  if (!lead.whatsapp_consent_at) return 'No WhatsApp permission';
  if (lead.opted_out_at) return 'They asked us to stop';
  const { waba, reason } = await findTemplate(templateName);
  if (reason) return reason;
  const { rows } = await pool.query(
    "select 1 from contacts where client_id = $1 and phone = $2 and (opt_in_status = 'opted_out' or whatsapp_blocked_at is not null)",
    [waba.client_id, lead.phone]);
  return rows.length ? 'They asked us to stop, or are blocked in the inbox' : null;
}
async function emailBlock(lead, { call = false } = {}) {
  if (!lead.email) return 'No email address';
  if (lead.opted_out_at && !call) return 'They asked us to stop';
  return await emailReady() ? null : 'Email is not set up';
}

async function sendTemplate(name, to, components) {
  const { waba, template, reason } = await findTemplate(name);
  if (reason) throw new Error(reason);
  const token = decrypt(waba.access_token_encrypted);
  const id = await runPaced(waba.phone_number_id,
    () => metaClient.sendTemplateMessage(waba.phone_number_id, token, to, { name, language: template.language, components }));
  return { id, waba };
}

// Plain text to a simple mail: blank lines make paragraphs, "- " lines a list.
// unsubscribe: left out of mail about a call the person booked.
function emailHtml(text, unsubscribe) {
  const linked = (s) => esc(s).replace(/https:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`);
  const blocks = text.split(/\n{2,}/).map((block) => {
    const out = [];
    let list = [];
    const endList = () => { if (list.length) out.push(`<ul>${list.map((l) => `<li>${linked(l)}</li>`).join('')}</ul>`); list = []; };
    for (const line of block.split('\n')) {
      if (line.startsWith('- ')) list.push(line.slice(2));
      else { endList(); if (line.trim()) out.push(`<p>${linked(line)}</p>`); }
    }
    endList();
    return out.join('');
  });
  return `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#1a1a1a;max-width:560px">${blocks.join('\n')}
<p style="font-size:12px;color:#666;margin-top:28px">Wasi, by Sirah Digital. ${unsubscribe
    ? `You get this because you asked about Wasi or created an account.\n<a href="${unsubscribe}" style="color:#666">Unsubscribe</a>`
    : 'You get this because you have a demo booked with us.'}</p></div>`;
}

// Sends one claimed row. Never throws: the outcome is stored on the row.
async function deliver(row, lead) {
  try {
    if (row.channel === 'email') {
      const url = isCall(row.key) ? null : unsubscribeUrl(lead.id);
      await emailService.sendEmail({
        to: lead.email, replyTo: REPLY_TO, subject: row.subject, html: emailHtml(row.body, url), idempotencyKey: row.id,
        headers: url ? { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
      });
      await messagesRepo.markSent(row.id);
    } else {
      const { template } = BY_KEY[row.key.split('#')[0]];
      const { id, waba } = await sendTemplate(template, lead.phone, metaClient.buildNamedBodyComponents(paramsFor(row.key, lead)));
      await messagesRepo.markSent(row.id, id);
      await clientNotifier.mirrorToSenderInbox(waba, { name: lead.name }, lead.phone, template, id);
    }
    return { sent: true };
  } catch (err) {
    // After a WhatsApp timeout Meta may still have sent it, so that is not tried again.
    // The same goes for Gmail; Resend drops a repeat by itself.
    const again = !err.unsure && row.channel === 'email'
      ? (!err.status || err.status === 429 || err.status >= 500)
      : row.channel === 'whatsapp' && isTransientMetaError(err) && !/timed out/i.test(err.message);
    const wait = again && row.tries <= (BY_KEY[row.key.split('#')[0]]?.retries ?? 2) ? RETRY_MINUTES[row.tries - 1] : null;
    await messagesRepo.markFailed(row.id, err.message, { retryAt: wait ? new Date(Date.now() + wait * 60_000) : null });
    return { sent: false, error: err.message, retry: Boolean(wait) };
  }
}

/* ------------------------------------------------------------ stage moves */

const ORDER = ['didnt_book', 'signed_up', 'new', 'contacted', 'not_attended', 'demo_done', 'nurturing', 'won'];

// What the team may send with this move: forward moves or Lost, once per stage,
// never to webinar or survey leads. Null when there is nothing to offer.
async function stageOffer(lead, stage) {
  const text = STAGE_MESSAGES[stage];
  if (!text || ['webinar', 'survey'].includes(lead.source)) return null;
  if (stage !== 'lost' && ORDER.indexOf(stage) <= ORDER.indexOf(lead.stage)) return null;
  if (lead.stage === stage || (lead.stage === 'lost' && stage !== 'lost')) return null;
  const { rows } = await pool.query('select 1 from sales_lead_messages where lead_id = $1 and key = $2 limit 1', [lead.id, stage]);
  if (rows.length) return null;
  const body = fill(text.text, paramsFor(stage, lead));
  return {
    whatsapp: { text: body, blocked: await whatsappBlock(lead, text.template) },
    email: { subject: text.subject, body, blocked: await emailBlock(lead) },
  };
}

// send: { whatsapp: true, email: { subject, body } }, what the person chose.
async function sendStage(lead, stage, offer, send, adminId) {
  const wanted = [];
  if (send.whatsapp && !offer.whatsapp.blocked) wanted.push({ channel: 'whatsapp', body: offer.whatsapp.text });
  if (send.email && !offer.email.blocked) wanted.push({ channel: 'email', subject: send.email.subject, body: send.email.body });
  return Promise.all(wanted.map(async (m) => {
    const row = await messagesRepo.claim(lead.id, { key: stage, ...m }, { adminId });
    return { channel: m.channel, ...(row ? await deliver(row, lead) : { sent: false, error: 'Already sent' }) };
  }));
}

/* ------------------------------------------------------------ booked calls */

// One message about the booked call, on each of its channels not sent yet.
async function sendCall(kind, lead, { done = [], adminId = null } = {}) {
  const { template, subject, text, channels } = CALL_MESSAGES[kind];
  const key = `${kind}#${lead.call_no}`;
  const params = paramsFor(key, lead);
  return Promise.all(channels.filter((c) => !done.includes(`${key}:${c}`)).map(async (channel) => {
    const message = { key, channel, body: fill(text, params), subject: channel === 'email' ? fill(subject, params) : null };
    const blocked = channel === 'email' ? await emailBlock(lead, { call: true }) : await whatsappBlock(lead, template);
    if (blocked) {
      await messagesRepo.skip(lead.id, message, blocked);
      return { channel, sent: false, error: blocked };
    }
    const row = await messagesRepo.claim(lead.id, message, { callNo: lead.call_no, adminId });
    return { channel, ...(row ? await deliver(row, lead) : { sent: false, error: 'Already sent' }) };
  }));
}

const sendCode = (phone, code) => sendTemplate(CODE_TEMPLATE, phone, metaClient.buildAuthenticationSendComponents(code));

module.exports = { sign, signed, emailReady, findTemplate, whatsappBlock, emailBlock, deliver, stageOffer, sendStage, sendCall, paramsFor, sendCode, shortName, unsubscribeUrl };
