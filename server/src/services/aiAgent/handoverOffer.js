// AI handover: the client-set pause and the "want help meanwhile?" offer, for
// WhatsApp (agentService, metaWebhook) and Instagram (igAutomation).
// build-docs/features/ai-handover-pause-and-offer.md.
const OFFER_YES = 'wasi_ai_offer_yes';
const OFFER_NO = 'wasi_ai_offer_no';
const OFFER_TEXT = 'Our team will reply as soon as they can. Would you like me to help meanwhile?';
const OFFER_BUTTONS = [{ id: OFFER_YES, title: 'Yes, please' }, { id: OFFER_NO, title: "I'll wait" }];

// End of the pause after a handover, as SQL: now + the client's minutes, or
// 'infinity' when the client chose "until my team replies" (minutes null).
// clientParam is the placeholder holding the client id, e.g. '$1'.
const pauseUntilSql = (clientParam) => `coalesce(now() + make_interval(mins => (select handover_pause_minutes from ai_agents where client_id = ${clientParam})), 'infinity'::timestamptz)`;

// A person replying, assigning or resolving ends an "until my team replies"
// pause and allows a new offer next handover. Timed pauses lapse on their own
// (SPEC section 6). SQL fragment for an UPDATE ... SET list.
const PERSON_ACTED_SQL = "ai_cooldown_until = case when ai_cooldown_until = 'infinity' then null else ai_cooldown_until end, ai_offer_sent_at = null";

// pg returns timestamptz 'infinity' as Infinity, and new Date(Infinity) is an
// invalid date that compares false: checked first, or the AI would answer.
function isPaused(until, now = new Date()) {
  if (until === Infinity || until === 'infinity') return true;
  return Boolean(until) && new Date(until) > now;
}
const untilPerson = (until) => until === Infinity || until === 'infinity';

function answerOf(id) {
  if (id === OFFER_YES) return 'yes';
  if (id === OFFER_NO) return 'no';
  return null;
}

// inRow: customer messages after both the handover and the last message sent
// to them. Live mode only: shadow mode never writes to a customer.
function shouldOffer(agent, chat, inRow) {
  return Boolean(agent && agent.mode === 'live' && agent.handover_offer_after > 0
    && chat.ai_handover_reason && !chat.ai_offer_sent_at && inRow >= agent.handover_offer_after);
}

module.exports = {
  OFFER_YES, OFFER_NO, OFFER_TEXT, OFFER_BUTTONS, pauseUntilSql, PERSON_ACTED_SQL, isPaused, untilPerson, answerOf, shouldOffer,
};
