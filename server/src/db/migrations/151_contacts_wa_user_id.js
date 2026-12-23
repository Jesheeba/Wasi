// Customers who hide their phone number (build-docs/features/hidden-phone-numbers.md).
// wa_user_id is Meta's business-scoped user ID, e.g. "IN.13491208655302741918".
// When the number is hidden, contacts.phone / chats.phone hold that same ID, so
// they stay the one WhatsApp address every send uses.
// No new grant: wasi_app has table-level grants on contacts (migration 013).

exports.up = (pgm) => {
  pgm.addColumn('contacts', { wa_user_id: { type: 'text' } });
  pgm.createIndex('contacts', ['client_id', 'wa_user_id'], { unique: true, where: 'wa_user_id is not null' });
};

// Without this column's code, a contact whose phone is an ID cannot be messaged.
exports.down = (pgm) => {
  pgm.sql(`
    do $$ begin
      if exists (select 1 from contacts where phone = wa_user_id) then
        raise exception 'Refusing to roll back 151_contacts_wa_user_id: contacts with a hidden phone number exist.';
      end if;
    end $$;
  `);
  pgm.dropIndex('contacts', ['client_id', 'wa_user_id'], { unique: true, where: 'wa_user_id is not null' });
  pgm.dropColumn('contacts', 'wa_user_id');
};
