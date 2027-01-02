// Instagram > Automations: the list, "Which post is it for?", the short form with its phone
// preview, Test and Go live. Served raw like charts.js; app.js passes its own helpers to
// init() and calls show() when the tab opens.
//
// An automation is one document (server/src/services/igAutomationDrafts.js):
//   { name, starts, entry, steps: [{ id, type, config }], edges: [{ from, to, type, value? }] }
// The form reads it and writes to it; there is no second copy. What the form cannot show stays
// in the document untouched (quickOf() returns null then).
(function () {
'use strict';

const M = window.igMatch; // server/src/utils/igMatch.js: the matching code of the server

// ------------------------------------------------------------------ small things
const ICONS = {
  back: 'M15 5l-7 7 7 7', plus: 'M12 5v14M5 12h14', msg: 'M4 5h16v11H9l-5 4z', file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h4',
  x: 'M6 6l12 12M18 6L6 18', dots: 'M5 12h.01M12 12h.01M19 12h.01', warn: 'M12 4l9 16H3zM12 10v4M12 17v.1',
  info: 'M12 11v5M12 8v.1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', ok: 'M5 12.5l4.5 4.5L19 7.5', undo: 'M8 7L4 11l4 4M4 11h10a5 5 0 0 1 0 10h-3',
  redo: 'M16 7l4 4-4 4M20 11H10a5 5 0 0 0 0 10h3', bin: 'M5 7h14M10 4h4M7 7l1 13h8l1-13', play: 'M7 4l12 8-12 8z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', story: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v8M8 12h8',
  bolt: 'M13 3L5 13h6l-1 8 8-10h-6z', phone: 'M7 2h10v20H7zM11 19h2', pause: 'M8 5v14M16 5v14', copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  flow: 'M12 3v5M12 8l-6 6v6M12 8l6 6v6',  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1', ad: 'M4 10v4h3l8 4V6L7 10zM18.5 9.5a4 4 0 0 1 0 5M7 14l1 5h2',
  list: 'M4 6h.01M4 12h.01M4 18h.01M9 6h11M9 12h11M9 18h11', clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  live: 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2',
  people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.7-6 6-6s6 2.5 6 6M16 5a3 3 0 0 1 0 6M17.5 14.5c2 .8 3.5 2.7 3.5 5.5',
};
const ic = (n) => `<svg class="iga-i${n === 'dots' ? ' iga-i-dots' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;
const MAX_BYTES = 1000; const MAX_BUTTONS = 13; const MAX_WORDS = 20; const WORD_LETTERS = 60;
const RUN_MS = 10_000; const SAVE_MS = 700; const RETRY_MS = 5000; const MAX_UNDO = 50;
const FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.mp4,.mov,.webm,.ogg,.avi,.aac,.m4a,.wav';
const LOCALE = 'en-IN';
const many = (n, one, more = `${one}s`) => `${n.toLocaleString(LOCALE)} ${n === 1 ? one : more}`;
const people = (n) => many(n, 'person', 'people');
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const fold = (s) => String(s || '').trim().normalize('NFC').toLowerCase();
const uid = () => crypto.randomUUID();
const ago = (at) => {
  const h = Math.max(0, Math.floor((Date.now() - new Date(at)) / 3_600_000));
  if (h < 1) return 'less than an hour ago';
  if (h < 24) return `${many(h, 'hour')} ago`;
  const days = Math.floor(h / 24);
  return days < 21 ? `${many(days, 'day')} ago` : new Date(at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
};
// "{name}" on the screen, "{{customer_name}}" in the document.
const shownText = (t) => String(t || '').replace(/\{\{\s*customer_name\s*\}\}/g, '{name}');
const storedText = (t) => t.replace(/(^|[^{])\{name\}(?!\})/g, '$1{{customer_name}}');
// The text as a person reads it: the name filled in, any other {{value|fallback}} by its fallback.
const fill = (t, name) => String(t || '').replace(/\{\{\s*customer_name\s*(?:\|[^}]*)?\}\}/g, name).replace(/\{\{[^{}|]*(?:\|([^{}]*))?\}\}/g, (m, fallback) => fallback || '');
const bytes = (t) => new TextEncoder().encode(t).length;

// ------------------------------------------------------------------ the document
const SENDS = new Set(['send_text', 'send_interactive_buttons', 'capture_reply', 'ask_whatsapp_number', 'send_media']);
const QUESTIONS = new Set(['send_interactive_buttons', 'capture_reply', 'ask_whatsapp_number']);
const stepOf = (doc, id) => doc.steps.find((s) => s.id === id);
const outOf = (doc, id) => doc.edges.filter((e) => e.from === id);
const goesTo = (doc, id, type) => stepOf(doc, outOf(doc, id).find((e) => e.type === type)?.to);
const buttonsOf = (s) => (Array.isArray(s?.config.buttons) ? s.config.buttons : []);
const isInvite = (s) => s?.type === 'send_text' && s.config.skip_followers === true;
// "Only after they follow you": one button, and Instagram is asked who follows.
const isGate = (s) => s?.type === 'send_interactive_buttons' && s.config.must_follow === true;
// The first message with one button ("Yes, send it"): any answer goes on.
// Asks for an email before the file or message (instagram-ask-email.md).
const isEmailAsk = (s) => M.asksEmail(s);
const isOffer = (s) => s?.type === 'send_interactive_buttons' && !isGate(s) && buttonsOf(s).length === 1;
const newOffer = (body = '') => newStep('send_interactive_buttons', { body, buttons: [{ ...newButton(), title: 'Yes, send it' }] });
const NOT_YET = 'It looks like you do not follow us yet. Please follow, then tap the button below.';
const newGate = () => newStep('send_interactive_buttons', { body: 'Almost there! Follow us first, then tap the button below.', retry_body: NOT_YET, buttons: [{ ...newButton(), title: "I've followed" }], must_follow: true });
const isText = (s) => s?.type === 'send_text' && !isInvite(s);
const isAnswer = (s) => isText(s) || (s?.type === 'send_media' && !s.config.media_url);
const textKey = (s) => (s.type === 'send_media' ? 'caption' : 'body');
const newStep = (type, config = {}) => ({ id: uid(), type, config });
const newButton = () => ({ id: uid().slice(0, 8), title: '' });
const startIndex = (doc, kind) => doc.starts.findIndex((s) => s.kind === kind);
// A link or an ad can be added beside any other start.
const mainStarts = (doc) => doc.starts.filter((s) => !M.isSource(s.kind));
// On a post or on a live video: the first message is a private reply, and Instagram allows one.
const commentAt = (doc) => doc.starts.findIndex((s) => ['comment', 'live'].includes(s.kind));
const fromComment = (doc) => commentAt(doc) >= 0;
const hasLive = (doc) => startIndex(doc, 'live') >= 0;
const isAny = (s) => (s?.words || []).includes('*');
const sameWords = (a, b) => a.length === b.length && a.every((w, i) => fold(w) === fold(b[i]));
// "Also when someone sends the same word as a message": both starts carry the same words.
function mirrored(doc) {
  if (mainStarts(doc).length !== 2) return false;
  const c = doc.starts[startIndex(doc, 'comment')]; const m = doc.starts[startIndex(doc, 'dm')];
  return Boolean(c && m && !isAny(c) && sameWords(c.words, m.words));
}
const parseWords = (text) => {
  const list = text.split(/[,;\n]/).map((w) => w.trim()).filter((w) => w && w !== '*');
  return [...new Map(list.map((w) => [fold(w), w])).values()];
};

// The short form's view of the document, or null when it has grown past the form:
// first message (with one button or none), then nothing / one file or message, the WhatsApp question, the invite; or
// 2 or more choices with one message or file each.
function quickOf(doc) {
  const f = stepOf(doc, doc.entry);
  const kinds = mainStarts(doc).map((s) => s.kind).sort().join();
  if (!f || (mainStarts(doc).length > 1 && kinds !== 'comment,dm')) return null;
  const left = new Set(doc.steps.map((s) => s.id));
  left.delete(f.id);
  if (f.type === 'send_interactive_buttons' && !isOffer(f)) {
    const out = outOf(doc, f.id);
    const answers = buttonsOf(f).map((b) => {
      const s = stepOf(doc, out.find((e) => e.type === 'button_id' && e.value === b.id)?.to);
      return s && isAnswer(s) && !outOf(doc, s.id).length && left.delete(s.id) ? s : null;
    });
    return answers.length > 1 && answers.every(Boolean) && out.length === answers.length && !left.size ? { kind: 'choices', f, answers } : null;
  }
  if (!isText(f) && !isOffer(f)) return null;
  const q = { kind: 'none', f };
  for (let at = f; ;) {
    const out = outOf(doc, at.id);
    if (!out.length) return left.size || ((q.gate || q.email) && !q.main) ? null : q;
    const s = stepOf(doc, out[0].to);
    if (out.length > 1 || out[0].type !== (isGate(at) || isOffer(at) ? 'button_id' : 'always') || !s || !left.delete(s.id)) return null;
    if (isGate(s) && !q.main && !q.gate && !q.email) q.gate = s;
    else if (isEmailAsk(s) && !q.main && !q.email) q.email = s;
    else if (isAnswer(s) && !q.main && !q.follow) { q.main = s; q.kind = s.type === 'send_media' ? 'file' : 'message'; } else if (s.type === 'ask_whatsapp_number' && !isEmailAsk(s) && q.main && !q.ask && !q.follow) q.ask = s;
    else if (isInvite(s) && q.main && !q.follow) q.follow = s;
    else if (s.type === 'end') q.end = s;
    else return null;
    at = s;
  }
}
// Writes what quickOf() read back as a chain. A question needs a step after it.
function writeChain(doc, q) {
  const chain = [q.f, q.main && q.gate, q.main && q.email, q.main, q.ask, q.follow].filter(Boolean);
  if (q.ask && !q.follow) chain.push(q.end || newStep('end'));
  doc.steps = chain;
  doc.edges = chain.slice(1).map((s, i) => ({ from: chain[i].id, to: s.id, ...(isGate(chain[i]) || isOffer(chain[i]) ? { type: 'button_id', value: chain[i].config.buttons[0].id } : { type: 'always' }) }));
  doc.entry = q.f.id;
}
function writeChoices(doc, f, answers) {
  doc.steps = [f, ...answers];
  doc.edges = f.config.buttons.map((b, i) => ({ from: f.id, to: answers[i].id, type: 'button_id', value: b.id }));
  doc.entry = f.id;
}

// First messages Wasi writes. Swapped for each other only while nobody has edited them.
const FIRST = {
  ask: 'Hi {{customer_name}}! Shall I send the details? Reply YES.',
  tap: 'Hi {{customer_name}}! Shall I send the details? Tap the button or reply YES.',
  pick: 'Hi {{customer_name}}! What would you like to know? Reply with one of these.',
  last: 'Hi {{customer_name}}! Thank you for your comment. Write to us here any time.',
  wrote: 'Hi {{customer_name}}! Thanks for writing to us.',
  came: 'Hi {{customer_name}}! Thanks for coming by.',
  mention: 'Thank you for sharing us in your story, {{customer_name}}!',
};
function fitText(doc) {
  const q = quickOf(doc);
  if (!q || !Object.values(FIRST).includes(q.f.config.body)) return;
  const kind = q.kind === 'choices' ? 'pick' : startIndex(doc, 'story_mention') >= 0 ? 'mention' : !mainStarts(doc).length ? 'came' : !fromComment(doc) ? 'wrote' : q.kind === 'none' ? 'last' : isOffer(q.f) ? 'tap' : 'ask';
  q.f.config.body = FIRST[kind];
}

// A file, a message, choices or nothing after the first message. What was there is kept as
// long as the automation is open. The first step gets a new id when its kind changes: people
// may be standing on the old one (the server refuses the same id with another kind).
function setKind(d, kind) {
  const { doc } = d;
  const q = quickOf(doc);
  if (!q || q.kind === kind) return;
  d.stash[q.kind] = { steps: doc.steps, edges: doc.edges, entry: doc.entry };
  const { body } = q.f.config;
  const old = d.stash[kind];
  if (old) {
    Object.assign(doc, { steps: old.steps, edges: old.edges, entry: old.entry });
    stepOf(doc, doc.entry).config.body = body;
    giveLateFiles(d, doc);
  } else if (kind === 'choices') {
    writeChoices(doc, newStep('send_interactive_buttons', { body, buttons: [newButton(), newButton()] }), [newStep('send_text', { body: '' }), newStep('send_text', { body: '' })]);
  } else {
    // A button only where something follows it: kept, or new with a message nobody has written yet.
    const button = kind !== 'none' && (isOffer(q.f) || (S.firstButton && fromComment(doc) && (q.kind === 'choices' || (q.kind === 'none' && Object.values(FIRST).includes(body)))));
    const f = isOffer(q.f) === button && q.kind !== 'choices' ? q.f : button ? newOffer(body) : newStep('send_text', { body });
    writeChain(doc, { f, main: kind === 'none' ? null : kind === 'file' ? newStep('send_media', { caption: '' }) : newStep('send_text', { body: '' }) });
  }
  fitText(doc);
}

// Files that arrived while their step was not in the document (another kind chosen, or undone).
const giveLateFiles = ({ late }, doc) => doc.steps.forEach((s) => { if (late.has(s.id) && !s.config.file_id) s.config.file_id = late.get(s.id); });

// The most messages one person can get, the reply under the comment included.
function maxSends(doc) {
  const known = new Map();
  const most = (id) => {
    if (known.has(id)) return known.get(id);
    known.set(id, 0); // a ring counts once
    const s = stepOf(doc, id);
    const n = !s ? 0 : (SENDS.has(s.type) ? 1 : 0) + (s.type === 'send_media' && String(s.config.caption || '').trim() ? 1 : 0) + Math.max(0, ...outOf(doc, id).map((e) => most(e.to)));
    known.set(id, n);
    return n;
  };
  return most(doc.entry) + (doc.starts.some((s) => s.kind === 'comment' && s.publicReply.on) ? 1 : 0);
}

// The name in the link: letters, numbers and "-" only, and not one that another link has.
const linkKey = (text) => String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
function newSource(kind, name, mine = []) {
  const taken = new Set([...mine, ...(S.list || []).flatMap((a) => a.starts)].filter((t) => t.kind === 'link').map((t) => t.key));
  const base = linkKey(name) || 'link';
  let key = kind === 'link' ? base : null;
  for (let i = 2; taken.has(key); i++) key = `${base}-${i}`;
  return { kind, key, mediaId: null, words: ['*'], publicReply: { on: false, texts: [] } };
}
function newDoc(kind, mediaId, name) {
  const doc = { name, entry: null, steps: [], edges: [], starts: [M.isSource(kind) ? newSource(kind, name) : {
    kind, mediaId, words: ['story', 'story_mention'].includes(kind) ? ['*'] : [],
    publicReply: kind === 'comment' ? { on: true, texts: ['Sent you a message. Please check your inbox.', 'Done! Look in your messages.'] } : { on: false, texts: [] },
  }] };
  const f = S.firstButton && kind === 'comment' ? newOffer(FIRST.wrote) : newStep('send_text', { body: FIRST.wrote });
  writeChain(doc, { f, main: kind === 'comment' ? newStep('send_media', { caption: '' }) : null });
  fitText(doc);
  return doc;
}

// ------------------------------------------------------------------ state
let H; // helpers from app.js
let root; let dlg; let menuBox;
const S = { view: 'list', filter: 'all', accounts: [], list: null, runs: [], listError: null, sending: null, firstButton: false, media: null, mediaError: null, settings: null, changing: null, seq: 0 }; // changing: the start that gets another post
const changing = () => S.changing !== null;
let d = null; // the open automation
const esc = (v) => H.esc(v);
const readOnly = () => H.isAgent();
const $ = (sel, box = root) => box.querySelector(sel);
const handle = () => S.accounts.find((a) => a.status === 'active')?.username || S.accounts[0]?.username || 'your account';
const post = (id) => (S.media || []).find((m) => m.id === id);
// Inside quotes a caption loses its last full stop.
const inQuotes = (m) => `"${clip(caption(m), 60).replace(/[.,;:\s]+$/, '')}"`;
const caption = (m) => (m.caption || '').replace(/\s+/g, ' ').trim() || (m.type === 'VIDEO' ? 'Reel without a caption' : 'Post without a caption');
const api = (path, options) => H.authFetch(`/api/instagram/automations${path}`, options);
const send = (path, body, options = {}) => api(path, { method: 'POST', body: JSON.stringify(body || {}), ...options });

async function loadMedia({ again } = {}) {
  if (S.media && !again) return;
  S.mediaError = null; S.mediaAt = Date.now();
  try {
    const r = await H.authFetch('/api/instagram/media');
    S.media = r.media || [];
    // "My next post" found on the way: every copy on this page that still waits gets it.
    const give = (x, key) => { if (r.found?.[x[key]]) x[key] = r.found[x[key]]; };
    [...(S.list || []).flatMap((a) => a.starts), ...(d?.doc?.starts || [])].forEach((t) => give(t, 'mediaId'));
    (d?.others?.rules || []).forEach((x) => give(x, 'media_id'));
  } catch (err) { S.mediaError = err.message || 'error'; }
}
// A start waits for the next post, or has one that is newer than the posts on this page.
const postsAreOld = () => S.media && Date.now() - S.mediaAt > 60_000 && (S.list || []).some((a) => isOn(a.status) && a.starts.some((t) => t.kind === 'comment' && t.mediaId && !post(t.mediaId)));
async function loadList(focus) {
  const seq = ++S.seq;
  S.listError = null;
  try {
    const r = await api('');
    if (seq !== S.seq) return;
    S.list = r.automations.map((a) => (a.draftId ? { ...a, hasUnpublishedChanges: true } : a)); S.sending = r.sending; S.firstButton = r.firstButton;
  } catch (err) { if (seq !== S.seq) return; S.listError = err.message || 'error'; }
  if (S.view === 'list') render(document.activeElement?.id === 'iga-h' ? focus : null); // a new one was not in the list before
  if (!S.listError && postsAreOld()) loadMedia({ again: true }).then(() => { if (S.view === 'list') render(); });
  // The numbers come on their own: without them the list still works.
  const reached = await api('/results').then((r) => r.reached, () => null);
  if (seq !== S.seq || !reached) return;
  S.reached = reached;
  if (S.view === 'list') render();
}

// ------------------------------------------------------------------ words for things
const adOf = (id) => S.sources?.ads.find((a) => a.id === id);
function startLine(t, i) {
  const w = isAny(t) || !t.words.length ? '' : `"${t.words.join('" or "')}"`;
  const p = t.mediaId && post(t.mediaId);
  const lead = i ? 'someone' : 'Someone';
  if (t.kind === 'comment') return `${lead} comments ${isAny(t) ? 'anything' : w || '...'} on ${!t.mediaId ? 'any post' : M.isNext(t.mediaId) ? 'your next post' : p ? inQuotes(p) : 'one post'}`;
  if (t.kind === 'dm') return `${lead} messages ${isAny(t) ? 'anything' : w || '...'}`;
  if (t.kind === 'story') return `${lead} replies ${isAny(t) ? 'anything' : w || '...'} to your story`;
  if (t.kind === 'live') return `${lead} comments ${isAny(t) ? 'anything' : w || '...'} on your live video`;
  if (t.kind === 'link') return `${lead} opens your link${t.key ? ` "${t.key}"` : ''}`;
  if (t.kind === 'ad') return `${lead} comes from ${t.key ? `your ad${adOf(t.key)?.title ? ` "${clip(adOf(t.key).title, 60)}"` : ''}` : 'an Instagram ad of yours'}`;
  return `${lead} mentions you in their story`;
}
const starts = (list) => list.map(startLine).join(', or ');
const fileName = (s) => d?.files[s.config.file_id]?.name || s.config.file_name || (s.config.file_id ? 'your file' : '');
// What it sends, in the words of the list. `sends` as the server's list() makes it.
function sentence(list, sends) {
  if (!list.length) return 'No start chosen yet.';
  const what = { choices: () => `offer ${many(sends.count, 'choice')}`, file: () => `send ${sends.name || 'a file'}`, message: () => 'send a message', public_reply: () => 'reply under the comment' }[sends?.kind];
  return `${starts(list)}${what ? `: ${what()}` : ''}.`;
}
function sendsOf(doc) {
  const choices = doc.steps.find((s) => s.type === 'send_interactive_buttons' && buttonsOf(s).length > 1);
  if (choices) return { kind: 'choices', count: buttonsOf(choices).length };
  const file = doc.steps.find((s) => s.type === 'send_media');
  if (file) return { kind: 'file', name: fileName(file) };
  return doc.steps.some((s) => SENDS.has(s.type)) ? { kind: 'message' } : null;
}
const PILLS = {
  draft: ['', 'Draft'], live: ['badge-success badge-status', 'Live'], paused: ['', 'Paused'],
  not_sending: ['badge-danger', 'Not sending'], nothing_starts: ['badge-warning', 'Nothing starts it'],
};
function pill(a) {
  const news = a.hasUnpublishedChanges && a.status !== 'draft'; const both = news && a.status === 'live';
  const [cls, word] = both ? ['badge-warning', 'Live, changes not published'] : PILLS[a.status] || PILLS.draft;
  return `<span class="badge ${cls || 'badge-neutral'}">${word}</span>${news && !both ? ' <span class="badge badge-warning">Changes not published</span>' : ''}`;
}
const thumb = (kind, mediaId) => {
  const url = kind === 'ad' ? adOf(mediaId)?.photo : mediaId && post(mediaId)?.thumbnail;
  return `<span class="iga-thumb">${/^https:\/\//.test(url || '') ? `<img src="${esc(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}${ic(kind === 'comment' ? 'grid' : kind === 'dm' ? 'msg' : kind === 'live' || M.isSource(kind) ? kind : kind ? 'story' : 'bolt')}</span>`;
};
const isOn = (status) => ['live', 'not_sending', 'nothing_starts'].includes(status);
const FILTERS = [['all', 'All', () => true], ['live', 'Live', (a) => isOn(a.status)], ['draft', 'Draft', (a) => a.status === 'draft' || a.hasUnpublishedChanges], ['paused', 'Paused', (a) => a.status === 'paused']];
// A rule with a draft is one row: the rule's, with its real status. It opens the draft.
const rows = () => S.list.filter((a) => !S.list.some((r) => r.draftId === a.id));

function sendingNote() {
  if (!S.sending) return '';
  if (!S.sending.connected) {
    return `<div class="iga-note iga-note-bad" role="status">${ic('warn')}<div class="iga-grow"><b>Instagram is no longer connected.</b> Nothing is being sent. After you reconnect, you can still send to people who commented in the last 7 days.</div>${readOnly() ? '' : '<button type="button" class="btn-secondary btn-auto" data-act="reconnect">Reconnect</button>'}</div>`;
  }
  if (S.sending.paused) {
    return `<div class="iga-note iga-note-warn" role="status">${ic('warn')}<div class="iga-grow"><b>All automatic replies are paused</b> in the Instagram settings. Nothing is being sent.</div>${readOnly() ? '' : '<button type="button" class="btn-secondary btn-auto" data-act="settings">Open settings</button>'}</div>`;
  }
  return '';
}

// ------------------------------------------------------------------ the list
function listHtml() {
  const loaded = S.list && !S.listError;
  let body;
  if (S.listError) {
    body = `<div class="empty-state iga-empty" role="alert"><h3 class="iga-title">Your automations could not be loaded</h3><p>They are still running. Check your internet and try again.</p><button type="button" class="btn-primary btn-auto" data-act="retry-list">Try again</button></div>`;
  } else if (!loaded) {
    body = `<div class="iga-list" aria-busy="true"><span class="sr-only" role="status">Loading your automations</span>${'<div class="iga-row"><span class="skeleton iga-sk"></span></div>'.repeat(3)}</div>`;
  } else if (!S.list.length) {
    body = readOnly() ? '<div class="empty-state iga-empty"><h3 class="iga-title">No automations yet</h3><p>An owner, admin or manager can make one.</p></div>'
      : '<div class="empty-state iga-empty"><h3 class="iga-title">Turn a comment into a conversation</h3><p>Pick a post. When someone comments a word you choose, Wasi sends them your price list, a file or a set of choices.</p><button type="button" class="btn-primary btn-auto" data-act="new">Pick a post</button></div>';
  } else {
    const shown = rows().filter(FILTERS.find(([k]) => k === S.filter)[2]);
    body = `<div class="segmented iga-seg" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" aria-pressed="${S.filter === k}" data-act="filter" data-v="${k}">${l}</button>`).join('')}</div>
      ${shown.length ? `<ul class="iga-list">${shown.map(rowHtml).join('')}</ul>` : '<div class="iga-list iga-none">None here.</div>'}`;
  }
  return `<div class="iga-head"><div class="iga-grow"><h2 class="iga-title" id="iga-h" tabindex="-1">Automations</h2><p class="text-muted">Replies Wasi sends for @${esc(handle())}.</p></div>
    ${loaded && S.list.length ? `<button type="button" class="btn-secondary btn-auto" data-act="activity">${ic('list')}What happened</button>` : ''}${loaded && !readOnly() && S.list.length ? `<button type="button" class="btn-primary btn-auto" data-act="new">${ic('plus')}New automation</button>` : ''}</div>
    ${readOnly() ? '<div class="iga-note">You can look, but not change anything. Ask an owner, admin or manager.</div>' : ''}${sendingNote()}${body}`;
}
function rowHtml(a) {
  const t = a.starts[0];
  return `<li class="iga-row">${thumb(t?.kind, t?.mediaId || t?.key)}
    <div class="iga-row-main"><div class="iga-row-top"><button type="button" class="iga-open" data-act="open" data-id="${esc(a.id)}">${esc(a.name)}</button>${pill(a)}</div>
      <p class="text-muted">${esc(sentence(a.starts, a.sends))}</p>${S.reached?.[a.id] ? `<p class="iga-small">Reached ${people(S.reached[a.id])} in 30 days</p>` : ''}</div>
    ${a.peopleInside ? `<div class="iga-num"><b>${a.peopleInside.toLocaleString(LOCALE)}</b><span>in it now</span></div>` : ''}
    ${readOnly() ? '' : `<button type="button" class="icon-btn" data-act="more" data-id="${esc(a.id)}" aria-haspopup="dialog" aria-label="${esc(`More for ${a.name}`)}">${ic('dots')}</button>`}</li>`;
}

// ------------------------------------------------------------------ "What happened"
// Every comment and message with what Wasi did, or why it did nothing. S.act: { show, of, items, next, error, busy };
// of: { id, name } when it is about one automation, which stays open behind it.
const SHOWS = [['all', 'All'], ['missed', 'Not answered'], ['answered', 'Answered']];
const CAME_AS = { comment: 'Comment', live_comment: 'Comment on a live', dm: 'Message', story_reply: 'Story reply', story_mention: 'Story mention', link_open: 'Opened a link or ad' };
const DID = { answered: 'ok', team: 'people', waiting: 'clock', missed: 'warn', other: 'info' };
const didHtml = (o) => (o ? `<p class="iga-did iga-did-${o.state}">${ic(DID[o.state])}<span>${esc(o.text)}</span></p>` : '');
function activityHtml() {
  const a = S.act;
  const rowsHtml = () => a.items.map((e) => `<li class="iga-row"><div class="iga-row-main"><div class="iga-row-top"><button type="button" class="iga-open" data-act="person" data-id="${esc(e.id)}" data-v="${esc(e.conversationId)}">${e.handle ? `@${esc(e.handle)}` : 'Instagram user'}</button><span class="iga-small">${CAME_AS[e.kind] || ''}, ${ago(e.at)}</span></div>
      ${e.text ? `<p class="text-muted">${esc(clip(e.text, 160))}</p>` : ''}${didHtml(e.outcome)}</div></li>`).join('');
  const none = a.next ? 'None in the newest ones. Look further back.' : { all: 'No comments or messages in the last 30 days.', missed: 'Nothing was left without an answer in the last 30 days.', answered: 'Nothing was answered in the last 30 days.' }[a.show];
  const body = a.error && !a.items ? '<div class="empty-state iga-empty" role="alert"><h3 class="iga-title">This could not be loaded</h3><p>Your automations are still running. Check your internet and try again.</p><button type="button" class="btn-primary btn-auto" data-act="actretry">Try again</button></div>'
    : !a.items ? `<div class="iga-list" aria-busy="true"><span class="sr-only" role="status">Loading what happened</span>${'<div class="iga-row"><span class="skeleton iga-sk"></span></div>'.repeat(4)}</div>`
      : `${a.items.length ? `<ul class="iga-list">${rowsHtml()}</ul>` : `<div class="iga-list iga-none" role="status">${none}</div>`}
        ${a.next ? `<div class="iga-center iga-older"><button type="button" class="btn-secondary btn-auto" data-act="actmore"${a.busy ? ' aria-busy="true"' : ''}>Show older</button></div>` : ''}`;
  return `<div class="iga-head"><button type="button" class="icon-btn" data-act="actback" aria-label="${a.of ? 'Back to the automation' : 'Back to automations'}">${ic('back')}</button>
      <div class="iga-grow"><h2 class="iga-title" id="iga-h" tabindex="-1">What happened</h2><p class="text-muted">${a.of ? `People who came to "${esc(a.of.name)}"` : 'Comments and messages'}, last 30 days. Press one to open the chat.</p></div></div>
    <div class="segmented iga-seg" role="group" aria-label="Show">${SHOWS.map(([k, l]) => `<button type="button" aria-pressed="${a.show === k}" data-act="actshow" data-v="${k}">${l}</button>`).join('')}</div>${body}`;
}
async function loadActivity({ more = false } = {}) {
  const a = S.act; const seq = (a.seq = (a.seq || 0) + 1);
  a.busy = more; a.error = null;
  const q = new URLSearchParams({ show: a.show, ...(a.of && { automation: a.of.id }), ...(more && { before: a.next.at, beforeId: a.next.id }) });
  let first = null;
  try {
    const r = await api(`/activity?${q}`);
    if (a !== S.act || seq !== a.seq) return;
    first = more && r.items[0]; a.items = more ? [...a.items, ...r.items] : r.items; a.next = r.next;
  } catch (err) {
    if (a !== S.act || seq !== a.seq) return;
    a.error = err.message || 'error';
    if (a.items) H.showToast('Could not load more. Try again.', 'error');
  }
  a.busy = false;
  if (S.view === 'activity') render(first ? `[data-act="person"][data-id="${first.id}"]` : null);
}
function openActivity(show, of = null) {
  S.act = { show, of, items: null, next: null };
  S.view = 'activity'; render('#iga-h'); loadActivity();
}

// ------------------------------------------------------------------ "Which post is it for?"
function pickHtml() {
  const others = (S.list || []).filter((a) => a.status !== 'paused' && a.id !== d?.id).sort((a, b) => isOn(b.status) - isOn(a.status)); // the ones that answer now first
  const used = (id) => others.find((a) => a.starts.some((t) => t.kind === 'comment' && (t.mediaId === id || (id === 'next' && M.isNext(t.mediaId)))));
  const has = (id) => (used(id) ? `<span class="iga-has">Has: ${esc(used(id).name)}</span>` : '');
  let posts;
  if (S.mediaError) posts = `<div class="iga-note iga-note-bad iga-wide" role="alert">${ic('warn')}<div class="iga-grow"><b>Your posts could not be loaded.</b>${changing() ? '' : ' The other choices still work.'}</div><button type="button" class="btn-secondary btn-auto" data-act="retry-media">Try again</button></div>`;
  else if (!S.media) posts = `<span class="sr-only" role="status">Loading your posts</span>${'<div class="iga-post" aria-hidden="true"><span class="skeleton iga-sk-post"></span></div>'.repeat(5)}`;
  else {
    posts = S.media.map((m) => `<button type="button" class="iga-post" data-act="pick" data-id="${esc(m.id)}">${thumb('comment', m.id)}<span class="iga-post-text"><b>${esc(clip(caption(m), 70))}</b>
      <span class="iga-small">${[m.type === 'VIDEO' ? 'Reel' : '', m.at ? ago(m.at) : ''].filter(Boolean).join(', ')}</span>${has(m.id)}</span></button>`).join('');
  }
  return `<div class="iga-head"><button type="button" class="icon-btn" data-act="list" aria-label="${changing() ? 'Back, keep the post' : 'Back to automations'}">${ic('back')}</button>
      <div class="iga-grow"><h2 class="iga-title" id="iga-h" tabindex="-1">Which post is it for?</h2><p class="text-muted">Wasi will answer the comments on it.</p></div></div>
    <div class="iga-posts"><button type="button" class="iga-post" data-act="pick" data-id="next">${thumb('comment')}<span class="iga-post-text"><b>My next post</b><span class="iga-small">The first one you publish after Go live</span>${has('next')}</span></button>${posts}<button type="button" class="iga-post iga-post-any" data-act="pick" data-id="">${thumb('comment')}<span class="iga-post-text"><b>Any post</b><span class="iga-small">Also the ones you post later</span></span></button></div>
    ${changing() ? '' : `<h3 class="iga-h3">Not about a post?</h3><div class="iga-other">${[
      ['live', 'live', 'Comments on my live video', 'Every live, also the next ones'],
      ['dm', 'msg', 'A word in a message', 'Someone writes "price" to you'], ['story', 'story', 'A reply to your story', 'Any story, any words or some'], ['story_mention', 'story', 'A mention in their story', 'Someone shares your shop'],
      ['link', 'link', 'My link or QR code', 'For your bio, a poster or a bill'], ['ad', 'ad', 'My Instagram ad', 'People who tap "Send message" on it'],
    ].map(([k, i, l, s]) => `<button type="button" data-act="pickother" data-v="${k}">${ic(i)}<span><b>${l}</b><span class="iga-small">${s}</span></span></button>`).join('')}</div>`}`;
}

// ------------------------------------------------------------------ what is wrong, and where
const STEP_NAMES = { send_text: 'Message', send_media: 'File', send_interactive_buttons: 'Choices', ask_whatsapp_number: 'WhatsApp question', capture_reply: 'Question', delay: 'Wait', condition: 'Check', go_to_flow: 'Go to', notify_team: 'Tell your team' };
function whereOf(p) {
  const { doc } = d;
  const s = p.stepId && stepOf(doc, p.stepId);
  if (!s) return p.start === undefined ? 'The automation' : 'Start';
  if (s.id === doc.entry) return 'First message';
  if (isInvite(s)) return 'Invitation';
  if (isGate(s)) return 'Follow step';
  if (isEmailAsk(s)) return 'Email question';
  const into = doc.edges.find((e) => e.to === s.id);
  const b = into && buttonsOf(stepOf(doc, into.from)).find((x) => x.id === into.value);
  return b?.title ? `${STEP_NAMES[s.type] || 'Step'}, after "${b.title}"` : STEP_NAMES[s.type] || 'Step';
}
// The field a finding belongs to, or null.
function fieldOf(p) {
  const { doc } = d;
  if (p.start !== undefined) {
    if (['public_reply_empty', 'one_public_reply'].includes(p.code) || (p.code === 'unknown_variable' && !p.stepId)) return `pub:${p.start}:0`;
    if (['no_link_name', 'source_taken', 'same_source'].includes(p.code)) return `key:${p.start}`;
    if (!['no_words', 'stop_word', 'any_with_words', 'any_comment', 'same_word'].includes(p.code)) return null;
    return `words:${mirrored(doc) ? startIndex(doc, 'comment') : p.start}`;
  }
  const s = p.stepId && stepOf(doc, p.stepId);
  if (!s) return null;
  if (['no_file', 'file_missing', 'file_invalid'].includes(p.code)) return `file:${s.id}`;
  if (p.code.startsWith('button_')) {
    const seen = new Set();
    const b = p.code === 'button_unnamed' ? buttonsOf(s).find((x) => !x.title.trim())
      : p.code === 'button_twice' ? buttonsOf(s).find((x) => { const k = fold(x.title); const twice = k && seen.has(k); seen.add(k); return twice; })
        : buttonsOf(s).find((x) => p.message.includes(`"${x.title}"`));
    return b ? `btn:${s.id}:${b.id}` : null;
  }
  return ['text_empty', 'text_too_long', 'unknown_variable', 'may_be_empty'].includes(p.code) ? `text:${s.id}` : null;
}
// The same words serve both starts: the finding about the second one is a repetition.
const findings = (list) => (list || []).filter((p) => !(p.code === 'no_words' && mirrored(d.doc) && p.start === startIndex(d.doc, 'dm')));
function errorOf(key) {
  if (key.startsWith('words:')) { // the server would refuse to save these
    const { words } = d.doc.starts[Number(key.slice(6))] || { words: [] };
    if (words.length > MAX_WORDS) return `Use at most ${MAX_WORDS} words.`;
    if (words.some((w) => w.length > WORD_LETTERS)) return `One word can have up to ${WORD_LETTERS} letters. Put commas between words.`;
  }
  return d.shown && !d.quiet.has(key) ? findings(d.view.problems).find((p) => fieldOf(p) === key)?.message || '' : '';
}

// ------------------------------------------------------------------ the short form
const idOf = (key) => `iga-f-${key.replace(/[^\w-]/g, '-')}`;
function countOf(s) {
  const text = (s.config[textKey(s)] || '') + (isGate(s) ? `\n\nhttps://www.instagram.com/${'x'.repeat(30)}/` : '');
  const names = s.type === 'send_interactive_buttons' ? `\n\n${buttonsOf(s).map((b) => b.title).join(' / ')}` : '';
  return bytes(fill(text, text.includes('{{customer_name') ? 'x'.repeat(30) : '') + names); // a name has up to 30 letters
}
const countText = (s) => `${countOf(s).toLocaleString(LOCALE)} of ${MAX_BYTES.toLocaleString(LOCALE)}`;
function field({ key, label, value, area, step, hint, max, ph, labelHidden }) {
  const id = idOf(key); const e = errorOf(key);
  const attrs = `id="${id}" class="form-input${area ? ' iga-area' : ''}${area === 'one' ? ' iga-one' : ''}" data-f="${esc(key)}" aria-describedby="${id}-e${hint ? ` ${id}-h` : ''}"${max ? ` maxlength="${max}"` : ''}${ph ? ` placeholder="${esc(ph)}"` : ''}${e ? ' aria-invalid="true"' : ''}`;
  return `<div class="iga-field"><div class="iga-label"><label class="form-label${labelHidden ? ' sr-only' : ''}" for="${id}">${label}</label>${step ? `<span class="iga-count${countOf(step) > MAX_BYTES ? ' iga-over' : ''}" data-count="${step.id}">${countText(step)}</span>` : ''}</div>
    ${area ? `<textarea ${attrs}${area === 'one' ? ' rows="1"' : ''}>${esc(value)}</textarea>` : `<input ${attrs} value="${esc(value)}" autocomplete="off">`}
    <p class="iga-err" id="${id}-e" data-err="${esc(key)}">${esc(e)}</p>${hint ? `<p class="form-hint" id="${id}-h">${hint}</p>` : ''}</div>`;
}
const textField = (s, label, more = {}) => field({ key: `text:${s.id}`, label, value: shownText(s.config[textKey(s)]), step: s, ...more });
const toggle = (flag, on, label) => `<label class="wasi-toggle"><input type="checkbox" role="switch" data-flag="${flag}"${on ? ' checked' : ''}><span class="iga-toggle-label">${label}</span></label>`;
const tick = (flag, on, label) => `<label class="iga-tick"><input type="checkbox" data-flag="${esc(flag)}"${on ? ' checked' : ''}><span>${label}</span></label>`;
function fileField(s) {
  const key = `file:${s.id}`; const id = idOf(key); const e = errorOf(key);
  const name = fileName(s); const busy = d.uploads.get(s.id);
  return `<div class="iga-field"><div class="iga-filebox${e ? ' iga-bad' : ''}">${ic('file')}<span class="iga-grow">${busy ? `<span role="status">Uploading ${esc(busy)}...</span>` : !name ? '<span class="text-muted">No file yet</span>'
    : s.config.file_id && !readOnly() ? `<button type="button" class="iga-link" data-act="openfile" data-id="${esc(s.config.file_id)}">${esc(name)}</button>` : `<b>${esc(name)}</b>`}</span>
    ${readOnly() ? '' : `<label class="btn-secondary btn-auto iga-choose"${busy ? ' aria-busy="true"' : ''}><input type="file" class="sr-only" id="${id}" data-file="${s.id}" accept="${FILE_ACCEPT}" aria-describedby="${id}-e ${id}-h"${busy ? ' disabled' : ''}>${name ? 'Change' : 'Choose file'}<span class="sr-only"> to send</span></label>`}</div>
    <p class="iga-err" id="${id}-e" data-err="${esc(key)}">${esc(e)}</p><p class="form-hint" id="${id}-h">PDF, video or audio up to 25 MB, photo up to 8 MB.</p></div>`;
}
function wordHint(t) {
  const phrase = t.words.find((w) => /\s/.test(w));
  if (!t.words.length || isAny(t)) return 'Put commas between words. Capital letters do not matter.';
  if (phrase) return `Starts only when "${esc(phrase)}" is written together, in this order. Separate words? Put commas between them.`;
  return `Starts on ${t.words.map((w) => `"${esc(w)}"`).join(' or ')}. Capital letters do not matter.`;
}
const wordsField = (i, label) => field({ key: `words:${i}`, label, value: d.raw[i] ?? d.doc.starts[i].words.filter((w) => w !== '*').join(', '), ph: 'price, menu', hint: `<span data-words="${i}">${wordHint(d.doc.starts[i])}</span>` });
// " 2" when several starts are about comments, so that every control says which one it is for.
const commentStarts = () => d.doc.starts.map((t, i) => [t, i]).filter(([t]) => t.kind === 'comment');
const numberOf = (i) => { const all = commentStarts(); return all.length > 1 ? ` ${all.findIndex(([, x]) => x === i) + 1}` : ''; };
const igLink = (key) => `https://ig.me/m/${encodeURIComponent(handle())}?ref=${key}`;
// A name of the owner's choice in English letters; the link follows what is typed.
function linkHtml(t, i) {
  const src = S.sources;
  return `${field({ key: `key:${i}`, label: 'Name of the link', value: d.raw[i] ?? t.key ?? '', max: 50, ph: 'price-list', hint: 'English letters and numbers. If you change it, links and QR codes you already gave out no longer start this.' })}
    <div data-link="${i}">${linkBox(t, i)}</div>
    <p class="iga-small">It opens a chat with you in the Instagram app. It does not work on instagram.com in a browser. If you change your Instagram username, share the link and QR code again.</p>
    ${src && !src.starters ? `<div class="iga-note iga-note-warn">${ic('warn')}<div class="iga-grow"><b>New people do not get this yet.</b> Instagram needs a starter question: a button people see when they open a chat with you for the first time.</div>${readOnly() ? '' : '<button type="button" class="btn-secondary btn-auto" data-act="addstarter">Add one</button>'}</div>` : ''}
    ${src && !src.hearsLinks ? `<div class="iga-note iga-note-warn">${ic('warn')}<div class="iga-grow"><b>People who already chatted with you do not get this yet.</b> Instagram must be told once to send link visits to Wasi.</div>${readOnly() ? '' : '<button type="button" class="btn-secondary btn-auto" data-act="hearlinks">Turn it on</button>'}</div>` : ''}`;
}
function linkBox(t, i) {
  if (!t.key) return '<p class="text-muted">Your link shows here when it has a name.</p>';
  const live = isOn(d.view.status) && d.view.liveLinks?.includes(t.key);
  return `<div class="iga-linkbox"><img src="${qrPng(igLink(t.key), 4)}" alt="QR code of the link" width="96" height="96"><div class="iga-grow"><p class="iga-linktext">${esc(igLink(t.key))}</p>
      <div class="iga-linkacts"><button type="button" class="btn-secondary btn-auto" data-act="copylink" data-i="${i}">${ic('copy')}Copy link</button><button type="button" class="btn-secondary btn-auto" data-act="qr" data-i="${i}">Download QR</button></div>
      ${live ? '' : '<p class="iga-small">It answers after you go live. Until then it only opens the chat.</p>'}</div></div>`;
}
// Black on white with the empty edge scanners need, in the light and the dark theme.
function qrPng(text, cell) {
  const qr = window.qrcode(0, 'M'); qr.addData(text); qr.make();
  const n = qr.getModuleCount(); const edge = 4;
  const c = document.createElement('canvas'); c.width = (n + 2 * edge) * cell; c.height = c.width;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.width); g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + edge) * cell, (y + edge) * cell, cell, cell);
  return c.toDataURL('image/png');
}
function adHtml(t, i) {
  const e = errorOf(`key:${i}`);
  const ads = [...(S.sources?.ads || [])];
  if (t.key && !ads.some((a) => a.id === t.key)) ads.unshift({ id: t.key, title: '', people: 0 });
  const one = (id, name, small) => `<button type="button" class="iga-kind iga-ad" aria-pressed="${(t.key || '') === id}" data-act="pickad" data-i="${i}" data-id="${esc(id)}">${thumb('ad', id)}<span><b>${esc(name)}</b><span class="iga-small">${small}</span></span></button>`;
  return `<div class="iga-ads" role="group" aria-label="Which ad" tabindex="-1" data-f="key:${i}">${one('', 'Any ad', 'Also the ones you make later')}${ads.map((a) => one(a.id, a.title || 'Ad without a title', a.people ? `${people(a.people)} came from it` : 'One of your ads')).join('')}</div>
    <p class="iga-err" data-err="key:${i}">${esc(e)}</p>
    <p class="iga-small">${ads.length ? 'Only ads that open an Instagram chat, and only after the first person came from them.' : 'To answer one ad on its own, come back after the first person came from it. Then it shows here.'}</p>`;
}
const sourceHtml = (t, i) => `${d.doc.starts.length > 1 ? `<div class="iga-or"><h4 class="iga-h4">${i ? 'Or when' : 'When'} someone ${t.kind === 'link' ? 'opens my link' : 'comes from my ad'}</h4>${!readOnly() ? `<button type="button" class="icon-btn" data-act="delstart" data-i="${i}" aria-label="Remove ${t.kind === 'link' ? 'the link' : 'the ad'}${t.kind === 'link' && t.key ? ` ${esc(t.key)}` : ''}">${ic('x')}</button>` : ''}</div>` : ''}${t.kind === 'link' ? linkHtml(t, i) : adHtml(t, i)}`;
const addStartHtml = () => {
  const { starts: all } = d.doc;
  if (readOnly() || d.kind === 'rule' || !all.length || all.length >= 10) return '';
  return `<div class="iga-links iga-addstart"><button type="button" class="iga-link" data-act="addstart" data-v="link">${all.some((t) => t.kind === 'link') ? 'Add another link' : 'Also start from a link or QR code'}</button>${all.some((t) => t.kind === 'ad' && !t.key) ? '' : `<button type="button" class="iga-link" data-act="addstart" data-v="ad">${all.some((t) => t.kind === 'ad') ? 'Add another ad' : 'Also start from an Instagram ad'}</button>`}</div>`;
};
const liveHtml = () => `<p class="iga-small">Works for every live, also the next ones. Instagram allows these messages only while you are live, and only as a private message.</p>
    ${S.sources && !S.sources.hearsLive ? `<div class="iga-note iga-note-warn">${ic('warn')}<div class="iga-grow"><b>Comments on your live do not reach Wasi yet.</b> Instagram must be told once to send them.</div>${readOnly() ? '' : '<button type="button" class="btn-secondary btn-auto" data-act="hearlinks" data-v="live">Turn it on</button>'}</div>` : ''}`;
