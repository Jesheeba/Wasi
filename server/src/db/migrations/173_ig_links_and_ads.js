// Instagram automations started by a link, QR code or ad
// (build-docs/features/instagram-links-and-ads.md).
// - ig_events.referral: how the person got here, { type: 'link'|'ad', key, ... }.
//   kind link_open: they opened the link (or ad) without writing anything.
// - ig_rules.applies_to link/ad with source_key: the name in the link, or the ad's
//   id (null = any ad).
// Checks are only widened. Table-level wasi_app grants already cover the columns.

const KINDS = "'comment', 'mention', 'dm', 'story_reply', 'story_mention'";
const TARGETS = "'comment', 'dm', 'story', 'story_mention'";
const swap = (pgm, table, column, list) => {
  pgm.dropConstraint(table, `${table}_${column}_check`);
  pgm.addConstraint(table, `${table}_${column}_check`, { check: `${column} in (${list})` });
};

exports.up = (pgm) => {
  swap(pgm, 'ig_events', 'kind', `${KINDS}, 'link_open'`);
  swap(pgm, 'ig_rules', 'applies_to', `${TARGETS}, 'link', 'ad'`);
  pgm.addColumn('ig_events', { referral: { type: 'jsonb' } });
  pgm.addColumn('ig_rules', { source_key: { type: 'text' } });
  pgm.createIndex('ig_events', ['client_id', 'created_at'], { name: 'ig_events_referral_idx', where: 'referral is not null' });
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select(
    `select (select count(*) from ig_events where kind = 'link_open' or referral is not null)
          + (select count(*) from ig_rules where applies_to in ('link', 'ad')) as n`);
  if (Number(n) > 0) throw new Error('Cannot roll back 173_ig_links_and_ads: link or ad starts, or people who came from one, exist. Delete them first.');
  pgm.dropColumn('ig_rules', 'source_key');
  pgm.dropColumn('ig_events', 'referral'); // its index goes with it
  swap(pgm, 'ig_rules', 'applies_to', TARGETS);
  swap(pgm, 'ig_events', 'kind', KINDS);
};
