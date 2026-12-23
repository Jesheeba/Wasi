// Instagram plans (build-docs/features/instagram-plans.md).
//   plans.instagram  the plan switches Instagram on (no SOCIAL_CLIENTS entry needed)
//   plans.whatsapp   false = Instagram only: WhatsApp screens hidden, WhatsApp changes refused
//   plans.gst_inr    GST charged on top of price_inr (which stays before GST).
//                    0 = no GST line: Growth and Zeedra are charged as before.
//   invoices.gst_inr the GST part of amount_inr (amount_inr stays the total charged)
// plans (select) and invoices have table-level wasi_app grants (migration
// 013), so the new columns need no grant change.
exports.up = (pgm) => {
  pgm.addColumns('plans', {
    instagram: { type: 'boolean', notNull: true, default: false },
    whatsapp: { type: 'boolean', notNull: true, default: true },
    gst_inr: { type: 'integer', notNull: true, default: 0, check: 'gst_inr >= 0' },
  });
  pgm.addColumn('invoices', { gst_inr: { type: 'integer', notNull: true, default: 0 } });
  pgm.sql(`insert into plans (id, price_inr, gst_inr, conversation_limit, instagram, whatsapp) values
    ('Instagram', 800, 144, null, true, false),
    ('Growth + Instagram', 3799, 144, 3000, true, true)`);
};

exports.down = (pgm) => {
  pgm.sql(`
    do $$
    begin
      if exists (select 1 from subscriptions where plan in ('Instagram', 'Growth + Instagram')) then
        raise exception 'Cannot roll back 151_instagram_plans: subscriptions exist on the Instagram plans.';
      end if;
    end $$;
  `);
  pgm.sql("delete from plans where id in ('Instagram', 'Growth + Instagram')");
  pgm.dropColumn('invoices', 'gst_inr');
  pgm.dropColumns('plans', ['instagram', 'whatsapp', 'gst_inr']);
};
