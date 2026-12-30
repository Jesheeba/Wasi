// Instagram: answer comments on a live video (build-docs/features/instagram-live-comments.md).
// ig_events.kind live_comment, ig_rules.applies_to live. Checks are only widened.
const KINDS = "'comment', 'mention', 'dm', 'story_reply', 'story_mention', 'link_open'";
const TARGETS = "'comment', 'dm', 'story', 'story_mention', 'link', 'ad'";
const swap = (pgm, table, column, list) => {
  pgm.dropConstraint(table, `${table}_${column}_check`);
  pgm.addConstraint(table, `${table}_${column}_check`, { check: `${column} in (${list})` });
};

exports.up = (pgm) => {
  swap(pgm, 'ig_events', 'kind', `${KINDS}, 'live_comment'`);
  swap(pgm, 'ig_rules', 'applies_to', `${TARGETS}, 'live'`);
  pgm.createIndex('ig_events', ['client_id', 'media_id', 'created_at'], { name: 'ig_events_live', where: "kind = 'live_comment'" });
  // Messages of a live are marked with it in extra.live (services/igLive.js).
  pgm.sql("create index ig_sends_live on ig_sends (client_id, (extra->>'live')) where extra ? 'live'");
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from ig_events where kind = 'live_comment') + (select count(*) from ig_rules where applies_to = 'live') as n`);
  if (Number(n) > 0) throw new Error('Cannot roll back 174_ig_live_comments: live comments or automations for them exist. Delete them first.');
  pgm.dropIndex('ig_sends', [], { name: 'ig_sends_live' });
  pgm.dropIndex('ig_events', [], { name: 'ig_events_live' });
  swap(pgm, 'ig_rules', 'applies_to', TARGETS);
  swap(pgm, 'ig_events', 'kind', KINDS);
};
