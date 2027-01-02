// Instagram flow steps (mc-6, build-docs/features/mc-6-instagram-flows.md).
// flowEngine.runSteps calls executeNode here instead of its WhatsApp one when
// the run's "chat" is an Instagram context:
//   { channel: 'instagram', account, conversation, startEvent? }
// startEvent is the comment that started the flow: the first message goes as
// that comment's one private reply (text only) and the run then rests until
// the person DMs back (returns { pause: true }). Every send goes through
// instagramService.send (window, length and private-reply rules) with source
// 'flow', counted in the account's hourly/daily caps. Anything not sent
// throws, so runSteps records the step as stalled with the reason.
// In an automation published from the Automations page (chat.isNew) that first message may
// also be buttons, written out as words (real buttons where firstButtonOpen), and the public reply of its start (chat.startRuleId)
// follows once Instagram accepted it. chat.firstWaits: a DM start of an automation that also
// answers comments waits after its first text too, so both take the same path.
// Returns { skipped } for a step that needs a linked WhatsApp contact when
// there is none (the flow continues), { pause, first, unknown } as above, or nothing.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const igAutomation = require('./igAutomation');
const flowEngine = require('./flowEngine');
const flowFiles = require('./flowFiles');
const igLive = require('./igLive');
const contactsRepo = require('../repositories/contactsRepo');
const { parseWhatsappNumber, asksEmail, parseEmail } = require('../utils/igMatch');
const { cleanParam } = require('../utils/renderVariables');
const { firstButtonOpen } = require('../utils/socialMeta');

const MEDIA_KIND = { image: 'image', video: 'video', document: 'file' };
const NEEDS_CONTACT = new Set([...flowEngine.TAG_FIELD_ACTIONS, 'subscribe_sequence', 'unsubscribe_sequence']);
const NO_CONTACT = 'No WhatsApp contact is linked to this Instagram chat yet.';

// The stand-in "contact" for an Instagram conversation with no linked contact.
function igContact(conversation) {
  return { id: null, name: conversation?.handle || '', phone: '' };
}

// The contact an Instagram run acts on: the linked WhatsApp contact (mc-6b),
// read fresh because a step or a person may have just linked it, else the
// stand-in.
async function contactFor(clientId, conversation) {
  const { rows: [linked] } = await pool.query(
    `select c.* from ig_conversations g join contacts c on c.id = g.contact_id and c.client_id = g.client_id
      where g.client_id = $1 and g.id = $2`,
    [clientId, conversation.id]
  );
  return linked || igContact(conversation);
}

async function findContactByNumber(db, clientId, phone) {
  return (await contactsRepo.findByPhone(db, clientId, phone))
    || (/^91\d{10}$/.test(phone) ? contactsRepo.findByPhone(db, clientId, phone.slice(2)) : null);
}

// Saves the number on the conversation and links a contact when it is safe:
// a new number creates the contact (opt-in left unknown) and links it; a
// number that already belongs to a contact is NOT linked (anyone can type
// someone else's number), the inbox offers the link instead; an already
// linked conversation keeps its link. Returns { outcome, phone, contact? }.
async function captureWhatsappNumber(db, clientId, conversation, text) {
  const phone = parseWhatsappNumber(text);
  if (!phone) return { outcome: 'invalid' };
  const { rows: [conv] } = await db.query(
    'update ig_conversations set whatsapp_phone = $3, whatsapp_phone_at = now() where client_id = $1 and id = $2 returning contact_id',
    [clientId, conversation.id, phone]
  );
  if (conv?.contact_id) return { outcome: 'already_linked', phone };
  if (await findContactByNumber(db, clientId, phone)) return { outcome: 'matches_contact', phone };
  const { rows: [created] } = await db.query(
    `insert into contacts (client_id, name, phone, status) values ($1, $2, $3, 'Active')
     on conflict (client_id, phone) do nothing returning *`,
    [clientId, conversation.handle || phone, phone]
  );
  if (!created) return { outcome: 'matches_contact', phone }; // someone saved it a moment ago
  const { rowCount } = await db.query(
    'update ig_conversations set contact_id = $3 where client_id = $1 and id = $2 and contact_id is null',
    [clientId, conversation.id, created.id]
  );
  return rowCount ? { outcome: 'created_and_linked', phone, contact: created } : { outcome: 'already_linked', phone };
}