function startHtml() {
  const { doc } = d;
  const c = startIndex(doc, 'comment'); const m = startIndex(doc, 'dm');
  return doc.starts.map((t, i) => {
    const any = isAny(t);
    if (t.kind === 'comment') {
      const p = post(t.mediaId);
      return `${numberOf(i) && `<p><b>Post${numberOf(i)}</b></p>`}<div class="iga-postline">${thumb('comment', t.mediaId)}<div class="iga-grow"><b>${!t.mediaId ? 'Any post' : M.isNext(t.mediaId) ? 'My next post' : p ? esc(clip(caption(p), 90)) : 'One post'}</b><p class="iga-small">${!t.mediaId ? 'Also the ones you post later' : M.isNext(t.mediaId) ? (t.mediaId !== 'next' && isOn(d.view.status) ? 'Waiting for your next post. The first post or reel you publish now gets it.' : 'The first post or reel you publish after Go live. Older posts get no answer.') : p?.at ? ago(p.at) : ''}</p></div>
          ${readOnly() ? '' : `<button type="button" class="btn-secondary btn-auto" data-act="changepost" data-i="${i}">Change<span class="sr-only"> the post${numberOf(i)}</span></button>`}</div>
        ${any ? '' : wordsField(i, `Words in the comment${numberOf(i) && ` on post${numberOf(i)}`}`)}${tick(`any:${i}`, any, `Any comment${numberOf(i) && ` on post${numberOf(i)}`}, whatever they write`)}
        ${mainStarts(doc).length === 1 || (m >= 0 && mainStarts(doc).length === 2) ? tick('alsodm', m >= 0, any ? 'Also when someone sends a word as a message' : 'Also when someone sends the same word as a message') : ''}`;
    }
    if (t.kind === 'dm') return c >= 0 && mirrored(doc) ? '' : `${any ? '' : wordsField(i, 'Words in the message')}${tick(`any:${i}`, any, 'Any message, when nothing else answers it (once a day for each person)')}`;
    if (t.kind === 'live') return `${any ? '' : wordsField(i, 'Words in the comment')}${tick(`any:${i}`, any, 'Any comment, whatever they write')}${liveHtml()}`;
    if (t.kind === 'story') return `${any ? '' : wordsField(i, 'Words in the reply')}${tick(`any:${i}`, any, 'Any reply to any story')}`;
    if (M.isSource(t.kind)) return sourceHtml(t, i);
    return '<p class="text-muted">Someone mentions you in their story. This works for public accounts.</p>';
  }).join('') + addStartHtml();
}
const publicHtml = () => commentStarts().map(([{ publicReply: t }, n]) => {
  const on = numberOf(n) && ` on post${numberOf(n)}`;
  return `${toggle(`pub:${n}`, t.on, `Reply under the comment${on}`)}${t.on ? `${(t.texts.length ? t.texts : ['']).map((x, i) => `<div class="iga-with-x">${field({ key: `pub:${n}:${i}`, label: `Public reply${on}, version ${i + 1}`, labelHidden: true, value: shownText(x), area: 'one', max: 2200 })}
      ${t.texts.length > 1 && !readOnly() ? `<button type="button" class="icon-btn" data-act="delpub" data-i="${n}" data-v="${i}" aria-label="Remove version ${i + 1}${on}">${ic('x')}</button>` : ''}</div>`).join('')}
    <div class="iga-under"><span class="form-hint">Wasi takes turns with these. It posts one only after the private message is delivered.</span>${t.texts.length < 10 && !readOnly() ? `<button type="button" class="iga-link" data-act="addpub" data-i="${n}">Add another version<span class="sr-only">${on}</span></button>` : ''}</div>` : ''}`;
}).join('');
const WAIT = (comment) => `<div class="iga-band"><span><b>Wasi waits for their answer</b>${comment ? 'Instagram allows one message per comment. When they answer, you can chat for 24 hours.' : 'You can send more for 24 hours after each answer.'}</span></div>`;
const gateHtml = (s) => `${textField(s, 'Ask them to follow', { area: true, hint: 'Wasi adds the link to your profile. People who already follow you do not get this.' })}
  ${field({ key: `btn:${s.id}:${s.config.buttons[0].id}`, label: 'Button, up to 20 letters', value: s.config.buttons[0].title, max: 20 })}
  ${field({ key: `retry:${s.id}`, label: 'If they tap it but do not follow', value: shownText(s.config.retry_body), area: true, max: 250 })}
  <div class="iga-note iga-note-warn">${ic('warn')}<div class="iga-grow"><b>This is against Instagram's rules.</b> Instagram does not allow "follow us to get this" and can limit or block your account. The safer way is to send it first and then invite them to follow.</div></div>`;
