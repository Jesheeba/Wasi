// Instagram > Comments: every comment and mention in one list, answered in place, and comments
// on or off per post (build-docs/features/instagram-comments-workspace.md). Served raw like
// ig-automations.js; app.js passes its own helpers to init() and calls show() when the tab opens.
//
// Every change (reply, like, done, hide, delete) shows at once and is rolled back when it is
// refused: change(). Whether a row is on screen is decided in one place: belongs().
(function () {
'use strict';

// lucide icons, drawn here so that a redraw does not have to scan the whole page
const ICONS = {
  heart: 'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  at: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0M21 15l-3.09-3.09a2 2 0 0 0-2.82 0L6 21',
  check: 'M20 6 9 17l-5-5', x: 'M18 6 6 18M6 6l12 12',
  chat: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
  out: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  bin: 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6',
  hide: 'M9.88 9.88a3 3 0 1 0 4.24 4.24M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61M2 2l20 20',
  show: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  reply: 'M9 17l-5-5 5-5M20 18v-2a4 4 0 0 0-4-4H4',
  offline: 'M12 20h.01M8.5 16.43a5 5 0 0 1 7 0M5 12.86a10 10 0 0 1 5.17-2.69M19 12.86a10 10 0 0 0-2-1.52M2 8.82a15 15 0 0 1 4.18-2.64M22 8.82a15 15 0 0 0-11.29-3.77M2 2l20 20',
};
const ic = (n, cls = '') => `<svg class="igc-i ${n === 'more' ? 'igc-i-more' : ''} ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

const MAX = 2200; // letters Instagram allows in a public reply
const FULL = 100; // the server stops counting here
const POLL_MS = 30_000;
const TOAST_MS = 8000;
const LOCALE = 'en-IN';
const VIEWS = [['todo', 'To answer'], ['all', 'All'], ['mentions', 'Mentions'], ['posts', 'Posts']];
const NO_AI = { // why there are no suggestions, and the one way out
  off: ['Suggestions are off.', 'Turn on', 'aion'],
  no_consent: ['Allow AI once to use suggestions.', 'Open AI settings', 'aisettings'],
  no_key: ['AI is not set up yet.', 'Open AI settings', 'aisettings'],
  no_knowledge: ['Tell Wasi about your business first.', 'Add details', 'aisettings'],
  cap: ['No suggestions left this month.'],
};

let H; let esc; let root; let menu;
const S = {
  visible: false, view: 'todo', only: null,
  items: null, next: null, error: false, more: false, // items: null while loading
  posts: null, postsNext: null,
  counts: null, can: { like: false, ai: { on: false, why: 'not_open' } },
  sel: null, open: null, openedAt: 0,
  held: 0, // new comments that wait, because somebody works in the list
  req: 0, rev: 0, // the newest request for this view; how often something was changed here
};
const busy = new Map(); // comment id -> the comment as shown while its change is on the way
const drafts = new Map(); // comment id -> { text, st, msg, sid, mine }
const media = new Map(); // post id -> post, or null when Instagram does not give it
const whole = new Set(); // long comments shown in full
const saving = new Map(); // post id -> the switch as asked for
const refused = new Map(); // post id -> why the switch did not change

// ------------------------------------------------------------------ small things
const $ = (sel, box = root) => box.querySelector(sel);
const itemOf = (id) => S.items?.find((i) => i.id === id);
const draftOf = (id) => drafts.get(id) || drafts.set(id, { text: '', st: 'idle' }).get(id);
const who = (i) => i.handle || 'Someone';
const webLink = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const linkOf = (i) => webLink(i.media.permalink) || webLink(media.get(i.media.id)?.permalink);
const number = (n) => (n >= FULL ? `${FULL - 1}+` : n.toLocaleString(LOCALE));
const many = (n, word) => `${n.toLocaleString(LOCALE)} ${word}${n === 1 ? '' : 's'}`;
const sentence = (s) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);
const dayOf = (at) => { const d = new Date(at); return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) }); };
function ago(at, long) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(at)) / 60_000));
  const [n, short, word] = min < 60 ? [min, 'min', 'minute'] : min < 1440 ? [Math.floor(min / 60), 'h', 'hour'] : [Math.floor(min / 1440), 'd', 'day'];
  if (!min) return long ? 'just now' : 'now';
  if (short === 'd' && n > 6) return dayOf(at);
  return long ? `${many(n, word)} ago` : `${n} ${short}`;
}
const CUT = 120; // the server gives no more of a caption
const capOf = (p) => (p.caption?.length >= CUT ? `${p.caption.trim()}...` : p.caption?.trim()) || `Post from ${dayOf(p.at)}`;
const say = (text) => { const live = $('.igc-live'); live.textContent = ''; setTimeout(() => { live.textContent = text; }, 50); }; // emptied first: the same words twice are read twice
const api = (path, method, body) => H.authFetch(`/api/instagram${path}`, { method: method || 'GET', body: body && JSON.stringify(body), timeoutMs: 60_000 });
const reason = (err) => (err.body || /timed out/i.test(err.message) ? sentence(err.message) : 'Check your internet.');

const needs = (i) => !i.answer && !i.done && !i.hidden && !i.gone;
const counted = (i) => needs(i) && Date.now() - new Date(i.at) < 30 * 86_400_000;
const isOpen = (id) => S.open === id || drafts.get(id)?.st === 'failed';
const belongs = (i) => !i.gone && (!S.only || i.media.id === S.only) && (S.view === 'all' || (S.view === 'mentions' ? i.kind === 'mention' : needs(i) || drafts.get(i.id)?.st === 'failed'));

// ------------------------------------------------------------------ loading
function setCounts(c) { if (!c) return; S.counts = c; H.setCount?.(c.todo); }
const engagePath = (from) => `/engage?${new URLSearchParams({ show: S.view, ...(S.only && { media: S.only }), ...from })}`;
const asShown = (items) => items.map((i) => busy.get(i.id) || i).filter(belongs);

async function load() {
  const my = ++S.req; const { rev } = S;
  S.more = false; S.error = false; S.held = 0;
  if (S.view === 'posts') return loadPosts(my);
  try {
    const r = await api(engagePath());
    if (my !== S.req) return;
    if (rev !== S.rev) return load(); // something changed meanwhile: this answer may be older
    Object.assign(S, { items: asShown(r.items), next: r.next, can: r.can });
    setCounts(r.counts);
    needPosts();
  } catch (err) {
    if (my !== S.req) return;
    S.error = !S.items?.length;
  }
  draw();
}
async function loadPosts(my) {
  try {
    const r = await api('/posts');
    if (my !== S.req) return;
    r.items.forEach(learn);
    S.posts = r.items.map((p) => p.id); S.postsNext = r.next;
  } catch (err) {
    if (my !== S.req) return;
    S.error = !S.posts?.length;
  }
  draw();
}
// quiet: asked for by the page itself, to keep a few rows ahead of a person who is answering.
async function loadMore(quiet) {
  if (S.more) return;
  const my = S.req; const posts = S.view === 'posts';
  S.more = true; draw();
  let first;
  try {
    const r = await api(posts ? `/posts?${new URLSearchParams({ after: S.postsNext })}` : engagePath(S.next));
    if (my !== S.req) return;
    if (posts) {
      r.items.forEach(learn);
      const fresh = r.items.map((p) => p.id).filter((id) => !S.posts.includes(id));
      [first] = fresh; S.posts.push(...fresh); S.postsNext = r.next;
    } else {
      const fresh = asShown(r.items).filter((i) => !itemOf(i.id));
      first = fresh[0]?.id; S.items.push(...fresh); S.next = r.next;
      needPosts();
    }
  } catch (err) {
    if (my !== S.req) return;
    if (!quiet) H.showToast('Could not load more. Try again.', 'error');
  }
  S.more = false; draw();
  if (!quiet && first) focusRow(first);
}

// New comments come in by themselves, but never under the hand of a person.
// A finger leaves a "hover" behind on the last row it touched: that is nobody's hand.
const inUse = () => Boolean($('.igc-row:focus-within') || (matchMedia('(hover: hover)').matches && $('.igc-row:hover')));
const atWork = () => S.open || busy.size || S.more || menu.open || $('.igc-box');
async function poll() {
  if (!S.visible || document.hidden) return;
  if (S.error) { load(); return; }
  if (S.view === 'posts') { refreshCount(); return; }
  if (atWork() || !S.items) return;
  const my = S.req; const { rev } = S;
  let r;
  try { r = await api(engagePath()); } catch { return; } // the next one may work
  if (my !== S.req || rev !== S.rev || atWork()) return;
  S.can = r.can; setCounts(r.counts);
  const fresh = asShown(r.items);
  if (inUse()) {
    S.items = S.items.map((i) => fresh.find((f) => f.id === i.id) || i);
    S.held = fresh.filter((f) => !itemOf(f.id) && !(f.at < S.items.at(-1)?.at)).length;
  } else {
    S.held = 0;
    const last = r.items.at(-1);
    const older = r.next && last ? S.items.filter((i) => i.at < last.at && !fresh.some((f) => f.id === i.id)) : [];
    S.items = [...fresh, ...older];
    if (!older.length) S.next = r.next;
  }
  needPosts(); draw();
}
async function refreshCount() {
  try { setCounts(await api('/engage/counts')); if (S.visible) draw(); } catch { /* the number stays */ }
}

// Pictures and captions for the rows on screen.
function learn(p) { media.set(p.id, saving.has(p.id) ? { ...p, on: media.get(p.id)?.on ?? null } : p); }
async function needPosts() {
  if (!S.items) return; // another view was opened
  const ids = [...new Set(S.items.filter((i) => i.media.own && i.media.id && !media.has(i.media.id)).map((i) => i.media.id))].slice(0, 50);
  if (!ids.length) return;
  try {
    const { items } = await api(`/posts?${new URLSearchParams({ ids: ids.join(',') })}`);
    ids.forEach((id) => media.set(id, null));
    items.forEach(learn);
    draw();
    needPosts();
  } catch { /* the rows work without; asked again with the next load */ }
}

// ------------------------------------------------------------------ changing
function place(item) {
  if (!S.items) return;
  const at = S.items.findIndex((i) => i.id === item.id);
  if (!belongs(item)) { if (at >= 0) S.items.splice(at, 1); } else if (at >= 0) S.items[at] = item;
  else {
    const before = S.items.findIndex((i) => i.at < item.at);
    S.items.splice(before < 0 ? S.items.length : before, 0, item);
  }
}
function count(was, now) {
  const d = counted(now) - counted(was);
  if (!d || !S.counts) return;
  const next = (n) => (n >= FULL ? n : Math.max(0, n + d)); // at the end of counting it may be many more
  setCounts({ todo: next(S.counts.todo), mentions: was.kind === 'mention' ? next(S.counts.mentions) : S.counts.mentions });
}
// Shows it at once, asks the server, and goes back when it is refused. next(place in the list)
// says where the focus goes.
async function change(was, patch, call, { next, ok, failed } = {}) {
  if (busy.has(was.id)) return;
  const now = { ...was, ...patch }; const at = S.items?.findIndex((i) => i.id === was.id) ?? -1; // none: a list is loading, or the posts show
  busy.set(was.id, now); S.rev += 1;
  count(was, now); place(now); draw();
  next?.(at);
  if (S.next && S.items?.length < 6) loadMore(true);
  try {
    const r = await call();
    busy.delete(was.id);
    if (r?.item) place(r.item);
    draw();
    ok?.();
  } catch (err) {
    busy.delete(was.id);
    const back = err.body?.item || was; // the server knows better what became of it
    count(now, back); place(back); draw();
    if (failed) failed(err);
    else {
      H.showToast(err.body ? err.message : `Not saved. ${reason(err)}`, 'error');
      if (next && !S.open && !menu.open) focusRow(was.id);
    }
  }
  S.rev += 1;
}
const nextRow = (at) => { const i = S.items?.[at] || S.items?.[0]; if (i) focusRow(i.id); else focusEmpty(); };

function send(id) {
  const d = draftOf(id); const was = itemOf(id); const text = d.text.trim();
  if (!was || !text || text.length > MAX || busy.has(id)) return;
  const stays = S.view !== 'todo'; const { sid } = d;
  Object.assign(d, { st: 'sending', msg: null });
  S.open = null;
  change(was, { answer: { by: 'team', name: null, text, at: new Date().toISOString() } },
    () => api(`/engage/${encodeURIComponent(id)}/reply`, 'POST', { text, answered: Boolean(was.answer), ...(sid && { suggestionId: sid }) }), {
      next: (at) => { if (stays) { focusRow(id); return; } const i = S.items?.[at] || S.items?.[0]; if (i) openBox(i.id); else focusEmpty(); },
      ok: () => { drafts.delete(id); say(`Sent to ${who(was)}`); },
      failed: (err) => sendFailed(id, was, err),
    });
}
function sendFailed(id, was, err) {
  const why = reason(err);
  // Instagram was asked and did not answer: "Not sent" would be a guess.
  const unsure = /may (already )?be out/.test(why) || /timed out/i.test(err.message);
  const msg = !unsure ? `Not sent. ${why} Your text is still here.` : err.body ? why : 'Instagram did not answer, so your reply may be out already. Look at the post before you send it again.';
  Object.assign(draftOf(id), { st: 'failed', msg, unsure, answered: Boolean(err.body?.item) });
  if (err.body?.item) place(err.body.item); // answered meanwhile: it stays here until the person decides
  if (!S.visible || !itemOf(id)) { H.showToast(`Reply to ${who(was)}: ${msg}`, 'error'); return; }
  // Back to it, unless the person is already writing the next one.
  const free = !S.open || (!draftOf(S.open).text.trim() && draftOf(S.open).st !== 'writing');
  if (free) openBox(id); else draw();
  say(`${who(was)}: ${msg}`);
}

function toggleLike(id) {
  const was = itemOf(id); const on = !was.liked;
  change(was, { liked: on }, () => api(`/engage/${encodeURIComponent(id)}/like`, 'POST', { on }), {
    failed: (err) => {
      if (err.body?.code === 'likes_not_open') { S.can.like = false; draw(); }
      H.showToast(err.body ? err.message : `Not saved. ${reason(err)}`, 'error');
    },
  });
}
function setDone(was, on, undone) {
  change(was, { done: on }, () => api(`/engage/${encodeURIComponent(was.id)}/done`, 'POST', { on }), {
    next: undone || !on ? () => focusRow(was.id) : nextRow,
    ok: () => { if (on) toast('Marked as done', () => setDone({ ...was, done: true }, false, true)); else say('Put back'); },
  });
}
function setHidden(was, on) {
  change(was, { hidden: on }, () => api(`/comments/${encodeURIComponent(was.id)}/${on ? 'hide' : 'show'}`, 'POST'), {
    next: on ? nextRow : () => focusRow(was.id),
    ok: () => { if (on) toast('Comment hidden', () => setHidden({ ...was, hidden: true }, false)); else say('Comment shown again'); },
  });
}
function askDelete(was) {
  H.showConfirm({
    title: 'Delete this comment?', confirmLabel: 'Delete',
    body: `<p>The comment of <strong>${esc(who(was))}</strong> is deleted on Instagram. This cannot be undone.</p>`,
    onConfirm: async () => {
      change(was, { gone: true }, () => api(`/comments/${encodeURIComponent(was.id)}`, 'DELETE'), {
        next: (at) => requestAnimationFrame(() => nextRow(at)), // after the question has closed
        ok: () => say('Comment deleted'),
      });
    },
  });
}

// ------------------------------------------------------------------ suggestions
async function suggest(id) {
  const d = draftOf(id);
  if (d.st === 'writing') return;
  const before = d.text; const written = d.sid && before === d.ai;
  Object.assign(d, { st: 'writing', msg: null });
  updateBox(id); say('Writing a reply');
  let r;
  try { r = await api(`/engage/${encodeURIComponent(id)}/suggest`, 'POST'); } catch (err) { r = { why: 'error', message: reason(err) }; }
  if (drafts.get(id) !== d || d.st !== 'writing') return; // answered meanwhile
  if (r.text) {
    if (d.text !== before) Object.assign(d, { st: 'idle', msg: 'Your own words are kept.' });
    else Object.assign(d, { st: 'filled', text: r.text, ai: r.text, sid: r.id, mine: !written && before.trim() ? before : null, msg: 'Check it before you send.' });
  } else if (NO_AI[r.why] || r.why === 'not_open') { S.can.ai = { on: false, why: r.why }; d.st = 'idle'; } else Object.assign(d, { st: ['no_answer', 'no_text'].includes(r.why) ? 'none' : 'idle', msg: r.message }); // none: asking again would not help
  updateBox(id);
  const box = boxOf(id);
  if (!box) return;
  say(d.msg || NO_AI[r.why]?.[0] || '');
  if (box.contains(document.activeElement) || document.activeElement === document.body) focusText(id);
}
async function turnOnAi(id) {
  try {
    const { ai, ...settings } = await api('/settings');
    await api('/settings', 'PUT', { ...settings, suggestReplies: true });
    S.can = (await api('/engage')).can;
    say(S.can.ai.on ? 'Suggestions are on' : NO_AI[S.can.ai.why]?.[0] || '');
  } catch (err) {
    if (err.status === 409) S.can.ai = { on: false, why: 'no_consent' };
    else H.showToast(`Not turned on. ${reason(err)}`, 'error');
  }
  updateBox(id);
}

// ------------------------------------------------------------------ comments on or off
async function setSwitch(id, on) {
  if (saving.has(id)) return;
  saving.set(id, on); refused.delete(id); draw();
  try { const r = await api(`/posts/${encodeURIComponent(id)}/comments`, 'PUT', { on }); setOn(id, r.on); } catch (err) {
    const no = err.status === 502 && /refused/i.test(err.message);
    if (no) refused.set(id, `Instagram said no. Comments are still ${on ? 'off' : 'on'}.`);
    else if (err.status >= 400 && err.status < 500) refused.set(id, sentence(err.message));
    else setOn(id, null); // no answer: it may have changed or not
  }
  saving.delete(id); draw();
  const now = media.get(id)?.on;
  say(refused.get(id) || (now === null ? 'Instagram did not tell us if comments are on.' : `Comments ${now ? 'on' : 'off'}`));
}
const setOn = (id, on) => { const p = media.get(id); if (p) media.set(id, { ...p, on }); };
async function checkSwitch(id) {
  if (saving.has(id)) return;
  saving.set(id, null); draw();
  try { setOn(id, (await api(`/posts?${new URLSearchParams({ ids: id })}`)).items[0]?.on ?? null); } catch { /* still not known */ }
  saving.delete(id); draw();
  const on = media.get(id)?.on;
  say(on === null ? 'Instagram did not tell us if comments are on.' : `Comments ${on ? 'on' : 'off'}`);
}

// ------------------------------------------------------------------ drawing
const pic = (cls, url, icon) => `<span class="${cls}">${ic(icon)}${webLink(url) ? `<img src="${esc(url)}" alt="" loading="lazy">` : ''}</span>`;
const picOf = (i, cls) => (i.media.own ? pic(cls, media.get(i.media.id)?.thumbnail, 'image') : pic(cls, null, 'at'));
const whereOf = (i) => `Mentioned you in a ${i.where === 'caption' ? 'post' : 'comment'}`;
function lineOf(i) {
  if (!i.media.own) return whereOf(i);
  const p = media.get(i.media.id);
  return p ? capOf(p) : p === null ? 'On your post' : '\u00a0'; // keeps its height until the caption is there
}
const ANSWERED = {
  automation: (a) => (a.name ? `Answered by "${a.name}"` : 'Answered by an automation'),
  team: () => 'Answered by your team', instagram: () => 'Answered in the Instagram app', ai: () => 'Answered by AI',
};
function marksOf(i) {
  const mark = (icon, title, text) => `<p class="igc-mark">${ic(icon)}<span>${esc(title)}${text ? `<span class="igc-said">${esc(text)}</span>` : ''}</span></p>`;
  return (i.answer ? mark('check', (ANSWERED[i.answer.by] || ANSWERED.team)(i.answer), i.answer.text) : i.done ? mark('check', 'Marked as done') : '')
    + (i.hidden ? mark('hide', 'Hidden on Instagram') : '');
}
function rowOf(i) {
  const name = esc(who(i));
  const open = isOpen(i.id);
  const reply = drafts.get(i.id)?.text.trim() ? 'Continue reply' : 'Reply';
  const long = i.text && !whole.has(i.id) && (i.text.length > 600 || i.text.split('\n').length > 10);
  return {
    id: i.id, cls: `igc-row${S.sel === i.id ? ' is-on' : ''}${open ? ' is-open' : ''}`,
    parts: [
      picOf(i, 'igc-pic'),
      `<div class="igc-main"><p class="igc-who"><b>${name}</b><time datetime="${esc(i.at)}" title="${esc(new Date(i.at).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }))}">${ago(i.at)}</time></p>
        <p class="igc-text${i.text ? '' : ' is-none'}${long ? ' is-cut' : ''}">${i.text ? esc(i.text.trim().replace(/\n\s*\n/g, '\n')) : 'Instagram did not give us the words.'}</p>${long ? `<button type="button" class="igc-link" data-act="whole" aria-label="Show all of the ${i.kind} of ${name}">Show all</button>` : ''}<p class="igc-line">${esc(lineOf(i))}</p>${marksOf(i)}</div>`,
      open ? boxHtml(i) : `<div class="igc-acts">
        ${S.can.like ? `<button type="button" class="icon-btn igc-like" data-act="like" aria-pressed="${i.liked}" aria-label="Like the ${i.kind} of ${name}">${ic('heart')}</button>` : ''}
        <button type="button" class="icon-btn" data-act="more" aria-haspopup="dialog" aria-label="More for ${name}">${ic('more')}</button>
        ${needs(i) ? `<button type="button" class="btn-secondary btn-auto" data-act="reply" aria-label="${reply} to ${name}">${reply}</button>` : ''}</div>`,
    ],
  };
}
const boxHtml = (i) => `<div class="igc-box" role="group" aria-label="Reply to ${esc(who(i))}">
  <p class="igc-label"><label for="igc-t-${i.id}">Your reply</label><span id="igc-e-${i.id}">Everyone can see it</span></p>
  <textarea class="form-input igc-area" id="igc-t-${i.id}" rows="2" aria-describedby="igc-e-${i.id} igc-m-${i.id}"></textarea>
  <p class="igc-msg" id="igc-m-${i.id}" hidden></p>
  <div class="igc-foot"><div class="igc-ai"></div><button type="button" class="btn-ghost btn-auto" data-act="cancel">Cancel</button><button type="button" class="btn-primary btn-auto" data-act="send">Send</button></div></div>`;
const boxOf = (id) => $(`.igc-row[data-id="${CSS.escape(id)}"] .igc-box`);

function aiHtml(d) {
  const { on, why } = S.can.ai;
  if (on) {
    if (d.st === 'none') return '';
    return `<button type="button" class="btn-secondary btn-auto" data-act="suggest"${d.st === 'writing' ? ' aria-disabled="true"' : ''}>${d.st === 'writing' ? '<span class="spinner" aria-hidden="true"></span>Writing...' : d.st === 'filled' ? 'Suggest another' : 'Suggest a reply'}</button>`;
  }
  const no = NO_AI[why];
  if (!no || (no[1] && H.isAgent())) return ''; // an agent cannot change it, so it is no news to them
  return `<p class="igc-noai">${no[0]}${no[1] ? ` <button type="button" class="igc-link" data-act="${no[2]}">${no[1]}</button>` : ''}</p>`;
}
// The box is changed in place: writing in it is never interrupted.
function updateBox(id) {
  const box = boxOf(id);
  if (!box) return;
  const d = draftOf(id); const area = $('textarea', box); const msg = $('.igc-msg', box); const btn = $('[data-act="send"]', box);
  if (area.value !== d.text) area.value = d.text;
  const long = d.text.trim().length > MAX;
  const text = long ? `Too long: ${d.text.trim().length.toLocaleString(LOCALE)} letters. Instagram allows ${MAX.toLocaleString(LOCALE)}.` : d.msg || '';
  const bad = long || d.st === 'failed';
  if (bad) area.setAttribute('aria-invalid', 'true'); else area.removeAttribute('aria-invalid');
  msg.hidden = !text; msg.classList.toggle('is-bad', bad);
  fill(msg, `${esc(text)}${d.mine && d.st === 'filled' ? ' <button type="button" class="igc-link" data-act="mine">Put my words back</button>' : ''}`);
  const ai = $('.igc-ai', box); const inAi = ai.contains(document.activeElement);
  fill(ai, aiHtml(d));
  if (inAi && !ai.contains(document.activeElement)) ($('button', ai) || area).focus({ preventScroll: true });
  btn.disabled = !d.text.trim() || long;
  const unsure = d.st === 'failed' && (d.unsure || d.answered); // it may be out: sending again is possible, not pushed
  btn.textContent = unsure ? (d.answered ? 'Send anyway' : 'Send again') : d.st === 'failed' ? 'Try again' : 'Send';
  btn.classList.toggle('btn-primary', !unsure); btn.classList.toggle('btn-secondary', unsure);
}

function switchHtml(p) {
  const { id } = p; const name = esc(capOf(p));
  const ask = saving.has(id);
  const on = ask ? saving.get(id) : p.on;
  const words = ask ? 'Saving...' : `Comments ${on ? 'on' : 'off'}`;
  if (p.on === null && (!ask || on === null)) return `<div class="igc-switch"><p class="igc-msg">Instagram did not tell us if comments are on.</p><button type="button" class="igc-link" data-act="check" data-post="${esc(id)}" aria-label="Check again if comments are on: ${name}">${ask ? 'Checking...' : 'Check again'}</button></div>`;
  if (H.isAgent()) return `<div class="igc-switch"><p class="igc-state">${words}</p></div>`;
  return `<div class="igc-switch"><label class="wasi-toggle${ask ? ' is-saving' : ''}"><span class="wasi-toggle-label">${words}</span><input type="checkbox" role="switch" data-act="switch" data-post="${esc(id)}" ${on ? 'checked' : ''} ${ask ? 'aria-disabled="true"' : ''} aria-label="Comments on: ${name}"></label></div>`;
}
const refusedHtml = (id) => (refused.has(id) ? `<p class="igc-msg is-bad">${esc(refused.get(id))}</p>` : '');
function postRow(id) {
  const p = media.get(id);
  return {
    id, cls: 'igc-post',
    parts: [
      pic('igc-pic', p.thumbnail, 'image'),
      `<div class="igc-main"><p class="igc-cap">${esc(capOf(p))}</p><p class="igc-line">${[p.comments !== null && many(p.comments, 'comment'), ago(p.at, true)].filter(Boolean).join(', ')}</p>
        ${p.todo ? `<button type="button" class="igc-link" data-act="only" data-post="${esc(id)}" aria-label="${p.todo} to answer: ${esc(capOf(p))}">${p.todo.toLocaleString(LOCALE)} to answer</button>` : ''}${refusedHtml(id)}</div>`,
      switchHtml(p),
    ],
  };
}
function sideHtml() {
  const i = itemOf(S.sel);
  if (!i) return '';
  const link = linkOf(i);
  const open = link ? `<a class="btn-ghost btn-auto" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open on Instagram</a>` : '';
  if (!i.media.own) return `<div class="igc-side-body">${ic('at', 'igc-side-at')}<p class="igc-text">${esc(i.text || 'Instagram did not give us the words.')}</p><p class="igc-line">${esc(who(i))}, ${ago(i.at, true)}. ${whereOf(i)}.</p>${open && `<div class="igc-side-acts">${open}</div>`}</div>`;
  const p = media.get(i.media.id);
  return `${pic('igc-side-pic', p?.thumbnail, 'image')}<div class="igc-side-body">
    ${p ? `<p class="igc-cap">${esc(capOf(p))}</p><p class="igc-line">${[dayOf(p.at), p.comments !== null && many(p.comments, 'comment')].filter(Boolean).join(', ')}</p>${switchHtml(p)}${refusedHtml(p.id)}` : `<p class="igc-line">${esc(lineOf(i))}</p>`}
    <div class="igc-side-acts">${S.only || !i.media.id ? '' : `<button type="button" class="btn-secondary btn-auto" data-act="only" data-post="${esc(i.media.id)}">Show only this post</button>`}${open}</div></div>`;
}
const emptyHtml = (icon, title, text, btn) => `<div class="table-card igc-card"><div class="empty-state">${ic(icon, 'empty-icon')}<h2 class="empty-title" tabindex="-1">${title}</h2>${text ? `<p>${text}</p>` : ''}${btn ? `<button type="button" class="btn-secondary btn-auto" data-act="${btn[1]}">${btn[0]}</button>` : ''}</div></div>`;
const skeleton = (side) => `<div class="igc-grid${side ? '' : ' is-single'}" aria-busy="true"><div class="table-card igc-card">${[64, 42, 72, 50, 36].map((w) => `<div class="igc-row"><span class="skeleton igc-pic"></span><div class="igc-main"><span class="skeleton sk-line igc-sk-name"></span><span class="skeleton igc-sk-${w}"></span></div></div>`).join('')}</div>${side ? '<div class="igc-side table-card"><span class="skeleton igc-side-pic"></span><div class="igc-side-body"><span class="skeleton igc-sk-72"></span></div></div>' : ''}<p class="sr-only">Loading</p></div>`;

// What the page shows as a whole; the rows of a list are drawn one by one.
function bodyHtml() {
  const posts = S.view === 'posts'; const list = posts ? S.posts : S.items;
  const chip = S.only ? `<div class="igc-only"><button type="button" class="chip-btn" data-act="everything" aria-label="Only this post. Show all posts">Only this post${ic('x')}</button></div>` : '';
  if (S.error) return emptyHtml('offline', `${posts ? 'Posts' : 'Comments'} did not load`, 'Check your internet and try again.', ['Try again', 'retry']);
  if (!list || (!list.length && !posts && S.next)) return chip + skeleton(!posts);
  if (!list.length) {
    if (posts) return emptyHtml('image', 'No posts yet');
    return chip + (S.view === 'todo' ? emptyHtml('check', 'All answered', 'New comments show up here.', ['See all comments', 'all'])
      : S.view === 'mentions' ? emptyHtml('at', 'No mentions yet') : emptyHtml('chat', 'No comments yet', 'New comments and mentions show up here.'));
  }
  const more = '<div class="igc-more"></div>';
  if (posts) return `<div class="table-card igc-card"><ul class="igc-list" role="list" aria-label="Your posts"></ul>${more}</div>`;
  return `${chip}<div class="igc-grid"><div class="table-card igc-card"><ul class="igc-list" role="list" aria-label="${VIEWS.find(([v]) => v === S.view)[1]}"></ul>${more}</div><aside class="igc-side table-card" aria-label="The post"></aside></div>`;
}
const fill = (el, html) => { if (el && el.igcHtml !== html) { el.innerHTML = html; el.igcHtml = html; } };
// Only what changed is replaced: pictures do not blink, and an open box stays as it is.
function drawRows(ul, rows) {
  const old = new Map([...ul.children].map((li) => [li.dataset.id, li]));
  rows.forEach(({ id, cls, parts }, n) => {
    let li = old.get(id);
    if (!li) { li = document.createElement('li'); li.dataset.id = id; li.igcParts = []; }
    old.delete(id);
    if (li.className !== cls) li.className = cls;
    parts.forEach((html, k) => {
      if (li.igcParts[k] === html) return;
      const t = document.createElement('template'); t.innerHTML = html;
      if (li.children[k]) li.children[k].replaceWith(t.content); else li.append(t.content);
      li.igcParts[k] = html;
    });
    if (ul.children[n] !== li) ul.insertBefore(li, ul.children[n] || null);
  });
  old.forEach((li) => li.remove());
}
const topOf = (id) => id && $(`[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect().top;

function draw() {
  if (!S.visible) return;
  const a = document.activeElement; const had = root.contains(a) && { id: a.closest('[data-id]')?.dataset.id, act: a.dataset.act, view: a.dataset.view, post: a.dataset.post };
  const hold = had?.id || S.open; const top = topOf(hold);
  if (S.items?.length && !itemOf(S.sel)) S.sel = S.items[0].id;
  if (S.items && !itemOf(S.open)) S.open = null;
  const nums = { todo: S.counts?.todo, mentions: S.counts?.mentions };
  VIEWS.forEach(([v, label]) => {
    const t = $(`[data-view="${v}"]`);
    fill(t, `${label}${nums[v] ? ` <span class="igc-n">${number(nums[v])}</span>` : ''}`);
    t.setAttribute('aria-selected', S.view === v); t.tabIndex = S.view === v ? 0 : -1;
  });
  const panel = $('.igc-panel');
  fill(panel, bodyHtml());
  fill($('.igc-new'), S.held && S.items ? `<button type="button" class="btn-primary btn-auto" data-act="fresh">${S.held} new</button>` : '');
  panel.setAttribute('aria-labelledby', `igc-v-${S.view}`);
  const ul = $('.igc-list');
  if (ul) {
    drawRows(ul, S.view === 'posts' ? S.posts.map(postRow) : S.items.map(rowOf));
    fill($('.igc-side'), S.view === 'posts' ? '' : sideHtml());
    fill($('.igc-more'), (S.view === 'posts' ? S.postsNext : S.next) ? `<button type="button" class="btn-secondary btn-auto" data-act="older"${S.more ? ' aria-busy="true"' : ''}>Show older</button>` : '');
    ul.querySelectorAll('.igc-box').forEach((b) => updateBox(b.closest('li').dataset.id));
  }
  // A row somebody works in stays where it is on the screen.
  const moved = topOf(hold) - top;
  if (moved) root.closest('.view-container').scrollTop += moved;
  if (had && !a.isConnected) refocus(had);
}
function refocus({ id, act, view, post }) {
  const attr = (n, v) => (v ? `[data-${n}="${CSS.escape(v)}"]` : '');
  const same = `${attr('act', act)}${attr('post', post)}`;
  const el = (same && $(`${attr('id', id)} ${same}`)) || (id && $(`${attr('id', id)} :is(textarea, button)`)) || $(attr('view', view || S.view));
  el.focus({ preventScroll: true });
}

// ------------------------------------------------------------------ focus
function focusRow(id) {
  const row = $(`[data-id="${CSS.escape(id)}"]`);
  (row?.querySelector('textarea') || row?.querySelector('[data-act="reply"]') || row?.querySelector('[data-act="more"], button, input'))?.focus();
}
const focusEmpty = () => ($('.empty-title') || $(`[data-view="${S.view}"]`)).focus();
function focusText(id) {
  const area = boxOf(id)?.querySelector('textarea');
  area?.focus(); area?.setSelectionRange(area.value.length, area.value.length);
}
function openBox(id) {
  if (S.open && S.open !== id && !draftOf(S.open).text && draftOf(S.open).st === 'idle') drafts.delete(S.open);
  S.open = id; S.sel = id; S.openedAt = Date.now();
  draw(); focusText(id);
  boxOf(id)?.closest('.igc-row').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function closeBox(id) {
  const d = draftOf(id);
  if (d.st === 'failed') Object.assign(d, { st: 'idle', msg: null });
  if (S.open === id) S.open = null;
  const i = itemOf(id); const at = S.items?.indexOf(i);
  if (i && !belongs(i)) { place(i); draw(); nextRow(at); return; } // answered by somebody else
  draw(); focusRow(id);
}
function setView(view, only = null) {
  Object.assign(S, { view, only, items: null, next: null, open: null, sel: null });
  load(); draw();
}

// ------------------------------------------------------------------ menu, message with Undo
function openMenu(anchor, i) {
  const link = linkOf(i); const own = i.kind === 'comment';
  const items = [
    !needs(i) && ['reply', 'reply', i.answer ? 'Reply again' : 'Reply'],
    own && i.conversationId && ['dm', 'chat', 'Reply in DM'],
    i.done ? ['undone', 'undo', 'Put back'] : !i.answer && ['done', 'check', 'Mark as done'],
    own && (i.hidden ? ['show', 'show', 'Show again'] : ['hide', 'hide', 'Hide']),
    link && ['link', 'out', 'Open on Instagram'],
    own && !H.isAgent() && ['delete', 'bin', 'Delete'],
  ].filter(Boolean);
  menu.innerHTML = `<h2 class="sr-only" id="igc-menu-h">More for ${esc(who(i))}</h2>${items.map(([act, icon, label]) => {
    const inner = `${ic(icon)}${label}`;
    return act === 'link' ? `<a class="menu-item" data-act="link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : `<button type="button" class="menu-item${act === 'delete' ? ' danger' : ''}" data-act="${act}">${inner}</button>`;
  }).join('')}`;
  menu.dataset.for = i.id;
  menu.showModal();
  const r = anchor.getBoundingClientRect(); const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(innerWidth - menu.offsetWidth - 8, r.right - menu.offsetWidth))}px`;
  menu.style.top = `${r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  $('.menu-item', menu).focus();
}
function toast(text, undo) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  $('.igc-toast', container)?.remove();
  const el = document.createElement('div');
  el.className = 'toast toast-info igc-toast show';
  el.setAttribute('role', 'status');
  el.innerHTML = `<span class="toast-msg">${esc(text)}</span><button type="button">Undo</button>`;
  $('button', el).addEventListener('click', () => { el.remove(); undo(); if (document.activeElement === document.body) refocus({}); });
  const leave = () => { if (el.matches(':hover, :focus-within')) setTimeout(leave, 1000); else el.remove(); };
  setTimeout(leave, TOAST_MS);
  container.append(el);
}

// ------------------------------------------------------------------ what a press does
const ACT = {
  reply: openBox, cancel: closeBox, suggest, aion: turnOnAi, like: toggleLike,
  send: (id) => { if (Date.now() - S.openedAt > 400) send(id); }, // a second press on Send must not send the next one
  aisettings: () => H.openAiSettings?.(),
  mine: (id) => { const d = draftOf(id); Object.assign(d, { text: d.mine, mine: null, sid: null, st: 'idle', msg: null }); updateBox(id); focusText(id); },
  more: (id, b) => openMenu(b, itemOf(id)),
  older: () => loadMore(),
  fresh: async () => { await load(); if (S.items?.length) focusRow(S.items[0].id); },
  whole: (id) => { whole.add(id); draw(); focusRow(id); },
  retry: () => { S.error = false; draw(); load(); refocus({}); },
  all: () => { setView('all', S.only); refocus({}); },
  everything: () => { setView(S.view); refocus({}); },
  only: (id, b) => { setView(S.view === 'all' ? 'all' : 'todo', b.dataset.post); $('[data-act="everything"]').focus(); },
  check: (id, b) => checkSwitch(b.dataset.post),
  switch: () => {}, // 'change' does it
};
const MENU = {
  reply: (i) => openBox(i.id), dm: (i) => H.openPerson(i.conversationId, i.id), done: (i) => setDone(i, true), undone: (i) => setDone(i, false),
  hide: (i) => setHidden(i, true), show: (i) => setHidden(i, false), delete: askDelete, link: () => {},
};

function onKey(e) {
  const row = e.target.closest('.igc-row, .igc-post');
  if (row && isOpen(row.dataset.id)) {
    if (e.key === 'Escape') { e.preventDefault(); closeBox(row.dataset.id); return; }
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) send(row.dataset.id); return; }
  }
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!step) return;
  if (e.target.dataset.view && /Left|Right/.test(e.key)) {
    e.preventDefault();
    const at = VIEWS.findIndex(([v]) => v === e.target.dataset.view);
    const [view] = VIEWS[(at + step + VIEWS.length) % VIEWS.length];
    setView(view); $(`[data-view="${view}"]`).focus();
  } else if (row && /Up|Down/.test(e.key) && !e.target.matches('textarea')) {
    e.preventDefault();
    const to = step > 0 ? row.nextElementSibling : row.previousElementSibling;
    if (to) focusRow(to.dataset.id);
  }
}

function init(helpers) {
  H = helpers; esc = H.esc;
  root = document.getElementById('ig-comments');
  root.classList.add('igc');
  root.innerHTML = `<div class="tabs igc-views" role="tablist" aria-label="Comments">${VIEWS.map(([v]) => `<button type="button" class="tab" role="tab" id="igc-v-${v}" data-view="${v}" aria-controls="igc-panel"></button>`).join('')}</div>
    <div class="igc-new"></div><div class="igc-panel" id="igc-panel" role="tabpanel"></div><p class="sr-only igc-live" role="status"></p><dialog class="igc-menu" aria-labelledby="igc-menu-h"></dialog>`;
  menu = $('.igc-menu');
  root.addEventListener('click', (e) => {
    const row = e.target.closest('.igc-row[data-id]');
    if (row && S.sel !== row.dataset.id) { S.sel = row.dataset.id; draw(); }
    const tab = e.target.closest('[data-view]');
    if (tab) { setView(tab.dataset.view); return; }
    const b = e.target.closest('[data-act]');
    if (!b || menu.contains(b) || b.disabled || b.getAttribute('aria-disabled') === 'true') { if (b?.dataset.act === 'switch') e.preventDefault(); return; }
    ACT[b.dataset.act](b.closest('[data-id]')?.dataset.id, b);
  });
  root.addEventListener('focusin', (e) => {
    const id = e.target.closest('.igc-row')?.dataset.id;
    if (id && S.sel !== id) { S.sel = id; draw(); }
  });
  root.addEventListener('change', (e) => { if (e.target.dataset.act === 'switch') setSwitch(e.target.dataset.post, e.target.checked); });
  root.addEventListener('input', (e) => {
    if (!e.target.matches('.igc-area')) return;
    const { id } = e.target.closest('[data-id]').dataset; const d = draftOf(id);
    d.text = e.target.value;
    if (d.st !== 'filled' && d.st !== 'failed') d.msg = null;
    if (!d.text && d.st === 'filled') Object.assign(d, { st: 'idle', msg: null, sid: null, mine: null });
    updateBox(id);
  });
  root.addEventListener('keydown', onKey);
  // A picture Instagram no longer serves: the icon behind it shows.
  root.addEventListener('error', (e) => { if (e.target.matches?.('img')) e.target.remove(); }, true);
  menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b && e.target !== menu) return;
    menu.close();
    const i = b && itemOf(menu.dataset.for);
    if (i) MENU[b.dataset.act](i);
  });
  menu.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    const all = [...menu.querySelectorAll('.menu-item')]; const n = all.indexOf(document.activeElement);
    all[(n + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
  });
  setInterval(poll, POLL_MS);
  document.addEventListener('visibilitychange', poll);
  window.addEventListener('online', poll);
}
// The tab was opened. What was open and written before is still there.
function show() {
  if (!root) return;
  root.hidden = false;
  if (S.visible) return;
  S.visible = true;
  load(); draw();
}
function hide() {
  if (!root) return;
  S.visible = false; root.hidden = true;
  if (menu.open) menu.close();
}

window.igComments = { init, show, hide, refreshCount };
}());
