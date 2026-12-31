// AI reply suggestions for Instagram comments and mentions
// (build-docs/features/instagram-comments-workspace.md). A person reads, edits and sends:
// nothing in this file sends anything. SPEC decision 29 says which AI gates apply.
const { pool } = require('../db/pool');
const aiAgentRepo = require('../repositories/aiAgentRepo');
const aiConfig = require('./aiAgent/config');
const prompt = require('./aiAgent/prompt');
const model = require('./aiAgent/model');
const knowledge = require('./aiAgent/knowledge');
const { resolveApiKey } = require('./aiAgent/agentService');

const MAX_REPLY = 300;
const MESSAGES = {
  not_open: 'AI suggestions are not open for this account yet. Contact the Wasi team.',
  off: 'Reply suggestions are switched off. A manager can switch them on in the Instagram settings.',
  no_consent: 'The AI Assistant needs your agreement first. An owner or admin can give it in Settings, AI Assistant.',
  no_key: 'Add an AI key in Settings, AI Assistant first.',
  no_knowledge: 'The assistant knows nothing about your business yet. Add it in Settings, AI Assistant.',
  cap: 'The AI replies for this month are used up.',
  no_text: 'There is no text to answer here.',
  busy: 'The assistant is already writing an answer for this one.',
  no_answer: 'Wasi does not know this answer. Write it yourself.',
  error: 'The assistant could not answer just now. Try again.',
};
const nothing = (why) => ({ id: null, text: null, why, message: MESSAGES[why] });

async function check(db, clientId) {
  // Legal gate, fails closed: an unlisted client's comments never reach a model.
  if (!aiConfig.igPilotIncludes(clientId)) return { why: 'not_open' };
  const { rows: [settings] } = await db.query('select suggest_replies from ig_settings where client_id = $1', [clientId]);
  if (!settings?.suggest_replies) return { why: 'off' };
  await aiAgentRepo.rollPeriod(db, clientId);
  const agent = await aiAgentRepo.findByClientId(db, clientId);
  if (!agent?.ai_consent_at) return { why: 'no_consent' };
  if (!agent.has_own_key && !aiConfig.platformKeyAllowed(clientId)) return { why: 'no_key' };
  if (!knowledge.getKnowledgeFor(agent)?.trim()) return { why: 'no_knowledge' };
  if (agent.replies_used >= agent.monthly_cap) return { why: 'cap' };
  return { why: null, agent };
}

async function availability(db, clientId) {
  const { why } = await check(db, clientId);
  return { on: !why, why };
}

// 8 or more digits, also with up to 4 spaces, dots, commas, slashes, dashes or brackets between
// them, in any script and as keycap emoji. A long price may go too; a number may not stay.
const NUMBER = /\+?\p{Nd}(?:[\uFE0F\u20E3]*[\s().,/_\p{Pd}]{0,4}\p{Nd}){7,}[\uFE0F\u20E3]*/gu;
const MAIL = 'gmail|googlemail|yahoo|ymail|hotmail|outlook|live|icloud|rediffmail|proton|protonmail|zoho';
// "a@b.com", "a @ b.com", "a@ b.com"; "a @gmail.com" only for known mail names: it may be a @username.
const EMAIL = new RegExp(`[^\\s@]+(?:@|\\s*@\\s+)[^\\s@]+\\.\\p{L}{2,}[^\\s@]*|[^\\s@]+\\s*@\\s*(?:${MAIL})(?![\\p{L}\\p{N}_])\\S*`, 'giu');
const LINK = /(?:https?:\/\/|www\.|instagram\.com\/|facebook\.com\/|wa\.me\/|t\.me\/)\S+|(?<![\p{L}\p{N}-])(?!sq\.)(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}\/\S+/giu;
const digits = (s) => String(s).replace(/\P{Nd}/gu, '');