const emailHtml = (s) => `${textField(s, 'Ask for the email', { area: true })}
  ${field({ key: `retry:${s.id}`, label: 'If it is not an email address', value: shownText(s.config.retry_body), area: true, max: 250 })}
  <p class="iga-small">They get the rest after they answer. Asked again once; if they say no or it is still not an address, they get it anyway. Someone who gave their email before is not asked. An email here is not a yes to newsletters.</p>`;
function nextHtml(q, comment) {
  const { doc } = d;
  if (!q) {
    const n = doc.steps.length - (stepOf(doc, doc.entry) ? 1 : 0);
    return `<section class="iga-card"><h3 class="iga-h3">What happens next</h3><div class="iga-note">${ic('flow')}<div class="iga-grow"><b>This part has grown past the short form.</b> It has ${many(n, 'more step')}. You can still change the words and the first message here.
      ${flowLink('Open it in the builder')}${!readOnly() && d.kind === 'automation' ? `<p data-noflow${canOpenFlow() ? ' hidden' : ''}>To open it in the builder, publish your changes first, or throw them away.</p>` : ''}</div></div></section>`;
  }
  const answer = (s, i) => {
    const b = buttonsOf(q.f)[i];
    return `<div class="iga-choice" role="group" aria-label="Choice ${i + 1}"><div class="iga-with-x">${field({ key: `btn:${q.f.id}:${b.id}`, label: `Choice ${i + 1}, up to 20 letters`, labelHidden: true, value: b.title, max: 20, ph: ['Prices', 'Order', 'Where are you?'][i] || 'Choice' })}
        ${q.answers.length > 2 && !readOnly() ? `<button type="button" class="icon-btn" data-act="delchoice" data-i="${i}" aria-label="Remove choice ${i + 1}">${ic('x')}</button>` : ''}</div>
      ${s.type === 'send_media' ? `${fileField(s)}${textField(s, 'Text with the file (optional)')}` : textField(s, 'They get', { area: true })}
      ${readOnly() ? '' : `<button type="button" class="iga-link" data-act="swapanswer" data-i="${i}">${s.type === 'send_media' ? 'Send a message instead' : 'Send a file instead'}</button>`}</div>`;
  };
  return `<section class="iga-card"><h3 class="iga-h3">${comment ? 'Then send them' : 'And then'}</h3>
    <div class="iga-kinds" role="group" aria-label="What to send">${[['file', 'A file', 'Price list, menu, photo'], ['message', 'A message', 'Text or a link'], ['choices', 'Choices', 'They pick, each gets its own answer']]
      .map(([k, l, s]) => `<button type="button" class="iga-kind" aria-pressed="${q.kind === k}" data-act="kind" data-v="${k}"><b>${l}</b><span class="iga-small">${s}</span></button>`).join('')}</div>
    ${q.kind === 'file' ? `${fileField(q.main)}${textField(q.main, 'Text with the file (optional)')}` : ''}
    ${q.kind === 'message' ? textField(q.main, 'Message', { area: true, ph: 'Here are our prices: ...' }) : ''}
    ${q.kind === 'none' ? `<p class="text-muted">Nothing more is sent.${comment ? ' That is fine if your first message says it all.' : ''}</p>` : ''}
    ${q.kind === 'choices' ? q.answers.map(answer).join('') : ''}
    ${q.main ? `${toggle('gate', q.gate, 'Only after they follow you')}${q.gate ? gateHtml(q.gate) : ''}
      ${toggle('email', q.email, 'Ask for their email first')}${q.email ? emailHtml(q.email) : ''}
      ${toggle('ask', q.ask, 'Then ask for their WhatsApp number')}${q.ask ? textField(q.ask, 'Question') : ''}
      ${q.gate ? '' : toggle('follow', q.follow, 'Then invite them to follow you')}${q.follow ? textField(q.follow, 'Invitation', { hint: 'People who already follow you do not get this.' }) : ''}` : ''}
    ${q.kind !== 'none' && !readOnly() ? `<div class="iga-links">${q.kind === 'choices' && q.answers.length < MAX_BUTTONS ? '<button type="button" class="iga-link" data-act="addchoice">Add a choice</button>' : ''}<button type="button" class="iga-link" data-act="kind" data-v="none">Send nothing more</button></div>` : ''}</section>`;
}
const HEADINGS = { live: 'When someone comments on your live', comment: 'When someone comments', dm: 'When someone sends you a word', story: 'When someone replies to your story', story_mention: 'When someone mentions you', link: 'When someone opens your link', ad: 'When someone comes from your ad' };
const JOIN = '<div class="iga-join" aria-hidden="true"></div>';
function quickHtml() {
  const { doc } = d;
  const q = quickOf(doc); const comment = fromComment(doc); const f = stepOf(doc, doc.entry);
  const firstText = f && SENDS.has(f.type) && f.type !== 'send_media';
  const wait = comment || (q && q.kind === 'choices');
  return `<fieldset class="iga-fields"${readOnly() || d.state === 'gone' ? ' disabled' : ''}>
    <section class="iga-card"><h3 class="iga-h3">${HEADINGS[doc.starts[0]?.kind] || 'When this happens'}</h3>${doc.starts.length ? startHtml() : '<p class="text-muted">Nothing starts this automation yet.</p>'}</section>
    ${commentStarts().length ? `${JOIN}<section class="iga-card"><h3 class="sr-only">Public reply</h3>${publicHtml()}</section>` : ''}
    ${JOIN}<section class="iga-card"><h3 class="iga-h3">${comment ? 'Send one private message' : 'Send a message'}</h3>
      ${firstText ? textField(f, 'First message', { area: true, hint: `{name} becomes their Instagram name.${q?.kind === 'choices' ? ' The choices are written under the message, so they work on every phone.' : ''}` })
    : '<p class="text-muted">This automation does not begin with a message.</p>'}
      ${q?.main && (isOffer(f) || (S.firstButton && comment)) ? toggle('button', isOffer(f), 'Add a button to it') : ''}${q && isOffer(f) ? field({ key: `btn:${f.id}:${buttonsOf(f)[0].id}`, label: 'Button of the first message, up to 20 letters', value: buttonsOf(f)[0].title, max: 20, hint: 'Instagram on a computer does not show the button, so keep "reply YES" in the message. Any answer goes on.' }) : ''}</section>
    ${JOIN}${wait ? WAIT(comment) + JOIN : ''}${nextHtml(q, comment)}</fieldset>
    <p class="iga-limit" data-part="limit">${limitText()}</p>
    ${q ? `<p class="iga-more">${flowLink('Need more? Open in the builder')}</p>` : ''}`;
}
// Until the new builder exists: the old flow editor, which writes the live steps directly, so
// only when there is no draft beside them.
const canOpenFlow = () => !readOnly() && d.kind === 'automation' && Boolean(d.id) && (d.view.status !== 'draft' || !d.view.version) && !d.view.hasUnpublishedChanges && d.saved === d.rev;
const flowLink = (label) => (readOnly() ? '' : `<button type="button" class="iga-link" data-act="flow"${canOpenFlow() ? '' : ' hidden'}>${label}</button>`);
function limitText() {
  if (mainStarts(d.doc).length && mainStarts(d.doc).every((s) => s.kind === 'live')) return `Up to ${people(M.LIVE_LIMIT)} per live, first come, first served. This does not use up your hourly limit.`;
  const cap = S.settings?.hourlyCap; const n = maxSends(d.doc);
  if (!cap || !n) return '';
  return `Up to ${many(n, 'message')} per person. Your limit is ${cap.toLocaleString(LOCALE)} an hour, so about ${people(Math.max(1, Math.floor(cap / n)))} an hour. Others wait their turn.`;
}

