(function () {
// Words that stop messages and words that start them again. The WHOLE message must be the word
// (trimmed, without end punctuation): "please don't stop the delivery" is not a stop.
//
// Only words whose everyday meaning is just that. An ordinary answer ("yes", "cancel") never
// belongs here, because a reply or a button tap counts whatever the question was. Reasons and
// history: build-docs/features/consent-answer-words.md.
const OPT_OUT_KEYWORDS = [
  // English
  'stop', 'unsubscribe', 'optout', 'opt out', 'stop all', 'remove me', 'quit',
  // Tamil script
  'நிறுத்து', 'நிறுத்துங்கள்', 'வேண்டாம்',
  // Tanglish (Tamil in Latin letters)
  'nirthu', 'nirthungal', 'venda', 'vendaam', 'vendam', 'thevaiyillai',
];

const OPT_IN_KEYWORDS = [
  // English
  'start', 'subscribe', 'optin', 'opt in',
  // Tamil script
  'தொடங்கு',
  // Tanglish (Tamil in Latin letters)
  'thodangu',
];
// Not opt-in words any more; the lists must never hold them again.
const RETIRED_OPT_IN_WORDS = ['yes', 'ஆம்', 'aam', 'resume'];

// Emoji, skin tones, variation selectors and invisible format characters
// (zero-width space/joiner, \p{Cf}) are dropped first, so "stop 🙏" and
// "STOP\u200B" still count. Tamil vowel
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

const optOutKeywords = { isOptOutMessage, OPT_OUT_KEYWORDS, isOptInMessage, OPT_IN_KEYWORDS, RETIRED_OPT_IN_WORDS, normalize };
// Also served raw at /optOutKeywords.js, for utils/igMatch.js in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = optOutKeywords; else window.optOutKeywords = optOutKeywords;
}());
