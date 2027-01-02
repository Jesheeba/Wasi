// "Ask for their email" on Instagram (build-docs/features/instagram-ask-email.md): the last
// address a person gave. ig_conversations has a table-level wasi_app grant and RLS already.
exports.up = (pgm) => {
  pgm.addColumns('ig_conversations', { email: { type: 'text' }, email_at: { type: 'timestamptz' } });
};
exports.down = async (pgm) => {
  const [{ n }] = await pgm.db.select('select count(*) as n from ig_conversations where email is not null');
  if (Number(n) > 0) throw new Error('Cannot roll back 182_ig_email: people have given their email. Download it first.');
  pgm.dropColumns('ig_conversations', ['email', 'email_at']);
};