// ------------------------------------------------------------------ one automation: the frame
const SAVE_TEXT = { saved: 'Saved', saving: 'Saving...', offline: 'Not saved. Trying again...', refused: 'Not saved', conflict: 'Not saved', gone: 'Not saved' };
const hasNews = () => d.view.status === 'draft' || d.view.hasUnpublishedChanges || d.saved !== d.rev;
const wantsLive = () => (d.kind === 'rule' ? d.saved !== d.rev : hasNews());
const canGoLive = () => !['offline', 'conflict', 'gone', 'refused'].includes(d.state) && !uploading() && !d.going;
// Files of steps that are not in the document any more hold nothing back.
const uploading = () => [...d.uploads.keys()].some((id) => stepOf(d.doc, id));
const goLabel = () => (['draft', 'paused'].includes(d.view.status) ? 'Go live' : 'Publish changes');
const canPause = () => d.kind === 'automation' && isOn(d.view.status) && !wantsLive();
function statusNote() {
  if (d.notLive) return `<div class="iga-note iga-note-bad" role="alert">${ic('warn')}<div class="iga-grow"><b>${d.view.status === 'draft' ? 'It did not go live.' : 'That did not go through.'}</b> ${esc(d.notLive)}</div></div>`;
  if (d.state === 'conflict') return `<div class="iga-note iga-note-bad" role="alert">${ic('warn')}<div class="iga-grow"><b>This was changed somewhere else.</b> Your last change was not saved.</div><button type="button" class="btn-secondary btn-auto" data-act="reload">Load the new version</button></div>`;
  if (d.state === 'gone') return `<div class="iga-note iga-note-bad" role="alert">${ic('warn')}<div class="iga-grow"><b>This automation was deleted.</b> Nothing you change here is saved.</div></div>`;
  if (d.state === 'refused') return `<div class="iga-note iga-note-bad" role="alert">${ic('warn')}<div class="iga-grow"><b>Not saved.</b> ${esc(d.message || '')}</div></div>`;
  if (d.state === 'offline') return `<div class="iga-note iga-note-warn" role="status">${ic('warn')}<div class="iga-grow"><b>Not saved. Trying again...</b> Keep this page open. You can go live when it is saved.</div></div>`;
  if (d.live) {
    const { first } = d.live;
    return `<div class="iga-note iga-note-good" role="status">${ic('ok')}<div class="iga-grow"><b>${first ? 'It is live.' : 'Your changes are live.'}</b>${first && fromComment(d.doc) ? ` ${startIndex(d.doc, 'comment') >= 0 ? (d.doc.starts.some((t) => t.kind === 'comment' && !M.isNext(t.mediaId)) ? 'Now comment from another account to try it.' : 'Now publish your post or reel on Instagram.') : 'It answers when you go live on Instagram.'}` : ''}</div></div>`;
  }
  if (d.kind === 'rule' && d.view.why) return `<div class="iga-note">${ic('info')}<div class="iga-grow">This rule does more than is shown here. ${esc(d.view.why)}</div></div>`;
  if (d.kind === 'rule' && !readOnly()) return `<div class="iga-note">${ic('info')}<div class="iga-grow">This is one of your rules. It works as before until you change something here and publish it.</div></div>`;
  if (d.view.fromRuleId && d.view.status === 'draft') return `<div class="iga-note">${ic('info')}<div class="iga-grow">Your rule keeps answering as before. Going live replaces it with this.</div></div>`;
  return '';
}
// Sending to people who already commented: progress and Stop, then the result for a day.
const runOf = () => S.runs.find((r) => d.doc.starts.some((s) => s.id === r.ruleId) && (r.status === 'running' || Date.now() - new Date(r.finishedAt) < 86_400_000));
function runNote() {
  const r = runOf();
  const missed = [...(d.left || []), ...(r?.notSent || [])];
  if (!r && !missed.length) return '';
  const going = r?.status === 'running'; const lost = (r ? r.skipped + r.failed : 0) + (d.left || []).length;
  const said = !r ? 'Sent to nobody who already commented.' : going ? `Sending to ${people(r.total)} who already commented: ${r.sent.toLocaleString(LOCALE)} sent`
    : `Sent to ${r.sent === r.total ? '' : `${r.sent.toLocaleString(LOCALE)} of `}${people(r.total)} who already commented.`;
  return `<div class="iga-note${going || lost || r.pending ? '' : ' iga-note-good'}">${ic(going || lost || r.pending ? 'people' : 'ok')}<div class="iga-grow"><b role="status">${said}</b>${r && (going ? r.waiting : r.reason) ? ` ${esc(going ? r.waiting : r.reason)}` : ''}
    ${lost ? `<details class="iga-details" id="iga-missed"${d.missedOpen ? ' open' : ''}><summary id="iga-missed-h">${people(lost)} not reached</summary><ul>${missed.map((p) => `<li><b>${p.handle ? `@${esc(p.handle)}` : 'Instagram user'}</b>: ${esc(p.reason || 'Not sent.')}</li>`).join('')}${lost > missed.length ? `<li>and ${(lost - missed.length).toLocaleString(LOCALE)} more</li>` : ''}</ul></details>` : ''}</div>
    ${going ? `<button type="button" class="btn-secondary btn-auto" data-act="stoprun" data-id="${esc(r.id)}">Stop</button>` : ''}</div>`;
}
// The latest live video: how many got it, who missed it and why.
function liveNote() {
  const l = d.onLive;
  if (!l || !hasLive(d.doc) || !(l.sent || l.waiting || l.missed.length)) return '';
  const lost = l.missed.reduce((sum, m) => sum + m.people, 0); const n = (x) => x.toLocaleString(LOCALE);
  const said = l.now ? `Live now: ${n(l.sent)} sent, ${n(l.waiting)} waiting` : `Your last live, ${ago(l.at)}: sent to ${people(l.sent)}`;
  return `<div class="iga-note${l.now || lost ? '' : ' iga-note-good'}">${ic(l.now || lost ? 'live' : 'ok')}<div class="iga-grow"><b role="status">${said}</b>
    ${lost ? `<details class="iga-details" id="iga-live-missed"${d.liveOpen ? ' open' : ''}><summary id="iga-live-missed-h">${people(lost)} not reached</summary><ul>${l.missed.map((m) => `<li>${people(m.people)}: ${esc(m.reason || 'Not sent.')}</li>`).join('')}</ul><p class="iga-small">Their comments are in the Inbox.</p></details>` : ''}</div></div>`;
}
// A link that opens an app: APP_LINK of server/src/utils/igLinkButtons.js.
const appLink = (text) => /(?<![\w/.@-])(?:https:\/\/|www\.)(?:[\w-]+\.)*(?:whatsapp\.com|wa\.me|instagram\.com|ig\.me|instagr\.am|m\.me|messenger\.com|t\.me|play\.google\.com|apps\.apple\.com)(?![\w.-]*\w)/i.test(text || '');
// What it brought in 30 days, in people.
function resultsHtml() {
  const r = d.results;
  if (!r || (d.view.status === 'draft' && !r.reached && !r.missed.length)) return '';
  const lost = r.missed.reduce((sum, m) => sum + m.people, 0); const has = (types) => d.doc.steps.some((s) => types.has(s.type));
  const tiles = [['People reached', r.reached], ['Wrote back', r.wroteBack], ...(r.numbers || d.doc.steps.some((s) => s.type === 'ask_whatsapp_number' && !isEmailAsk(s)) ? [['Gave their number', r.numbers]] : []), ...(r.emails || d.doc.steps.some(isEmailAsk) ? [['Gave their email', r.emails || 0]] : []), ...(r.gotLink ? [['Opened your link', `${r.openedLink.toLocaleString(LOCALE)} of ${r.gotLink.toLocaleString(LOCALE)}`]] : []), ...(has(QUESTIONS) ? [['Reached the end', r.finished]] : [])];
  return `<section class="iga-card iga-results"><div class="iga-results-head"><h3 class="iga-h3">Results, last ${r.days} days</h3>${r.reached || lost ? '<button type="button" class="iga-link" data-act="activityof">See each comment and message</button>' : ''}</div>
    ${r.reached || lost ? `<dl class="iga-tiles">${tiles.map(([l, v]) => `<div><dt>${l}</dt><dd>${v.toLocaleString(LOCALE)}</dd></div>`).join('')}</dl>
    ${r.emails && !H.isAgent() ? '<button type="button" class="iga-link" data-act="emails">Download all emails</button>' : ''}
    ${d.doc.steps.some((s) => appLink(s.config?.[textKey(s)])) ? '<p class="iga-small">Links to WhatsApp, Instagram and other apps are not counted.</p>' : ''}
    ${lost ? `<details class="iga-details" id="iga-lost"${d.lostOpen ? ' open' : ''}><summary id="iga-lost-h">Not reached in 30 days: ${people(lost)}</summary><ul>${r.missed.map((m) => `<li>${people(m.people)}: ${esc(m.reason)}</li>`).join('')}</ul></details>` : ''}` : '<p class="text-muted">Nobody has started it yet. As soon as someone does, you see it here.</p>'}</section>`;
}
async function loadResults() {
  const me = d;
  if (!me?.id) return;
  const r = await api(`/${encodeURIComponent(me.id)}/results`).catch(() => null);
  if (!r || d !== me) return;
  me.results = r; derived();
}
async function loadLive() {
  const me = d;
  clearTimeout(S.liveTimer);
  if (!me?.id || me.kind !== 'automation' || !hasLive(me.doc)) return;
  const shown = root.getClientRects().length > 0;
  if (shown) me.onLive = await api(`/${encodeURIComponent(me.id)}/live`).then((r) => r.live, () => me.onLive);
  if (d !== me || S.view !== 'detail') return;
  if (shown) derived();
  S.liveTimer = setTimeout(() => { if (d === me) loadLive(); }, me.onLive?.now ? RUN_MS : 6 * RUN_MS);
}
async function loadRuns() {
  loadLive(); loadResults();
  const me = d;
  clearTimeout(S.runTimer);
  if (readOnly() || !me?.id) return;
  // Kept as they were on a failure: progress is extra.
  const runs = await H.authFetch('/api/instagram/past-runs').then((r) => r.runs || [], () => S.runs);
  if (d !== me || S.view !== 'detail') return;
  S.runs = runs;
  derived();
  if (runOf()?.status === 'running') S.runTimer = setTimeout(() => { if (d === me && root.getClientRects().length) loadRuns(); }, RUN_MS);
}
const goButton = () => `<button type="button" class="btn-primary btn-auto" data-act="golive"${wantsLive() ? '' : ' hidden'}${canGoLive() ? '' : ' disabled'}>${goLabel()}</button>`;
const pauseButton = () => `<button type="button" class="btn-secondary btn-auto" data-act="pause"${canPause() ? '' : ' hidden'}>${ic('pause')}Pause</button>`;
function detailHtml() {
  const ro = readOnly();
  return `<div class="iga-top"><button type="button" class="icon-btn" data-act="list" aria-label="Back to automations">${ic('back')}</button>
      <input class="iga-name" id="iga-name" data-f="name" aria-label="Automation name" maxlength="120" value="${esc(d.doc.name)}"${ro ? ' readonly' : ''}>
      <span data-part="pill">${pill(d.view)}</span>${ro ? '<span class="badge badge-neutral">View only</span>' : `<span class="iga-saved" data-part="saved" role="status">${SAVE_TEXT[d.state]}</span>`}
      <div class="iga-acts">${ro ? '' : `<button type="button" class="icon-btn" data-act="undo" aria-label="Undo"${d.undo.length ? '' : ' disabled'}>${ic('undo')}</button><button type="button" class="icon-btn" data-act="redo" aria-label="Redo"${d.redo.length ? '' : ' disabled'}>${ic('redo')}</button>`}
        <button type="button" class="btn-secondary btn-auto iga-preview-btn" data-act="preview">${ic('phone')}Preview</button><button type="button" class="btn-secondary btn-auto" data-act="test">${ic('play')}Test</button>
        ${ro ? '' : `${pauseButton()}${goButton()}`}
        ${ro ? '' : `<button type="button" class="icon-btn" data-act="more" data-id="" aria-haspopup="dialog" aria-label="More">${ic('dots')}</button>`}</div></div>
    <div class="iga-body"><div class="iga-quick" role="region" aria-label="Quick setup" tabindex="-1"><div class="iga-col"><div data-part="notes">${sendingNote()}${statusNote()}</div><div data-part="live">${liveNote()}</div><div data-part="run">${runNote()}</div><div data-part="results">${resultsHtml()}</div>${quickHtml()}</div></div>
      <aside class="iga-side" aria-label="Preview"><p class="iga-small"><b>What they see.</b> Answers on the right are examples.</p><div class="iga-phone" data-part="phone">${phoneHtml()}</div></aside></div>
    <div class="iga-bottom"><button type="button" class="btn-secondary btn-auto" data-act="preview">${ic('phone')}Preview</button><button type="button" class="btn-secondary btn-auto" data-act="test">${ic('play')}Test</button>${ro ? '' : `${pauseButton()}${goButton()}`}</div>`;
}
const openingHtml = () => (d.error ? `<div class="iga-page"><div class="empty-state iga-empty" role="alert"><h2 class="iga-title">This automation could not be opened</h2><p>${esc(d.error)}</p><div class="iga-center"><button type="button" class="btn-secondary btn-auto" data-act="list">Back to automations</button><button type="button" class="btn-primary btn-auto" data-act="reload">Try again</button></div></div></div>`
  : `<div class="iga-page" aria-busy="true"><span class="sr-only" role="status">Opening the automation</span>${'<span class="skeleton iga-sk-card"></span>'.repeat(3)}</div>`);

