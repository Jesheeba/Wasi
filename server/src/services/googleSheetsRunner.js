// Every 30 s: adds new enquiries, leads and form answers to each client's
// Google sheet (build-docs/features/google-sheets.md). It only reads what is
// already stored, so a problem at Google can never delay a WhatsApp message.
// Privileged pool: every query is scoped by client_id. No database connection
// is held while Google is called.
const { pool } = require('../db/pool');
const sheets = require('../utils/googleSheets');
const { decrypt } = require('../utils/encryption');
const { phoneOnly } = require('../utils/waAddress');
const { describeResponse } = require('../utils/whatsappFlowTemplates');
const { BLOCKED_STATUSES } = require('./serviceAccess');

const TICK_MS = 30_000;
const BATCH = 200;
const STALE_MINUTES = 2; // longer than a Google call can take
const BACKLOG_DAYS = 30; // how far back a reconnected sheet catches up

// ids: items from $2 on that have no row yet, oldest first. load: their cells.
const KINDS = {
  // A person whose first message ever arrived after the tab was switched on.
  // File imports have no inbound message, so they never appear.
  enquiries: {
    ids: `select ch.id from chats ch
          where ch.client_id = $1 and ch.last_inbound_at >= $2
            and exists (select 1 from messages m where m.chat_id = ch.id and m.direction = 'in' and m.sent_at >= $2)
            and not exists (select 1 from messages m where m.chat_id = ch.id and m.direction = 'in' and m.sent_at < $2)
            and not exists (select 1 from google_sheet_rows r where r.client_id = $1 and r.kind = 'enquiries' and r.source_id = ch.id)
          order by ch.last_inbound_at limit ${BATCH}`,
    load: `select ch.id, m.sent_at, m.body, m.referral, ch.phone, coalesce(c.name, '') as name
           from chats ch
           left join contacts c on c.id = ch.contact_id
           join lateral (select sent_at, body, referral from messages
                         where chat_id = ch.id and direction = 'in' order by sent_at limit 1) m on true
           where ch.client_id = $1 and ch.id = any($2::uuid[]) order by m.sent_at`,
    row: (r) => [r.sent_at, r.name, phoneOnly(r.phone), r.body, r.referral ? `Ad${r.referral.headline ? `: ${r.referral.headline}` : ''}` : 'Direct', r.id],
  },
  // Meta's own time, so "Import past leads" does not add old leads.
  leads: {
    ids: `select l.id from leads l
          where l.client_id = $1 and l.created_at >= $2 and coalesce(l.created_time, l.created_at) >= $2
            and not exists (select 1 from google_sheet_rows r where r.client_id = $1 and r.kind = 'leads' and r.source_id = l.id)
          order by l.created_at limit ${BATCH}`,
    load: `select l.*, coalesce(l.created_time, l.created_at) as at, p.page_name
           from leads l left join meta_lead_pages p on p.page_id = l.page_id and p.client_id = l.client_id
           where l.client_id = $1 and l.id = any($2::uuid[]) order by at`,
    row: (r) => [r.at, r.name, r.phone, r.email, r.form_name, r.page_name,
      (r.field_data || []).filter((f) => !/^(full_name|name|first_name|last_name|email|phone_number)$/i.test(f.name))
        .map((f) => `${f.name}: ${(f.values || []).join(', ')}`).join('\n'), r.id],
  },
  forms: {
    ids: `select f.id from whatsapp_flow_responses f
          where f.client_id = $1 and f.created_at >= $2
            and not exists (select 1 from google_sheet_rows r where r.client_id = $1 and r.kind = 'forms' and r.source_id = f.id)
          order by f.created_at limit ${BATCH}`,
    load: `select f.id, f.created_at, f.response, w.name as form_name, w.config, w.kind, c.name, coalesce(c.phone, ch.phone) as phone
           from whatsapp_flow_responses f
           left join whatsapp_flows w on w.id = f.flow_id
           left join contacts c on c.id = f.contact_id
           left join chats ch on ch.id = f.chat_id
           where f.client_id = $1 and f.id = any($2::uuid[]) order by f.created_at`,
    row: (r) => [r.created_at, r.form_name, r.name, phoneOnly(r.phone),
      describeResponse({ config: r.config, kind: r.kind }, r.response).map((a) => `${a.label}: ${a.value}`).join('\n'), r.id],
  },
};

const tokens = new Map(); // client_id -> { token, until }
const forget = (clientId) => tokens.delete(clientId);
async function accessToken(conn) {
  const known = tokens.get(conn.client_id);
  if (known && known.until > Date.now()) return known.token;
  const t = await sheets.refresh(decrypt(conn.refresh_token_encrypted));
  tokens.set(conn.client_id, { token: t.access_token, until: Date.now() + (Number(t.expires_in) - 120) * 1000 });
  return t.access_token;
}

