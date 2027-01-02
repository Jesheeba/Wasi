// Which words start or continue an Instagram automation: the pure part of
// services/igAutomation.js and flowEngine.js, so the "Test" of an automation decides in the
// browser with the same code as the server does for a real comment. No DB, no network.
// Served raw at /igMatch.js as window.igMatch; /optOutKeywords.js must be loaded before it.
(function () {
const node = typeof module !== 'undefined' && module.exports;
const { isOptOutMessage, isOptInMessage, normalize } = node ? require('./optOutKeywords') : window.optOutKeywords;

// --- Words ---

// Letters, combining marks (Tamil vowel signs are \p{M}) and digits form a
// word; anything else is a boundary. Inner whitespace matches any run of it.
function matchesTrigger(trigger, text) {
  const needle = (trigger || '').trim();
  if (!needle || needle === '*') return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escaped}(?![\\p{L}\\p{M}\\p{N}])`, 'iu').test(text || '');
}
const blockedWord = (blocklist, text) => (text ? (blocklist || []).find((w) => matchesTrigger(w, text)) || null : null);

// --- Which rule answers ---
// Rules are ig_rules rows ({ enabled, applies_to, media_id, keywords, is_new, ... }) in the
// live order: higher priority first, then the older one. Events are ig_events rows
// ({ kind, text, media_id }).

const RULE_TARGET = { comment: 'comment', live_comment: 'live', dm: 'dm', story_reply: 'story', story_mention: 'story_mention' };
// On a post, or on a live video.
const isComment = (kind) => kind === 'comment' || kind === 'live_comment';
const LIVE_LIMIT = 300; // people answered per live video
const isStar = (k) => k.trim() === '*';

// Pure: the first enabled rule for this event (rules already in priority order).
// Comments: '*' matches any comment, in priority order with keywords (unchanged).
// Story mentions: any rule for them (no text to match). DMs / story replies
// (mc-6): keyword rules first, then a '*' catch-all only when `catchAll` (the
// caller allows it: no flow waiting, not already used in the last 24 h).
//
// Rules that start an automation published from the Automations page (is_new, see
// igAutomation.RULES_SQL) also ignore how a letter or emoji is encoded and count the boosted
// copy of a post as the post; between two of them, one post beats any post. Every other rule
// matches as before.
const plain = (s) => String(s || '').normalize('NFC').replace(/[\uFE0E\uFE0F]/g, '');
const originalPost = (e) => String(e.original_media_id || e.raw?.media?.original_media_id || '') || null;
// "My next post": chosen in a draft ("next"), or live and waiting ("next:<time>", igNextPost.js).
// Never the number of a post, so a waiting rule matches nobody.
const isNext = (mediaId) => /^next(:|$)/.test(mediaId || '');
const onItsPost = (rule, e) => !rule.media_id || rule.media_id === e.media_id || Boolean(rule.is_new && rule.media_id === originalPost(e));
const hasWord = (rule, text) => rule.keywords.some((k) => !isStar(k) && (rule.is_new ? matchesTrigger(plain(k), plain(text)) : matchesTrigger(k, text)));
function firstOf(found) {
  const top = found[0] || null;
  return top?.is_new && !top.media_id ? found.find((r) => r.is_new && r.media_id) || top : top;
}
function matchRule(rules, event, { catchAll = false } = {}) {
  const target = RULE_TARGET[event.kind];
  if (!target) return null;
  const candidates = rules.filter((r) => r.enabled && r.applies_to === target && onItsPost(r, event));
  if (target === 'story_mention') return firstOf(candidates);
  if (isComment(event.kind)) return firstOf(candidates.filter((r) => r.keywords.some(isStar) || hasWord(r, event.text)));
  const keyword = firstOf(candidates.filter((r) => hasWord(r, event.text)));
  if (keyword) return keyword;
  return catchAll ? firstOf(candidates.filter((r) => r.keywords.some(isStar))) : null;
}

// Is anything listening to this kind of event, on this post, whatever the words?
const hasStart = (rules, event) => rules.some((r) => r.enabled && r.applies_to === RULE_TARGET[event.kind] && onItsPost(r, event));

// People who opened a link or an ad: the automation made for it, whatever they write. This ad
// comes before "any ad". An unknown name is null: then it is an ordinary message.
const isSource = (kind) => kind === 'link' || kind === 'ad';
function matchSource(rules, event) {
  const came = event.referral;
  if (!came) return null;
  const mine = rules.filter((r) => r.enabled && isSource(r.applies_to) && r.applies_to === came.type);
  return mine.find((r) => r.source_key && r.source_key === came.key) || (came.type === 'ad' && mine.find((r) => !r.source_key)) || null;
}

// A start of an automation document as the rule it becomes when it goes live.
const startRule = (start, more = {}) => ({
  priority: 0, ...more, is_new: true, action: 'start_flow', enabled: start.enabled !== false,
  applies_to: start.kind, media_id: start.mediaId || null, keywords: start.words || [], source_key: start.key || null,
  reply_text: (start.publicReply?.on && start.publicReply.texts[0]) || null,
});

// --- STOP, "talk to a person" and "no" ---
// `step` is the step the person stands on ({ type, config }), if any.

const namesButton = (step, text) => (step?.config?.buttons || []).some((b) => normalize(b.title) === normalize(text));
// A STOP word that is the client's own button ("வேண்டாம்", "Quit") is that button's answer.
// The plain words always stop, whatever a button says.
const ALWAYS_STOP = new Set(['stop', 'unsubscribe']);
const alwaysStops = (text) => ALWAYS_STOP.has(normalize(text));
const meansStop = (text, step, tapped) => isOptOutMessage(text) && (alwaysStops(text) || !(tapped || namesButton(step, text)));
const STOPPED_TEXT = 'You will not get automatic messages any more. Write START to get them again.';

// Whole message only, like the STOP list.
const PERSON_RE = /^(please )?(i want to |i need to |i would like to |can i |let me )?(talk|speak|chat) (to|with) (a |an |the |your )?(real )?(person|human|human being|agent|someone|somebody|representative|team|staff)( please)?$/;
const PERSON_WORDS = new Set([
  'agent', 'human', 'person', 'real person', 'a person', 'a human', 'live agent', 'human agent', 'customer care', 'i want a person', 'i need a person',
  'ஆளிடம் பேச வேண்டும்', 'மனிதரிடம் பேச வேண்டும்', 'நபரிடம் பேச வேண்டும்',
  'aal kitta pesanum', 'oru aal kitta pesanum', 'person kitta pesanum', 'agent kitta pesanum',
  'किसी से बात करनी है', 'इंसान से बात करनी है', 'एजेंट से बात करनी है', 'मुझे किसी से बात करनी है',
  'kisi se baat karni hai', 'mujhe kisi se baat karni hai', 'insaan se baat karni hai', 'agent se baat karni hai',
].map(normalize));
const wantsPerson = (text) => PERSON_WORDS.has(normalize(text)) || PERSON_RE.test(normalize(text));
// The business's own answer to those exact words comes first: a rule's keyword (the enabled
// `rules`) or a button of the waiting step.
function goesToTeam(text, kind, rules, step) {
  const said = normalize(text);
  if (!wantsPerson(text) || namesButton(step, text)) return false;
  if (rules.some((r) => r.applies_to === RULE_TARGET[kind] && r.keywords.some((k) => normalize(k) === said))) return false;
  // "Are you a buyer or an agent?" - "Agent" answers that question.
  return !(step?.type === 'capture_reply' && ` ${normalize(step.config?.body).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')} `.includes(` ${said} `));
}
// "No" to a comment's first message ("reply here to get it").
const NO_WORDS = new Set(['no', 'no thanks', 'no thank you', 'nope', 'not interested', 'not now', 'wrong person', 'not me', 'illa', 'illai', 'இல்லை', 'nahi', 'nahin', 'नहीं'].map(normalize));
const saysNo = (text) => NO_WORDS.has(normalize(text));
// A text step waits only after a first message, where any message means "go on". A first message
// with choices is the same, unless "no" is one of them. To a question "no" is an answer.
// "No" to "follow us first" is a no at any time.
const refuses = (text, step, first) => saysNo(text) && Boolean(step) && (step.type === 'send_text' || step.config?.must_follow === true || Boolean(first && step.type !== 'capture_reply' && !namesButton(step, text)));

// --- Answers to a step ---

// The choice a typed answer names: "order", "Order!", "order please", or "2" for the second.
// Numbers count only when no name has a digit ("1 kg" / "2 kg").
const plainText = (s) => (s || '').trim().toLowerCase().normalize('NFC').replace(/[\uFE0E\uFE0F]/g, '');
function choiceOf(buttons, text) {
  const exact = buttons.find((b) => plainText(b.title) === plainText(text));
  if (exact || !plainText(text)) return exact || null;
  const bare = (s) => plainText(s).replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const said = bare(text);
  const asked = said.replace(/^(please|pls|plz) | (please|pls|plz)$/g, '');
  const named = said && buttons.find((b) => [said, asked].includes(bare(b.title)));
  if (named) return named;
  return /^\d{1,2}$/.test(said) && !buttons.some((b) => /\d/.test(b.title)) ? buttons[Number(said) - 1] || null : null;
}

// A number as typed in India and its digits, with the 91 that WhatsApp always sends.
// "+..." or "00..." means the country code is already there and is kept as typed.
function addIndiaCode(typed, digits) {
  if (/^(\+|00)/.test(typed)) return digits.replace(/^00/, '');
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  return digits;
}
// "Ask for WhatsApp number" (mc-6b). A full number with country code, from a
// reply like "98765 43210" or "my number is +65 9123 4567": an Indian 10-digit
// mobile gets 91 (the phone-duplicates rule). With "+" or "00" typed, 10-15
// digits (Singapore is 65 + 8); without, the result must be 11-15 digits, so a
// bare 10-digit number that isn't an Indian mobile is not guessed at.
function parseWhatsappNumber(text) {
  const m = String(text || '').replace(/\p{Cf}/gu, '').match(/(?:\+|00)?\d[\d\s\-().]{7,22}\d/);
  if (!m) return null;
  const phone = addIndiaCode(m[0], m[0].replace(/\D/g, ''));
  return (/^(\+|00)/.test(m[0]) ? /^\d{10,15}$/ : /^\d{11,15}$/).test(phone) ? phone : null;
}
// The same step asking for an email instead (instagram-ask-email.md): config.collect 'email'.
const asksEmail = (step) => step?.type === 'ask_whatsapp_number' && step.config?.collect === 'email';
// The address in "it's Anu@Example.com." in small letters, or null. Whether it exists is not known.
function parseEmail(text) {
  const m = String(text || '').normalize('NFKC').replace(/\p{Cf}/gu, '').slice(0, 2000)
    .match(/(?<![\w.%+@-])[a-z0-9](?:[\w.%+-]{0,62}[\w%+-])?@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?![\w@-])/i);
  return m && m[0].length <= 254 && !m[0].includes('..') ? m[0].toLowerCase() : null;
}
// What the asking step wants from this answer, or null.
const answerTo = (step, text) => (asksEmail(step) ? parseEmail(text) : parseWhatsappNumber(text));
// "No" or "skip" to the email question: they get the rest without it, and are not asked again.
const skipsEmail = (step, text) => asksEmail(step) && (saysNo(text) || ['skip', 'skip it', 'dont want', "don't want"].includes(normalize(text)));

const igMatch = {
  matchesTrigger, blockedWord, matchRule, hasStart, matchSource, isSource, isComment, LIVE_LIMIT, isNext, onItsPost, originalPost, hasWord, isStar, RULE_TARGET, startRule,
  isOptOutMessage, isOptInMessage, normalize, alwaysStops, meansStop, STOPPED_TEXT, wantsPerson, goesToTeam, saysNo, refuses, choiceOf, parseWhatsappNumber, addIndiaCode, asksEmail, parseEmail, answerTo, skipsEmail,
};
if (node) module.exports = igMatch; else window.igMatch = igMatch;
}());
