// The few Google calls the Sheets feature needs (build-docs/features/google-sheets.md).
// Plain fetch. Scope drive.file only: Wasi sees the sheet it made, nothing else.
const TIMEOUT_MS = 20_000;
const FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

// tabId is chosen by us when the sheet is made, so renaming a tab is harmless.
const TABS = {
  enquiries: { tabId: 1, title: 'New enquiries', columns: ['Date', 'Name', 'Phone', 'First message', 'Came from', 'Wasi ID'] },
  leads: { tabId: 2, title: 'Leads', columns: ['Date', 'Name', 'Phone', 'Email', 'Form', 'Page', 'Other answers', 'Wasi ID'] },
  forms: { tabId: 3, title: 'Form answers', columns: ['Date', 'Form', 'Name', 'Phone', 'Answers', 'Wasi ID'] },
};
const NOTE = 'Wasi adds a new row below the last one. You can sort, colour and add columns on the right. Please keep these columns in this order.';

const baseUrl = () => String(process.env.APP_URL || '').replace(/\/+$/, '');
const redirectUri = () => `${baseUrl()}/api/google-sheets/callback`;
const isConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && baseUrl());

// err.unsure: Google may or may not have done it (no answer, or a 5xx).
async function call(url, options, what) {
  let res; let body;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    body = await res.json().catch((err) => { if (res.ok && err.name !== 'SyntaxError') throw err; return {}; });
  } catch (cause) {
    throw Object.assign(new Error(`Google did not answer (${what})`), { cause, unsure: true });
  }
  if (res.ok) return body;
  const reason = body.error?.message || body.error_description || body.error || `HTTP ${res.status}`;
  throw Object.assign(new Error(`Google refused (${what}): ${String(reason).slice(0, 300)}`), {
    status: res.status, code: typeof body.error === 'string' ? body.error : body.error?.status, unsure: res.status >= 500,
  });
}

function consentUrl(state) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: `openid email ${FILE_SCOPE}`,
    // offline + consent: without both, Google leaves the refresh token out on a second sign-in.
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return url.toString();
}

const tokenCall = (params, what) => call(TOKEN_URL, {
  method: 'POST',
  body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, ...params }),
}, what);

async function exchangeCode(code) {
  const t = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() }, 'sign-in');
  let email = null;
  // Straight from Google over TLS, and only shown as a label: no signature check needed.
  try { email = JSON.parse(Buffer.from(t.id_token.split('.')[1], 'base64url').toString('utf8')).email || null; } catch { /* label only */ }
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresIn: t.expires_in,
    // The person can untick the Drive permission on Google's page.
    allowed: String(t.scope || '').split(' ').includes(FILE_SCOPE),
    email,
  };
}
const refresh = (refreshToken) => tokenCall({ grant_type: 'refresh_token', refresh_token: refreshToken }, 'access');
const revoke = (refreshToken) => call('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: refreshToken }) }, 'disconnect');

const api = (token, path, body, what) => call(`${SHEETS_URL}${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
  ...(body && { body: JSON.stringify(body) }),
}, what);

// Everything is written as text (stringValue is never read as a formula, and
// keeps long phone numbers whole), except the date, which is a real date so
// the client can sort and filter by it.
const IST_MS = 5.5 * 60 * 60 * 1000;
function cell(value) {
  if (value instanceof Date) {
    return {
      userEnteredValue: { numberValue: (value.getTime() + IST_MS) / 86_400_000 + 25_569 },
      userEnteredFormat: { numberFormat: { type: 'DATE_TIME', pattern: 'dd mmm yyyy, hh:mm am/pm' } },
    };
  }
  return { userEnteredValue: { stringValue: String(value ?? '').slice(0, 40_000) } };
}

async function createSheet(token, businessName) {
  const created = await api(token, '', {
    properties: { title: `Wasi - ${businessName}`.slice(0, 200), timeZone: 'Asia/Kolkata' },
    sheets: Object.values(TABS).map((t, index) => ({
      properties: { sheetId: t.tabId, title: t.title, index, gridProperties: { rowCount: 200, columnCount: 26, frozenRowCount: 1 } },
      data: [{ rowData: [{ values: t.columns.map((c, i) => ({ ...cell(c), userEnteredFormat: { textFormat: { bold: true } }, ...(i === 0 && { note: NOTE }) })) }] }],
    })),
  }, 'create the sheet');
  return created.spreadsheetId;
}

// True only when the sheet and all three tabs are still there for this Google account.
async function sheetIsUsable(token, spreadsheetId) {
  try {
    const s = await api(token, `/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.sheetId`, null, 'open the sheet');
    const ids = new Set((s.sheets || []).map((x) => x.properties.sheetId));
    return Object.values(TABS).every((t) => ids.has(t.tabId));
  } catch (err) {
    if (err.status === 403 || err.status === 404) return false;
    throw err;
  }
}

const appendRows = (token, spreadsheetId, kind, rows) => api(token, `/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
  requests: [{ appendCells: {
    sheetId: TABS[kind].tabId,
    rows: rows.map((r) => ({ values: r.map(cell) })),
    fields: 'userEnteredValue,userEnteredFormat.numberFormat',
  } }],
}, 'add rows');

// Which of `ids` are already in the tab, in any column.
async function findIds(token, spreadsheetId, kind, ids) {
  const r = await api(token, `/${encodeURIComponent(spreadsheetId)}/values:batchGetByDataFilter`, {
    dataFilters: [{ gridRange: { sheetId: TABS[kind].tabId } }],
  }, 'read the sheet');
  const cells = new Set((r.valueRanges || []).flatMap((v) => (v.valueRange?.values || []).flat()));
  return ids.filter((id) => cells.has(id));
}

module.exports = { TABS, isConfigured, baseUrl, consentUrl, exchangeCode, refresh, revoke, createSheet, sheetIsUsable, appendRows, findIds };