const setSent = (clientId, kind, ids) => pool.query(
  "update google_sheet_rows set status = 'sent' where client_id = $1 and kind = $2 and source_id = any($3::uuid[])", [clientId, kind, ids]);

// Sends one tab's waiting rows. Returns how many were added.
async function sendTab(conn, kind, token) {
  const clientId = conn.client_id;
  const def = KINDS[kind];

  // Claims without an answer: a lost reply or a restart. Look before sending again.
  const stale = (await pool.query(
    `update google_sheet_rows set claimed_at = now()
     where client_id = $1 and kind = $2 and status = 'sending' and claimed_at < now() - interval '${STALE_MINUTES} minutes'
     returning source_id`, [clientId, kind])).rows.map((r) => r.source_id);
  let again = [];
  if (stale.length) {
    const there = await sheets.findIds(token, conn.spreadsheet_id, kind, stale);
    if (there.length) await setSent(clientId, kind, there);
    again = stale.filter((id) => !there.includes(id));
  }

  const since = new Date(Math.max(new Date(conn[`${kind}_since`]).getTime(), Date.now() - BACKLOG_DAYS * 86_400_000));
  const waiting = (await pool.query(def.ids, [clientId, since])).rows.map((r) => r.id);
  const fresh = waiting.length ? (await pool.query(
    `insert into google_sheet_rows (client_id, kind, source_id) select $1, $2, unnest($3::uuid[])
     on conflict do nothing returning source_id`, [clientId, kind, waiting])).rows.map((r) => r.source_id) : [];

  const ids = [...again, ...fresh];
  if (!ids.length) return 0;
  try {
    const { rows } = await pool.query(def.load, [clientId, ids]);
    if (rows.length) await sheets.appendRows(token, conn.spreadsheet_id, kind, rows.map(def.row));
    await setSent(clientId, kind, ids); // an item deleted meanwhile has nothing to send
    return rows.length;
  } catch (err) {
    // A clear "no" from Google: nothing was added, so free the claims.
    if (err.status && !err.unsure) {
      await pool.query("delete from google_sheet_rows where client_id = $1 and kind = $2 and status = 'sending' and source_id = any($3::uuid[])", [clientId, kind, ids]);
    }
    throw err;
  }
}

// The client has to act: access removed, or the sheet or a tab deleted.
const needsClient = (err) => err.code === 'invalid_grant' || err.status === 403 || err.status === 404
  || (err.status === 400 && /no grid/i.test(err.message));

async function sendFor(conn) {
  const clientId = conn.client_id;
  try {
    const token = await accessToken(conn);
    let added = 0;
    for (const kind of Object.keys(KINDS)) {
      if (conn[`${kind}_since`]) added += await sendTab(conn, kind, token);
    }
    if (added || conn.failures) {
      await pool.query(
        `update google_sheets_connections set failures = 0, last_error = null, next_attempt_at = now(),
           last_row_at = case when $2 then now() else last_row_at end where client_id = $1`, [clientId, added > 0]);
    }
  } catch (err) {
    if (err.status === 401) forget(clientId);
    const stop = needsClient(err);
    console.error('googleSheets: could not add rows', { clientId, stop, error: err.message });
    // 1, 2, 4 ... 60 minutes between tries.
    await pool.query(
      `update google_sheets_connections set failures = failures + 1, last_error = $2,
         status = case when $3 then 'needs_reconnect' else status end,
         next_attempt_at = now() + least(60, power(2, least(failures, 6))) * interval '1 minute'
       where client_id = $1 and spreadsheet_id = $4`, [clientId, err.message, stop, conn.spreadsheet_id]);
  }
}

let running = false;
async function tick() {
  if (running || !sheets.isConfigured()) return;
  running = true;
  try {
    const { rows } = await pool.query(
      `select g.* from google_sheets_connections g join clients c on c.id = g.client_id
       where g.status = 'active' and g.next_attempt_at <= now() and c.status <> all($1::text[])
       order by g.next_attempt_at`, [BLOCKED_STATUSES]);
    // ponytail: one client after another; run a few at once if a pass ever nears 30 s.
    for (const conn of rows) await sendFor(conn);
  } catch (err) {
    console.error('googleSheets: pass failed', err.message);
  } finally {
    running = false;
  }
}

let timer = null;
function start() { if (!timer) timer = setInterval(tick, TICK_MS); }
function stop() { clearInterval(timer); timer = null; }

module.exports = { start, stop, tick, forget };
