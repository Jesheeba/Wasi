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

// Pure: the Graph `message` with a button for each link, or null when it stays a text. The link
// stays readable in the text too. Quick replies come along as buttons, because Instagram takes
// them only with a text; `qr:` marks them, so tapOf() knows them from a card's own button.
const TAP = 'qr:';
function linkMessage(text, quickReplies, username) {
  const links = linksIn(text);
  const replies = quickReplies || [];
  if (!links.length || [...text].length > MAX_TEXT || (replies.length && links.length + replies.length > MAX_BUTTONS)) return null;
  const ours = `https://www.instagram.com/${username}/`.toLowerCase();
  const buttons = links.slice(0, MAX_BUTTONS).map((url, i) => ({
    type: 'web_url', url, title: url.toLowerCase() === ours ? 'Open our profile' : i ? `Open link ${i + 1}` : 'Open link',
  }));
  for (const q of replies) {
    const title = typeof q === 'string' ? q : q.title;
    buttons.push({ type: 'postback', title, payload: `${TAP}${typeof q === 'string' ? q : q.payload || title}` });
  }
  return { attachment: { type: 'template', payload: { template_type: 'button', text, buttons } } };
}

// The payload of the reply button this person tapped, or undefined when they wrote.
function tapOf(event) {
  const { message, postback } = event?.raw || {};
  if (message?.quick_reply?.payload) return message.quick_reply.payload;
  return String(postback?.payload || '').startsWith(TAP) ? postback.payload.slice(TAP.length) : undefined;
}

module.exports = { linksIn, linkMessage, tapOf, MAX_TEXT };
