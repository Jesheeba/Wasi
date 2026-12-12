// Instagram (build-docs/features/instagram-page-subscribe.md): the Facebook Page linked to
// the account and whether Wasi made sure the app is installed on it. Null = not checked yet.
exports.up = (pgm) => {
  pgm.addColumns('ig_accounts', {
    page_id: { type: 'text' },
    page_check: { type: 'text', check: "page_check in ('subscribed', 'no_page', 'failed')" },
  });
};

exports.down = (pgm) => {
  pgm.dropColumns('ig_accounts', ['page_id', 'page_check']);
};
