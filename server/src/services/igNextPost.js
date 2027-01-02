// "My next post" (build-docs/features/instagram-next-post-and-shares.md): a start that waits for
// the first post published after Go live. Meta sends nothing when a post is published, so the
// post is found at the first comment on it, or when the posts are loaded for the page.
// While it waits, ig_rules.media_id is "next:<time of Go live>" (utils/igMatch.js isNext), which
// is no post's number: it answers nobody. Privileged pool: every query names the client.
const { pool } = require('../db/pool');
const instagram = require('./instagramService');
const socialMeta = require('../utils/socialMeta');
const { decrypt } = require('../utils/encryption');
const { isNext, originalPost } = require('../utils/igMatch');

const MAX_POSTS = 500;
const RETRY_MS = 60000;
const NO_POST = new Set(['STORY', 'LIVE', 'AD']);

const waitFromNow = () => `next:${Date.now()}`;
// Meta gives whole seconds: a post of the same second counts.
const since = (mediaId) => Math.floor(Number(mediaId.slice(5)) / 1000) * 1000;
const timeOf = (m) => new Date(m.timestamp).getTime();

// Gives every waiting start of this client its post: the oldest one since Go live. media: posts
// as Meta lists them. Returns { "next:<time>": post id } of those that were found.
async function settle(clientId, media) {
  const { rows } = await pool.query(
    `select distinct r.media_id from ig_rules r left join automation_flows f on f.id = r.flow_id
      where r.client_id = $1 and r.applies_to = 'comment' and r.media_id like 'next:%' and r.enabled and (f.published_at is null or f.status = 'active')`, [clientId]);
  if (!rows.length) return {};
  const posts = media.filter((m) => m?.id && !NO_POST.has(m.media_product_type) && timeOf(m) > 0).sort((a, b) => timeOf(a) - timeOf(b));
  const found = {};
  for (const { media_id: waiting } of rows) {
    const post = posts.find((m) => timeOf(m) >= since(waiting));
    if (!post) continue;
    // Only while it still waits, so two first comments at once come to the same post.
    await pool.query('update ig_rules set media_id = $3, updated_at = now() where client_id = $1 and media_id = $2', [clientId, waiting, String(post.id)]);
    found[waiting] = String(post.id);
  }
  return found;
}

// Post id -> { at, retry }: when it was published, so each old post is looked up once.
const seen = new Map();
async function publishedAt(account, postId, accessToken) {
  if (!seen.has(postId)) {
    const at = timeOf(await instagram.igGraph(`/${postId}?fields=id,timestamp`, { accessToken }));
    if (!(at > 0)) throw new Error('Instagram did not say when this post was published.');
    if (seen.size >= 5000) seen.delete(seen.keys().next().value);
    seen.set(postId, { at, retry: 0 });
  }
  return seen.get(postId);
}

// Many first comments at once ask Meta for the list once.
const asking = new Map();
function newest(account, from, accessToken) {
  const key = `${account.id}:${from}`;
  if (!asking.has(key)) {
    asking.set(key, socialMeta.graphAll(`/${account.ig_user_id}/media?fields=id,timestamp,media_product_type&limit=50`, accessToken, MAX_POSTS,
      socialMeta.config().igGraphVersion, (page) => page.some((m) => timeOf(m) < from)).finally(() => asking.delete(key)));
  }
  return asking.get(key);
}

// Before the rules are matched with a comment. 'found': read the rules again. 'unknown': this
// may be the new post, but Instagram did not say. null: nothing waits, or it is an old post.
async function look(account, event, rules) {
  const waiting = rules.filter((r) => r.applies_to === 'comment' && isNext(r.media_id));
  const postId = originalPost(event) || event.media_id;
  if (event.kind !== 'comment' || !waiting.length || !postId) return null;
  try {
    const from = Math.min(...waiting.map((r) => since(r.media_id)));
    const accessToken = decrypt(account.access_token_encrypted);
    const post = await publishedAt(account, postId, accessToken);
    if (post.at < from) return null;
    if (post.retry > Date.now()) return 'unknown';
    const media = await newest(account, from, accessToken);
    await settle(account.client_id, media);
    if (media.some((m) => timeOf(m) >= from && !NO_POST.has(m.media_product_type))) return 'found';
    post.retry = Date.now() + RETRY_MS; // not in the list (yet), for example a post that is only an ad
    return 'unknown';
  } catch (err) {
    console.warn('igNextPost: could not look for the next post', { clientId: account.client_id, error: err.message });
    await instagram.markIfTokenDead(account, err);
    return 'unknown';
  }
}

module.exports = { look, settle, waitFromNow };
