// The few Google calls the Sheets feature needs (build-docs/features/google-sheets.md).
// Plain fetch. Scope drive.file only: Wasi sees the sheet it made, nothing else.
const google = require('./googleAuth');

const { isConfigured, baseUrl, refresh, revoke } = google;
const SHEETS_URL = 'https://sheets.googleapis.com/v4/spreadsheets';

// tabId is chosen by us when the sheet is made, so renaming a tab is harmless.
const TABS = {
  enquiries: { tabId: 1, title: 'New enquiries', columns: ['Date', 'Name', 'Phone', 'First message', 'Came from', 'Wasi ID'] },
  leads: { tabId: 2, title: 'Leads', columns: ['Date', 'Name', 'Phone', 'Email', 'Form', 'Page', 'Other answers', 'Wasi ID'] },
  forms: { tabId: 3, title: 'Form answers', columns: ['Date', 'Form', 'Name', 'Phone', 'Answers', 'Wasi ID'] },
};
const NOTE = 'Wasi adds a new row below the last one. You can sort, colour and add columns on the right. Please keep these columns in this order.';

const APP = { path: '/api/google-sheets/callback', scopes: ['https://www.googleapis.com/auth/drive.file'] };
const consentUrl = (state) => google.consentUrl(APP, state);
const exchangeCode = (code) => google.exchangeCode(APP, code);
const api = (token, path, body, what) => google.api(token, body ? 'POST' : 'GET', `${SHEETS_URL}${path}`, body, what);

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
