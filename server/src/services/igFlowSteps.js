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
// Returns { skipped } for a step that needs a linked WhatsApp contact when
// there is none (the flow continues), { pause } as above, or nothing.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const igAutomation = require('./igAutomation');
const flowEngine = require('./flowEngine');
const flowFiles = require('./flowFiles');
const contactsRepo = require('../repositories/contactsRepo');
const { withIndiaCode } = require('../utils/csvContacts');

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

// "Ask for WhatsApp number" (mc-6b). A full number with country code, from a
// reply like "98765 43210" or "my number is +65 9123 4567": an Indian 10-digit
// mobile gets 91 (the phone-duplicates rule). With "+" or "00" typed, 10-15
// digits (Singapore is 65 + 8); without, the result must be 11-15 digits, so a
// bare 10-digit number that isn't an Indian mobile is not guessed at.
function parseWhatsappNumber(text) {
  const m = String(text || '').replace(/\p{Cf}/gu, '').match(/(?:\+|00)?\d[\d\s\-().]{7,22}\d/);
  if (!m) return null;
  const phone = withIndiaCode(m[0]);
  return (/^(\+|00)/.test(m[0]) ? /^\d{10,15}$/ : /^\d{11,15}$/).test(phone) ? phone : null;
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

const DEFAULT_RETRY = "That doesn't look like a WhatsApp number. Please send it with your country code, for example +91 98765 43210.";
async function askNumberAgain(chat, node) {
  await send(chat, { channel: 'dm', body: String(node.config?.retry_body || '').trim() || DEFAULT_RETRY });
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

function igChat(account, conversation, startEvent = null) {
  return { channel: 'instagram', account, conversation, startEvent };
}

async function flag(conversationId, reason) {
  await pool.query('update ig_conversations set ai_handover_reason = $2, ai_handover_at = now() where id = $1', [conversationId, reason]);
}

// One message out, or throw why not. flowEngine.runSteps sets chat.step while it
// executes a step: a limit then throws 'ig_limit' and the run waits at that step
// for room, without a person being called, unless Instagram's window has closed.
async function send(chat, req) {
  const { account, conversation, step } = chat;
  const full = { ...req, conversation, source: 'flow' };
  // Which step the buttons belong to, so an old tap can't answer a later one.
  if (step && full.quickReplies) full.quickReplies = full.quickReplies.map((q) => ({ ...q, payload: `wf:${step.nodeId}:${q.payload}` }));
  // The second message of one step (a file's caption) goes with the first.
  const stop = step?.sent ? null : await igAutomation.limitStop(account.client_id, await igAutomation.getSettings(account.client_id), conversation.id, { perAuthor: false });
  if (stop?.reason === instagram.OPTED_OUT) throw Object.assign(new Error(stop.reason), { code: 'ig_opted_out' });
  if (stop?.wait && step && !(await instagram.refusal(full))) throw Object.assign(new Error(stop.reason), { code: 'ig_limit' });
  if (stop) {
    const why = (stop.wait && await instagram.refusal(full)) || stop.reason;
    await instagram.record(account, full, 'skipped', { reason: why });
    await flag(conversation.id, `Bot flow stopped: ${why}`);
    throw new Error(why);
  }
  const row = await instagram.send(account, full);
  if (row.reason === instagram.OPTED_OUT) throw Object.assign(new Error(row.reason), { code: 'ig_opted_out' });
  if (row.status !== 'sent') throw new Error(row.reason || 'Instagram did not accept the message.');
  if (step) step.sent += 1;
  return row;
}

// The comment's private reply, used once per run.
function takeStartEvent(chat) {
  const event = chat.startEvent;
  chat.startEvent = null;
  return event;
}

const textOnlyFirst = (type) => new Error(`A comment's private reply can only be text, so a flow started from a comment must begin with Send Text or Ask Question (this one begins with ${type}).`);

async function executeNode(db, clientId, contact, chat, node) {
  const c = node.config || {};
  const filled = await flowEngine.withVariables(db, clientId, contact);
  const body = (text) => flowEngine.renderBody(text, filled);

  if (node.type === 'send_text' || node.type === 'capture_reply' || node.type === 'ask_whatsapp_number') {
    const event = takeStartEvent(chat);
    if (event) {
      await send(chat, { channel: 'private', body: body(c.body), event });
      return node.type === 'send_text' ? { pause: true } : undefined; // a question waits anyway
    }
    await send(chat, { channel: 'dm', body: body(c.body) });
    return undefined;
  }
  if (node.type === 'send_interactive_buttons') {
    if (chat.startEvent) throw textOnlyFirst('Buttons');
    const buttons = c.buttons || [];
    // Desktop Instagram hides buttons: the options are written out as well.
    const text = `${body(c.body)}\n\n${buttons.map((b) => b.title).join(' / ')}`;
    await send(chat, { channel: 'dm', body: text, quickReplies: buttons.map((b) => ({ title: b.title, payload: b.id })) });
    return undefined;
  }
  if (node.type === 'send_media') {
    if (chat.startEvent) throw textOnlyFirst('Send Media');
    const kind = MEDIA_KIND[c.media_type];
    if (!kind || (!c.file_id && !/^https:\/\//i.test(c.media_url || ''))) throw new Error('This media step needs an https link to an image, video or document.');
    await send(chat, { channel: 'dm', body: '', file: { kind, url: (await flowFiles.mediaForSend(clientId, c)).url } });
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
      await flag(chat.conversation.id, String(c.reason || '').trim() || 'The bot flow handed this chat to your team');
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
  parseWhatsappNumber, captureWhatsappNumber, askNumberAgain, DEFAULT_RETRY, alreadyAskedAgain,
};
