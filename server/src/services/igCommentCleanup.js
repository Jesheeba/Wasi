// Hide, show again and delete Instagram comments, by a person or by the automatic clean-up
// (build-docs/features/instagram-comment-clean-up.md). Clean-up only ever hides: hiding can
// be undone, deleting cannot. Privileged pool: every query names the client or the event.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const { matchesTrigger } = require('../utils/igMatch');
const { decrypt } = require('../utils/encryption');

// Plain abuse only. Words like "scam" or "fake" are complaints a business should see.
const BAD_WORDS = [
  'fuck', 'fucking', 'fucker', 'motherfucker', 'bitch', 'bastard', 'asshole', 'slut', 'whore',
  'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'gandu', 'randi', 'मादरचोद', 'बहनचोद', 'चूतिया', 'गांडू', 'रंडी',
  'thevdiya', 'thevidiya', 'punda', 'pundai', 'தேவடியா', 'புண்டை', 'கூதி',
];
const DEFAULTS = { on: false, badWords: true, badWordList: BAD_WORDS, words: [], links: true, sites: [], phones: false, trusted: [] };
const settingsOf = (row) => ({ ...DEFAULTS, ...(row?.cleanup || {}) });

// A web address: with http(s) or www, or a bare "name.com". Endings that are also words
// ("price.in Chennai", "call.me") count only with a path behind them ("wa.me/91...").
const SURE = 'com|net|org|biz|xyz|io|ly|gl|gg|cc|ru|cn|tk|shop|store|click';
const WORDLIKE = 'in|me|co|live|top|link|site|online|app|info|club|to';
const HOST = '((?:[a-z0-9-]+\\.)+';
const LINK = new RegExp(`https?:\\/\\/(?:www\\.)?([^\\s/?#]+)|(?<![@\\w.-])(?:www\\.([a-z0-9-]+(?:\\.[a-z0-9-]+)+)|${HOST}(?:${SURE}))(?![\\w-])|${HOST}(?:${WORDLIKE}))\\/\\S)`, 'giu');
const sameSite = (host, site) => host === site || host.endsWith(`.${site}`);
const cleanHost = (s) => String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '');

// An Indian mobile number as people write it, or +country code. Not "Rs 9500 9600".
const PHONE = /(?<![\d₹.,])(?:(?:\+?91|0)[\s-]?)?(?:[6-9]\d{9}|[6-9]\d{4}[\s-]\d{5}|[6-9]\d{3}[\s-]\d{3}[\s-]\d{3}|[6-9]\d{2}[\s-]\d{3}[\s-]\d{4})(?!\d)|\+\d(?:[\s-]?\d){8,14}(?!\d)/;

const handleOf = (h) => String(h || '').trim().replace(/^@/, '').toLowerCase();

// Pure: why clean-up hides this comment, { reason, detail }, or null. The preview on the page
// and live comments both ask this, so they can never disagree. The on/off switch is the caller's.
function reasonToHide(cleanup, { text, handle }) {
  if (!text || (cleanup.trusted || []).some((t) => handleOf(t) === handleOf(handle))) return null;
  const found = (list) => (list || []).find((w) => matchesTrigger(w, text));
  const word = found(cleanup.words);
  if (word) return { reason: 'word', detail: word };
  const bad = cleanup.badWords && found(cleanup.badWordList);
  if (bad) return { reason: 'bad_word', detail: bad };
  if (cleanup.links) {
    for (const m of text.matchAll(LINK)) {
      const host = cleanHost(m[1] || m[2] || m[3] || m[4]);
      if (!(cleanup.sites || []).some((s) => sameSite(host, cleanHost(s)))) return { reason: 'link', detail: host };
    }
  }
  if (cleanup.phones && PHONE.test(text)) return { reason: 'phone', detail: null };
  return null;
}

// Hidden as spam, not as a lead's phone number: no automatic answer goes to it any more.
const hiddenAsUnwanted = (e) => Boolean(e.hidden_at && e.hidden_reason !== 'phone');

// Meta says "does not exist" both for a deleted comment and for missing rights: reading it tells which.
async function isGone(event, token, err) {
  if (err?.metaError?.code !== 100 || err.metaError.error_subcode !== 33) return false;
  return goneNow(event, token);
}
async function goneNow(event, token) {
  try { await instagram.igGraph(`/${event.provider_id}?fields=id`, { accessToken: token }); return false; } catch (e) {
    return e?.metaError?.code === 100 && e.metaError.error_subcode === 33;
  }
}
const GONE = 'This comment was already deleted on Instagram.';
const markGone = (event) => pool.query('update ig_events set deleted_at = coalesce(deleted_at, now()), hide_error = null where id = $1', [event.id]);

// After a refusal of anything else on a comment: is it still there? Marks it when it is not.
async function noteIfGone(account, event) {
  if (event.kind !== 'comment' || !(await goneNow(event, decrypt(account.access_token_encrypted)))) return false;
  await markGone(event);
  return true;
}

// Runs one Meta call for a comment. Returns null, or { gone, error }. Never throws.
async function call(account, event, path, method) {
  const token = decrypt(account.access_token_encrypted);
  try {
    await instagram.igGraph(path, { method, accessToken: token });
    return null;
  } catch (err) {
    await instagram.markIfTokenDead(account, err);
    if (await isGone(event, token, err)) {
      await markGone(event);
      return { gone: true, error: GONE };
    }
    return err.metaError ? { gone: false, error: String(err.message).slice(0, 300) } : { gone: false, noAnswer: true, error: 'Instagram did not answer.' };
  }
}

async function setHidden(account, event, hide, { reason = 'person', detail = null, by = null } = {}) {
  const failed = await call(account, event, `/${event.provider_id}?hide=${hide}`, 'POST');
  if (failed) return failed;
  await pool.query(
    `update ig_events set hidden_at = case when $2 then now() end, hidden_reason = case when $2 then $3 end,
       hidden_detail = case when $2 then $4 end, hidden_by = case when $2 then $5 end, hide_error = null where id = $1`,
    [event.id, hide, reason, detail, by]
  );
  return null;
}

// Deleting what is already gone is what the person wanted.
async function remove(account, event) {
  const failed = await call(account, event, `/${event.provider_id}`, 'DELETE');
  if (failed) return failed.gone ? null : failed;
  await pool.query('update ig_events set deleted_at = now(), hide_error = null where id = $1', [event.id]);
  return null;
}

// Clean-up for a new comment. A refusal is kept on the comment and shown on the page.
async function autoHide(account, event, why) {
  const failed = await setHidden(account, event, true, why);
  if (failed && !failed.gone) {
    await pool.query('update ig_events set hide_error = $2, hidden_reason = $3, hidden_detail = $4 where id = $1', [event.id, failed.error, why.reason, why.detail]);
  }
  return failed;
}

module.exports = { DEFAULTS, settingsOf, reasonToHide, hiddenAsUnwanted, setHidden, remove, autoHide, noteIfGone, GONE, cleanHost, handleOf };
