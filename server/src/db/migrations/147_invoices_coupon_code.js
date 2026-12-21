// Which coupon an invoice was charged with, so a once-per-account coupon
// (SIRAH1YEAR, build-docs/features/coupon-sirah1year.md) can refuse a second
// use. invoices has a table-level wasi_app grant (migration 013), so the new
// column needs no grant of its own.
exports.up = (pgm) => {
  pgm.addColumn('invoices', { coupon_code: { type: 'text' } });
  pgm.createIndex('invoices', ['client_id', 'coupon_code'], { where: 'coupon_code is not null' });
};

exports.down = (pgm) => {
  pgm.dropColumn('invoices', 'coupon_code');
};