// ------------------------------------------------------------------ the phone
const EXAMPLE = 'nila.reads';
const seen = (t) => esc(fill(t, EXAMPLE));
// One button on the first message is a real one and not written out (igFlowSteps does the same).
const realOffer = (s) => isOffer(s) && S.firstButton && firstWaits(d.doc, s);
const written = (s) => `${s.config.body || ''}${isGate(s) ? `\n\nhttps://www.instagram.com/${handle()}/` : ''}${s.type === 'send_interactive_buttons' && !realOffer(s) ? `\n\n${buttonsOf(s).map((b) => b.title || '...').join(' / ')}` : ''}`;
const shownButtons = (s) => buttonsOf(s).map((b) => ({ ...b, title: fill(b.title, EXAMPLE) }));
// Links go as buttons under the message: the rules of server/src/utils/igLinkButtons.js.
function linked(s) {
  const text = written(s);
  const links = new Set([...text.matchAll(/(?<![\w/.@-])(?:https:\/\/|www\.)[^\s<>"]+/gi)].map(([l]) => l.replace(/[.,;:!?'*_~|\]})]+$/, '')).filter((l) => /[^./]\.[^.]/.test(l)));
  const replies = buttonsOf(s).map((b) => b.title || '...');
  const names = `\n\n${replies.join(' / ')}`;
  let t = replies.length && text.endsWith(names) ? text.slice(0, -names.length) : text;
  if (links.size === 1) t = t.replace(/[ \t]*(?<![\w/.@-])(?:https:\/\/|www\.)[^\s<>"]+[ \t]*$/gim, '').replace(/\n{3,}/g, '\n\n').trim();
  t = t || text;
  if (!links.size || [...t].length > 640 || (replies.length && links.size + replies.length > 3)) return seen(text);
  const labels = [...links].slice(0, 3).map((l, i) => (l === `https://www.instagram.com/${handle()}/` ? 'Open our profile' : `Open link${i ? ` ${i + 1}` : ''}`));
  return seen(t) + [...labels, ...(realOffer(s) ? [] : replies)].map((l) => `<span class="iga-b-link">${seen(l)}</span>`).join('');
}
function bubble(s) {
  if (s.type === 'send_media') return `<div class="iga-b"><span class="iga-b-file">${ic('file')}${esc(fileName(s) || (s.config.media_url ? 'A file' : 'Your file'))}</span></div>${String(s.config.caption || '').trim() ? `<div class="iga-b">${seen(s.config.caption)}</div>` : ''}`;
  return String(s.config.body || '').trim() ? `<div class="iga-b">${linked(s)}</div>` : '<div class="iga-b iga-b-blank">Your message shows here</div>';
}
const mine = (t) => `<div class="iga-b iga-b-me">${esc(t)}</div>`;
const sys = (t, key) => `<p class="iga-sys${key ? ' iga-sys-key' : ''}">${esc(t)}</p>`;
const commentBox = (t, text, reply) => `<div class="iga-cmt"><div class="iga-cmt-post">${thumb(t.kind, t.mediaId)}<span><b>${esc(handle())}</b><br>${esc(t.kind === 'live' ? 'Your live video' : !t.mediaId ? 'Any of your posts' : M.isNext(t.mediaId) ? 'Your next post' : post(t.mediaId) ? clip(caption(post(t.mediaId)), 60) : 'One post')}</span></div>
  <p><b>${EXAMPLE}</b> ${esc(text)}</p>${reply ? `<p class="iga-cmt-re"><b>${esc(handle())}</b> ${seen(reply)}</p>` : ''}</div>`;
const CAME = { story_mention: 'They mention you in their story', link: 'They open your link', ad: 'They tap your ad' };
const publicReplyOf = (t) => (t.publicReply.on ? t.publicReply.texts.find((x) => x.trim()) || '...' : '');
// The first message waits when a comment can start it: the same for whoever starts it by a message.
const firstWaits = (doc, s) => s.id === doc.entry && fromComment(doc) && SENDS.has(s.type);
function phoneHtml() {
  const { doc } = d;
  const t = doc.starts[Math.max(0, commentAt(doc))];
  if (!t) return `<div class="iga-screen">${sys('Choose what starts it.')}</div>`;
  const w = !isAny(t) && t.words[0];
  let h = ['comment', 'live'].includes(t.kind) ? commentBox(t, isAny(t) ? 'Lovely!' : w ? `${w[0].toUpperCase()}${w.slice(1)} please` : '...', publicReplyOf(t)) + sys('In their messages')
    : t.kind === 'dm' ? mine(w || (isAny(t) ? 'Hello!' : '...')) : t.kind === 'story' ? sys('They reply to your story') + mine(w || 'Love this!') : sys(CAME[t.kind]);
  const been = new Set();
  for (let s = stepOf(doc, doc.entry); s && !been.has(s.id);) {
    been.add(s.id);
    if (SENDS.has(s.type)) h += bubble(s) + (realOffer(s) ? `<span class="iga-b-btn">${seen(buttonsOf(s)[0].title || '...')}</span>` : '');
    const out = outOf(doc, s.id);
    let go = out.find((e) => ['always', 'true', 'path', 'success', 'default'].includes(e.type));
    if (s.type === 'send_interactive_buttons') go = out.find((e) => e.type === 'button_id' && e.value === buttonsOf(s)[0]?.id) || go;
    if (firstWaits(doc, s) && (go || QUESTIONS.has(s.type))) h += sys('Nothing more until they answer', true);
    if (go || QUESTIONS.has(s.type)) {
      if (s.type === 'send_interactive_buttons') h += mine(buttonsOf(s)[0]?.title || '...');
      else if (s.type === 'ask_whatsapp_number') h += mine(isEmailAsk(s) ? 'anu@example.com' : '98400 00000');
      else if (s.type === 'capture_reply') h += mine('Two boxes, Saturday');
      else if (firstWaits(doc, s)) h += mine('Yes');
    }
    if (s.type === 'delay') h += sys(`${waitText(s)} later`);
    if (s.type === 'action' && s.config.kind === 'human_handoff') { h += sys('A person from your team goes on'); break; }
    if (s.type === 'go_to_flow') { h += sys('Goes on in another automation'); break; }
    s = stepOf(doc, go?.to);
  }
  return `<div class="iga-phone-bar"><span class="iga-av" aria-hidden="true">${esc(handle()[0].toUpperCase())}</span>${esc(handle())}</div><div class="iga-screen" tabindex="0" role="region" aria-label="Preview of the conversation">${h}</div>`;
}
const waitText = (s) => { const m = Number(s.config.duration_minutes) || 0; return m % 60 ? many(m, 'minute') : many(m / 60, 'hour'); };

// ------------------------------------------------------------------ drawing
// Everything is drawn again, except while someone types (derived). The focus goes back to
// where it was, or to `focus`.
const selectorOf = (el) => (el.id ? `#${CSS.escape(el.id)}` : Object.entries(el.dataset).map(([k, v]) => `[data-${k}="${CSS.escape(v)}"]`).join(''));
function render(focus) {
  if (!root) return;
  const was = document.activeElement; const inside = root.contains(was) && was !== root;
  const back = inside && selectorOf(was);
  const top = $('.iga-quick')?.scrollTop; const same = render.last === `${S.view}${d?.key || ''}`;
  render.last = `${S.view}${d?.key || ''}`;
  root.innerHTML = S.view === 'detail' ? (d.doc ? detailHtml() : openingHtml()) : `<div class="iga-page">${S.view === 'new' ? pickHtml() : S.view === 'activity' ? activityHtml() : listHtml()}</div>`;
  root.closest('.view-container').classList.toggle('iga-full', S.view !== 'list');
  if (!same) { root.scrollTop = 0; root.closest('.view-container').scrollTop = 0; }
  if (same && top && $('.iga-quick')) $('.iga-quick').scrollTop = top;
  const to = (focus && $(focus)) || (back && $(back)) || (inside || focus ? $('#iga-h, .iga-quick') : null);
  if (to) to.focus({ preventScroll: !focus });
}
// After typing or saving: all but the fields.
function derived() {
  if (S.view !== 'detail' || !d?.doc) return;
  const put = (part, html) => root.querySelectorAll(`[data-part="${part}"]`).forEach((el) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } });
  put('pill', pill(d.view)); put('saved', SAVE_TEXT[d.state]); put('limit', limitText()); put('phone', phoneHtml());
  put('notes', sendingNote() + statusNote());
  const at = document.activeElement?.closest('[data-part="run"], [data-part="live"], [data-part="results"]') && selectorOf(document.activeElement);
  put('run', runNote()); put('live', liveNote()); put('results', resultsHtml());
  if (at && document.activeElement === document.body) ($(at) || $('.iga-quick')).focus({ preventScroll: true });
  root.querySelectorAll('[data-act="golive"]').forEach((b) => { b.hidden = !wantsLive(); b.disabled = !canGoLive(); b.textContent = goLabel(); b.toggleAttribute('aria-busy', d.going); if (d.going) b.setAttribute('aria-busy', 'true'); });
  root.querySelectorAll('[data-act="pause"]').forEach((b) => { b.hidden = !canPause(); });
  root.querySelectorAll('.iga-quick [data-act="flow"]').forEach((b) => { b.hidden = !canOpenFlow(); });
  root.querySelectorAll('[data-noflow]').forEach((p) => { p.hidden = canOpenFlow(); });
  root.querySelectorAll('[data-count]').forEach((el) => { const s = stepOf(d.doc, el.dataset.count); if (s) { el.textContent = countText(s); el.classList.toggle('iga-over', countOf(s) > MAX_BYTES); } });
  root.querySelectorAll('[data-words]').forEach((el) => { el.innerHTML = wordHint(d.doc.starts[Number(el.dataset.words)]); });
  root.querySelectorAll('[data-link]').forEach((el) => {
    const i = Number(el.dataset.link); const t = d.doc.starts[i];
    if (t?.kind !== 'link') return; // just removed: everything is drawn again next
    const html = linkBox(t, i);
    if (el.dataset.html === html) return;
    const back = el.contains(document.activeElement) && selectorOf(document.activeElement);
    el.innerHTML = html; el.dataset.html = html;
    if (back) $(back)?.focus({ preventScroll: true });
  });
  root.querySelectorAll('[data-err]').forEach((el) => {
    const e = errorOf(el.dataset.err);
    if (el.textContent !== e) el.textContent = e;
    const input = document.getElementById(el.id.slice(0, -2));
    el.parentElement.querySelector('.iga-filebox')?.classList.toggle('iga-bad', Boolean(e));
    if (e) input?.setAttribute('aria-invalid', 'true'); else input?.removeAttribute('aria-invalid');
  });
  for (const [act, list] of [['undo', d.undo], ['redo', d.redo]]) { const b = $(`[data-act="${act}"]`); if (b) b.disabled = !list.length; }
}

// ------------------------------------------------------------------ opening, changing, saving
let keys = 0;
function openWith({ id = null, kind = 'automation', view = null, doc = null, error = null }) {
  d = { key: `#${++keys}`, id, kind, view: view || { status: 'draft', problems: [], advice: [] }, doc, files: view?.files || {}, error, rev: 0, saved: 0, state: 'saved', undo: [], redo: [], tag: '', raw: [], kept: [], stash: {}, uploads: new Map(), late: new Map(), newId: uid(), sent: new Map(), quiet: new Set(), shown: false, live: null, going: false, left: null, missedOpen: false, onLive: null, liveOpen: false, unsure: null, notLive: '' };
  S.view = 'detail';
  return d;
}
async function openAutomation(id, kind, focus = '.iga-quick') {
  const me = openWith({ id, kind });
  render();
  if (!readOnly() && !S.settings) H.authFetch('/api/instagram/settings').then((s) => { S.settings = s; derived(); }, () => {}); // only for the "an hour" line
  loadMedia().then(() => { if (d === me && me.doc) render(); });
  try {
    const view = await api(kind === 'rule' ? `/rule/${encodeURIComponent(id)}` : `/${encodeURIComponent(id)}`);
    if (d !== me) return;
    if (kind === 'rule' && view.convertible === false && !readOnly()) { d = null; S.view = 'list'; render(); H.openRule(id, view.why); return; }
    openWith({ id, kind, view, doc: view.doc });
    render(focus);
    loadRuns();
    needSources();
  } catch (err) {
    if (d !== me) return;
    if (err.body?.automationId) { openAutomation(err.body.automationId, 'automation', focus); return; } // the rule became one meanwhile
    d.error = err.message || 'error';
    render();
  }
}
// What the link and ad starts show besides the document. Without it they still work.
async function needSources({ again } = {}) {
  if (!d?.doc?.starts.some((t) => t.kind === 'live' || M.isSource(t.kind)) || (S.sources && !again)) return;
  S.sources = await api('/sources').catch(() => S.sources || null);
  if (S.view === 'detail' && d?.doc && S.sources) render();
}
function newAutomation(kind, mediaId, name) {
  openWith({ doc: newDoc(kind, mediaId, name) });
  Object.assign(d, { rev: 1, state: 'saving' });
  if (!S.settings) H.authFetch('/api/instagram/settings').then((s) => { S.settings = s; derived(); }, () => {});
  needSources();
  render(!['comment', 'dm', 'live'].includes(kind) ? `[data-f="text:${d.doc.entry}"]` : '[data-f="words:0"]');
  save();
}

const pack = () => JSON.stringify(d.doc);
// Before a change: what Undo goes back to. Typing in one field is one step.
function snap(tag = '') {
  if (tag && tag === d.tag) return;
  d.tag = tag;
  d.undo.push(pack()); if (d.undo.length > MAX_UNDO) d.undo.shift();
  d.redo = [];
}
function restore(from, to) {
  if (!d?.doc || !d[from].length) return;
  d[to].push(pack());
  const was = quickOf(d.doc); const { steps, edges, entry } = d.doc;
  d.doc = JSON.parse(d[from].pop());
  giveLateFiles(d, d.doc);
  // Choosing the undone kind again brings it back, as it was before the first Undo.
  if (was && was.kind !== quickOf(d.doc)?.kind) d.stash[was.kind] = (from === 'undo' && d.redo.map((x) => JSON.parse(x)).find((x) => quickOf(x)?.kind === was.kind)) || { steps, edges, entry };
  Object.assign(d, { tag: '', raw: [] });
  changed();
  render();
}
function changed() {
  d.rev += 1; d.live = null; d.notLive = '';
  if (['conflict', 'gone'].includes(d.state)) return;
  if (d.state !== 'offline') d.state = 'saving';
  clearTimeout(d.timer);
  d.timer = setTimeout(save, SAVE_MS);
  derived();
}
// A change through a button or a switch.
function change(fn, focus) { snap(); fn(d.doc); changed(); render(focus); }

function takeView(me, view) {
  me.id = view.id; me.kind = 'automation'; me.view = view; me.files = { ...me.files, ...view.files }; me.quiet.clear();
}
// No answer: nobody knows whether the server did it.
const lost = (err) => (!err.status || err.status >= 500) && !err.isAuthError && !err.isSuspendedError && !err.isApiOnlyError;
// The view shows what `me.unsure` asked for: that version went live.
const wentLive = (me, view) => Boolean(me.unsure && view.publishedAt && view.publishedAt !== me.unsure.publishedAt && view.version === me.unsure.version + 1 && !view.hasUnpublishedChanges);
// One request to save. Returns the view and the `rev` it holds: after a lost answer that can be
// an earlier one of ours. No rev: somebody else's.
async function sendDoc(me) {
  const saveId = uid();
  me.sent.set(saveId, me.rev);
  const body = JSON.stringify({ doc: me.doc, saveId, ...(me.id && me.kind === 'automation' ? { version: me.view.version } : { id: me.newId }) });
  let view;
  try {
    view = me.kind === 'rule' ? await api(`/rule/${encodeURIComponent(me.id)}/convert`, { method: 'POST', body })
      : me.id ? await api(`/${encodeURIComponent(me.id)}`, { method: 'PUT', body }) : await api('', { method: 'POST', body });
  } catch (err) {
    if (err.body?.code !== 'version_conflict' || !(me.sent.size > 1 || me.unsure)) throw err;
    view = await api(`/${encodeURIComponent(me.id)}`);
  }
  if (me.sent.has(view.saveId)) return [view, me.sent.get(view.saveId)];
  if (!wentLive(me, view)) return [view];
  me.doc.starts.forEach((s, i) => { if (!s.id && view.doc.starts[i]?.kind === s.kind) s.id = view.doc.starts[i].id; });
  return [view, me.unsure.rev];
}
// One save at a time; what was changed meanwhile goes with the next one. True when all is saved.
function save() {
  const me = d;
  if (!me?.doc || readOnly()) return Promise.resolve(true);
  clearTimeout(me.timer);
  if (me.running) return me.running;
  if (['conflict', 'gone'].includes(me.state)) return Promise.resolve(false);
  me.running = (async () => {
    while (me.saved !== me.rev) {
      try {
        const [view, rev] = await sendDoc(me);
        if (rev === undefined) { Object.assign(me, { state: 'conflict', id: view.id, kind: 'automation' }); return false; }
        me.sent.clear(); me.unsure = null;
        me.saved = rev;
        takeView(me, view);
        me.state = me.saved === me.rev ? 'saved' : 'saving';
      } catch (err) {
        const { status } = err;
        if (lost(err) || status === 429) { me.state = 'offline'; me.timer = setTimeout(() => { if (d === me) save(); }, RETRY_MS); }
        else if (status === 409 && err.body?.code === 'version_conflict') me.state = 'conflict';
        else if (status === 409 && err.body?.automationId) Object.assign(me, { state: 'conflict', id: err.body.automationId, kind: 'automation' }); // somebody else started on the same rule
        else if (status === 404) me.state = 'gone';
        else { me.state = 'refused'; me.message = (err.body?.details || []).map((t) => String(t).replace(/^[\w.]+:\s*/, '')).join(' ') || err.message; } // also: signed out, or the account was stopped (the app shows that)
        return false;
      } finally { if (d === me) derived(); }
    }
    return true;
  })().finally(() => { me.running = null; });
  return me.running;
}

async function upload(stepId, picked) {
  const me = d;
  me.uploads.set(stepId, picked.name);
  render(); derived();
  try {
    const body = new FormData(); body.append('file', picked);
    const file = await H.authFetch('/api/instagram/files', { method: 'POST', body, timeoutMs: 180_000 });
    me.files[file.id] = file;
    me.uploads.delete(stepId);
    if (d !== me) return;
    if (!stepOf(me.doc, stepId)) { me.late.set(stepId, file.id); derived(); return; }
    change((doc) => { const c = stepOf(doc, stepId).config; c.file_id = file.id; delete c.media_type; });
  } catch (err) {
    me.uploads.delete(stepId);
    if (d === me) render();
    H.reportError(err, { title: 'The file was not uploaded' });
  }
}

function toList(focus) {
  const last = d?.view.status === 'draft' && d.view.fromRuleId ? d.view.fromRuleId : d?.id; // its row is the rule's
  clearTimeout(d?.timer);
  d = null; S.view = 'list'; S.changing = null; S.list = S.list || null;
  const row = !focus && last ? `[data-act="open"][data-id="${last}"]` : null;
  render(row || '#iga-h');
  loadList(row);
}
async function leave() {
  const busy = d?.doc && uploading();
  if (!(await finish())) {
    H.showConfirm({ title: 'Leave without saving?', confirmLabel: 'Leave', body: busy ? 'Your file is still uploading. If you leave now, it is not added.' : 'Your last change is not saved.', onConfirm: () => toList() });
    return;
  }
  toList();
}
// Before this page is left, also by logging out: false when something would be lost.
async function finish() {
  if (!d?.doc) return true;
  const ok = d.saved === d.rev || await Promise.race([save(), new Promise((r) => { setTimeout(r, 10_000, false); })]);
  return ok && !(d?.doc && uploading());
}

// ------------------------------------------------------------------ dialogs
const RULE_MOVED = 'Your rule was changed after you opened it here. Going live replaces it with what you see on this page.';
function dialog({ title, body, foot = '', cls = '' }) {
  dlg.className = `iga-dialog ${cls}`;
  dlg.innerHTML = `<header><h2 id="iga-dlg-h" class="iga-title" tabindex="-1">${title}</h2>${cls.includes('iga-sim') ? `<button type="button" class="btn-secondary btn-auto" data-act="test">Start again</button>` : ''}<button type="button" class="icon-btn" data-act="closedlg" aria-label="Close">${ic('x')}</button></header>
    <div class="iga-dlg-body">${body}</div>${foot ? `<footer>${foot}</footer>` : ''}`;
  if (!dlg.open) dlg.showModal();
  $('#iga-dlg-h', dlg).focus();
}
const closeDialogs = () => { [dlg, menuBox].forEach((x) => { if (x.open) x.close(); }); };

function openMenu(anchor, a) {
  const auto = a.kind === 'automation' && a.id;
  const items = [
    a.draftId && ['droprule', 'undo', 'Throw away changes', 'Go back to the rule as it is'],
    a.kind === 'rule' && ['rules', 'bolt', 'Open in Rules', 'Turn it off, delete it, or send it to past comments'],
    auto && isOn(a.status) && ['pause', 'pause', 'Pause', 'Nobody new starts'],
    auto && a.status === 'paused' && ['resume', 'play', 'Turn on again'],
    auto && isOn(a.status) && !a.hasUnpublishedChanges && a.starts.some((t) => t.kind === 'comment' && t.mediaId && !M.isNext(t.mediaId)) && ['past', 'people', 'Send to people who already commented', 'Comments of the last 7 days'],
    auto && a.status !== 'draft' && a.hasUnpublishedChanges && ['discard', 'undo', 'Throw away changes', 'Go back to the live version'],
    auto && (a.status !== 'draft' || !a.version) && !a.hasUnpublishedChanges && ['flow', 'flow', 'Open in the builder'],
    auto && ['copy', 'copy', 'Make a copy'],
    auto && ['delete', 'bin', 'Delete'],
  ].filter(Boolean);
  menuBox.innerHTML = `<h2 class="iga-small" id="iga-menu-h">${esc(a.name)}</h2>${items.map(([act, icon, l, s]) => `<button type="button" class="iga-mi${act === 'delete' ? ' iga-danger' : ''}" data-act="${act}" data-id="${esc(a.id)}">${ic(icon)}<span><b>${l}</b>${s ? `<span class="iga-small">${s}</span>` : ''}</span></button>`).join('') || '<p class="iga-small">Nothing to do here yet.</p>'}`;
  menuBox.showModal();
  const r = anchor.getBoundingClientRect(); const h = menuBox.offsetHeight; const w = menuBox.offsetWidth;
  menuBox.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w))}px`;
  menuBox.style.top = `${r.bottom + 8 + h > innerHeight ? Math.max(8, r.top - h - 8) : r.bottom + 8}px`;
  $('.iga-mi', menuBox)?.focus();
}
const itemOf = (id) => (d?.doc && (!id || id === d.id) ? { ...d.view, id: d.id, kind: d.kind, name: d.doc.name, starts: d.doc.starts, hasUnpublishedChanges: d.view.hasUnpublishedChanges || d.saved !== d.rev } : (S.list || []).find((a) => a.id === id));

// After pause, resume, discard: the open automation takes the new version, the list loads again.
async function act(a, path, body, done) {
  try {
    if (d?.id === a.id && !(await save())) return;
    const view = await send(`/${encodeURIComponent(a.id)}/${path}`, body, { timeoutMs: 60_000 });
    if (d?.id === a.id) { openWith({ id: a.id, view, doc: view.doc }); render(); loadRuns(); } else loadList();
    H.showToast(done, 'success');
  } catch (err) {
    if (err.body?.code !== 'not_ready') { H.reportError(err); return; }
    if (d?.id !== a.id) await openAutomation(a.id, 'automation');
    if (d?.doc) showChecks(err.body.problems);
  }
}
function pause(a) {
  const n = a.peopleInside || 0;
  if (!n) { act(a, 'pause', {}, 'Paused. Nobody new starts.'); return; }
  H.showConfirm({
    title: `Pause "${a.name}"?`, confirmLabel: 'Pause', danger: false,
    body: `<p>Nobody new starts. ${people(n)} ${n === 1 ? 'is' : 'are'} in it now and can finish.</p><label class="iga-tick"><input type="checkbox" id="iga-stop-inside"><span>Stop for them too</span></label>`,
    onConfirm: () => act(a, 'pause', { stopInside: document.getElementById('iga-stop-inside').checked }, 'Paused. Nobody new starts.'),
  });
}
function remove(a) {
  const n = a.peopleInside || 0;
  const used = d?.id === a.id ? d.view.usedBy || [] : [];
  H.showConfirm({
    title: `Delete "${a.name}"?`, confirmLabel: 'Delete',
    body: `${n ? `<p>${people(n)} ${n === 1 ? 'is' : 'are'} in it now and will get nothing more.</p>` : ''}${used.length ? `<p>${used.map((u) => `"${esc(u.name)}"`).join(', ')} ${used.length === 1 ? 'leads' : 'lead'} to it.</p>` : ''}<p>This cannot be undone. Conversations stay.</p>`,
    onConfirm: async () => {
      try { await api(`/${encodeURIComponent(a.id)}`, { method: 'DELETE' }); } catch (err) { if (err.status !== 404) { H.reportError(err); return; } }
      if (d?.id === a.id) d.saved = d.rev;
      H.showToast('Deleted', 'success');
      toList('#iga-h');
    },
  });
}

// --- Checks
function showChecks(problems) {
  const list = findings(problems || d.view.problems);
  d.shown = true;
  dialog({
    title: `${many(list.length, 'thing')} to fix before going live`,
    body: `${list.map((p, i) => `<div class="iga-issue">${ic('warn')}<div class="iga-grow"><b>${esc(whereOf(p))}</b><br>${esc(p.message)}</div>${fieldOf(p) && $(`[data-f="${CSS.escape(fieldOf(p))}"], #${idOf(fieldOf(p))}`) ? `<button type="button" class="btn-secondary btn-auto" data-act="fix" data-i="${i}" aria-label="${esc(`Fix: ${p.message}`)}">Fix</button>`
      : p.code === 'not_connected' ? '<button type="button" class="btn-secondary btn-auto" data-act="reconnect">Reconnect</button>' : ''}</div>`).join('')}<p class="form-hint">Your work is saved. You can come back later.</p>`,
  });
  d.fixes = list;
  derived();
}

