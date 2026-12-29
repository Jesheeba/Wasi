// Instagram: hide, show again, delete, and automatic clean-up of comments
// (build-docs/features/instagram-comment-clean-up.md). Kept on the comment itself:
// ig_events holds one row per comment. Both tables already have their wasi_app grant and RLS.
exports.up = (pgm) => {
  pgm.addColumns('ig_events', {
    hidden_at: { type: 'timestamptz' },
    hidden_reason: { type: 'text', check: "hidden_reason in ('word', 'bad_word', 'link', 'phone', 'person')" },
    hidden_detail: { type: 'text' }, // what matched: the word, the site
    hidden_by: { type: 'text' }, // team member or client id; null = clean-up did it
    hide_error: { type: 'text' }, // the last clean-up attempt Instagram refused
    deleted_at: { type: 'timestamptz' },
  });
  pgm.createIndex('ig_events', ['client_id', { name: 'hidden_at', sort: 'DESC' }], { name: 'ig_events_hidden', where: 'hidden_at is not null or hide_error is not null' });
  pgm.addColumn('ig_settings', { cleanup: { type: 'jsonb' } }); // null = never set up: off
};

exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select('select count(*)::int as n from ig_events where hidden_at is not null or deleted_at is not null');
  if (n > 0) throw new Error('Cannot roll back 172_ig_comment_clean_up: comments were hidden or deleted. Wasi would forget which.');
  pgm.dropColumn('ig_settings', 'cleanup');
  pgm.dropIndex('ig_events', [], { name: 'ig_events_hidden' });
  pgm.dropColumns('ig_events', ['hidden_at', 'hidden_reason', 'hidden_detail', 'hidden_by', 'hide_error', 'deleted_at']);
};
