// Multi-step, branching, stateful automation - replaces automationEngine.js
// as metaWebhook.js's entry point (see routes/metaWebhook.js). automationEngine
// itself is unchanged in shape and is still exactly what runs when there's no
// active flow for a contact, or when a rule sends free text rather than
// starting a flow - this module wraps it, rather than duplicating its
// matching logic.
//
// automationEngine.js lazily requires this module (inside its evaluate()
// function body, not at top level) to start a flow when a matched rule has
// flow_id set. That's a deliberate one-directional-at-load-time /
// circular-at-call-time require: this file requires automationEngine at the
// top (safe, automationEngine has no top-level dependency back on this
// file), and automationEngine only reaches back into this file once both
// modules have already finished loading - the standard CommonJS fix for a
// two-way dependency between "the fallback" and "the thing it falls back
// from."
//
// Concurrency: every write to contact_flow_state goes through
// contactFlowStateRepo.create (an INSERT that relies on migration 023's
// partial unique index to reject a second concurrent flow-start for the
// same contact) or .advance (a compare-and-swap UPDATE keyed on
// current_node_id + version). Nothing in this file holds a Postgres lock
// across a Meta API call: a run is claimed first ('processing', see claim()),
// then its steps are executed, then the result is saved - exactly
// broadcastRunner's claim -> send -> finalize shape. Whoever loses the claim
// sends nothing. isRunning notes each step in the run's journal before it is
// executed, so a pass cut off by a restart is picked up by flowRunner
// (resumeRun) without repeating a step that may already be out.
const automationEngine = require('./automationEngine');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const contactFlowStateRepo = require('../repositories/contactFlowStateRepo');
const flowEventsRepo = require('../repositories/flowEventsRepo');
const consentRepo = require('../repositories/consentRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const contactAttributesRepo = require('../repositories/contactAttributesRepo');
const contactAttributeValuesRepo = require('../repositories/contactAttributeValuesRepo');
const contactTagsRepo = require('../repositories/contactTagsRepo');
const tagsRepo = require('../repositories/tagsRepo');
const contactsRepo = require('../repositories/contactsRepo');
const { evaluateCondition } = require('../utils/flowCondition');
const { tapOf } = require('../utils/igLinkButtons');
const { listSections, pickPath } = require('../utils/flowSteps');
const flowHttp = require('../utils/flowHttp');
const flowFiles = require('./flowFiles');
const { phoneOnly } = require('../utils/waAddress');
const chatsRepo = require('../repositories/chatsRepo');
const chatNotesRepo = require('../repositories/chatNotesRepo');
const teamMembersRepo = require('../repositories/teamMembersRepo');
const clientsRepo = require('../repositories/clientsRepo');
const emailService = require('../utils/emailService');
const messagingService = require('../services/messagingService');
const formSender = require('./formSender');
const whatsappFlowsRepo = require('../repositories/whatsappFlowsRepo');
const sequencesRepo = require('../repositories/sequencesRepo');
const { flowIdFromToken } = require('../utils/whatsappFlowTemplates');
const { resolveParamValues, buildTemplateComponents, unmappedParams } = require('../utils/templateParamMapping');
const { contactVariables, renderVariables } = require('../utils/renderVariables');
const { validateContactAttributeValue } = require('../utils/validate');
const { isTransientMetaError } = require('../utils/metaSendThrottle');
const { MESSAGE_ERROR_MESSAGES } = require('../utils/metaMessageErrorMessages');
const { choiceOf, asksEmail, answerTo, skipsEmail } = require('../utils/igMatch');

// Node types that don't wait for a reply - after executing, the engine
// follows the node's single 'always' edge automatically, in the same pass
// (no separate inbound event needed to continue). send_template joins
// send_text/action here rather than waiting: this engine doesn't route on
// template QUICK_REPLY button clicks (a separate webhook shape from
// send_interactive_buttons' free-form buttons - scoped out, see the plan's
// "needs its own spike" note on template button-edge routing), so a
// send_template node has nothing to wait for. Anything not in this set
// pauses here and persists that as the contact's resting state - either
// waiting for a reply (send_interactive_buttons, capture_reply) or waiting
// for time to pass (delay, handled as its own case in runToRest since it always pauses
// unconditionally, never advances in the same pass).
const AUTO_ADVANCE_TYPES = new Set(['send_text', 'send_template', 'action', 'send_media', 'notify_team']);
// Action kinds that change the contact's tags or fields (mc-1).
const TAG_FIELD_ACTIONS = new Set(['add_tag', 'assign_tag', 'remove_tag', 'set_field', 'clear_field']);

// Which flow_edges.condition_type values make sense on an edge FROM a given
// node type - the write-time half of the guarantee flowEdgesRepo's ordering
// is the runtime half of (see its module comment). A 'keyword' edge hanging
// off a 'delay' node can never evaluate (delay never sees an inbound
// event), same for 'button_id'/'default' off any auto-advance type; 'end'
// takes no edges at all since it's terminal. Used by
// routes/automationFlows.js to reject a bad edge at creation, not by the
// engine itself (runToRest/resolveInboundEdge already only ever look for
// the specific edge type that's meaningful for the node they're at).
const LEGAL_EDGE_TYPES_BY_NODE_TYPE = {
  send_interactive_buttons: new Set(['button_id', 'keyword', 'default', 'timeout']),
  delay: new Set(['always']),
  send_text: new Set(['always']),
  send_template: new Set(['always']),
  action: new Set(['always']),
  end: new Set([]),
  // Doesn't branch on WHAT the contact replied with (that's
  // send_interactive_buttons' job) - it accepts anything as the captured
  // value and always continues via 'always'; 'timeout' is the same
  // optional "no reply arrived" escape hatch send_interactive_buttons has.
  capture_reply: new Set(['always', 'timeout']),
  // Sends a WhatsApp Form and waits for it to be submitted ('always'), with
  // the same optional 'timeout' escape hatch. Zero edges = send and finish.
  send_form: new Set(['always', 'timeout']),
  // Evaluated instantly, no send (mc-2): one branch per outcome.
  condition: new Set(['true', 'false']),
  // mc-3. A list waits like buttons: each row is a 'button_id' branch (a row
  // tap arrives as list_reply, normalised to a button click below).
  send_media: new Set(['always']),
  notify_team: new Set(['always']),
  send_list: new Set(['button_id', 'keyword', 'default', 'timeout']),
  randomizer: new Set(['path']),
  go_to_flow: new Set([]), // continues in the target flow
  http_request: new Set(['success', 'failure']), // mc-3b webhook
  // mc-6b, Instagram only: waits for a number like capture_reply ('always'),
  // 'timeout' = no reply in time or a second answer that isn't a number.
  ask_whatsapp_number: new Set(['always', 'timeout']),
  // mc-7a: classify uses 'path' per outcome + 'default' (none fits); extract and
  // answer use 'always'; every mode has 'failure' (gate closed, model error, refusal).
  ai_step: new Set(['path', 'default', 'always', 'failure']),
};

// Steps that send nothing and can simply be done again after a restart.
const REPEATABLE_TYPES = new Set(['condition', 'randomizer', 'go_to_flow', 'delay', 'end', 'ai_step', 'action']);
// An Instagram message held back by the hourly/daily limit is tried again this often.
const HOLD_MS = 5 * 60_000;
// A WhatsApp send Meta could not take for a moment (network, 5xx, rate limit) is
// tried again at this step after these waits, then the run stalls. Flow sends skip
// the background retry queue, so later steps never overtake it (automation-fix-plan.md B6).
const SEND_RETRY_MINUTES = [1, 2, 4];
// A send refused because of the WhatsApp number itself (not connected, expired
// login, locked, payment, quality) waits at that step and is tried again after
// these waits (the last repeats), so the run goes on once the number is fixed.
// After NUMBER_HOLD_MAX_MS it stops (decision D2: 7 days). Fix plan B7.
const NUMBER_HOLD_MINUTES = [15, 60, 180, 360];
const NUMBER_HOLD_MAX_MS = 7 * 24 * 60 * 60_000;
const NUMBER_PROBLEMS = {
  190: 'The WhatsApp connection has expired. Connect WhatsApp again in Settings.',
  368: 'Meta has temporarily restricted this WhatsApp account for a policy issue.',
  131031: 'Meta has locked this WhatsApp Business account.',
  131042: MESSAGE_ERROR_MESSAGES[131042],
  131048: MESSAGE_ERROR_MESSAGES[131048],
  131057: MESSAGE_ERROR_MESSAGES[131057],
  133010: MESSAGE_ERROR_MESSAGES[133010],
};
function numberProblem(err) {
  if (err.code === 'waba_not_connected') return 'No WhatsApp number is connected. Connect it in Settings.';
  return NUMBER_PROBLEMS[Number(err.metaError?.code)] || null;
}
// Several short messages in a row are one answer: an answer an Instagram automation did not
// understand is dealt with only after this much silence (flowRunner).
const SETTLE_MS = 4000;
// A tap on "I've followed" is one whole answer: only long enough for Instagram to notice a new follow.
const FOLLOW_SETTLE_MS = 2000;
// "Must follow first": how often a person who still does not follow is asked again.
const FOLLOW_ASKS = 3;

// A run of steps that never waits (sends, actions, conditions) is capped, so
// a condition that loops back to itself can't spin forever. Far above any
// real flow (the AI builder caps flows at 25 steps).
const MAX_STEPS_PER_RUN = 50;

// Who a run belongs to (mc-6): a WhatsApp contact, or an Instagram
// conversation. An Instagram "chat" is { channel: 'instagram', account,
// conversation, startEvent? }; its contact is the linked WhatsApp contact or a
// stand-in with id null (tag/field steps then skip, conditions read false).
const isInstagram = (chat) => chat?.channel === 'instagram';
// chat.isNew: the run's flow was published from the Instagram Automations page
// (automation_flows.published_at). Everything that asks again, waits or supersedes
// differently from the older flows looks at it.
const isPublished = async (db, clientId, flowId) => Boolean((await automationFlowsRepo.findById(db, clientId, flowId))?.published_at);
function subjectOf(contact, chat) {
  return isInstagram(chat) ? { contactId: null, igConversationId: chat.conversation.id } : { contactId: contact.id };
}

// Every stall records why and flags the chat for a person ("needs a person"),
// so the inbox alert fires instead of the customer waiting on nothing
// (automation-fix-plan.md B3). A failed flag never changes the stall.
// state: the run ({ flowId, id }).
async function recordStall(db, clientId, contact, chat, state, nodeId, detail) {
  await flowEventsRepo.record(db, { clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId, eventType: 'stalled', detail });
  if (!chat?.quietStart) await flagChat(db, clientId, chat, `Flow stopped: ${detail.error}`);
  return { nodeId, status: 'stalled' };
}

// Marks the chat "needs a person" with the reason, so the inbox alert fires.
async function flagChat(db, clientId, chat, text) {
  const reason = text.slice(0, 500);
  try {
    if (isInstagram(chat)) {
      // Keeps a reason Instagram set a moment ago in this pass (igFlowSteps).
      await db.query(`update ig_conversations set ai_handover_reason = $3, ai_handover_at = now()
        where client_id = $1 and id = $2 and (ai_handover_reason is null or ai_handover_at < now() - interval '1 minute')`,
        [clientId, chat.conversation.id, reason]);
    } else if (chat?.id) {
      await chatsRepo.update(db, clientId, chat.id, { ai_handover_reason: reason, ai_handover_at: new Date() });
    }
  } catch (err) {
    console.error('flowEngine: could not flag a stalled flow for a person:', err.message);
  }
}

function isEdgeTypeLegalForNode(nodeType, conditionType) {
  return (LEGAL_EDGE_TYPES_BY_NODE_TYPE[nodeType] || new Set()).has(conditionType);
}

// A node that pauses "is due" for one of two reasons, each following a
// different edge type - delay always fires its single unconditional edge;
// a waiting-for-reply node (send_interactive_buttons) fires its 'timeout'
// edge if the reply never came. Pure, so it's unit-testable
// (server/test/flowEngine.test.js) without needing a real due contact_flow_state row.
function dueEdgeType(nodeType) {
  return nodeType === 'delay' ? 'always' : 'timeout';
}

// Normalizes a raw Meta inbound message (plus the display body
// routes/metaWebhook.js already derived from it) into what edge-matching
// actually branches on. A button click's `text` is its title, purely for
// symmetry with the plain-text case - matching never uses it; button
// branches match buttonId, never the (editable) title.
function normalizeInboundEvent(msg, inboundBody) {
  const buttonReply = msg?.interactive?.button_reply || msg?.interactive?.list_reply;
  if (buttonReply) {
    return { kind: 'button_click', buttonId: buttonReply.id, buttonTitle: buttonReply.title, text: buttonReply.title };
  }
  return { kind: 'text', text: inboundBody || '' };
}

function normalizeKeyword(s) {
  return (s || '').trim().toLowerCase();
}

// {{variables}} in a step's text: utils/renderVariables.js (fix plan A4).
// executeNode loads the contact's field values once per step (withVariables);
// without them only {{customer_name}} / {{customer_phone}} are known.
function renderBody(body, contact) {
  return renderVariables(body, contact?.variables || contactVariables(contact), contact);
}

async function withVariables(db, clientId, contact) {
  if (!contact) return contact;
  const attributes = contact.id ? await contactAttributeValuesRepo.listForContact(db, clientId, contact.id) : [];
  return {
    ...contact,
    variables: contactVariables(contact, attributes),
    attributeValues: Object.fromEntries(attributes.map((a) => [a.attributeId, a.value])),
  };
}

// Pure - no DB, no network - deliberately, so it's unit-testable the same
// way templateSyncService.reconcileTemplates is (server/test/flowEngine.test.js).
// `edges` must already be in flowEdgesRepo.listForNode's order (default
// last) - this just walks them and returns the first structural match.
// 'always'/'timeout' edges are never matched here; those apply to
// auto-advance and the (Stage 4) timeout poller respectively, not to an
// inbound reply.
function resolveInboundEdge(edges, inboundEvent) {
  for (const edge of edges) {
    if (edge.condition_type === 'button_id') {
      if (inboundEvent.kind === 'button_click' && inboundEvent.buttonId === edge.condition_value) return edge;
    } else if (edge.condition_type === 'keyword') {
      if (inboundEvent.kind === 'text' && normalizeKeyword(inboundEvent.text) === normalizeKeyword(edge.condition_value)) return edge;
    } else if (edge.condition_type === 'default') {
      return edge;
    }
  }
  return null;
}

// Stores an inbound reply against a capture_reply node's configured
// contact attribute. Never throws and never blocks the flow from
// continuing - a captured value that doesn't match the attribute's
// declared type (e.g. a number attribute, free-text reply "twenty-five")
// is skipped rather than written, per contactAttributeValuesRepo's own
// documented assumption that a stored value already matches its
// attribute's type (item 9's segment filtering depends on that staying
// true). The outcome always rides along on the flow_event this call's
// caller records, so a skipped capture is still visible for debugging,
// never silently lost.
async function captureReply(db, clientId, contact, node, rawText) {
  const attributeId = node.config?.attribute_id;
  if (!attributeId) return { captured: false, reason: 'no_attribute_configured' };

  const attribute = await contactAttributesRepo.findById(db, clientId, attributeId);
  if (!attribute) return { captured: false, reason: 'attribute_no_longer_exists', attributeId };

  const value = (rawText || '').trim();
  if (!value) return { captured: false, reason: 'empty_reply', attributeId };
  if (!validateContactAttributeValue(attribute.type, value)) {
    return { captured: false, reason: 'value_does_not_match_attribute_type', attributeId, attributeType: attribute.type, value };
  }

  // An Instagram chat with no linked WhatsApp contact (mc-6): the answer stays
  // in the run log and the thread, nothing is saved.
  if (!contact?.id) return { captured: false, reason: 'no_linked_contact', attributeId, value };
  await contactAttributeValuesRepo.upsert(db, clientId, contact.id, attributeId, value);
  return { captured: true, attributeId, attributeName: attribute.name, value };
}

// Tag/field actions (build-docs/features/mc-1-flow-tags-fields.md). A
// thrown error here stalls the flow with this message (runToRest's catch),
// so every refusal says what to fix. assign_tag is the original kind, kept
// as an alias of add_tag so stored flows keep working; it used to overwrite
// contacts.tag_id and never write contact_tags.
async function executeTagOrFieldAction(db, clientId, contact, config) {
  const { kind } = config;
  if (kind === 'add_tag' || kind === 'assign_tag' || kind === 'remove_tag') {
    const tag = config.tag_id ? await tagsRepo.findById(db, clientId, config.tag_id) : null;
    if (!tag) throw new Error('The tag this step uses no longer exists.');
    if (kind === 'remove_tag') await contactTagsRepo.removeMany(db, clientId, [contact.id], tag.id);
    else await contactTagsRepo.attach(db, clientId, contact.id, tag.id);
    return;
  }
  const attribute = config.attribute_id ? await contactAttributesRepo.findById(db, clientId, config.attribute_id) : null;
  if (!attribute) throw new Error('The contact field this step uses no longer exists.');
  if (kind === 'clear_field') {
    await contactAttributeValuesRepo.remove(db, clientId, contact.id, attribute.id);
    return;
  }
  const value = renderBody(config.value, contact).trim();
  if (!value) throw new Error(`No value to save into "${attribute.name}".`);
  if (!validateContactAttributeValue(attribute.type, value)) {
    throw new Error(`"${value}" is not a valid ${attribute.type} for "${attribute.name}".`);
  }
  await contactAttributeValuesRepo.upsert(db, clientId, contact.id, attribute.id, value);
}

async function executeAction(db, clientId, contact, node, chat) {
  const { kind } = node.config || {};
  if (TAG_FIELD_ACTIONS.has(kind)) {
    if (!contact?.id) throw new Error('This chat has no contact to update.');
    await executeTagOrFieldAction(db, clientId, contact, node.config);
  } else if (kind === 'set_opt_in') {
    // consentRepo manages its own transaction and is deliberately not
    // db-first (see its module comment) - always called on the privileged
    // pool here, same as every other flowEngine call (metaWebhook.js is the
    // only caller, on `pool`).
    //
    // Consent hardening Phase 1, behaviour change accepted by direct
    // instruction: opted_in is sticky-blocked against an already-opted-out
    // contact (consentRepo.ConsentBlockedError). No special handling here -
    // it propagates like any other action-node failure, and runToRest's
    // existing generic catch records a 'stalled' flow_event with the real
    // reason and stops the flow at this node, rather than this node
    // silently overwriting a real opt-out the way it used to.
    await consentRepo.recordEvent(clientId, contact.id, {
      event: node.config.opt_in_event,
      source: 'flow',
      evidence: { flow_node_id: node.id },
    });
  } else if (kind === 'human_handoff') {
    // Sets the chat's "needs a person" state (mc-3), the same flag the AI
    // assistant's handover uses: shown in the inbox, cleared when a person
    // replies, assigns or resolves the chat.
    if (chat?.id) {
      await chatsRepo.update(db, clientId, chat.id, {
        ai_handover_reason: String(node.config.reason || '').trim() || 'The bot flow handed this chat to your team',
        ai_handover_at: new Date(),
      });
    }
  } else if (kind === 'subscribe_sequence' || kind === 'unsubscribe_sequence') {
    // MC-5. Only an active sequence takes new contacts; someone already in it
    // stays where they are.
    if (!contact?.id) throw new Error('This chat has no contact to enrol.');
    const sequence = node.config.sequence_id ? await sequencesRepo.findById(db, clientId, node.config.sequence_id) : null;
    if (!sequence) throw new Error('The sequence this step uses no longer exists.');
    if (kind === 'unsubscribe_sequence') {
      await sequencesRepo.unenrol(db, clientId, sequence.id, [contact.id], 'Removed by a bot flow');
    } else {
      if (sequence.status !== 'active') throw new Error(`The sequence "${sequence.name}" is not active, so no one can join it.`);
      await sequencesRepo.enrol(db, clientId, sequence.id, [contact.id], 'flow');
    }
  } else {
    throw new Error(`flowEngine: unsupported action kind "${kind}"`);
  }
}

// Webhook step (mc-3b): calls the client's URL (utils/flowHttp.js guards it)
// and saves chosen answer values into contact fields. Never throws: any
// failure becomes the 'failure' branch. Values that don't fit their field's
// type are skipped, like capture_reply. The returned detail is what the run
// log keeps - no bodies, no header values.
async function runHttpStep(db, clientId, contact, node) {
  const c = node.config || {};
  const res = await flowHttp.callHttp(c, contact);
  const detail = { method: c.method, host: res.host || null, status: res.status ?? null, saved: [], skipped: [] };
  let ok = res.ok;
  let error = res.error || null;
  const saves = Array.isArray(c.save) ? c.save : [];
  if (ok && saves.length && res.json === null) { ok = false; error = 'The answer is not JSON, so nothing could be saved.'; }
  if (ok && saves.length) {
    if (!contact?.id) {
      detail.skipped.push({ path: '*', reason: 'no contact' });
    } else {
      for (const s of saves) {
        const raw = flowHttp.getPath(res.json, s.path);
        if (raw === undefined || raw === null || typeof raw === 'object') { detail.skipped.push({ path: s.path, reason: 'not in the answer' }); continue; }
        const attribute = await contactAttributesRepo.findById(db, clientId, s.attribute_id);
        const value = String(raw);
        if (!attribute) { detail.skipped.push({ path: s.path, reason: 'field deleted' }); continue; }
        if (!validateContactAttributeValue(attribute.type, value)) { detail.skipped.push({ path: s.path, reason: `not a valid ${attribute.type}` }); continue; }
        await contactAttributeValuesRepo.upsert(db, clientId, contact.id, attribute.id, value);
        detail.saved.push(attribute.name);
      }
    }
  }
  return { ok, detail: { ...detail, ok, error } };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// notify_team (mc-3): an internal note in the chat (shown in the inbox, the
// chosen team member @mentioned) plus an email to that member, or to the
// account owner. Nothing is sent to the customer. The email is best effort:
// a mail failure never stops the flow, the note is the record.
async function notifyTeam(db, clientId, contact, chat, node) {
  const memberId = node.config?.team_member_id || null;
  const member = memberId ? await teamMembersRepo.findById(db, clientId, memberId) : null;
  if (memberId && !member) throw new Error('The team member this step notifies no longer exists.');
  const message = renderBody(node.config.message, contact).trim();
  if (!message) throw new Error('No message set for your team.');
  if (chat?.id) await chatNotesRepo.create(db, clientId, chat.id, { body: `Bot flow: ${message}`, mentions: member ? [member.id] : [] });
  const to = member?.email || (await clientsRepo.findById(db, clientId))?.email;
  if (!to) return;
  const phone = phoneOnly(contact?.phone);
  const who = contact?.name && phone && contact.name !== phone
    ? `${contact.name} (${phone})` : (phone || contact?.name || 'A customer');
  const link = process.env.APP_URL ? `<p><a href="${escapeHtml(process.env.APP_URL)}/#chat">Open the inbox</a></p>` : '';
  try {
    await emailService.sendEmail({
      to, subject: `Wasi: ${who} needs your attention`,
      html: `<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p><p>Customer: ${escapeHtml(who)}</p>${link}`,
    });
  } catch (err) {
    console.warn('flowEngine: notify_team email failed:', err.message);
  }
}

// Sends/acts for one node. send_template is a valid flow_nodes.type value
// (migration 023) but has no case here yet - Stage 5 adds it. Until then, a
// a node type this engine doesn't know about throws here, which runToRest
// catches and turns into a 'stalled' state - a safe failure (nothing sent,
// nothing silently skipped), not a crash.
async function executeNode(db, clientId, contact, chat, node) {
  contact = await withVariables(db, clientId, contact);
  if (node.type === 'send_text' || node.type === 'capture_reply') {
    // capture_reply's send side is identical to send_text - it's the SAME
    // prompt-then-wait shape, the only difference is what happens to the
    // reply once it arrives (see captureReply() below, called from evaluate()).
    await messagingService.sendChatMessage(db, clientId, chat, { type: 'text', body: renderBody(node.config.body, contact), retryTransient: false });
  } else if (node.type === 'send_interactive_buttons') {
    return messagingService.sendChatMessage(db, clientId, chat, {
      type: 'interactive',
      body: renderBody(node.config.body, contact),
      buttons: node.config.buttons, retryTransient: false,
    });
  } else if (node.type === 'send_form') {
    // Same rules as the chat's Send form button (24h window, else the
    // form's approved template) - services/formSender.js.
    const form = node.config?.form_id ? await whatsappFlowsRepo.findById(db, clientId, node.config.form_id) : null;
    await formSender.sendForm(db, clientId, chat, form, {
      body: renderBody(node.config?.body, contact) || 'Please fill in this form.',
      cta: node.config?.cta || 'Open form', retryTransient: false,
    });
  } else if (node.type === 'send_template') {
    await executeSendTemplate(db, clientId, contact, chat, node);
  } else if (node.type === 'send_media') {
    // Same path as the Hub API's media sends: fetched once per file and
    // number (mediaHeaderService.uploadOnce), 24h window enforced there.
    const c = node.config || {};
    await messagingService.sendChatMessage(db, clientId, chat, {
      type: c.media_type, mediaUrl: (await flowFiles.mediaForSend(clientId, c)).url,
      caption: renderBody(c.caption, contact) || undefined, filename: c.filename || undefined, retryTransient: false,
    });
  } else if (node.type === 'send_list') {
    return messagingService.sendChatMessage(db, clientId, chat, {
      type: 'interactive', body: renderBody(node.config.body, contact),
      button: node.config.button, sections: listSections(node.config), retryTransient: false,
    });
  } else if (node.type === 'notify_team') {
    await notifyTeam(db, clientId, contact, chat, node);
  } else if (node.type === 'action') {
    await executeAction(db, clientId, contact, node, chat);
  } else if (node.type === 'delay' || node.type === 'end' || node.type === 'ai_step') {
    // no-op - delay has nothing to send, it just pauses (runToRest sets
    // due_at); 'end' is terminal, runToRest treats reaching it as completion
  } else {
    throw new Error(`flowEngine: node type "${node.type}" is not yet supported by the engine`);
  }
}

// Same param-mapping shape and resolution as broadcasts (build plan
// priority fix) - node.config.paramMappings is { [paramName]: {source,
// field, value} }, reusing utils/templateParamMapping.js rather than a
// second implementation. Unlike broadcasts, there's no dedicated
// creation-time coverage check yet (Stage 6's editor is what should enforce
// every {{param}} has a mapping before a flow can go 'active') - an
// unmapped param here just resolves to '' via resolveParamValues' own
// fallback and sends with it blank, which Meta will likely reject; that
// surfaces as a normal 'stalled' state via runToRest's catch, not a crash.
async function executeSendTemplate(db, clientId, contact, chat, node) {
  const template = await messageTemplatesRepo.findByNameAndClient(db, clientId, node.config.templateName);
  // Real bug, fixed (same fix as apiV1Messages.js/broadcastRunner.js): this
  // used to prefer node.config.templateLanguage, falling back to a
  // hardcoded 'en_US' - but no flow-builder UI (root app or the standalone
  // flow-editor) has ever written templateLanguage into a node's config
  // (confirmed by reading both editors' Send Template node config
  // builders), so the fallback fired unconditionally in every real flow,
  // same silent-failure class a read-only production check confirmed for
  // Sirah Digital and Wasi Demo Client's non-en_US templates. `template`
  // is already fetched right above for templateComponents - its real
  // `language` column is what should have been used all along, not a
  // config field nothing ever populates.
  if (!template) {
    // No local row at all (e.g. the template was deleted after this flow
    // was built) - there is no reasonable language to guess, and sending
    // one anyway would just reproduce the exact silent-failure class this
    // fix closes. Throwing here surfaces as a real, clear 'stalled' state
    // via runToRest's existing catch (same mechanism this function's own
    // header comment already documents for an unmapped-param send Meta
    // rejects), not a crash - better than a vague Meta-side rejection later.
    throw new Error(`Template "${node.config.templateName}" not found locally - cannot determine its real approved language to send correctly.`);
  }
  const missing = unmappedParams(template, node.config.paramMappings);
  if (missing.length) throw new Error(`Template "${template.name}" has no value for {{${missing.join('}}, {{')}}}. Open this step and choose where each one comes from.`);
  const templateComponents = buildTemplateComponents(template, resolveParamValues(node.config.paramMappings, contact, contact?.attributeValues));
  await messagingService.sendChatMessage(db, clientId, chat, {
    type: 'template',
    templateName: node.config.templateName,
    templateLanguage: template.language,
    templateComponents,
    headerMediaAssetId: node.config.headerMediaAssetId,
    retryTransient: false,
  });
}

// Executes nodes starting at startNodeId, following 'always' edges
// automatically for auto-advance types, until reaching a node that waits
// for a reply, a terminal 'end', a node with no outgoing edge (implicit
// end), or a failed send/action. Returns the resting state to persist -
// does NOT touch contact_flow_state itself, so the caller can distinguish
// "starting a new flow" (INSERT) from "continuing one" (CAS UPDATE) without
// this function needing to know which.
//
// fallbackNodeId is the contact's own current_node_id at the moment this
// call started (defaults to startNodeId, correct for startFlow's brand-new
// row - see its comment on why that specific race is already prevented
// elsewhere). It exists because startNodeId - or a later node reached by
// following an 'always' edge - can legitimately not exist: only a
// contact's CURRENT node is FK-protected against deletion (migration
// 023_automation_flows.js's current_node_id has no onDelete, so Postgres
// blocks that one specific delete); a node one hop further along a chain
// has no such protection and can be deleted out from under an in-flight
// advance. flowNodesRepo.findById returns null, not a throw, for a missing
// row - without this fallback, that null would either be dereferenced
// directly (a crash) or get written into contact_flow_state.current_node_id
// (NOT NULL, so that's a second, different crash) instead of leaving the
// contact at the real node they're still safely on.
// What a condition step can check about the contact, read fresh (a step
// earlier in this same run may have just changed a tag or field). Tags count
// from either source, like tag broadcasts (broadcastRecipientsRepo).
async function loadConditionFacts(db, clientId, contact, config, chat) {
  const subjects = new Set((config?.rules || []).map((r) => r.subject));
  const facts = { tagIds: new Set(), fields: new Map(), attributes: new Map(), optIn: 'unknown', hasWhatsappNumber: false };
  const row = contact?.id ? await contactsRepo.findById(db, clientId, contact.id) : null;
  facts.hasWhatsappNumber = Boolean(row && phoneOnly(row.phone))
    || (subjects.has('has_whatsapp_number') && isInstagram(chat) && await require('./igFlowSteps').gaveWhatsappNumber(db, clientId, chat.conversation));
  if (!row) return facts;
  facts.optIn = row.opt_in_status || 'unknown';
  if (subjects.has('tag')) {
    if (row.tag_id) facts.tagIds.add(row.tag_id);
    for (const t of await contactTagsRepo.listForContact(db, clientId, row.id)) facts.tagIds.add(t.id);
  }
  if (subjects.has('field')) {
    for (const a of await contactAttributesRepo.list(db, clientId)) facts.attributes.set(a.id, { name: a.name, type: a.type });
    for (const v of await contactAttributeValuesRepo.listForContact(db, clientId, row.id)) facts.fields.set(v.attributeId, v.value);
  }
  return facts;
}

// go_to_flow switches the run into another flow; the returned resting state
// then carries that flowId so the caller moves contact_flow_state with it.
// `run`: { id, version } the claimed row's version, { skip } the first step was cut
// off after it began (not executed again), { held } it was held before. Filled
// in for the caller: { reached } a message went out, { error } why it stalled,
// { heldBy } the limit it now waits for.
async function runToRest(db, clientId, contact, chat, flowId, startNodeId, fallbackNodeId = startNodeId, run = {}) {
  const state = Object.assign(run, { flowId });
  if (isInstagram(chat)) chat.isNew = await isPublished(db, clientId, flowId);
  const rest = await runSteps(db, clientId, contact, chat, state, startNodeId, fallbackNodeId);
  return state.flowId === flowId ? rest : { ...rest, flowId: state.flowId };
}

// How an Instagram run started, for the journal: what a pass that takes over must still know.
const startOf = (chat, eventId = chat?.startEvent?.id) => ({
  ...(eventId ? { eventId } : {}), ...(eventId && chat?.startRuleId ? { ruleId: chat.startRuleId } : {}), ...(chat?.firstWaits ? { first: true } : {}),
  ...(chat?.left ? { left: chat.left } : {}),
});
// chat.left: the run this person was in before this start. It is over once the first message
// of the new one was accepted; a refused start puts it back. Held: decided when that goes out.
async function settleLeft(db, clientId, chat, { refused = false, held = false } = {}) {
  if (!chat?.left || held) return;
  const id = chat.left;
  chat.left = null;
  if (!(refused && await contactFlowStateRepo.putBack(db, clientId, id))) await contactFlowStateRepo.leftBehind(db, clientId, id);
}
const firstAt = (chat, result) => (result?.first && chat?.isNew ? { context: { first: true } } : {});

function timeoutAt(node, edges) {
  const minutes = Number(node.config?.timeout_minutes);
  return edges.some((e) => e.condition_type === 'timeout') && Number.isFinite(minutes) ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
}

// The one way on from a "must follow first" step.
const followedEdge = (node, edges) => edges.find((e) => e.condition_type === 'button_id' && e.condition_value === node.config?.buttons?.[0]?.id);
// Where a question goes on without an answer: its own branch. Without an email they still get
// the rest: nobody is stuck at that question.
const unansweredEdge = (node, edges) => edges.find((e) => e.condition_type === 'timeout') || (asksEmail(node) && edges.find((e) => e.condition_type === 'always')) || null;

const INTERRUPTED = 'Wasi restarted while this step was being sent. It may have gone out, so it was not sent again.';

async function runSteps(db, clientId, contact, chat, state, startNodeId, fallbackNodeId) {
  let node = await flowNodesRepo.findById(db, clientId, startNodeId);
  let lastRealNodeId = fallbackNodeId;
  let steps = 0;

  while (true) {
    // A run ended from outside while this pass was going (opt-out, a person
    // took over: contactFlowStateRepo.endActive), or picked up by another pass,
    // does nothing more.
    const eventId = chat?.startEvent?.id || state.skip?.eventId;
    const at = node && { nodeId: node.id, flowId: state.flowId, started: !REPEATABLE_TYPES.has(node.type), ...startOf(chat, eventId) };
    if (node && !(await contactFlowStateRepo.isRunning(db, clientId, subjectOf(contact, chat), { version: state.version, at }))) {
      return { nodeId: lastRealNodeId, status: 'cancelled' };
    }
    const interrupted = state.skip ? INTERRUPTED : null;
    const wasFirst = Boolean(state.skip?.eventId || state.skip?.first);
    const pausedForDm = wasFirst && node?.type === 'send_text';
    state.skip = null;
    if (node && ++steps > MAX_STEPS_PER_RUN) {
      return recordStall(db, clientId, contact, chat, state, node.id,
        { error: `Stopped after ${MAX_STEPS_PER_RUN} steps without waiting for the customer - the flow probably loops back on itself.` });
    }
    if (node?.type === 'condition') {
      let outcome;
      try {
        outcome = evaluateCondition(node.config, await loadConditionFacts(db, clientId, contact, node.config, chat));
      } catch (err) {
        return recordStall(db, clientId, contact, chat, state, node.id, { error: err.message });
      }
      await flowEventsRepo.record(db, {
        clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id,
        eventType: 'condition_evaluated', detail: outcome,
      });
      lastRealNodeId = node.id;
      const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
      const branch = edges.find((e) => e.condition_type === String(outcome.result));
      if (!branch) return { nodeId: node.id, status: 'completed' }; // no branch for this outcome = end
      node = await flowNodesRepo.findById(db, clientId, branch.to_node_id);
      continue;
    }
    if (node?.type === 'randomizer') {
      const path = pickPath(node.config?.paths || []);
      await flowEventsRepo.record(db, {
        clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id,
        eventType: 'path_chosen', detail: { pathId: path?.id ?? null, label: path?.label ?? null },
      });
      lastRealNodeId = node.id;
      const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
      const branch = path && edges.find((e) => e.condition_type === 'path' && e.condition_value === path.id);
      if (!branch) return { nodeId: node.id, status: 'completed' }; // no branch for this path = end
      node = await flowNodesRepo.findById(db, clientId, branch.to_node_id);
      continue;
    }
    if (node?.type === 'http_request' && !interrupted && !chat?.inRunner) {
      // Never inside Meta's webhook request (up to 10 s a call): flowRunner
      // runs it on its next tick, within about 5 s (fix plan B8, TC-0570).
      return { nodeId: node.id, status: 'active', dueAt: new Date().toISOString(), context: { at: { ...at, started: false } } };
    }
    if (node?.type === 'http_request') {
      const { ok, detail } = interrupted ? { ok: false, detail: { ok: false, error: interrupted } } : await runHttpStep(db, clientId, contact, node);
      await flowEventsRepo.record(db, {
        clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id, eventType: 'http_requested', detail,
      });
      lastRealNodeId = node.id;
      const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
      const branch = edges.find((e) => e.condition_type === (ok ? 'success' : 'failure'));
      if (!branch) return { nodeId: node.id, status: 'completed' }; // no branch for this outcome = end
      node = await flowNodesRepo.findById(db, clientId, branch.to_node_id);
      continue;
    }
    if (node?.type === 'go_to_flow') {
      const target = node.config?.flow_id ? await automationFlowsRepo.findById(db, clientId, node.config.flow_id) : null;
      const sameChannel = target && (target.channel || 'whatsapp') === (isInstagram(chat) ? 'instagram' : 'whatsapp');
      const entry = sameChannel && target.status === 'active' && target.entry_node_id ? await flowNodesRepo.findById(db, clientId, target.entry_node_id) : null;
      if (!entry) {
        return recordStall(db, clientId, contact, chat, state, node.id, {
          error: !target ? 'The flow this step goes to no longer exists.'
            : !sameChannel ? `The flow "${target.name}" is for another channel.`
              : `The flow "${target.name}" is not active, or has no first step.`,
        });
      }
      await flowEventsRepo.record(db, {
        clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id,
        eventType: 'flow_jumped', detail: { toFlowId: target.id, toFlowName: target.name },
      });
      state.flowId = target.id;
      if (isInstagram(chat)) chat.isNew = Boolean(target.published_at);
      lastRealNodeId = entry.id;
      node = entry;
      continue;
    }
    if (!node) {
      return recordStall(db, clientId, contact, chat, state, lastRealNodeId,
        { error: 'The next node in this flow no longer exists - it was likely deleted while this contact was mid-flow.' });
    }

    let result;
    try {
      if (isInstagram(chat)) chat.step = { nodeId: node.id, sent: 0 };
      result = interrupted ? { interrupted, pause: pausedForDm, first: wasFirst } : isInstagram(chat)
        ? await require('./igFlowSteps').executeNode(db, clientId, contact, chat, node)
        : await executeNode(db, clientId, contact, chat, node);
    } catch (err) {
      if (err.code === 'ig_limit') { // stays at this step, which flowRunner tries again (resumeRun)
        if (!state.held) {
          await flowEventsRepo.record(db, {
            clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id, eventType: 'entered', detail: { held: err.message },
          });
        }
        state.heldBy = err.message;
        return { nodeId: node.id, status: 'active', dueAt: new Date(Date.now() + HOLD_MS).toISOString(), context: { at: { ...at, started: false }, held: true } };
      }
      if (err.code === 'ig_opted_out') {
        await contactFlowStateRepo.endActive(db, clientId, subjectOf(contact, chat), 'opted_out');
        return { nodeId: node.id, status: 'cancelled' };
      }
      const problem = !isInstagram(chat) && !interrupted && numberProblem(err);
      if (problem) {
        const since = state.heldSince || new Date().toISOString();
        if (Date.now() - Date.parse(since) >= NUMBER_HOLD_MAX_MS) {
          return recordStall(db, clientId, contact, chat, state, node.id,
            { error: `WhatsApp could not send for 7 days: ${problem}`, code: err.code, metaCode: err.metaError?.code });
        }
        const holds = (state.holds || 0) + 1;
        if (!state.heldSince) {
          await flowEventsRepo.record(db, {
            clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id, eventType: 'entered', detail: { held: problem },
          });
          await flagChat(db, clientId, chat, `Flow paused: ${problem} It continues by itself once this is fixed.`);
        }
        const minutes = NUMBER_HOLD_MINUTES[Math.min(holds, NUMBER_HOLD_MINUTES.length) - 1];
        return { nodeId: node.id, status: 'active', dueAt: new Date(Date.now() + minutes * 60_000).toISOString(), context: { at: { ...at, started: false }, held: true, heldSince: since, holds } };
      }
      if (!isInstagram(chat) && !interrupted && isTransientMetaError(err)) {
        const tries = (state.tries || 0) + 1;
        if (tries > SEND_RETRY_MINUTES.length) {
          return recordStall(db, clientId, contact, chat, state, node.id,
            { error: `WhatsApp could not take this message after ${tries} tries: ${err.message}`, code: err.code });
        }
        await flowEventsRepo.record(db, {
          clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id, eventType: 'entered',
          detail: { retrying: err.message, attempt: tries },
        });
        return { nodeId: node.id, status: 'active', dueAt: new Date(Date.now() + SEND_RETRY_MINUTES[tries - 1] * 60_000).toISOString(), context: { at: { ...at, started: false }, held: true, tries } };
      }
      state.error = err.message;
      // Outside the 24-hour window a free-form step sends its fallback
      // template instead, and the run ends there: the reply starts fresh
      // (automation-fix-plan.md B4).
      const fallback = node.config?.window_template;
      if (err.code === 'session_window_closed' && !isInstagram(chat) && fallback?.templateName) {
        try {
          await executeSendTemplate(db, clientId, contact, chat, { id: node.id, config: fallback });
        } catch (fallbackErr) {
          return recordStall(db, clientId, contact, chat, state, node.id,
            { error: `The 24-hour window had closed and the fallback template failed: ${fallbackErr.message}`, code: fallbackErr.code });
        }
        await flowEventsRepo.record(db, {
          clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id,
          eventType: 'completed', detail: { windowFallback: fallback.templateName },
        });
        return { nodeId: node.id, status: 'completed' };
      }
      return recordStall(db, clientId, contact, chat, state, node.id, { error: err.message, code: err.code });
    }

    await flowEventsRepo.record(db, {
      clientId, ...subjectOf(contact, chat), runId: state.id, flowId: state.flowId, nodeId: node.id,
      eventType: node.type === 'end' ? 'completed' : 'entered',
      ...(result?.skipped ? { detail: { skipped: result.skipped } } : {}),
      ...(result?.interrupted ? { detail: { interrupted: result.interrupted } } : {}),
      ...(result?.unknown ? { detail: { noAnswer: true } } : {}), // Instagram never said whether it went out
      ...(result?.id ? { detail: { messageId: result.id } } : {}), // whose buttons these are (stepOfMessage)
    });
    state.held = false;
    if (!REPEATABLE_TYPES.has(node.type) && node.type !== 'notify_team') {
      if (!result?.goOn) state.reached = true;
      if (!result?.skipped) await settleLeft(db, clientId, chat);
    }
    lastRealNodeId = node.id;
    if (result?.goOn) { // nothing to ask: as if they had tapped "I've followed", or answered
      const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
      const next = asksEmail(node) ? edges.find((e) => e.condition_type === 'always') : followedEdge(node, edges);
      if (!next) return { nodeId: node.id, status: 'completed' };
      node = await flowNodesRepo.findById(db, clientId, next.to_node_id);
      continue;
    }
    // Instagram comment start (mc-6): the first message went as the comment's
    // private reply; nothing more may be sent until the person DMs back, so
    // the run rests here and their DM continues it (continueActiveFlow).
    if (result?.pause) {
      const next = (await flowEdgesRepo.listForNode(db, clientId, node.id)).find((e) => e.condition_type === 'always');
      if (!next) return { nodeId: node.id, status: 'completed' }; // one-message flow: nothing to wait for
      return { nodeId: node.id, status: 'active', waitingSince: new Date().toISOString(), ...firstAt(chat, result) };
    }

    // End, and Hand off: once the chat is handed to a person, no later step
    // of this flow runs (fix plan A3).
    if (node.type === 'end' || (node.type === 'action' && node.config?.kind === 'human_handoff')) {
      return { nodeId: node.id, status: 'completed' };
    }
    if (node.type === 'ai_step') {
      // mc-7a: rests until flowRunner's next tick, which makes the model call
      // (advanceDueNode -> aiFlowStep.run). The webhook never waits on a model.
      return { nodeId: node.id, status: 'active', dueAt: new Date().toISOString() };
    }
    if (node.type === 'delay') {
      // Always pauses unconditionally - never advances in this same pass,
      // unlike AUTO_ADVANCE_TYPES. flowRunner.js's tick is the only thing
      // that ever moves a contact off a delay node, once due_at arrives.
      const minutes = Number(node.config?.duration_minutes);
      const dueAt = new Date(Date.now() + (Number.isFinite(minutes) ? minutes : 0) * 60_000).toISOString();
      return { nodeId: node.id, status: 'active', dueAt };
    }
    if (!AUTO_ADVANCE_TYPES.has(node.type)) {
      // Waits for a reply (send_interactive_buttons). Also sets due_at if
      // this node defines a 'timeout' edge and a timeout_minutes config -
      // both are required together; a timeout edge with no duration (or
      // vice versa) is treated as "no timeout configured" rather than
      // guessing a default, since Stage 6's editor is what should enforce
      // they're set together at save time.
      const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
      // A form with nowhere to continue is "send and finish", not a contact
      // parked in this flow forever (which would block every other flow).
      if (node.type === 'send_form' && !edges.length) return { nodeId: node.id, status: 'completed' };
      return { nodeId: node.id, status: 'active', waitingSince: new Date().toISOString(), dueAt: timeoutAt(node, edges), ...firstAt(chat, result) };
    }

    const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
    const alwaysEdge = edges.find((e) => e.condition_type === 'always');
    if (!alwaysEdge) {
      return { nodeId: node.id, status: 'completed' }; // no outgoing edge = implicit end
    }
    node = await flowNodesRepo.findById(db, clientId, alwaysEdge.to_node_id);
  }
}

// Called from automationEngine.js when a matched rule has flow_id set.
// flow.status !== 'active' is checked by the caller, not here.
//
// Returns { started: true } when a flow actually ran for this contact, or
// { started: false, reason } when nothing did ('no_entry_node': a draft flow
// with nothing to run; 'already_active': a concurrent trigger got there
// first, so a flow already owns this contact's conversation). Before unit
// 0.3 this returned undefined and every caller ignored it; the distinction
// exists so automationEngine can tell the AI agent's gate whether a flow
// engaged (docs/ai-agent/SPEC.md section 7, gate 5).
// { started: false, reason: 'first_message_failed', error }: the run stopped
// before anything reached the person (refused, comment deleted); it is kept as
// 'stalled' with the reason in its events. { started: true, held }: the first
// message waits for room in the Instagram limit.
async function startFlow(db, clientId, contact, chat, flow) {
  if (!flow.entry_node_id) return { started: false, reason: 'no_entry_node' }; // draft flow with no entry node - nothing to run

  if (chat?.left && !(await contactFlowStateRepo.setAside(db, clientId, chat.left))) chat.left = null; // ended meanwhile
  let state;
  try {
    state = await contactFlowStateRepo.create(db, {
      clientId, ...subjectOf(contact, chat), flowId: flow.id, currentNodeId: flow.entry_node_id, status: 'processing', startEventId: chat?.startedBy || null,
      context: { at: { nodeId: flow.entry_node_id, flowId: flow.id, started: false, ...startOf(chat) } },
    });
  } catch (err) {
    await settleLeft(db, clientId, chat, { refused: true });
    if (err.code === '23505') return { started: false, reason: 'already_active' }; // another concurrent trigger already started a flow for this contact - first one wins
    throw err;
  }

  const run = { id: state.id, version: state.version };
  const rest = await contactFlowStateRepo.withHeartbeat(db, state,
    () => runToRest(db, clientId, contact, chat, flow.id, flow.entry_node_id, flow.entry_node_id, run));
  const saved = await contactFlowStateRepo.advance(db, {
    clientId, ...subjectOf(contact, chat),
    expectedNodeId: flow.entry_node_id, expectedVersion: state.version, expectedStatus: 'processing',
    ...rest,
  });
  await settleLeft(db, clientId, chat, { refused: Boolean(saved) && rest.status === 'stalled', held: rest.context?.held });
  if (rest.status === 'stalled' && run.error && !run.reached) return { started: false, reason: 'first_message_failed', error: run.error };
  return { started: true, ...(run.heldBy ? { held: run.heldBy } : {}) };
}

// Takes the run for this pass before anything is done with the message, so of
// two messages (or a message and flowRunner) only one moves the flow. `toNodeId`
// is where the flow goes next: a pass cut off before that step picks up there.
// Null when someone else has it.
async function claim(db, clientId, contact, chat, flowState, toNodeId) {
  const claimed = await contactFlowStateRepo.advance(db, {
    clientId, ...subjectOf(contact, chat), expectedNodeId: flowState.current_node_id, expectedVersion: flowState.version,
    nodeId: flowState.current_node_id, status: 'processing', dueAt: flowState.due_at, waitingSince: flowState.waiting_since,
    ...(toNodeId ? { context: { at: { nodeId: toNodeId, flowId: flowState.flow_id, started: false } } } : {}),
  });
  return claimed && { ...flowState, ...claimed, current_node_id: flowState.current_node_id, flow_id: flowState.flow_id };
}

// `flowState` is a claimed run.
async function continueFlow(db, clientId, contact, chat, flowState, matchedEdge, eventType = 'button_clicked', extraDetail = {}) {
  await flowEventsRepo.record(db, {
    clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: flowState.current_node_id,
    eventType,
    detail: { edgeId: matchedEdge.id, conditionType: matchedEdge.condition_type, conditionValue: matchedEdge.condition_value, ...extraDetail },
  });

  // fallbackNodeId = flowState.current_node_id, not the default (matchedEdge.to_node_id)
  // - if that target (or a node further along an 'always' chain from it)
  // doesn't exist, the contact must stay reported at the real node they're
  // still on, never at the nonexistent one (see runToRest's comment).
  const rest = await contactFlowStateRepo.withHeartbeat(db, flowState, () => runToRest(
    db, clientId, contact, chat, flowState.flow_id, matchedEdge.to_node_id, flowState.current_node_id, { id: flowState.id, version: flowState.version }
  ));
  const updated = await contactFlowStateRepo.advance(db, {
    clientId, ...subjectOf(contact, chat),
    expectedNodeId: flowState.current_node_id, expectedVersion: flowState.version, expectedStatus: 'processing',
    ...rest,
  });
  if (!updated && rest.status !== 'cancelled') {
    await flowEventsRepo.record(db, {
      clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: rest.flowId || flowState.flow_id, nodeId: rest.nodeId,
      eventType: 'superseded',
    });
  }
}

// Called from flowRunner.js's tick for a contact_flow_state row it has
// already atomically claimed into 'processing' (see contactFlowStateRepo's
// claimDueBatch) - the row being due means the contact's CURRENT node has
// timed out (delay's unconditional wait elapsed, or a
// send_interactive_buttons reply never arrived). dueEdgeType picks which
// edge type means "time's up" for this node; runToRest then executes
// forward from there exactly like a webhook-driven advance would. Returns
// the resting state for flowRunner to finalize via
// contactFlowStateRepo.finalizeProcessing - this function never writes to
// contact_flow_state itself, same separation runToRest's own callers use.
async function advanceDueNode(db, clientId, contact, chat, flowState) {
  if (flowState.context?.at) return resumeRun(db, clientId, contact, chat, flowState);
  const node = await flowNodesRepo.findById(db, clientId, flowState.current_node_id);
  if (node.removed_at) return endAtRemovedStep(db, clientId, contact, chat, node, flowState.context?.confused && 'Their answer could not be handled: the step was removed from the automation');
  const edges = await flowEdgesRepo.listForNode(db, clientId, node.id);
  if (flowState.context?.confused) return notUnderstood(db, clientId, contact, chat, flowState, node, edges);
  if (node.type === 'ai_step') return runAiStep(db, clientId, contact, chat, flowState, node, edges);
  const edge = edges.find((e) => e.condition_type === dueEdgeType(node.type));

  if (!edge && isInstagram(chat) && node.type !== 'delay' && await isPublished(db, clientId, flowState.flow_id)) {
    // "No answer" was taken out by a publish: they can still answer.
    return { nodeId: node.id, status: 'active', waitingSince: flowState.waiting_since, context: flowState.context || {} };
  }
  if (!edge) {
    // No edge to advance along - shouldn't happen given Stage 6's
    // write-time validation (a delay node always needs an 'always' edge; a
    // node with a timeout_minutes config always needs a 'timeout' edge),
    // but this row was already claimed into 'processing' and must be
    // resolved one way or another, not left to be reclaimed forever.
    return recordStall(db, clientId, contact, chat, { flowId: flowState.flow_id, id: flowState.id }, node.id,
      { error: `no ${dueEdgeType(node.type)} edge configured on this node` });
  }

  await flowEventsRepo.record(db, {
    clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: node.id,
    eventType: 'timed_out', detail: { edgeId: edge.id, conditionType: edge.condition_type },
  });
  // fallbackNodeId = flowState.current_node_id - same reasoning as
  // continueFlow's call: if edge.to_node_id (or a node further along an
  // 'always' chain from it) doesn't exist, stay reported at the real node.
  return runToRest(db, clientId, contact, chat, flowState.flow_id, edge.to_node_id, flowState.current_node_id, { id: flowState.id, version: flowState.version });
}

// A run whose journal names a step: held back by a limit, or its pass was cut
// off (restart). A step that had not begun is executed now; one that had begun
// is not sent again, the run goes on from there.
async function resumeRun(db, clientId, contact, chat, flowState) {
  const { at, held, tries, heldSince, holds } = flowState.context;
  const flowId = at.flowId || flowState.flow_id;
  const step = await flowNodesRepo.findById(db, clientId, at.nodeId);
  if (isInstagram(chat)) chat.left = at.left;
  if (step?.removed_at) {
    await settleLeft(db, clientId, chat);
    return endAtRemovedStep(db, clientId, contact, chat, step, 'Their next message did not go out: the step was removed from the automation');
  }
  // The question was being asked again: once is enough, wait for the answer.
  if (at.again && step) return waitAgain(step, await flowEdgesRepo.listForNode(db, clientId, step.id));
  if (isInstagram(chat)) {
    chat.startRuleId = at.ruleId;
    chat.firstWaits = Boolean(at.first) && (!at.started || !AUTO_ADVANCE_TYPES.has(step?.type) || step.type === 'notify_team');
  }
  const node = at.started ? step : null;
  const rest = node?.type === 'ai_step'
    ? await runAiStep(db, clientId, contact, chat, { ...flowState, flow_id: flowId, current_node_id: node.id }, node, await flowEdgesRepo.listForNode(db, clientId, node.id), INTERRUPTED)
    : await runToRest(db, clientId, contact, chat, flowId, at.nodeId, flowState.current_node_id, { id: flowState.id, version: flowState.version, held, tries, heldSince, holds, skip: at.started ? at : null });
  const refused = Boolean(chat?.left) && rest.status === 'stalled' && Boolean(await contactFlowStateRepo.finalizeProcessing(db, { // before the other run is active again
    clientId, ...subjectOf(contact, chat), expectedNodeId: flowState.current_node_id, expectedVersion: flowState.version, flowId, ...rest,
  }));
  await settleLeft(db, clientId, chat, { refused, held: rest.context?.held });
  return { flowId, ...rest };
}

// A step taken out by a publish: whoever stands on it cannot go on. `tellTeam`: why, when
// the person is waiting for something.
async function endAtRemovedStep(db, clientId, contact, chat, node, tellTeam = null) {
  await contactFlowStateRepo.endActive(db, clientId, subjectOf(contact, chat), 'step_removed');
  if (tellTeam) await require('./igFlowSteps').handToTeam(chat.conversation.id, tellTeam);
  return { nodeId: node.id, status: 'cancelled' };
}

const waitAgain = (node, edges, asks) => ({
  nodeId: node.id, status: 'active', waitingSince: new Date().toISOString(), dueAt: timeoutAt(node, edges), context: { asked: true, ...(asks && { asks }) },
});

// Published Instagram automations: an answer the waiting step could not use, once the person
// has stopped writing. Asked again once, then the team takes over. The run is claimed.
async function notUnderstood(db, clientId, contact, chat, flowState, node, edges) {
  const steps = require('./igFlowSteps');
  const { id, version, flow_id: flowId } = flowState;
  const event = (eventType, detail) => flowEventsRepo.record(db, { clientId, ...subjectOf(contact, chat), runId: id, flowId, nodeId: node.id, eventType, detail });
  const toTeam = async (why) => {
    await contactFlowStateRepo.endActive(db, clientId, subjectOf(contact, chat), 'not_understood');
    await steps.handToTeam(chat.conversation.id, why);
    return { nodeId: node.id, status: 'cancelled' };
  };
  const gate = steps.mustFollow(node);
  const asks = flowState.context.asks || 0;
  if (gate && await steps.letsThrough(chat)) { // Instagram can take a moment to notice a new follow
    const next = followedEdge(node, edges);
    if (!next) return { nodeId: node.id, status: 'completed' };
    chat.isNew = true;
    await event('button_clicked', { edgeId: next.id, conditionType: next.condition_type, conditionValue: next.condition_value, follows: true });
    return runToRest(db, clientId, contact, chat, flowId, next.to_node_id, node.id, { id, version });
  }
  if (gate && asks >= FOLLOW_ASKS) return toTeam('Asked for this several times, but Instagram says they do not follow you');
  if (!gate && flowState.context.asked) {
    // "No number" has its own branch (LEGAL_EDGE_TYPES_BY_NODE_TYPE).
    const noNumber = node.type === 'ask_whatsapp_number' && unansweredEdge(node, edges);
    if (!noNumber) return toTeam('Their answer did not fit the question, also after asking again');
    await event('reply_captured', { edgeId: noNumber.id, ...(asksEmail(node) ? { email: { address: null, gaveUp: true } } : { whatsappNumber: { outcome: 'invalid', phone: null, gaveUp: true } }) });
    return runToRest(db, clientId, contact, chat, flowId, noNumber.to_node_id, node.id, { id, version });
  }
  chat.isNew = true;
  if (!(await contactFlowStateRepo.isRunning(db, clientId, subjectOf(contact, chat), { version, at: { nodeId: node.id, flowId, started: true, again: true } }))) {
    return { nodeId: node.id, status: 'cancelled' };
  }
  try {
    await steps.askAgain(db, clientId, contact, chat, node);
  } catch (err) {
    // Tried again when there is room; the right answer in the meantime still counts.
    if (err.code === 'ig_limit') return { nodeId: node.id, status: 'active', waitingSince: flowState.waiting_since, dueAt: new Date(Date.now() + HOLD_MS).toISOString(), context: { confused: true, ...(asks && { asked: true, asks }) } };
    if (err.code === 'ig_opted_out') {
      await contactFlowStateRepo.endActive(db, clientId, subjectOf(contact, chat), 'opted_out');
      return { nodeId: node.id, status: 'cancelled' };
    }
    return toTeam(`Could not ask again: ${err.message}`);
  }
  await event('message_sent', { askedAgain: true });
  return waitAgain(node, edges, gate ? asks + 1 : 0);
}

// mc-7a: the AI step's model call, then the branch it chose. No branch for the
// outcome ends the run (like a condition); 'path' with no branch falls back to
// 'default' so a missing outcome branch still has somewhere to go.
async function runAiStep(db, clientId, contact, chat, flowState, node, edges, interrupted = null) {
  const { id, version } = flowState;
  if (!(await contactFlowStateRepo.isRunning(db, clientId, subjectOf(contact, chat), { version, at: { nodeId: node.id, flowId: flowState.flow_id, started: true } }))) {
    return { nodeId: node.id, status: 'cancelled' };
  }
  const out = interrupted ? { edgeType: 'failure', detail: { interrupted } } : await require('./aiFlowStep').run(db, clientId, contact, chat, node);
  await flowEventsRepo.record(db, {
    clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: node.id, eventType: 'ai_step_ran', detail: out.detail,
  });
  const edge = edges.find((e) => e.condition_type === out.edgeType && (out.edgeType !== 'path' || e.condition_value === out.edgeValue))
    || (out.edgeType === 'path' ? edges.find((e) => e.condition_type === 'default') : null);
  if (!edge) return { nodeId: node.id, status: 'completed' };
  return runToRest(db, clientId, contact, chat, flowState.flow_id, edge.to_node_id, flowState.current_node_id, { id, version });
}

// What evaluating one inbound message tells the caller (AI agent gate 5,
// docs/ai-agent/SPEC.md section 7). Every path returns one of:
//
//   { handled: true,  how: 'flow_continued' }       an active flow's current node matched
//   { handled: true,  how: 'flow_capture_reply' }   an active capture_reply node took the message
//   { handled: true,  how: 'flow_form_submitted' }  the form an active send_form step sent was submitted
//   { handled: true,  how: 'rule_started_flow' }    a keyword rule started (or a flow already owns) a flow
//   { handled: true,  how: 'rule_text_reply' }      a keyword rule sent its free-text action
//   { handled: true,  how: 'rule_text_reply_failed' | 'rule_flow_start_failed' }
//                       a rule matched and claimed the message but its action threw
//                       (automationEngine swallows that so ingestion is never blocked);
//                       the agent must still stay silent, and the gate log can say why
//   { handled: true,  how: 'intent_pending' }       mc-7b: an intent check runs in the background;
//                       it runs the matched rule, or "*" and then queues the agent itself
//   { handled: false, how: 'unmatched_input' }      an active flow exists but no branch
//                       recognised the message. Not "handled", yet the agent must stay
//                       silent: the flow holds state it cannot see (SPEC decision 15)
//   { handled: false, how: 'flow_error', error }    evaluation threw (evaluateSafely only)
//   { handled: false, how: null }                   nothing engaged: the ONLY outcome on
//                       which the agent may answer (see agentMayAnswer)
//
// `how` is a short identifier for logs and the gate log, never a sentence.
// The Wasi form id inside a completed form (interactive.nfm_reply), or null.
function submittedFormId(msg) {
  const json = msg?.interactive?.nfm_reply?.response_json;
  if (!json) return null;
  try { return flowIdFromToken(JSON.parse(json).flow_token); } catch { return null; }
}

const NOT_ENGAGED = () => ({ handled: false, how: null });

// The single place that decides whether the agent may answer a message that
// the flow/automation layer has already looked at. Written as an allow-list
// of ONE outcome on purpose: any new `how` value added later defaults to
// "agent stays silent" until someone decides otherwise, which is the safe
// direction (a missed answer costs a handover; speaking over a flow gives the
// customer two parallel conversations).
function agentMayAnswer(outcome) {
  return !!outcome && outcome.handled === false && outcome.how === null;
}

// Called from routes/metaWebhook.js in place of the previous direct
// automationEngine.evaluate() call. `contact` and `chat` are the rows
// metaWebhook.js already resolved for this inbound message; `msg` is the
// raw Meta message object (for interactive.button_reply); `inboundBody` is
// the display body metaWebhook.js already derived from it.
// An inbound message for a contact (or Instagram conversation) with an active
// run: continue it if the current step accepts the message, else record
// 'unmatched_input' and return null (the flow keeps waiting).
// Instagram buttons (mc-6): a tap carries the button id as the quick-reply
// payload; desktop Instagram shows no buttons, so a typed reply equal to a
// button's label (any case) counts as that tap. WhatsApp events pass through.
function igButtonEvent(node, inboundEvent, chat) {
  if (!isInstagram(chat) || node?.type !== 'send_interactive_buttons') return inboundEvent;
  const buttons = node.config?.buttons || [];
  // A tapped button that was taken out since counts as its name typed.
  if (inboundEvent.kind !== 'text' && !(chat.isNew && !buttons.some((b) => b.id === inboundEvent.buttonId))) return inboundEvent;
  const typed = normalizeKeyword(inboundEvent.text);
  const button = chat.isNew ? choiceOf(buttons, inboundEvent.text) : buttons.find((b) => normalizeKeyword(b.title) === typed);
  if (button) return { kind: 'button_click', buttonId: button.id, buttonTitle: button.title, text: inboundEvent.text };
  return inboundEvent.kind === 'text' ? inboundEvent : { kind: 'text', text: inboundEvent.text };
}

// "Ask for WhatsApp number" (mc-6b): a number continues via 'always' with the
// linked contact (a new number creates and links one, so later tag / field /
// sequence steps act on it); anything else is asked again once, then follows
// 'timeout', or ends the run when there is no such branch. Always handled:
// the step owns the reply either way, so rules and the AI stay out of it.
// The same step asks for an email (igMatch.asksEmail); see unansweredEdge.
async function askWhatsappNumberReply(db, clientId, contact, chat, flowState, node, edges, inboundEvent) {
  const steps = require('./igFlowSteps');
  const handled = { handled: true, how: 'flow_capture_reply' };
  const run = await claim(db, clientId, contact, chat, flowState,
    (answerTo(node, inboundEvent.text) ? edges.find((e) => e.condition_type === 'always') : unansweredEdge(node, edges))?.to_node_id);
  if (!run) return null;
  const result = await steps.captureAnswer(db, clientId, chat.conversation, node, inboundEvent.text);
  const { detail } = result;
  if (result.given) {
    const alwaysEdge = edges.find((e) => e.condition_type === 'always');
    if (alwaysEdge) {
      await continueFlow(db, clientId, result.contact || await steps.contactFor(clientId, chat.conversation), chat, run, alwaysEdge, 'reply_captured', detail);
    } else {
      await finishRun(db, clientId, contact, chat, run, 'reply_captured', detail);
    }
    return handled;
  }
  if (!skipsEmail(node, inboundEvent.text) && !(await steps.alreadyAskedAgain(db, clientId, flowState))) {
    let error = null;
    try { await steps.askNumberAgain(chat, node); } catch (err) { error = err.message; }
    await flowEventsRepo.record(db, {
      clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: node.id,
      eventType: 'unmatched_input', detail: { invalid_number: true, inboundEvent, ...(error ? { error } : {}) },
    });
    await contactFlowStateRepo.advance(db, { // still waiting here, as before the claim
      clientId, ...subjectOf(contact, chat), expectedNodeId: run.current_node_id, expectedVersion: run.version, expectedStatus: 'processing',
      nodeId: run.current_node_id, status: 'active', dueAt: flowState.due_at, waitingSince: flowState.waiting_since,
    });
    return handled;
  }
  const timeoutEdge = unansweredEdge(node, edges);
  (detail.email || detail.whatsappNumber).gaveUp = true;
  if (timeoutEdge) await continueFlow(db, clientId, contact, chat, run, timeoutEdge, 'reply_captured', detail);
  else await finishRun(db, clientId, contact, chat, run, 'reply_captured', detail);
  return handled;
}

// Ends a claimed run where it is.
async function finishRun(db, clientId, contact, chat, flowState, eventType, detail) {
  await flowEventsRepo.record(db, {
    clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: flowState.current_node_id, eventType, detail,
  });
  await contactFlowStateRepo.advance(db, {
    clientId, ...subjectOf(contact, chat), expectedNodeId: flowState.current_node_id, expectedVersion: flowState.version, expectedStatus: 'processing',
    nodeId: flowState.current_node_id, status: 'completed',
  });
}

async function continueActiveFlow(db, clientId, contact, chat, flowState, inboundEvent, msg) {
  const unmatched = (why = {}) => flowEventsRepo.record(db, {
    clientId, ...subjectOf(contact, chat), runId: flowState.id, flowId: flowState.flow_id, nodeId: flowState.current_node_id,
    eventType: 'unmatched_input', detail: { inboundEvent, ...why },
  }).then(() => null);
  // The flow is sending right now, or its next message waits for room in a
  // limit: this message is no answer to a question the person hasn't seen yet.
  const busy = () => unmatched({ busy: true });
  if (flowState.status === 'processing') return busy();
  const currentNode = await flowNodesRepo.findById(db, clientId, flowState.current_node_id);
  const stepGone = async () => {
    const elsewhere = await chat.answeredElsewhere?.(flowState.flow_id);
    await endAtRemovedStep(db, clientId, contact, chat, currentNode, !elsewhere && 'Wrote back, but the step they were at was removed from the automation');
    return elsewhere ? null : { handled: true, how: 'flow_step_removed' };
  };
  if (isInstagram(chat) && currentNode?.removed_at) return stepGone();
  if (flowState.context?.held) return busy();
  if (isInstagram(chat)) chat.isNew = await isPublished(db, clientId, flowState.flow_id);
  // Kept for a moment, then asked again or handed over (notUnderstood).
  const confused = async (ms = SETTLE_MS) => {
    const waiting = await contactFlowStateRepo.advance(db, {
      clientId, ...subjectOf(contact, chat), expectedNodeId: flowState.current_node_id, expectedVersion: flowState.version,
      nodeId: flowState.current_node_id, status: 'active', waitingSince: flowState.waiting_since,
      dueAt: new Date(Date.now() + ms).toISOString(), context: { ...flowState.context, confused: true },
    });
    if (!waiting) return busy();
    require('./flowRunner').wakeIn(ms);
    await unmatched({ notUnderstood: true });
    return { handled: true, how: 'flow_not_understood' };
  };
  // A button of an earlier step (they scrolled up) never answers this one.
  if (inboundEvent.stepId && inboundEvent.stepId !== flowState.current_node_id) return unmatched({ earlierStep: inboundEvent.stepId });
  const goOn = async (edge, eventType, extra) => {
    const run = await claim(db, clientId, contact, chat, flowState, edge.to_node_id);
    if (!run) return false;
    await continueFlow(db, clientId, contact, chat, run, edge, eventType, typeof extra === 'function' ? await extra() : extra);
    return true;
  };
  const edges = await flowEdgesRepo.listForNode(db, clientId, flowState.current_node_id);

  // capture_reply doesn't branch on WHAT was said (resolveInboundEdge's
  // button_id/keyword/default matching is meaningless here) - any
  // inbound event is accepted as the answer, stored, and the node's
  // single 'always' edge is always the target. Handled before
  // resolveInboundEdge entirely so a captured value that happens to look
  // like some OTHER node's keyword/button id is never misrouted.
  if (isInstagram(chat) && require('./igFlowSteps').mustFollow(currentNode)) {
    // Whatever they answer, Instagram is asked. Only another automation's word comes first.
    const step = { ...currentNode, config: { ...currentNode.config, buttons: await require('./igFlowSteps').shownButtons(db, clientId, contact, chat, currentNode.config.buttons) } };
    const said = igButtonEvent(step, inboundEvent, chat).kind === 'button_click';
    if (!said && await chat.answeredElsewhere?.(flowState.flow_id)) return unmatched();
    const next = followedEdge(currentNode, edges);
    if (!next || !(await require('./igFlowSteps').letsThrough(chat))) return (await confused(said ? FOLLOW_SETTLE_MS : SETTLE_MS)) && { handled: true, how: 'flow_follow_first' };
    if (!(await goOn(next, 'button_clicked', { follows: true }))) return busy();
    return { handled: true, how: 'flow_continued' };
  }
  if (currentNode?.type === 'capture_reply') {
    const alwaysEdge = edges.find((e) => e.condition_type === 'always');
    // A photo, voice note or sticker is no answer to a question.
    if (alwaysEdge && chat?.isNew && !String(inboundEvent.text || '').trim()) return confused();
    if (alwaysEdge) {
      const capture = async () => ({ capture: await captureReply(db, clientId, contact, currentNode, inboundEvent.text) });
      if (!(await goOn(alwaysEdge, 'reply_captured', capture))) return busy();
      return { handled: true, how: 'flow_capture_reply' };
    }
    // No 'always' edge - a mis-authored flow (flowValidation.js flags
    // this before activation) that somehow reached runtime anyway. Falls
    // through to the same 'unmatched_input' recording every other
    // no-match case gets, rather than a special case here.
  } else if (currentNode?.type === 'ask_whatsapp_number' && isInstagram(chat)) {
    if (chat.isNew && !answerTo(currentNode, inboundEvent.text) && !skipsEmail(currentNode, inboundEvent.text)) {
      return (await chat.answeredElsewhere?.(flowState.flow_id)) ? unmatched() : confused();
    }
    return (await askWhatsappNumberReply(db, clientId, contact, chat, flowState, currentNode, edges, inboundEvent)) || busy();
  } else if (isInstagram(chat) && AUTO_ADVANCE_TYPES.has(currentNode?.type)) {
    // Only an Instagram run rests on a sending step: after a comment's private
    // reply (runSteps' pause). The person's DM, whatever it says, continues it.
    // WhatsApp runs never rest here and keep their edge matching unchanged.
    const alwaysEdge = edges.find((e) => e.condition_type === 'always');
    if (alwaysEdge) {
      if (!(await goOn(alwaysEdge, 'reply_received', { text: String(inboundEvent.text || '').slice(0, 200) }))) return busy();
      return { handled: true, how: 'flow_continued' };
    }
    if (chat.isNew) return stepGone(); // everything after the first message was taken out
  } else if (currentNode?.type === 'ai_step') {
    // mc-7a: the AI is about to read the conversation (flowRunner's next tick);
    // the new message is part of what it reads, so it is recorded as
    // unmatched input below and never matched against the step's branches.
  } else if (currentNode?.type === 'send_form') {
    // Only a submission of THIS step's form continues the flow; anything
    // else (a text, another form) is unmatched input, the flow keeps waiting.
    const alwaysEdge = edges.find((e) => e.condition_type === 'always');
    if (alwaysEdge && submittedFormId(msg) === currentNode.config?.form_id) {
      if (!(await goOn(alwaysEdge, 'form_submitted', { formId: currentNode.config.form_id }))) return busy();
      return { handled: true, how: 'flow_form_submitted' };
    }
  } else {
    const asksChoice = chat?.isNew && currentNode?.type === 'send_interactive_buttons';
    const buttons = asksChoice // the names as they were sent
      ? await require('./igFlowSteps').shownButtons(db, clientId, contact, chat, currentNode.config?.buttons) : [];
    const step = asksChoice ? { ...currentNode, config: { ...currentNode.config, buttons } } : currentNode;
    let matched = resolveInboundEdge(asksChoice ? edges.filter((e) => e.condition_type !== 'default') : edges, igButtonEvent(step, inboundEvent, chat));
    if (!matched && asksChoice) {
      // Not one of the choices. Any answer to a first message goes on when there is one way to
      // go; else another automation's word comes before "anything else" and asking again.
      const anyway = edges.find((e) => e.condition_type === 'default')
        || (flowState.context?.first && buttons.length === 1 && edges.find((e) => e.condition_type === 'button_id' && e.condition_value === buttons[0].id));
      if (!(flowState.context?.first && anyway) && await chat.answeredElsewhere?.(flowState.flow_id)) return unmatched();
      if (!anyway) return confused();
      matched = anyway;
    }
    if (matched) {
      if (!(await goOn(matched))) return busy();
      return { handled: true, how: 'flow_continued' };
    }
  }
  // No branch recognized this input - flow state is left untouched on
  // purpose (see migration 023's module comment) rather than guessing.
  // automationEngine still runs below as a global override, so a
  // non-flow keyword rule (e.g. "agent"/"help") can interrupt a flow.
  return unmatched();
}

// The run an inbound message belongs to. One nobody answered for 7 days is
// over: it ends here and the message is an ordinary one (fix plan B1).
async function liveRun(db, flowState) {
  if (!contactFlowStateRepo.isOld(flowState)) return flowState;
  await contactFlowStateRepo.expireOld(db, { id: flowState.id });
  return null;
}

async function evaluate(db, clientId, contact, chat, msg, inboundBody) {
  const inboundEvent = normalizeInboundEvent(msg, inboundBody);
  const flowState = await liveRun(db, await contactFlowStateRepo.findActive(db, clientId, contact.id));
  if (flowState) {
    if (inboundEvent.kind === 'button_click' && msg?.context?.id) {
      inboundEvent.stepId = await contactFlowStateRepo.stepOfMessage(db, clientId, contact.id, msg.context.id);
    }
    const outcome = await continueActiveFlow(db, clientId, contact, chat, flowState, inboundEvent, msg);
    if (outcome) return outcome;
  }

  // A "*" catch-all must not talk into a flow the contact is in the middle of;
  // keyword rules still can (global override, e.g. "agent").
  const ruleOutcome = await automationEngine.evaluate(db, clientId, chat, inboundBody, contact, { allowWildcard: !flowState, msg });
  if (ruleOutcome && ruleOutcome.handled) return ruleOutcome;
  // An active flow that recognised nothing and no rule claimed the message:
  // not handled, but the agent must not speak into a flow it cannot see.
  if (flowState) return { handled: false, how: 'unmatched_input' };
  return NOT_ENGAGED();
}

// Instagram (mc-6): an inbound DM / story reply for a conversation. Returns
// { active: false } when no run is active, else { active: true, outcome } where
// outcome is handled (the flow took the message) or unmatched_input (the flow
// keeps waiting; rules may still run, the AI stays silent). The quick-reply
// payload, when present, is the button id.
async function evaluateInstagram(db, clientId, contact, chat, event) {
  const flowState = await liveRun(db, await contactFlowStateRepo.findActiveForIg(db, clientId, chat.conversation.id));
  if (!flowState) return { active: false };
  const payload = tapOf(event);
  // 'wf:<step>:<button>' (igFlowSteps.send); older messages carry only the button id.
  const [, stepId = null, buttonId = payload] = /^wf:([0-9a-f-]{36}):(.*)$/s.exec(payload || '') || [];
  const inboundEvent = payload
    ? { kind: 'button_click', buttonId: String(buttonId), stepId, buttonTitle: event.text, text: event.text || '' }
    : { kind: 'text', text: event?.text || '' };
  chat.tapped = Boolean(payload); // on a phone: cards show there
  const outcome = await continueActiveFlow(db, clientId, contact, chat, flowState, inboundEvent, null);
  return { active: true, flowId: flowState.flow_id, runId: flowState.id, outcome: outcome || { handled: false, how: 'unmatched_input' } };
}

// evaluate() for the webhook: never throws, and never returns an outcome the
// caller could mistake for "nothing engaged" when something went wrong. A
// throw becomes { handled: false, how: 'flow_error', error } (so the agent
// stays silent AND the failure is visible as its own gate reason, SPEC
// decision 18), and so does a return value that is not a recognisable
// outcome: an engine bug must fail toward silence, not toward the agent
// talking over a flow. Calls through module.exports so a test (or any
// caller) that replaces evaluate is still intercepted.
async function evaluateSafely(db, clientId, contact, chat, msg, inboundBody) {
  try {
    const outcome = await module.exports.evaluate(db, clientId, contact, chat, msg, inboundBody);
    if (!outcome || typeof outcome.handled !== 'boolean') {
      return { handled: false, how: 'flow_error', error: 'flow engine returned an unrecognised outcome' };
    }
    return { handled: outcome.handled, how: outcome.how === undefined ? null : outcome.how };
  } catch (err) {
    return { handled: false, how: 'flow_error', error: err.message };
  }
}

module.exports = {
  evaluate, evaluateSafely, evaluateInstagram, agentMayAnswer, startFlow, advanceDueNode, subjectOf,
  normalizeInboundEvent, resolveInboundEdge, dueEdgeType, isEdgeTypeLegalForNode, renderBody, withVariables,
  captureReply, submittedFormId, executeAction, notifyTeam, TAG_FIELD_ACTIONS, runToRest, MAX_STEPS_PER_RUN,
};
