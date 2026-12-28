// Google Sheets connection (build-docs/features/google-sheets.md).
//
// Google sends the browser to callbackRouter (public), which only hands the
// one-time code to the Wasi page. `finish` then runs logged in and requires the
// signed state to belong to this same account: otherwise anyone could send a
// client a link that ties the client's Google to their own Wasi account.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { requireRole } = require('../middleware/requireRole');
const { encrypt, decrypt } = require('../utils/encryption');
const auditLogRepo = require('../repositories/auditLogRepo');
const sheets = require('../utils/googleSheets');
const runner = require('../services/googleSheetsRunner');
const { signState, readStateData } = require('./ads');

const router = Router();
const manage = requireRole('Admin'); // the owner always passes

const audit = (req, action, note = '') => auditLogRepo.record({
  actor_type: 'client', actor_id: req.clientId, action,
  target: `${req.clientId}: ${req.actorType}${req.actorType === 'team_member' ? ` ${req.actorId}` : ''}${note}`,
});

// Columns named one by one: the tenant role may not read the token.
async function view(db, clientId) {
  const { rows: [c] } = await db.query(
    `select google_email, spreadsheet_id, enquiries_since, leads_since, forms_since, status, last_error, last_row_at, failures
     from google_sheets_connections where client_id = $1`, [clientId]);
  if (!c) return { configured: sheets.isConfigured(), connected: false };
  return {
    configured: sheets.isConfigured(),
    connected: true,
    email: c.google_email,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(c.spreadsheet_id)}/edit`,
    status: c.status,
    failing: c.failures > 0,
    lastRowAt: c.last_row_at,
    tabs: { enquiries: Boolean(c.enquiries_since), leads: Boolean(c.leads_since), forms: Boolean(c.forms_since) },
  };
}

router.get('/status', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  res.json(await view(req.db, req.clientId));
}));

router.post('/connect', manage, asyncHandler(async (req, res) => {
  if (!sheets.isConfigured()) return res.status(503).json({ error: 'Google Sheets is not set up on Wasi yet.' });
  res.json({ url: sheets.consentUrl(signState(req.clientId, { p: 'gsheets' })) });
}));

const finishSchema = z.object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(2000) });
router.post('/finish', manage, asyncHandler(async (req, res) => {
  const { code, state } = finishSchema.parse(req.body);
  const data = readStateData(state);
  if (!data || data.p !== 'gsheets' || data.c !== req.clientId) {
    return res.status(400).json({ error: 'That sign-in has expired or was started from another account. Please connect again.' });
  }
  const { rows: [client] } = await req.db.query('select name from clients where id = $1', [req.clientId]);
  await req.commitAndRelease(); // Google can be slow; do not hold a connection
  let google; let spreadsheetId;
  try {
    google = await sheets.exchangeCode(code);
    if (!google.allowed || !google.refreshToken) {
      return res.status(400).json({ error: 'Google did not give Wasi permission to make a sheet. Connect again and tick the box for Google Drive files.' });
    }
    const { rows: [old] } = await pool.query('select spreadsheet_id from google_sheets_connections where client_id = $1', [req.clientId]);
    spreadsheetId = old && await sheets.sheetIsUsable(google.accessToken, old.spreadsheet_id)
      ? old.spreadsheet_id
      : await sheets.createSheet(google.accessToken, client.name);
  } catch (err) {
    console.error('googleSheets: connecting failed', { clientId: req.clientId, error: err.message });
    return res.status(502).json({ error: 'Google did not connect the sheet. Please try again.', detail: err.message });
  }
  // Reconnecting keeps the *_since times, so what was missed is caught up.
  await pool.query(
    `insert into google_sheets_connections (client_id, google_email, refresh_token_encrypted, spreadsheet_id, enquiries_since, leads_since, forms_since)
     values ($1, $2, $3, $4, now(), now(), now())
     on conflict (client_id) do update set google_email = $2, refresh_token_encrypted = $3, spreadsheet_id = $4,
       status = 'active', last_error = null, failures = 0, next_attempt_at = now(), connected_at = now()`,
    [req.clientId, google.email, encrypt(google.refreshToken), spreadsheetId]);
  runner.forget(req.clientId);
  await audit(req, 'google_sheets_connected');
  res.json(await view(pool, req.clientId));
}));

const tabsSchema = z.object({ enquiries: z.boolean(), leads: z.boolean(), forms: z.boolean() }).partial().strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to change');
router.patch('/', manage, asyncHandler(async (req, res) => {
  const tabs = tabsSchema.parse(req.body);
  await req.commitAndRelease();
  // Switched on again starts from now: what came while it was off is not sent.
  const sets = Object.keys(tabs).map((k, i) => `${k}_since = case when $${i + 2} then coalesce(${k}_since, now()) end`);
  const { rowCount } = await pool.query(
    `update google_sheets_connections set ${sets.join(', ')} where client_id = $1`, [req.clientId, ...Object.values(tabs)]);
  if (!rowCount) return res.status(404).json({ error: 'Google Sheets is not connected.' });
  await audit(req, 'google_sheets_tabs_changed', ` ${JSON.stringify(tabs)}`);
  res.json(await view(pool, req.clientId));
}));

router.delete('/', manage, asyncHandler(async (req, res) => {
  await req.commitAndRelease();
  const { rows: [gone] } = await pool.query(
    'delete from google_sheets_connections where client_id = $1 returning refresh_token_encrypted, google_email', [req.clientId]);
  runner.forget(req.clientId);
  if (gone) {
    await audit(req, 'google_sheets_disconnected');
    // Wasi has already forgotten the token, so a failure here only leaves
    // Wasi listed in the client's Google account.
    // Google ends every permission the account gave Wasi at once, so this is left
    // out while Wasi's own calendar and mail use the same account.
    const { rows: shared } = await pool.query('select 1 from sales_settings where lower(google_email) = lower($1)', [gone.google_email]);
    if (!shared.length) try { await sheets.revoke(decrypt(gone.refresh_token_encrypted)); } catch (err) {
      console.warn('googleSheets: Google did not confirm the disconnect', { clientId: req.clientId, error: err.message });
    }
  }
  res.json({ configured: sheets.isConfigured(), connected: false });
}));

const callbackRouter = Router();
callbackRouter.get('/', (req, res) => {
  const params = new URLSearchParams(req.query.code && req.query.state && !req.query.error
    ? { gsheets: 'finish', code: String(req.query.code), state: String(req.query.state) }
    : { gsheets: 'cancelled' });
  res.set('Referrer-Policy', 'no-referrer').redirect(`${sheets.baseUrl()}/app?${params}#integrations`);
});

module.exports = { router, callbackRouter };
