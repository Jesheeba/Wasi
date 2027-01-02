// Links in an Instagram message as buttons (build-docs/features/instagram-link-buttons.md).
// Instagram often shows a link in a text as plain text; Meta's button template opens it.
const MAX_TEXT = 640; // Meta: characters above the buttons
const MAX_BUTTONS = 3;
const LINK = /(?<![\w/.@-])(?:https:\/\/|www\.)[^\s<>"]+/gi; // Meta takes https only

function linksIn(text) {
  const found = new Set();
  for (const [raw] of String(text || '').matchAll(LINK)) {
    let link = raw.replace(/[.,;:!?'*_~|\]}]+$/, '');
    if (link.endsWith(')') && !link.includes('(')) link = link.replace(/[).,;:!?]+$/, '');
    try {
      const url = new URL(/^www\./i.test(link) ? `https://${link}` : link);
      if (/[^.]\.[^.]/.test(url.hostname)) found.add(url.href);
    } catch { /* not a link */ }
  }
  return [...found];
}

// What the buttons already say is left out of the text: the reply names written under it, and the
// link when it ends a line. A link inside a sentence, or one of several, stays, or the words
// around it would make no sense. Copied by linked() in ig-automations.js.
function withoutButtons(text, titles, links) {
  const names = `\n\n${titles.join(' / ')}`;
  let t = titles.length && text.endsWith(names) ? text.slice(0, -names.length) : text;
  if (links === 1) t = t.replace(/[ \t]*(?<![\w/.@-])(?:https:\/\/|www\.)[^\s<>"]+[ \t]*$/gim, '').replace(/\n{3,}/g, '\n\n').trim();
  return t || text;
}

// Pure: the Graph `message` with a button for each link, or null when it stays a text. Quick replies come along as buttons, because Instagram takes
// them only with a text; `qr:` marks them, so tapOf() knows them from a card's own button.
const TAP = 'qr:';
const OWN_PROFILE = 'Open our profile';
function linkMessage(text, quickReplies, username) {
  const links = linksIn(text);
  const replies = quickReplies || [];
  const shown = withoutButtons(text, replies.map((q) => (typeof q === 'string' ? q : q.title)), links.length);
  if (!links.length || [...shown].length > MAX_TEXT || (replies.length && links.length + replies.length > MAX_BUTTONS)) return null;
  const ours = `https://www.instagram.com/${username}/`.toLowerCase();
  const buttons = links.slice(0, MAX_BUTTONS).map((url, i) => ({
    type: 'web_url', url, title: url.toLowerCase() === ours ? OWN_PROFILE : i ? `Open link ${i + 1}` : 'Open link',
  }));
  for (const q of replies) {
    const title = typeof q === 'string' ? q : q.title;
    buttons.push({ type: 'postback', title, payload: `${TAP}${typeof q === 'string' ? q : q.payload || title}` });
  }
  return { attachment: { type: 'template', payload: { template_type: 'button', text: shown, buttons } } };
}

// Whether opening this link can be counted (instagram-link-clicks.md). These addresses open an
// app, and through our redirect the phone may show a web page instead. Copied by appLink() in
// ig-automations.js.
const APP_LINK = /(^|\.)(whatsapp\.com|wa\.me|instagram\.com|ig\.me|instagr\.am|m\.me|messenger\.com|t\.me|play\.google\.com|apps\.apple\.com)$/i;
const countable = (url) => !APP_LINK.test(new URL(url).hostname);

// The payload of the reply button this person tapped, or undefined when they wrote.
function tapOf(event) {
  const { message, postback } = event?.raw || {};
  if (message?.quick_reply?.payload) return message.quick_reply.payload;
  return String(postback?.payload || '').startsWith(TAP) ? postback.payload.slice(TAP.length) : undefined;
}

module.exports = { linksIn, linkMessage, tapOf, countable, OWN_PROFILE, MAX_TEXT };
