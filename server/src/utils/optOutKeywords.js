// Inbound opt-out detection (build plan Phase 4). Matches the WHOLE message
// body (after trimming and stripping trailing punctuation), not a substring
// search - "please don't stop the delivery" must not trigger this. This
// mirrors how real-world STOP-keyword compliance actually works (e.g. US
// CTIA guidelines define STOP as a message body that *is* "stop", not one
// that contains it) and keeps false-positive risk low, which matters more
// here than catching every possible phrasing: a false positive silently
// blocks legitimate marketing to someone who never asked to stop, a false
// negative is a compliance gap - both are real costs, so precision is the
// deliberate choice over recall.
//
// Only words whose sole everyday meaning is "stop messaging me". Ordinary
// answers are excluded even when they can mean no (2026-12-21): "cancel" was
// on this list, so a customer tapping a template's Cancel button (a button tap
// arrives as its label) lost marketing too. A one-word reply is still matched
// whatever the business asked, so keep this list to opt-out words only.
//
// The Tamil/Tanglish entries are a best-effort list for Indian SMBs'
// customer base, NOT verified by a native speaker - extend or correct this
// as real inbound messages surface gaps, rather than treating it as
// complete. Tanglish (Tamil words transliterated into Latin script) varies
// by writer, so this covers the most commonly seen spellings, not all of them.
const OPT_OUT_KEYWORDS = [
  // English
  'stop', 'unsubscribe', 'optout', 'opt out', 'stop all', 'remove me', 'quit',
  // Tamil script
  'நிறுத்து', 'நிறுத்துங்கள்', 'வேண்டாம்',
  // Tanglish (best-effort, see comment above)
  'nirthu', 'nirthungal', 'venda', 'vendaam', 'vendam', 'thevaiyillai',
];

// Inbound opt-in detection (build plan Phase 4, approved in CLAUDE.md's
// Known Gaps - "a contact-initiated START keyword... is approved to lift
// a sticky opt-out, the only path that may"). Same whole-message matching
// rules as OPT_OUT_KEYWORDS above, for the same reasons (precision over
// recall - a false positive here silently re-enables marketing to someone
// who never asked for it back).
//
// Never an ordinary answer (2026-12-21): "yes", "ஆம்"/"aam" (yes) and "resume"
// were on this list, so a customer answering any question with "yes" was
// opted in to marketing - 31 contacts in production, one of them after a STOP.
// A one-word reply is matched whatever the business asked; only words that
// mean "send me messages again" belong here.
const OPT_IN_KEYWORDS = [
  // English
  'start', 'subscribe', 'optin', 'opt in',
  // Tamil script
  'தொடங்கு',
  // Tanglish (best-effort, same caveat as OPT_OUT_KEYWORDS above)
  'thodangu',
];
// Words removed from OPT_IN_KEYWORDS above. Kept only for
// scripts/revert-answer-word-optins.js, which undoes their past effect.
const RETIRED_OPT_IN_WORDS = ['yes', 'ஆம்', 'aam', 'resume'];

// Emoji, skin tones, variation selectors and invisible format characters
// (zero-width space/joiner, \p{Cf}) are dropped first, so "stop 🙏" and
// "STOP\u200B" still count (automation-fix-plan.md A1, TC-0168). Tamil vowel
// signs are combining marks (\p{M}) and are kept.
function normalize(text) {
  return (text || '')
    .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE00-\uFE0F\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim().toLowerCase().replace(/[.!?,]+$/, '');
}

function isOptOutMessage(body) {
  const normalized = normalize(body);
  if (!normalized) return false;
  return OPT_OUT_KEYWORDS.includes(normalized);
}

function isOptInMessage(body) {
  const normalized = normalize(body);
  if (!normalized) return false;
  return OPT_IN_KEYWORDS.includes(normalized);
}

module.exports = { isOptOutMessage, OPT_OUT_KEYWORDS, isOptInMessage, OPT_IN_KEYWORDS, RETIRED_OPT_IN_WORDS, normalize };