// --- Go live
async function goLive() {
  const me = d;
  Object.assign(me, { shown: true, going: true, notLive: '' }); derived();
  const ok = await save();
  me.going = false;
  if (d !== me) return;
  derived();
  if (!ok) return;
  if (findings(me.view.problems).length) { showChecks(); return; }
  const first = me.view.status === 'draft';
  const again = !first;
  const gone = Object.entries(me.view.peopleByStep || {}).filter(([id]) => !stepOf(me.doc, id)).reduce((n, [, x]) => n + x, 0);
  const tips = (me.view.advice || []).filter((t) => !['replaces_rule', 'rule_changed'].includes(t.code)); // said below, with what changes
  const moved = (me.view.advice || []).find((t) => t.code === 'rule_changed');
  me.ruleSeen = moved ? me.view.fromRuleVersion : undefined; // only with the notice in this dialog: else the server refuses, and the notice comes then
  const old = first && me.view.fromRuleId && ((S.list || []).find((a) => a.kind === 'rule' && a.id === me.view.fromRuleId) || {});
  const c = me.doc.starts[startIndex(me.doc, 'comment')];
  me.past = first && me.doc.starts.some((s) => s.kind === 'comment' && s.mediaId && !M.isNext(s.mediaId) && s.enabled !== false) ? { on: false, off: new Set(), data: null, error: null } : null;
  dialog({
    title: again ? 'Publish your changes?' : 'Ready to go live?',
    body: `<p class="iga-sum">${esc(sentence(me.doc.starts, sendsOf(me.doc)))}</p>
      ${again ? '<p>People already in it go on with the new version.</p>' : ''}
      ${gone ? `<div class="iga-note iga-note-warn">${ic('warn')}<div>${people(gone)} ${gone === 1 ? 'is' : 'are'} waiting on a step you removed. They will leave the automation.</div></div>` : ''}
      ${moved ? `<div class="iga-note iga-note-warn">${ic('warn')}<div>${RULE_MOVED}</div></div>` : ''}
      ${old ? `<p>This replaces your rule${old.name ? ` "${esc(old.name)}"` : ''}. Each person gets it once a day per post.${c && !c.mediaId ? ' It works on any post, so it can no longer be sent to people who already commented.' : c && M.isNext(c.mediaId) ? ' It waits for your next post, so the post of that rule gets no more answers.' : ''}</p>` : ''}
      <p class="text-muted">${limitText()}</p>
      ${tips.length ? `<details class="iga-details"><summary>${many(tips.length, 'thing')} to know</summary><ul>${tips.map((t) => `<li>${esc(t.message)}</li>`).join('')}</ul></details>` : ''}
      ${me.past ? '<div data-part="past"></div>' : ''}<p class="iga-err" role="alert" id="iga-dlg-err"></p>`,
    foot: '<button type="button" class="btn-secondary btn-auto" data-act="closedlg">Not yet</button><button type="button" class="btn-secondary btn-auto" data-act="livewithout" hidden>Go live without them</button><button type="button" class="btn-primary btn-auto" data-act="confirmlive"></button>',
  });
  drawPast();
  if (me.past) loadPast();
}

// People who already commented: in the Go live dialog, and on its own for a live one.
async function loadPast() {
  const { past, id } = d;
  Object.assign(past, { data: null, error: null });
  drawPast();
  try { past.data = await api(`/${encodeURIComponent(id)}/past-comments?refresh=1`, { timeoutMs: 60_000 }); } catch (err) { past.error = err.message || 'error'; }
  if (d?.past === past) drawPast();
}
const pickedPast = () => (d?.past?.data && d.past.on ? d.past.data.people.filter((p) => !d.past.off.has(p.eventId)).map((p) => p.eventId) : []);
function pastHtml({ data, error, on, off, alone }) {
  if (error) return `<div class="iga-note">${ic('info')}<div class="iga-grow">The comments could not be checked. ${alone ? '' : 'You can go live now and send to them later.'}</div><button type="button" class="btn-secondary btn-auto" data-act="lookagain">Try again</button></div>`;
  if (!data) return '<p class="text-muted" role="status">Looking for people who already commented. This can take up to 20 seconds.</p><span class="skeleton iga-sk"></span>';
  if (data.blocked) return `<div class="iga-note">${ic('info')}<div>${esc(data.blocked)}</div></div>`;
  if (data.running) return `<div class="iga-note">${ic('info')}<div>Wasi is still sending to earlier comments. Wait until that is finished.</div></div>`;
  const seenBy = data.onInstagram; const gap = seenBy ? seenBy.counted - seenBy.shared : 0;
  const n = data.people.length; const nobody = !n && !data.skipped.length; const willExpire = data.estimate?.willExpire;
  const who = (p) => `<b>${p.handle ? `@${esc(p.handle)}` : 'Instagram user'}</b> ${esc(p.text)}`;
  return `<div class="iga-past"><div class="iga-past-head">${n ? tick('past', on, `<b>Also send it to ${people(n)} who already commented</b>`) : '<b>Nobody who already commented can get this.</b>'}
      ${gap > 0 ? `<p class="iga-small">Instagram counts ${many(seenBy.counted, 'comment and reply', 'comments and replies')} on this post, but shared ${seenBy.shared.toLocaleString(LOCALE)} with Wasi.</p>` : ''}
      ${data.otherWords ? `<p class="iga-small">${many(data.otherWords, nobody ? 'comment' : 'other comment')} ${data.otherWords === 1 ? 'has' : 'have'} none of your words.</p>` : ''}
      ${data.importError ? `<p class="iga-small">Some older comments may be missing. ${esc(data.importError)}</p>` : ''}
      ${on && n && data.pace ? `<p class="iga-small">They go out slowly, at most ${many(data.pace.perHour, 'message')} an hour, so there is room for new comments.${data.estimate?.hours > 1 ? ` For everybody this takes about ${many(Math.ceil(data.estimate.hours), 'hour')}.` : ''}${willExpire ? ` ${many(willExpire, 'comment')} will be older than 7 days before their turn and get nothing.` : ''}</p>` : ''}</div>
    ${!nobody ? `<ul tabindex="0" aria-label="People who already commented">${data.people.map((p) => `<li>${on ? `<input type="checkbox" data-flag="pastone:${esc(p.eventId)}"${off.has(p.eventId) ? '' : ' checked'} aria-label="${esc(`Send to ${p.handle || 'this person'}`)}">` : ''}<span class="iga-grow">${who(p)}</span><span class="iga-why">${ago(p.at)}</span></li>`).join('')}
      ${data.skipped.map((p) => `<li><span class="iga-grow">${who(p)}</span><span class="iga-why">${esc(p.reason)}</span></li>`).join('')}</ul>` : ''}
    ${gap > 0 ? `<details class="iga-details"><summary>Where ${gap === 1 ? 'is the other one' : `are the other ${gap.toLocaleString(LOCALE)}`}?</summary><ol><li>Open the post in the Instagram app and scroll to the end of the comments.</li><li>Tap "View hidden comments" and unhide the good ones.</li><li>Look for restricted people and approve their comments.</li><li>Come back here and tap "Look again".</li></ol><p class="iga-small">Some comments may never be shared, for example from deleted accounts. Instagram does not tell Wasi which.</p><button type="button" class="btn-secondary btn-auto" data-act="lookagain">Look again</button></details>` : ''}</div>`;
}
function drawPast() {
  const box = $('[data-part="past"]', dlg);
  if (box && d.past) {
    const was = dlg.contains(document.activeElement) ? selectorOf(document.activeElement) : ''; const top = $('ul', box)?.scrollTop;
    box.innerHTML = pastHtml(d.past);
    if ($('ul', box) && top) $('ul', box).scrollTop = top;
    if (was && document.activeElement === document.body) ($(was, dlg) || $('#iga-dlg-h', dlg)).focus();
  }
  const n = pickedPast().length;
  const b = $('[data-act="confirmlive"], [data-act="confirmpast"]', dlg);
  if (!b) return;
  if (b.dataset.act === 'confirmpast') { b.textContent = n ? `Send to ${people(n)}` : 'Send'; b.disabled = !n; } else b.textContent = d.view.status !== 'draft' ? 'Publish changes' : `Go live${d.ruleSeen ? ' anyway' : ''}${n ? ` and send to ${n}` : ''}`;
}
function openPast(a) {
  if (d?.id !== a.id) { openAutomation(a.id, 'automation').then(() => { if (d?.id === a.id && d.doc) openPast(itemOf(a.id)); }); return; }
  d.past = { on: true, off: new Set(), data: null, error: null, alone: true };
  dialog({ title: 'Send to people who already commented', body: '<div data-part="past"></div><p class="iga-err" role="alert" id="iga-dlg-err"></p>', foot: '<button type="button" class="btn-secondary btn-auto" data-act="closedlg">Not now</button><button type="button" class="btn-primary btn-auto" data-act="confirmpast" disabled>Send</button>' });
  loadPast();
}
// After a lost answer: what really happened, as the answer would have said it, or null. The
// server may still be at it, so it is asked a few times.
async function whatHappened(me, alone, tries) {
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => { setTimeout(r, 1500); });
    try {
      if (alone) {
        const { runs } = await H.authFetch('/api/instagram/past-runs');
        const run = runs.find((x) => !me.unsure.runsBefore.has(x.id) && me.doc.starts.some((s) => s.id === x.ruleId));
        if (run) return { past: { queued: run.total, reasons: [] } };
      } else {
        const view = await api(`/${encodeURIComponent(me.id)}`);
        if (wentLive(me, view)) return { ...view, past: { queued: 0, reasons: [] } }; // the run on the page says how many
      }
    } catch (err) { if (!lost(err)) throw err; }
  }
  return null;
}
async function confirmSend(btn) {
  const me = d; const alone = btn.dataset.act === 'confirmpast';
  const commentIds = pickedPast(); const first = me.view.status === 'draft'; const runsBefore = new Set(S.runs.map((r) => r.id));
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  try {
    const r = await (alone ? send(`/${encodeURIComponent(me.id)}/past-comments`, { version: me.past.data.version, commentIds }, { timeoutMs: 60_000 })
      : send(`/${encodeURIComponent(me.id)}/publish`, { version: me.view.version, ruleVersion: me.ruleSeen, ...(commentIds.length && { sendToPast: { commentIds } }) }, { timeoutMs: 60_000 })).catch(async (err) => {
      const again = Boolean(me.unsure);
      if (lost(err)) me.unsure = { version: me.view.version, publishedAt: me.view.publishedAt, rev: me.saved, runsBefore: me.unsure?.runsBefore || runsBefore };
      else if (!again || err.status !== 409) throw err;
      const done = await whatHappened(me, alone, err.status ? 1 : 3);
      if (!done) throw err.status ? err : new Error('No answer came back. Check your internet and try again. Nothing is done twice.');
      return done;
    });
    if (d !== me) { if (S.view === 'list') loadList(); return; }
    dlg.close(); me.unsure = null;
    if (alone) { if (r.past.queued) H.showToast(`Sending to ${people(r.past.queued)}.`, 'success'); } else {
      openWith({ id: r.id, view: r, doc: r.doc });
      d.live = { first };
      render('.iga-quick');
      loadLive();
    }
    if (r.past) { d.left = r.past.reasons; derived(); loadRuns(); }
  } catch (err) {
    if (d !== me) { H.reportError(err, { title: `"${me.doc.name}": that did not go through` }); return; }
    if (err.body?.code === 'not_ready') { Object.assign(me.view, { problems: err.body.problems, advice: err.body.advice || [] }); showChecks(); return; }
    if (err.body?.code === 'version_conflict') { dlg.close(); me.state = 'conflict'; derived(); return; }
    const moved = err.body?.code === 'rule_changed';
    const text = (moved && RULE_MOVED) || err.message || 'That did not work. Try again.';
    if (!dlg.open || !btn.isConnected) { me.notLive = text; derived(); return; } // closed meanwhile: said on the page
    if (moved) me.ruleSeen = err.body.ruleVersion; // told now; pressing again goes on
    btn.disabled = false; btn.removeAttribute('aria-busy');
    drawPast();
    $('#iga-dlg-err', dlg).textContent = text;
    $('[data-act="livewithout"]', dlg)?.toggleAttribute('hidden', !['past_busy', 'past_blocked'].includes(err.body?.code));
  }
}