// What a waiting "ask" step does with an answer: a WhatsApp number, or an email (kept on the
// conversation: most people on Instagram have no contact). { given, detail, contact? }
async function captureAnswer(db, clientId, conversation, node, text) {
  if (!asksEmail(node)) {
    const r = await captureWhatsappNumber(db, clientId, conversation, text);
    return { given: Boolean(r.phone), contact: r.contact, detail: { whatsappNumber: { outcome: r.outcome, phone: r.phone || null } } };
  }
  const address = parseEmail(text);
  if (address) await db.query('update ig_conversations set email = $3, email_at = now() where client_id = $1 and id = $2', [clientId, conversation.id, address]);
  return { given: Boolean(address), detail: { email: { address } } };
}
const gaveEmail = async (db, clientId, conversation) => (await db.query(
  'select 1 from ig_conversations where client_id = $1 and id = $2 and email is not null', [clientId, conversation.id]
)).rowCount > 0;

// A linked contact's own number is read with the contact (it may be hidden).
const gaveWhatsappNumber = async (db, clientId, conversation) => (await db.query(
  'select 1 from ig_conversations where client_id = $1 and id = $2 and whatsapp_phone is not null', [clientId, conversation.id]
)).rowCount > 0;

const DEFAULT_RETRY = "That doesn't look like a WhatsApp number. Please send it with your country code, for example +91 98765 43210.";
const DEFAULT_EMAIL_RETRY = "That doesn't look like an email address. Please send it like name@example.com.";
// "Must follow first" (build-docs/features/instagram-follow-first.md): a one-button step with
// must_follow. Only a clear "no" from Instagram holds a person back.
const mustFollow = (node) => node?.type === 'send_interactive_buttons' && node.config?.must_follow === true;
const letsThrough = async (chat) => (await instagram.isFollower(chat.account, chat.conversation.ig_user_id)) !== false;
const NOT_FOLLOWING = 'It looks like you do not follow us yet. Please follow, then tap the button below.';
const withProfile = (chat, text) => `${text}\n\nhttps://www.instagram.com/${chat.account.username}/`;

async function askNumberAgain(chat, node, own = node.config?.retry_body) {
  await send(chat, { channel: 'dm', body: String(own || '').trim() || (asksEmail(node) ? DEFAULT_EMAIL_RETRY : DEFAULT_RETRY) });
}

// The waiting step of a published automation once more, after an answer it could not use.
async function askAgain(db, clientId, person, chat, node) {
  const contact = await flowEngine.withVariables(db, clientId, person);
  chat.step = { nodeId: node.id, sent: 0 };
  const c = node.config || {};
  if (node.type === 'ask_whatsapp_number') return askNumberAgain(chat, node, textFor(chat, contact, c.retry_body));
  const own = String(c.retry_body || '').trim();
  if (mustFollow(node)) return send(chat, choices(withProfile(chat, textFor(chat, contact, own || NOT_FOLLOWING)), shown(chat, contact, c.buttons)));
  if (node.type === 'send_interactive_buttons') return send(chat, choices(textFor(chat, contact, own || 'Please choose one of these:'), shown(chat, contact, c.buttons)));
  return send(chat, { channel: 'dm', body: textFor(chat, contact, own || c.body) });
}

// The step re-asks once: true when that already happened while waiting here.
async function alreadyAskedAgain(db, clientId, flowState) {
  const { rows: [r] } = await db.query(
    `select count(*)::int as n from flow_events
      where client_id = $1 and ig_conversation_id = $2 and node_id = $3 and event_type = 'unmatched_input'
        and detail->>'invalid_number' = 'true' and created_at >= coalesce($4::timestamptz, $5::timestamptz)`,
    [clientId, flowState.ig_conversation_id, flowState.current_node_id, flowState.waiting_since, flowState.created_at]
  );
  return r.n > 0;
}

