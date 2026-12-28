// Wasi's own Google account (support@): the calendar that hosts demo calls and
// the mailbox Wasi's email goes out from (build-docs/features/sales-leads.md).
// Connected once in Admin > Leads. One row in sales_settings, privileged pool.
const { pool } = require('../db/pool');
const google = require('../utils/googleAuth');
const calendar = require('../utils/googleCalendar');
const gmail = require('../utils/gmail');
const { encrypt, decrypt } = require('../utils/encryption');

const SCOPE = 'https://www.googleapis.com/auth/';
const APP = {
  path: '/api/admin-calendar/callback',
  // Send mail, never read it. Events and busy times, no other calendar access.
  scopes: [`${SCOPE}calendar.events`, `${SCOPE}calendar.freebusy`, `${SCOPE}gmail.send`],
  hint: 'support@sirahdigital.in',
};

let known = null; // the last row read, so mail about a database outage still goes out
let access = null; // { refreshToken, token, until }

async function connection() {
  try {
    ({ rows: [known] } = await pool.query('select google_email, google_token_encrypted, google_broken_at from sales_settings'));
  } catch (err) {
    console.error('wasiGoogle: settings not read:', err.message);
  }
  return known?.google_token_encrypted ? known : null;
}

async function status() {
  const c = await connection();
  return { configured: google.isConfigured(), connected: Boolean(c), email: c?.google_email || null, broken: Boolean(c?.google_broken_at) };
}
async function ready() {
  const s = await status();
  return s.configured && s.connected && !s.broken;
}

const notReady = () => Object.assign(new Error('Google is not connected. Connect it in Admin > Leads.'), { status: 503 });

async function accessToken(c) {
  const refreshToken = decrypt(c.google_token_encrypted);
  if (access?.refreshToken === refreshToken && access.until > Date.now()) return access.token;
  try {
    const t = await google.refresh(refreshToken);
    access = { refreshToken, token: t.access_token, until: Date.now() + (Number(t.expires_in) - 120) * 1000 };
    return access.token;
  } catch (err) {
    err.unsure = false; // only the sign-in failed: nothing was sent or booked
    if (err.code === 'invalid_grant') {
      await pool.query('update sales_settings set google_broken_at = now() where google_token_encrypted = $1 and google_broken_at is null', [c.google_token_encrypted])
        .catch((e) => console.error('wasiGoogle: state not saved:', e.message));
      console.error('wasiGoogle: Google access was removed. Connect again in Admin > Leads.');
    }
    throw err;
  }
}

// fn(token, connection). A token Google no longer takes is replaced once.
async function withToken(fn) {
  const c = await connection();
  if (!c || c.google_broken_at || !google.isConfigured()) throw notReady();
  try {
    return await fn(await accessToken(c), c);
  } catch (err) {
    if (err.status !== 401 || !access) throw err;
    access = null;
    return fn(await accessToken(c), c);
  }
}

const sendMail = (mail) => withToken((token, c) => gmail.send(token, { ...mail, from: c.google_email }));

const connectUrl = (state) => google.consentUrl(APP, state);

// Both halves are tried before anything is saved, so "connected" means it works.
async function connect(code) {
  const g = await google.exchangeCode(APP, code);
  if (!g.allowed || !g.refreshToken || !g.email) {
    throw Object.assign(new Error('Google did not give every permission. Connect again and tick all the boxes.'), { status: 400 });
  }
  await calendar.busy(g.accessToken, Date.now(), Date.now() + 3600_000);
  await gmail.send(g.accessToken, {
    from: g.email, to: g.email, subject: 'Wasi is connected to this mailbox',
    html: '<p>Wasi can now send email from this address and add demo calls to its calendar. Wasi cannot read your mail.</p><p>To stop this, press Disconnect in Wasi admin, Leads, Follow-ups and forms.</p>',
  });
  await pool.query('update sales_settings set google_email = $1, google_token_encrypted = $2, google_broken_at = null', [g.email, encrypt(g.refreshToken)]);
  access = null;
  return g.email;
}

async function disconnect() {
  const c = await connection();
  if (!c) return;
  await pool.query('update sales_settings set google_email = null, google_token_encrypted = null, google_broken_at = null');
  access = null;
  // Google ends every permission this account gave Wasi at once, so it is left
  // alone while the same account also has a client's Google Sheet connected.
  const { rows } = await pool.query('select 1 from google_sheets_connections where lower(google_email) = lower($1) limit 1', [c.google_email]);
  if (rows.length) return;
  await google.revoke(decrypt(c.google_token_encrypted)).catch((err) => console.warn('wasiGoogle: Google did not confirm the disconnect:', err.message));
}

module.exports = { status, ready, withToken, sendMail, connectUrl, connect, disconnect };