// ------------------------------------------------------------------ Test: nothing is sent
let sim;
async function openTest() {
  const me = d; const { doc } = d;
  if (!doc.starts.length) { showChecks([{ stepId: null, code: 'no_start', message: 'Nothing starts this automation. Choose what starts it.' }]); return; }
  // What else listens for words now. Without it (offline) only this automation is looked at.
  me.others = await api('/matching', { timeoutMs: 5000 }).catch(() => ({ rules: [], blocklist: [], unknown: true }));
  if (d !== me) return;
  sim = { log: [], stage: 'pick', at: null, again: false, n: 0 };
  if (doc.starts.length === 1 || (doc.starts.length === 2 && mirrored(doc))) tryStart(Math.max(0, startIndex(doc, 'comment')));
  dialog({ title: 'Test', cls: 'iga-sim', body: '' });
  drawTest();
}
function tryStart(i) {
  sim.t = d.doc.starts[i]; sim.stage = 'start';
  if (CAME[sim.t.kind]) { say('sys', `${CAME[sim.t.kind]}.`); run(d.doc.entry); }
}
// What a real one would also depend on.
function testNotes() {
  const { sending, unknown } = d.others;
  return [sending && !sending.connected && 'Instagram is not connected, so for real nobody gets anything now.',
    sending?.connected && sending.paused && 'All automatic replies are paused in the Instagram settings, so for real nobody gets anything now.',
    d.view.status === 'paused' && 'This automation is paused, so for real it does not start until you turn it on again.',
    unknown ? 'Your other automations and blocked words could not be checked just now.' : readOnly() && 'Blocked words are not checked here: only an owner, admin or manager can see them.',
  ].filter(Boolean);
}
const say = (kind, v) => sim.log.push([kind, v]);
const stop = (text) => { say('sys', text); sim.stage = 'done'; };
function run(id) {
  const { doc } = d;
  for (let s = stepOf(doc, id); ; s = goesTo(doc, s.id, 'always')) {
    if (!s || s.type === 'end') return stop('The automation ends here.');
    if (++sim.n > 60) return stop('Stopped: this goes round and round.');
    sim.at = s;
    if (isGate(s) && (sim.answered || !firstWaits(doc, s))) { sim.asks = 0; askFollows(); return undefined; }
    if (SENDS.has(s.type)) {
      if (s.type === 'send_media' ? !(s.config.file_id || s.config.media_url || s.config.file_name) : !String(s.config.body || '').trim()) return stop(s.type === 'send_media' ? 'No file is chosen yet, so the test stops here.' : 'This message is not written yet, so the test stops here.');
      say('step', s);
      if (isInvite(s)) say('sys', 'Only people who do not follow you yet get this one.');
    }
    if (QUESTIONS.has(s.type) || (firstWaits(doc, s) && !isInvite(s) && goesTo(doc, s.id, 'always') && !sim.answered)) {
      if (firstWaits(doc, s) && !sim.answered) say('key', 'Nothing more until they answer');
      sim.stage = 'wait'; sim.again = false;
      return undefined;
    }
    if (s.type === 'delay') say('sys', `${waitText(s)} later (skipped in this test)`);
    if (s.type === 'condition') { say('sys', 'Wasi checks something here. What should it find?'); sim.stage = 'check'; return undefined; }
    if (s.type === 'action' && s.config.kind === 'human_handoff') return stop('Your team is told. The automation ends here.');
    if (s.type === 'action') say('sys', 'Wasi saves something about this person (not in this test).');
    if (s.type === 'notify_team') say('sys', 'Your team is told.');
    if (s.type === 'go_to_flow') return stop('It goes on in another automation. The test stops here.');
    if (['http_request', 'ai_step', 'randomizer'].includes(s.type)) return stop('This step only works for real, so the test stops here.');
  }
}
// Only Instagram knows who follows, so the person testing says it.
function askFollows() { say('sys', 'Wasi asks Instagram whether they follow you.'); sim.stage = 'follows'; }
function follows(yes) {
  const s = sim.at;
  if (yes) { sim.asks = 0; run(outOf(d.doc, s.id).find((e) => e.type === 'button_id')?.to); return; }
  if (sim.asks > 3) { stop('Your team is told. The automation ends here.'); return; }
  say('step', sim.asks ? { ...s, config: { ...s.config, body: s.config.retry_body || NOT_YET } } : s);
  sim.asks += 1; sim.stage = 'wait';
}
// Everything that listens now in the order it answers, with this page's starts in their places.
function listening() {
  const samePost = (r) => (M.isNext(r.media_id) ? { ...r, media_id: 'next' } : r); // all that wait get the same post
  const rules = d.others.rules.map(samePost);
  const mineNow = (r) => r.flow_id === d.id || r.id === d.id || r.id === d.view.fromRuleId;
  const own = d.doc.starts.map((s) => M.startRule(s, { ...(rules.find((r) => r.id === s.id) || { created_at: new Date() }), own: s })).map(samePost);
  return [...rules.filter((r) => !mineNow(r)), ...own].filter((r) => r.enabled).sort((a, b) => b.priority - a.priority || new Date(a.created_at) - new Date(b.created_at));
}
const answers = (winner) => `${winner.name ? `"${winner.name}"` : 'Another automation'} answers this one, not this automation.`;
function stopped() {
  say('sys', 'They asked to stop. They get this and then no more automatic messages:');
  say('step', { type: 'send_text', config: { body: M.STOPPED_TEXT } });
  sim.stage = 'done';
}
// The order of the server: STOP, blocked words, a person, "no", the step, another automation.
// `tapped`: the button, when they tapped one.
function answer(text, tapped) {
  const { doc } = d; const v = text.trim();
  if (!v) return;
  if (sim.stage === 'start') { begin(v); return; }
  say('me', v);
  const choice = sim.at.type === 'send_interactive_buttons';
  const s = choice ? { ...sim.at, config: { ...sim.at.config, buttons: shownButtons(sim.at) } } : sim.at;
  const out = outOf(doc, s.id); const event = { kind: 'dm', text: v }; const live = listening();
  if (M.meansStop(v, s, tapped)) { stopped(); return; }
  const blocked = M.blockedWord(d.others.blocklist, v);
  if (blocked) { say('key', `"${blocked}" is on your list of blocked words. Your team is told and Wasi does not answer this.`); return; }
  if (M.goesToTeam(v, event.kind, live, s)) { stop('They asked for a person. Your team is told and the automation ends.'); return; }
  const first = !sim.answered && firstWaits(doc, s);
  if (M.refuses(v, s, first)) { stop('They said no. The automation ends.'); return; }
  const button = tapped || (choice && M.choiceOf(buttonsOf(s), v));
  let go = choice ? out.find((e) => (button && e.type === 'button_id' && e.value === button.id) || (e.type === 'keyword' && fold(e.value) === fold(v)))
    : (s.type !== 'ask_whatsapp_number' || M.answerTo(s, v)) && out.find((e) => e.type === 'always');
  if (!go) {
    // Any answer to a first message goes on when there is one way to go; else another
    // automation's word comes before "anything else" and before asking again.
    const anyway = choice && !isGate(s) && (out.find((e) => e.type === 'default') || (first && buttonsOf(s).length === 1 && out.find((e) => e.type === 'button_id')));
    const other = !(first && anyway) && M.matchRule(live, event);
    if (other && !other.own && (other.action !== 'start_flow' || other.is_new)) {
      say('key', answers(other));
      if (other.is_new) stop('They are in the other automation now. This one ends for them.');
      return;
    }
    go = anyway;
  }
  if (isGate(s)) { sim.asks = sim.asks || 1; sim.answered = true; askFollows(); return; }
  sim.answered = true;
  if (go) { if (s.type === 'ask_whatsapp_number') say('sys', `Saved as their ${isEmailAsk(s) ? 'email' : 'WhatsApp number'}.`); run(go.to); return; }
  const noAnswer = s.type === 'ask_whatsapp_number' && (out.find((e) => e.type === 'timeout') || (isEmailAsk(s) && out.find((e) => e.type === 'always')));
  if (!sim.again && !M.skipsEmail(s, v)) { sim.again = true; say('sys', 'Not clear, so Wasi asks again once.'); say('step', { ...s, config: { ...s.config, body: s.config.retry_body || (s.type === 'send_interactive_buttons' ? 'Please choose one of these:' : s.config.body) } }); return; }
  if (noAnswer) { if (isEmailAsk(s)) say('sys', 'No email, but they still get the rest.'); run(noAnswer.to); } else stop('Your team is told. The automation ends here.');
}
// Which automation a real comment would start: this one's words, with the server's own code.
function begin(v) {
  const { t } = sim; const words = t.words.filter((w) => w !== '*');
  const event = { kind: { comment: 'comment', live: 'live_comment', dm: 'dm', story: 'story_reply' }[t.kind], text: v, media_id: M.isNext(t.mediaId) ? 'next' : t.mediaId };
  const live = listening(); const message = !['comment', 'live'].includes(t.kind);
  const winner = M.matchRule(live, event, { catchAll: true });
  const stops = message && M.meansStop(v);
  const blocked = M.blockedWord(d.others.blocklist, v);
  const toTeam = message && M.goesToTeam(v, event.kind, live); // not when somebody's word is exactly this
  const goes = winner?.own && !stops && !blocked && !toTeam;
  if (message) say('me', v); else say('comment', [v, goes ? publicReplyOf(winner.own) : '']);
  if (stops) stopped();
  else if (blocked) say('key', `Does not start: "${blocked}" is on your list of blocked words.${t.kind === 'live' ? '' : ' Your team is told.'}`);
  else if (toTeam) say('key', 'Does not start: they asked for a person. Your team is told.');
  else if (winner && !goes) say('key', answers(winner));
  else if (!goes) say('key', words.length ? `Does not start: none of your words (${words.join(', ')}).` : 'Does not start: you have not chosen any words yet.');
  else { say('key', 'Starts'); run(d.doc.entry); }
}
function quiet() {
  const { doc } = d; const s = sim.at;
  if (!sim.answered && firstWaits(doc, s)) { stop('They never answer. Instagram allows nothing more, so it ends quietly.'); return; }
  const later = outOf(doc, s.id).find((e) => e.type === 'timeout');
  say('sys', 'Time passes without an answer.');
  if (later) { sim.answered = true; run(later.to); } else stop('The automation ends quietly.');
}
function drawTest() {
  const { t } = sim; const pick = sim.stage === 'pick'; const start = sim.stage === 'start'; const wait = sim.stage === 'wait';
  const label = start && ['comment', 'live'].includes(t.kind) ? ['Your comment', 'Write a comment', 'Comment'] : ['Your message', 'Write a message', 'Send'];
  const choices = wait && sim.at.type === 'send_interactive_buttons' && (S.firstButton || sim.answered || !firstWaits(d.doc, sim.at)) ? shownButtons(sim.at) : [];
  $('.iga-dlg-body', dlg).innerHTML = `<p class="iga-small">You play the customer. Nothing is sent and nobody is saved.</p>
    ${testNotes().map((n) => `<div class="iga-note iga-note-warn">${ic('info')}<div class="iga-grow">${n}</div></div>`).join('')}
    <div class="iga-screen" tabindex="0" role="log" aria-label="Test conversation">${sim.log.map(([k, v]) => (k === 'sys' ? sys(v) : k === 'key' ? sys(v, true) : k === 'me' ? mine(v) : k === 'comment' ? commentBox(t, v[0], v[1]) : bubble(v))).join('')
      || sys(pick ? 'What do you want to try?' : ['comment', 'live'].includes(t.kind) ? 'Write a comment the way a customer would.' : 'Write a message the way a customer would.')}
      ${pick ? `<div class="iga-chips">${d.doc.starts.map((x, i) => `<button type="button" data-act="trystart" data-i="${i}">${esc(startLine(x))}</button>`).join('')}</div>` : ''}
      ${choices.length ? `<div class="iga-chips">${choices.map((b, i) => `<button type="button" data-act="choose" data-i="${i}">${esc(b.title || '...')}</button>`).join('')}</div>` : ''}
      ${sim.stage === 'follows' ? '<div class="iga-chips"><button type="button" data-act="follows" data-v="true">They follow me</button><button type="button" data-act="follows" data-v="false">Not yet</button></div>' : ''}
      ${sim.stage === 'check' ? '<div class="iga-chips"><button type="button" data-act="pretend" data-v="true">Pretend yes</button><button type="button" data-act="pretend" data-v="false">Pretend no</button></div>' : ''}</div>
    ${wait ? '<button type="button" class="iga-link" data-act="quiet">They never answer</button>' : ''}
    ${start || wait ? `<form class="iga-simform"><input class="form-input" id="iga-sim-in" autocomplete="off" maxlength="500" aria-label="${label[0]}" placeholder="${label[1]}"><button type="submit" class="btn-primary btn-auto">${label[2]}</button></form>` : ''}`;
  const screen = $('.iga-screen', dlg);
  screen.scrollTop = screen.scrollHeight;
  ($('#iga-sim-in', dlg) || $('.iga-chips button', dlg) || $('[data-act="test"]', dlg)).focus();
}

