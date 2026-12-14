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

const MEDIA_KIND = { image: 'image', video: 'video', document: 'file' };
const NEEDS_CONTACT = new Set([...flowEngine.TAG_FIELD_ACTIONS, 'subscribe_sequence', 'unsubscribe_sequence']);
const NO_CONTACT = 'No WhatsApp contact is linked to this Instagram chat yet.';

// The stand-in "contact" for an Instagram conversation with no linked contact.
function igContact(conversation) {
  return { id: null, name: conversation?.handle || '', phone: '' };
}

// The contact an Instagram run acts on. Until MC-6b links conversations to
// WhatsApp contacts this is always the stand-in.
async function contactFor(clientId, conversation) {
  return igContact(conversation);
}

function igChat(account, conversation, startEvent = null) {
  return { channel: 'instagram', account, conversation, startEvent };
}

async function flag(conversationId, reason) {
  await pool.query('update ig_conversations set ai_handover_reason = $2, ai_handover_at = now() where id = $1', [conversationId, reason]);
}

// One message out, or throw why not.
async function send(chat, req) {
  const { account, conversation } = chat;
  const full = { ...req, conversation, source: 'flow' };
  const why = await igAutomation.limitReason(account.client_id, await igAutomation.getSettings(account.client_id), conversation.id, { perAuthor: false });
  if (why) {
    await instagram.record(account, full, 'skipped', { reason: why });
    await flag(conversation.id, `Bot flow stopped: ${why}`);
    throw new Error(why);
  }
  const row = await instagram.send(account, full);
  if (row.status !== 'sent') throw new Error(row.reason || 'Instagram did not accept the message.');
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
  const body = (text) => flowEngine.renderBody(text, contact);

  if (node.type === 'send_text' || node.type === 'capture_reply') {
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
    if (!kind || !/^https:\/\//i.test(c.media_url || '')) throw new Error('This media step needs an https link to an image, video or document.');
    await send(chat, { channel: 'dm', body: '', file: { kind, url: c.media_url } });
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

module.exports = { executeNode, igContact, igChat, contactFor, NO_CONTACT };