// quietStart: hundreds may miss the first message of a live at once. They are counted on the
// automation's page (igLive) and the team is not alerted for each.
function igChat(account, conversation, startEvent = null) {
  return { channel: 'instagram', account, conversation, startEvent, quietStart: startEvent?.kind === 'live_comment' };
}

// The team takes over, and the AI stays quiet as after its own handover.
const handToTeam = (conversationId, reason) => igAutomation.flagForHuman(conversationId, reason, { cooldown: true });

async function flag(conversationId, reason) {
  await pool.query('update ig_conversations set ai_handover_reason = $2, ai_handover_at = now() where id = $1', [conversationId, reason]);
}

// One message out, or throw why not. flowEngine.runSteps sets chat.step while it
// executes a step: a limit then throws 'ig_limit' and the run waits at that step
// for room, without a person being called, unless Instagram's window has closed.
const isLive = (event) => event?.kind === 'live_comment';
const send = (chat, req) => (isLive(req.event) ? igLive.reserved(req.event, (others) => sendNow(chat, req, others)) : sendNow(chat, req));
async function sendNow(chat, req, others) {
  const { account, conversation, step } = chat;
  const live = await igLive.ofRun(account.client_id, conversation.id);
  const full = { ...req, conversation, source: 'flow', live };
  // Which step the buttons belong to, so an old tap can't answer a later one.
  if (step && full.quickReplies) full.quickReplies = full.quickReplies.map((q) => ({ ...q, payload: `wf:${step.nodeId}:${q.payload}` }));
  // The second message of one step (a file's caption) goes with the first.
  const stop = step?.sent ? null : await igAutomation.limitStop(account.client_id, await igAutomation.getSettings(account.client_id), conversation.id, { perAuthor: false, event: isLive(req.event) ? req.event : null, live, others });
  if (stop?.reason === instagram.OPTED_OUT) throw Object.assign(new Error(stop.reason), { code: 'ig_opted_out' });
  if (stop?.wait && step && !(await instagram.refusal(full))) throw Object.assign(new Error(stop.reason), { code: 'ig_limit' });
  if (stop) {
    const why = (stop.wait && await instagram.refusal(full)) || stop.reason;
    await instagram.record(account, full, 'skipped', { reason: why });
    if (!isLive(req.event)) await flag(conversation.id, `Bot flow stopped: ${why}`);
    throw new Error(why);
  }
  const row = await instagram.send(account, full);
  if (row.reason === instagram.OPTED_OUT) throw Object.assign(new Error(row.reason), { code: 'ig_opted_out' });
  // Instagram never answered: it may be out, so it is not sent again and the run goes on.
  const unknown = Boolean(row.extra?.noAnswer);
  if (row.status !== 'sent' && !(unknown && chat.isNew)) {
    throw Object.assign(new Error(row.reason || 'Instagram did not accept the message.'), { refused: row.status === 'failed' && !unknown });
  }
  if (step) step.sent += 1;
  return row;
}

// The comment's private reply, used once per run.
function takeStartEvent(chat) {
  const event = chat.startEvent;
  chat.startEvent = null;
  return event;
}

