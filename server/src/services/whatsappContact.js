// Finds or creates the contact behind a WhatsApp event, by phone number or by
// Meta's user ID when the number is hidden (build-docs/features/hidden-phone-numbers.md).
// Privileged pool only: webhook and Hub API callers.
const { pool } = require('../db/pool');
const contactsRepo = require('../repositories/contactsRepo');
const { mergeContacts } = require('./contactMerge');
const { isUserId } = require('../utils/waAddress');

async function findByUserId(clientId, userId) {
  const { rows } = await pool.query('select * from contacts where client_id = $1 and wa_user_id = $2', [clientId, userId]);
  return rows[0] || null;
}

// Gives a contact and its chats a new address in one transaction. Null when
// another contact already has it.
async function changeAddress(clientId, contactId, { phone, waId, userId }) {
  try {
    const { rows } = await pool.query(
      `with c as (
         update contacts set phone = $3, wa_id = $4, wa_user_id = $5 where client_id = $1 and id = $2 returning *
       ), h as (update chats set phone = $3 where client_id = $1 and contact_id = $2)
       select * from c`,
      [clientId, contactId, phone, waId, userId]
    );
    return rows[0] || null;
  } catch (err) {
    if (err.code === '23505') return null;
    throw err;
  }
}

async function mergeHidden(clientId, hiddenId, keepId) {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await mergeContacts(client, clientId, hiddenId, keepId, { keepName: true });
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Returns null only when Meta sent neither a number nor an ID.
async function resolve(clientId, { phone, userId, name }) {
  if (!isUserId(userId)) {
    return phone ? contactsRepo.upsertByPhone(pool, clientId, { phone, name: name || phone, wa_id: phone }) : null;
  }
  const known = await findByUserId(clientId, userId);

  if (!phone) {
    if (known) return known;
    const { rows } = await pool.query(
      `insert into contacts (client_id, name, phone, wa_user_id, status) values ($1, $2, $3, $3, 'Active')
       on conflict (client_id, phone) do update set wa_user_id = excluded.wa_user_id
       returning *`,
      [clientId, name || 'WhatsApp user', userId]
    );
    return rows[0];
  }

  if (known?.phone === phone) return contactsRepo.upsertByPhone(pool, clientId, { phone, name: name || phone, wa_id: phone });

  const hidden = known && isUserId(known.phone) ? known : null;
  if (hidden) {
    // The number is visible now. Take it over, unless a contact already has it
    // (or a typed 10-digit copy of it): then the two are one person.
    const taken = await contactsRepo.findByPhone(pool, clientId, phone)
      || (/^91\d{10}$/.test(phone) && await contactsRepo.findByPhone(pool, clientId, phone.slice(2)));
    const moved = !taken && await changeAddress(clientId, hidden.id, { phone, waId: phone, userId });
    if (moved) return moved;
  }
  const contact = await contactsRepo.upsertByPhone(pool, clientId, { phone, name: name || phone, wa_id: phone });
  if (hidden) await mergeHidden(clientId, hidden.id, contact.id);
  else if (known) await pool.query('update contacts set wa_user_id = null where client_id = $1 and id = $2', [clientId, known.id]);
  if (contact.wa_user_id === userId) return contact;
  try {
    const { rows } = await pool.query('update contacts set wa_user_id = $3 where client_id = $1 and id = $2 returning *', [clientId, contact.id, userId]);
    return rows[0] || contact;
  } catch (err) {
    // Two messages at once: the other one saved the ID.
    if (err.code === '23505') return contact;
    throw err;
  }
}

// WhatsApp tells us a user's ID changed (they changed number). Only a contact
// we reach by ID follows it: one with a real number is reached by that number.
async function replaceUserId(clientId, previousUserId, userId) {
  if (!isUserId(previousUserId) || !isUserId(userId)) return null;
  const known = await findByUserId(clientId, previousUserId);
  if (!known || !isUserId(known.phone)) return null;
  return changeAddress(clientId, known.id, { phone: userId, waId: null, userId });
}

module.exports = { resolve, replaceUserId };