// What may go to the model: no links to people, emails, @usernames or phone numbers.
const withoutPersonalData = (text) => String(text || '')
  .replace(LINK, ' ')
  .replace(EMAIL, ' ')
  .replace(/@[\p{L}\p{M}\p{N}._]+/gu, ' ')
  .replace(NUMBER, ' (number) ')
  .replace(/\s+/g, ' ').trim();

// The answer as it may be shown, or null.
function usable(result, knowledgeText) {
  if (prompt.isRefusal(result.text) || ['max_tokens', 'refusal'].includes(result.stopReason)) return null; // or cut off in the middle
  let text = result.text.replaceAll('\0', '').trim();
  const quoted = /^["'“‘]([\s\S]*)["'”’]$/.exec(text);
  if (quoted && !/["“”]/.test(quoted[1])) text = quoted[1].trim();
  if (!text || text.length > MAX_REPLY) return null;
  const known = digits(knowledgeText);
  // The last 10 digits: the knowledge may have the number without the country code.
  return (text.match(NUMBER) || []).every((n) => known.includes(digits(n).slice(-10))) ? text : null;
}

const running = new Set(); // event ids; one process serves the app

// event: the client's own ig_events row. release/reacquire: tenantContext's, so no database
// connection is held while the model writes.
async function suggest(db, clientId, event, { askedBy, release, reacquire }) {
  if (running.has(event.id)) return nothing('busy');
  running.add(event.id);
  let taken = false;
  try {
    const { why, agent } = await check(db, clientId);
    if (why) return nothing(why);
    const text = withoutPersonalData(event.text);
    if (!text) return nothing('no_text');
    const { rows: [parent] } = event.parent_id ? await db.query(
      'select text from ig_events where client_id = $1 and account_id = $2 and provider_id = $3 and deleted_at is null',
      [clientId, event.account_id, event.parent_id]
    ) : { rows: [] };
    const above = withoutPersonalData(parent?.text);
    const where = event.kind === 'comment' ? 'comment' : event.raw?.comment_id ? 'mention' : 'caption';
    const { system, messages } = prompt.buildPrompt(
      agent,
      // The comment first: a long turn is cut at its end.
      [{ direction: 'in', body: above ? `${text}\n\nThis was written under the comment: ${above}` : text }],
      { channel: 'Instagram', publicReply: where }
    );

    let result = {};
    let outcome;
    let answer = null;
    try {
      const apiKey = await resolveApiKey(db, clientId);
      taken = await aiAgentRepo.takeReply(db, clientId); // same monthly meter as WhatsApp
      if (!taken) return nothing('cap');
      await release();
      result = await model.callModel({ apiKey, model: agent.model, system, messages });
      answer = usable(result, knowledge.getKnowledgeFor(agent));
      outcome = answer ? 'suggested' : 'refused_out_of_scope';
    } catch (err) {
      console.error('igSuggest: model call failed', { clientId, reason: model.describeError(err) });
      outcome = 'model_error';
    }
    await release(); // no-op unless the key could not be read
    const after = await reacquire();
    const { rows: [row] } = await after.query(
      `insert into ig_suggestions (client_id, event_id, text, outcome, asked_by, model, tokens_in, tokens_out, cost_paise)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [clientId, event.id, answer, outcome, askedBy, result.model || null, result.tokensIn || 0, result.tokensOut || 0, result.costPaise || 0]
    );
    if (!answer) return nothing(outcome === 'model_error' ? 'error' : 'no_answer');
    taken = false; // used
    return { id: row.id, text: answer };
  } finally {
    running.delete(event.id);
    if (taken) await aiAgentRepo.giveReplyBack(pool, clientId);
  }
}

// Called after a reply went out. An id of another comment or client changes nothing.
async function markSent(db, clientId, eventId, suggestionId, text) {
  await db.query(
    `update ig_suggestions set sent_as = case when text = $4::text then 'written' else 'edited' end
      where client_id = $1 and event_id = $2 and id::text = $3::text and text is not null`,
    [clientId, eventId, suggestionId, String(text || '').trim()]
  );
}

module.exports = { availability, suggest, markSent, withoutPersonalData };