// {{customer_name}} filled in. In a published automation a missing name leaves no gap:
// "Hi {{customer_name}}!" becomes "Hi!".
function textFor(chat, contact, text) {
  const body = !chat.isNew || contact?.name ? text
    : String(text || '').replace(/^\s*\{\{\s*customer_name\s*\}\}[\s,;:.!-]*/i, '').replace(/[ \t]*\{\{\s*customer_name\s*\}\}/gi, '');
  return flowEngine.renderBody(body, contact);
}
// The buttons as the person sees them: a published automation fills {{variables}} in the names
// and cuts them at Instagram's limit. An empty name becomes its position.
function shown(chat, contact, buttons = []) {
  if (!chat.isNew) return buttons;
  return buttons.map((b, i) => {
    if (!/\{\{/.test(b.title || '')) return b;
    let title = '';
    for (const ch of cleanParam(textFor(chat, contact, b.title))) {
      if ((title + ch).length > instagram.QUICK_REPLY.title) break;
      title += ch;
    }
    return { ...b, title: title.trim() || String(i + 1) };
  });
}
// The same for whoever matches a typed answer.
const shownButtons = async (db, clientId, person, chat, buttons) => shown(chat, await flowEngine.withVariables(db, clientId, person), buttons);
// Desktop Instagram hides buttons: the options are written out as well.
const choices = (text, buttons = []) => ({
  channel: 'dm', body: `${text}\n\n${buttons.map((b) => b.title).join(' / ')}`, quickReplies: buttons.map((b) => ({ title: b.title, payload: b.id })),
});

// The first message to a commenter: text, with buttons where they are open. When Instagram
// refuses the buttons, instagramService.send sends the text alone. The reply under the comment comes after it,
// and only when Instagram accepted it: it usually says "sent you a message".
async function firstToCommenter(chat, contact, body, event, quickReplies) {
  const row = await send(chat, { channel: 'private', body, event, quickReplies });
  if (!chat.isNew) return {};
  if (row.status !== 'sent') {
    if (!isLive(event)) await flag(chat.conversation.id, 'Instagram did not confirm the first message. Check whether it arrived.');
    return { first: true, unknown: true };
  }
  await replyUnderComment(chat, contact, event);
  return { first: true };
}
async function replyUnderComment(chat, contact, event) {
  const { account, conversation, startRuleId } = chat;
  const { rows: [found] } = startRuleId
    ? await pool.query('select * from ig_rules where client_id = $1 and id = $2 and reply_text is not null', [account.client_id, startRuleId]) : { rows: [] };
  if (!found) return;
  // Source 'flow': it belongs to this run and must not hold back other rules' replies.
  const req = { channel: 'public', event, conversation, source: 'flow', ruleId: found.id };
  const stop = await igAutomation.limitStop(account.client_id, await igAutomation.getSettings(account.client_id), conversation.id, { perAuthor: false });
  const body = (text) => textFor(chat, contact, text);
  if (stop) await instagram.record(account, { ...req, body: body(found.reply_text) }, 'skipped', stop);
  else await instagram.send(account, { ...req, body: body((await igAutomation.withTurn(found)).reply_text) });
}

const textOnlyFirst = (type) => new Error(`A comment's private reply can only be text, so a flow started from a comment must begin with Send Text or Ask Question (this one begins with ${type}).`);

async function sendMedia(clientId, chat, c) {
  const kind = MEDIA_KIND[c.media_type];
  if (!kind || (!c.file_id && !/^https:\/\//i.test(c.media_url || ''))) throw new Error('This media step needs an https link to an image, video or document.');
  await send(chat, { channel: 'dm', body: '', file: { kind, url: (await flowFiles.mediaForSend(clientId, c)).url } });
}
// Published automations: a file uploaded to Wasi, sent like a rule's file (a PDF opens on its page).
async function sendFile(clientId, chat, fileId) {
  const file = await instagram.fileForSend(clientId, fileId);
  if (!file) throw new Error('The file of this step was deleted.');
  const page = igAutomation.pdfPage(file, chat.tapped ? 'card' : 'text');
  if (page) {
    try { return await send(chat, { channel: 'dm', body: '', ...page }); } catch (err) { if (!err.refused) throw err; } // then the file itself
  }
  return send(chat, { channel: 'dm', body: '', file });
}

async function executeNode(db, clientId, contact, chat, node) {
  const c = node.config || {};
  const filled = await flowEngine.withVariables(db, clientId, contact);
  const body = (text) => textFor(chat, filled, text);
  const firstWaits = Boolean(chat.firstWaits);

  if (node.type === 'send_text' && c.skip_followers) {
    // An invitation to follow, for people who don't yet. Never a condition for anything.
    if ((await instagram.isFollower(chat.account, chat.conversation.ig_user_id)) === true) return { skipped: 'They already follow you.' };
  }

  if (node.type === 'send_text' || node.type === 'capture_reply' || node.type === 'ask_whatsapp_number') {
    if (asksEmail(node) && !chat.startEvent && !firstWaits && await gaveEmail(db, clientId, chat.conversation)) return { skipped: 'They gave their email before.', goOn: true };
    const event = takeStartEvent(chat);
    if (event) {
      const first = await firstToCommenter(chat, filled, body(c.body), event);
      return node.type === 'send_text' ? { pause: true, ...first } : first; // a question waits anyway
    }
    await send(chat, { channel: 'dm', body: body(c.body) });
    chat.firstWaits = false;
    return firstWaits ? { pause: node.type === 'send_text', first: true } : undefined;
  }
  if (node.type === 'send_interactive_buttons') {
    if (chat.startEvent && !chat.isNew) throw textOnlyFirst('Buttons');
    // On a comment Instagram does not say yet who follows: everyone is asked, and checked when they answer.
    if (mustFollow(node) && !chat.startEvent && await letsThrough(chat)) return { skipped: 'Not asked to follow: they already do, or Instagram did not say.', goOn: true };
    const msg = choices(mustFollow(node) ? withProfile(chat, body(c.body)) : body(c.body), shown(chat, filled, c.buttons));
    const event = takeStartEvent(chat);
    const real = firstButtonOpen(clientId);
    // One button on the message that waits for any answer: the client's own words say what to
    // do ("tap the button or reply YES"), so its name is not written under them.
    if (real && (event || firstWaits) && c.buttons?.length === 1 && !mustFollow(node)) msg.body = body(c.body);
    if (event) return firstToCommenter(chat, filled, msg.body, event, real ? msg.quickReplies : null);
    await send(chat, msg);
    chat.firstWaits = false;
    return firstWaits ? { first: true } : undefined;
  }
  if (node.type === 'send_media') {
    if (chat.startEvent) throw textOnlyFirst('Send Media');
    if (c.file_id && chat.isNew) await sendFile(clientId, chat, c.file_id);
    else await sendMedia(clientId, chat, c);
    chat.firstWaits = false;
    if (String(c.caption || '').trim()) await send(chat, { channel: 'dm', body: body(c.caption) }); // no captions on Instagram files
    return undefined;
  }
  if (node.type === 'notify_team') {
    await flag(chat.conversation.id, `Bot flow: ${body(c.message).trim() || 'needs your team'}`);
    await flowEngine.notifyTeam(db, clientId, contact, null, node);
    return undefined;
  }
  if (node.type === 'action') {
    if (c.kind === 'human_handoff') {
      await (chat.isNew ? handToTeam : flag)(chat.conversation.id, String(c.reason || '').trim() || 'The bot flow handed this chat to your team');
      return undefined;
    }
    if (NEEDS_CONTACT.has(c.kind)) {
      if (!contact?.id) return { skipped: NO_CONTACT };
      await flowEngine.executeAction(db, clientId, contact, node, null);
      return undefined;
    }
    throw new Error(`The "${c.kind}" step is not available on Instagram.`);
  }
  if (node.type === 'delay' || node.type === 'end') return undefined;
  throw new Error(`The "${node.type}" step is not available on Instagram.`);
}

module.exports = {
  executeNode, igContact, igChat, contactFor, NO_CONTACT,
  parseWhatsappNumber, captureWhatsappNumber, captureAnswer, askNumberAgain, DEFAULT_RETRY, alreadyAskedAgain,
  gaveWhatsappNumber, mustFollow, letsThrough, askAgain, handToTeam, shownButtons,
};