// ------------------------------------------------------------------ what buttons do
const STARTER = 'What do you offer?';
const ACT = {
  new() { S.changing = null; S.view = 'new'; render('#iga-h'); loadMedia().then(() => { if (S.view === 'new') render(); }); },
  list() { if (S.view === 'new' && changing()) { const i = S.changing; S.changing = null; S.view = 'detail'; render(`[data-act="changepost"][data-i="${i}"]`); } else if (S.view === 'detail') leave(); else toList(); },
  filter({ v }) { S.filter = v; render(); },
  activity() { openActivity('all'); },
  activityof() { openActivity('all', { id: d.id, name: d.doc.name }); },
  actshow({ v }) { Object.assign(S.act, { show: v, items: null, next: null }); render(); loadActivity(); },
  actmore() { if (S.act.busy) return; loadActivity({ more: true }); render(); },
  actretry() { S.act.items = null; loadActivity(); render('#iga-h'); },
  actback() { if (S.act.of && d) { S.view = 'detail'; render('[data-act="activityof"]'); loadRuns(); needSources(); } else toList('[data-act="activity"]'); },
  person({ v }) { H.openPerson(v); },
  'retry-list'() { S.list = null; loadList(); render('#iga-h'); },
  'retry-media'() { S.media = null; S.mediaError = null; render('#iga-h'); loadMedia({ again: true }).then(() => { if (S.view === 'new') render(); }); },
  reconnect() { closeDialogs(); H.connectInstagram(); },
  settings() { H.openTab('settings'); },
  rules({ id }) { closeDialogs(); H.openTab('rules'); H.openRule(id); },
  pick({ id }) {
    const mediaId = id || null;
    if (changing()) { const i = S.changing; S.changing = null; S.view = 'detail'; change((doc) => { if (!(mediaId === 'next' && M.isNext(doc.starts[i].mediaId))) doc.starts[i].mediaId = mediaId; }, `[data-act="changepost"][data-i="${i}"]`); return; }
    newAutomation('comment', mediaId, M.isNext(mediaId) ? 'My next post' : mediaId ? clip(caption(post(mediaId)), 60) : 'Any post');
  },
  pickother({ v }) { newAutomation(v, null, { dm: 'Word in a message', story: 'Story reply', story_mention: 'Story mention', link: 'My link', ad: 'My ad', live: 'Live video' }[v]); },
  addstart({ v }) {
    const i = d.doc.starts.length;
    change((doc) => { doc.starts.push(newSource(v, doc.name, doc.starts)); }, v === 'link' ? `[data-act="copylink"][data-i="${i}"]` : `[data-act="pickad"][data-i="${i}"]`);
    needSources();
  },
  delstart({ i }) { change((doc) => { [doc.starts, d.raw, d.kept].forEach((list) => list.splice(Number(i), 1)); }, '[data-act="addstart"]'); },
  pickad({ i, id }) { change((doc) => { doc.starts[i].key = id || null; }, `[data-act="pickad"][data-i="${i}"][data-id="${CSS.escape(id)}"]`); },
  async copylink({ i }) {
    try { await navigator.clipboard.writeText(igLink(d.doc.starts[i].key)); H.showToast('Link copied', 'success'); } catch { H.showToast('Could not copy. Select the link and copy it.', 'error'); }
  },
  qr({ i }) {
    const { key } = d.doc.starts[i]; const a = document.createElement('a');
    a.href = qrPng(igLink(key), 24); a.download = `instagram-qr-${key}.png`; a.click();
  },
  async addstarter(_, el) {
    el.disabled = true;
    try {
      const now = await H.authFetch('/api/instagram/profile');
      await H.authFetch('/api/instagram/profile', { method: 'PUT', body: JSON.stringify({ iceBreakers: [...now.iceBreakers, STARTER].slice(0, 4), menu: now.menu }) });
      H.showToast(`Added "${STARTER}". You can change it in Settings.`, 'success');
      await needSources({ again: true });
    } catch (err) { H.reportError(err); el.disabled = false; }
  },
  async hearlinks({ v }, el) {
    el.disabled = true;
    try {
      await H.authFetch(`/api/instagram/accounts/${encodeURIComponent(S.accounts.find((a) => a.status === 'active')?.igUserId)}/resubscribe`, { method: 'POST' });
      await needSources({ again: true });
      if (v === 'live') { if (S.sources?.hearsLive) H.showToast('Done. Comments on your live reach Wasi now.', 'success'); else H.showToast('Instagram did not accept this. Message the Wasi team.', 'warning'); }
      else if (S.sources?.hearsLinks) H.showToast('Done. People who already chatted with you get it too.', 'success'); else H.showToast('Instagram did not accept this. New people still get it.', 'warning');
    } catch (err) { H.reportError(err); }
    el.disabled = false;
  },
  open({ id }) { const a = itemOf(id); if (a?.draftId) openAutomation(a.draftId, 'automation'); else openAutomation(id, a?.kind || 'automation'); },
  reload() {
    const go = () => { if (d.id) openAutomation(d.id, d.kind); else toList(); };
    if (!d.doc || d.saved === d.rev) { go(); return; }
    H.showConfirm({ title: 'Load the new version?', confirmLabel: 'Load it', body: 'What you changed here and is not saved will be lost.', onConfirm: go });
  },
  changepost({ i }) { S.changing = Number(i); S.view = 'new'; render('#iga-h'); loadMedia({ again: Boolean(S.mediaError) }).then(() => { if (S.view === 'new') render(); }); },
  more({ id }, el) { const a = itemOf(id); if (a) openMenu(el, a); },
  undo() { restore('undo', 'redo'); }, redo() { restore('redo', 'undo'); },
  kind({ v }) { change(() => setKind(d, v), v === 'none' ? '[data-act="kind"][data-v="file"]' : `[data-act="kind"][data-v="${v}"]`); },
  addpub({ i }) { const n = d.doc.starts[i].publicReply.texts.length; change((doc) => { doc.starts[i].publicReply.texts.push(''); }, `[data-f="pub:${i}:${n}"]`); },
  delpub({ i, v }) { change((doc) => { doc.starts[i].publicReply.texts.splice(Number(v), 1); }, `[data-f="pub:${i}:0"]`); },
  addchoice() {
    const b = newButton(); const q = quickOf(d.doc);
    change((doc) => { q.f.config.buttons = [...q.f.config.buttons, b]; writeChoices(doc, q.f, [...q.answers, newStep('send_text', { body: '' })]); }, `[data-f="btn:${q.f.id}:${b.id}"]`);
  },
  delchoice({ i }) {
    change((doc) => { const q = quickOf(doc); const keep = (x, n) => n !== Number(i); q.f.config.buttons = q.f.config.buttons.filter(keep); writeChoices(doc, q.f, q.answers.filter(keep)); }, '[data-act="addchoice"]');
  },
  swapanswer({ i }) {
    const n = Number(i); const q = quickOf(d.doc); const old = q.answers[n];
    const other = `answer:${q.f.config.buttons[n].id}`; const text = old.config[textKey(old)] || '';
    const next = d.stash[other] || (old.type === 'send_media' ? newStep('send_text', {}) : newStep('send_media', {}));
    change((doc) => { d.stash[other] = old; next.config[textKey(next)] = text; writeChoices(doc, q.f, q.answers.map((s, x) => (x === n ? next : s))); }, next.type === 'send_media' ? `#${idOf(`file:${next.id}`)}` : `[data-f="text:${next.id}"]`);
  },
  openfile({ id }) { H.openFile(id); },
  async emails(_, el) {
    el.disabled = true;
    try {
      const url = URL.createObjectURL(await api('/emails', { asBlob: true }));
      const a = Object.assign(document.createElement('a'), { href: url, download: 'instagram-emails.csv' });
      a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) { H.showToast(err.message || 'The emails could not be downloaded. Try again.', 'error'); }
    el.disabled = false;
  },
  async flow({ id } = {}) { closeDialogs(); H.openFlow(id || d.id, () => { if (d) openAutomation(d.id, 'automation'); else loadList(); }); },
  preview() { dialog({ title: 'What they see', body: `<div class="iga-phone">${phoneHtml()}</div>` }); },
  test() { openTest(); },
  golive() { goLive(); },
  confirmlive(_, el) { confirmSend(el); }, confirmpast(_, el) { confirmSend(el); },
  livewithout(_, el) { el.hidden = true; d.past.on = false; drawPast(); confirmSend($('[data-act="confirmlive"]', dlg)); },
  lookagain() { loadPast(); },
  closedlg() { dlg.close(); },
  fix({ i }) {
    const key = fieldOf(d.fixes[Number(i)]);
    dlg.close();
    const el = document.getElementById(idOf(key)) || $(`[data-f="${CSS.escape(key)}"]`);
    el?.focus(); el?.closest('.iga-field')?.scrollIntoView({ block: 'center' });
  },
  pause({ id }) { closeDialogs(); pause(itemOf(id)); },
  resume({ id }) { closeDialogs(); act(itemOf(id), 'resume', {}, 'Live again'); },
  discard({ id }) {
    closeDialogs(); const a = itemOf(id);
    H.showConfirm({ title: 'Throw away your changes?', confirmLabel: 'Throw away', body: 'You go back to the live version.', onConfirm: async () => {
      if (d?.id !== a.id) { await act(a, 'discard-draft', { version: a.version }, 'Back to the live version'); return; }
      if (d.state === 'conflict') { openAutomation(a.id, 'automation'); return; }
      if (await save()) await act(a, 'discard-draft', { version: d.view.version }, 'Back to the live version');
    } });
  },
  async copy({ id }) {
    closeDialogs();
    try { if (d?.id === id) await save(); const view = await send(`/${encodeURIComponent(id)}/duplicate`); openWith({ id: view.id, view, doc: view.doc }); render('#iga-name'); H.showToast('Copied as a draft', 'success'); } catch (err) { H.reportError(err); }
  },
  stoprun({ id }) {
    H.showConfirm({ title: 'Stop sending?', confirmLabel: 'Stop sending', body: 'People still waiting will get nothing. Messages already sent stay sent.', onConfirm: async () => {
      try { await H.authFetch(`/api/instagram/past-runs/${encodeURIComponent(id)}/stop`, { method: 'POST' }); H.showToast('Stopped', 'success'); } catch (err) { H.reportError(err); }
      await loadRuns();
    } });
  },
  droprule({ id }) {
    closeDialogs(); const a = itemOf(id);
    H.showConfirm({ title: 'Throw away your changes?', confirmLabel: 'Throw away', body: 'Your rule stays as it is.', onConfirm: async () => {
      try { await api(`/${encodeURIComponent(a.draftId)}`, { method: 'DELETE' }); H.showToast('Back to your rule', 'success'); } catch (err) { if (err.status !== 404) H.reportError(err); }
      loadList();
    } });
  },
  delete({ id }) { closeDialogs(); remove(itemOf(id)); },
  past({ id }) { closeDialogs(); openPast(itemOf(id)); },
  trystart({ i }) { tryStart(Number(i)); drawTest(); },
  choose({ i }) { const b = shownButtons(sim.at)[Number(i)]; answer(b.title || '...', b); drawTest(); },
  pretend({ v }) { say('sys', v === 'true' ? 'Yes' : 'No'); run(goesTo(d.doc, sim.at.id, v)?.id); drawTest(); },
  follows({ v }) { say('sys', v === 'true' ? 'They follow you' : 'They do not follow you yet'); follows(v === 'true'); drawTest(); },
  quiet() { quiet(); drawTest(); },
};

// Typing.
function typed(el) {
  const [kind, a, b] = el.dataset.f.split(':'); const { doc } = d; const v = el.value;
  snap(el.dataset.f);
  d.quiet.add(el.dataset.f); // its fault is checked again by the next save
  if (kind === 'name') doc.name = v;
  if (kind === 'text') { const s = stepOf(doc, a); s.config[textKey(s)] = storedText(v); }
  if (kind === 'retry') stepOf(doc, a).config.retry_body = storedText(v);
  if (kind === 'btn') buttonsOf(stepOf(doc, a)).find((x) => x.id === b).title = v;
  if (kind === 'pub') doc.starts[a].publicReply.texts[Number(b)] = storedText(v);
  if (kind === 'key') { d.raw[a] = v; doc.starts[a].key = linkKey(v) || null; }
  if (kind === 'words') {
    const both = mirrored(doc);
    d.raw[a] = v;
    doc.starts[Number(a)].words = parseWords(v);
    if (both) doc.starts[startIndex(doc, 'dm')].words = parseWords(v);
  }
  changed();
}
function flagged(el) {
  const [flag, arg] = el.dataset.flag.split(':'); const on = el.checked;
  if (flag === 'past') { d.past.on = on; drawPast(); return; }
  if (flag === 'pastone') { if (on) d.past.off.delete(arg); else d.past.off.add(arg); drawPast(); return; }
  change((doc) => {
    const c = startIndex(doc, 'comment'); const m = startIndex(doc, 'dm');
    if (flag === 'any') {
      const s = doc.starts[arg];
      if (on) d.kept[arg] = s.words; // unticking brings them back
      s.words = on ? ['*'] : d.kept[arg] || [];
      delete d.raw[arg];
      if (!on && Number(arg) === c && m >= 0 && !doc.starts[m].words.length) doc.starts[m].words = [...s.words];
    }
    if (flag === 'alsodm') {
      if (on) doc.starts.push({ kind: 'dm', mediaId: null, words: isAny(doc.starts[c]) ? [] : [...doc.starts[c].words], publicReply: { on: false, texts: [] } });
      else [doc.starts, d.raw, d.kept].forEach((list) => list.splice(m, 1));
    }
    if (flag === 'pub') { const p = doc.starts[arg].publicReply; p.on = on; if (on && !p.texts.length) p.texts.push(''); }
    if (flag === 'button') {
      const q = quickOf(doc); const kept = d.stash.first; const { body } = q.f.config;
      d.stash.first = q.f;
      q.f = kept && isOffer(kept) === on ? kept : on ? newOffer() : newStep('send_text');
      q.f.config.body = body;
      writeChain(doc, q);
      fitText(doc);
    }
    if (['ask', 'follow', 'gate', 'email'].includes(flag)) {
      const q = quickOf(doc);
      const fresh = flag === 'gate' ? newGate() : flag === 'email' ? newStep('ask_whatsapp_number', { collect: 'email', body: 'What is your email address? I will send the details right after.', retry_body: "That doesn't look like an email address. Please send it like name@example.com." }) : flag === 'ask' ? newStep('ask_whatsapp_number', { body: 'What is your WhatsApp number? We will send the details there.' }) : newStep('send_text', { body: 'Glad to help! Follow us to see new posts first.', skip_followers: true });
      if (!on) d.stash[flag] = q[flag];
      q[flag] = on ? d.stash[flag] || fresh : null;
      if (flag === 'gate' && on && q.follow) { d.stash.follow = q.follow; q.follow = null; } // they follow already
      writeChain(doc, q);
    }
  });
}

function init(helpers) {
  H = helpers;
  root = document.getElementById('ig-automations');
  dlg = document.getElementById('iga-dialog');
  menuBox = document.getElementById('iga-menu');
  for (const box of [root, dlg, menuBox]) {
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || !box.contains(b) || b.disabled) return;
      if (e.detail > 1 && !['undo', 'redo'].includes(b.dataset.act)) return; // the second half of a double click never lands on what just opened
      ACT[b.dataset.act]({ ...b.dataset }, b);
    });
    box.addEventListener('change', (e) => {
      if (e.target.dataset.flag) flagged(e.target);
      else if (e.target.dataset.file && e.target.files[0]) upload(e.target.dataset.file, e.target.files[0]);
    });
  }
  root.addEventListener('input', (e) => { if (e.target.dataset.f && !readOnly()) typed(e.target); });
  root.addEventListener('keydown', (e) => {
    const field_ = e.target.matches('input:not([type="checkbox"]), textarea');
    if (d?.doc && (e.ctrlKey || e.metaKey) && !field_ && e.key.toLowerCase() === 'z') { e.preventDefault(); ACT[e.shiftKey ? 'redo' : 'undo'](); }
  });
  dlg.addEventListener('submit', (e) => { e.preventDefault(); answer($('#iga-sim-in', dlg).value); drawTest(); });
  menuBox.addEventListener('keydown', (e) => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const all = [...menuBox.querySelectorAll('.iga-mi')]; const i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
  });
  // The browser gives the focus back, except to a button that was busy when the dialog opened.
  root.addEventListener('click', (e) => { S.opener = e.target.closest('[data-act]') || S.opener; }, true);
  dlg.addEventListener('close', () => {
    if (root.contains(document.activeElement) || !S.opener) return;
    (S.opener.isConnected ? S.opener : [...root.querySelectorAll(selectorOf(S.opener))].find((b) => b.getClientRects().length))?.focus({ preventScroll: true });
  });
  [dlg, menuBox].forEach((x) => x.addEventListener('click', (e) => { if (e.target === x && x === menuBox) x.close(); }));
  root.addEventListener('toggle', (e) => { if (e.target.id === 'iga-missed' && d) d.missedOpen = e.target.open; if (e.target.id === 'iga-lost' && d) d.lostOpen = e.target.open; if (e.target.id === 'iga-live-missed' && d) d.liveOpen = e.target.open; }, true);
  // A picture Instagram no longer serves: the icon behind it shows.
  root.addEventListener('error', (e) => { if (e.target.matches?.('.iga-thumb img')) e.target.remove(); }, true);
  window.addEventListener('online', () => { if (d?.state === 'offline') save(); });
  window.addEventListener('beforeunload', (e) => { if (d?.doc && !H.isLeaving() && (d.saved !== d.rev || uploading())) e.preventDefault(); });
}

// The tab was opened. An automation that is open stays open.
function show(accounts) {
  S.accounts = accounts;
  root.hidden = false;
  S.sources = null;
  if (S.view === 'detail' && d) { render(); loadRuns(); needSources(); return; }
  if (S.view === 'activity') { render(); loadActivity(); return; } // back from a chat
  S.view = 'list';
  render();
  loadList();
  loadMedia().then(() => { if (S.view === 'list' && S.list) render(); });
}
function hide() {
  if (!root) return;
  root.hidden = true;
  root.closest('.view-container').classList.remove('iga-full');
}

// Opened from another tab. One that is open and not saved yet stays.
async function open(id) { if (await finish()) openAutomation(id, 'automation'); }

window.igAutomations = { init, show, hide, finish, open };
}());
