// Sends one email from the connected Google account. It shows in that
// account's Sent folder. Send only: Wasi has no permission to read mail.
const { api } = require('./googleAuth');

const line = (s) => String(s).replace(/[\r\n]+/g, ' ').trim(); // no extra headers through a value
// Names and subjects with other letters go out as RFC 2047 words, short enough for
// mail's 76-character lines.
function encoded(s) {
  const text = line(s);
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words = [''];
  for (const ch of text) {
    if (Buffer.byteLength(words[words.length - 1] + ch) > 39) words.push('');
    words[words.length - 1] += ch;
  }
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

function message({ from, to, subject, html, replyTo, headers = {} }) {
  const head = {
    From: `Wasi <${line(from)}>`, To: [].concat(to).map(line).join(', '), Subject: encoded(subject),
    ...(replyTo ? { 'Reply-To': line(replyTo) } : {}),
    ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [line(k), line(v)])),
    'MIME-Version': '1.0', 'Content-Type': 'text/html; charset=UTF-8', 'Content-Transfer-Encoding': 'base64',
  };
  const body = Buffer.from(html).toString('base64').replace(/.{76}/g, '$&\r\n');
  return `${Object.entries(head).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body}`;
}

const send = (token, mail) => api(token, 'POST', 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
  { raw: Buffer.from(message(mail)).toString('base64url') }, 'send the email');

module.exports = { send, message };
