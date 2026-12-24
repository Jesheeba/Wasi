// Meta Lead Ads ingest (build-docs/features/lead-ads.md). Called from the
// social webhook (routes/socialWebhook.js, object 'page') and from "Import
// past leads". Uses the privileged pool: there is no client session here.
const { pool } = require('../db/pool');
const socialMeta = require('../utils/socialMeta');
const partnerPlan = require('./partnerPlan');
const { decrypt } = require('../utils/encryption');
const { normalizePhone, isValidPhone } = require('../utils/csvContacts');
const contactsRepo = require('../repositories/contactsRepo');
const tagsRepo = require('../repositories/tagsRepo');
const contactTagsRepo = require('../repositories/contactTagsRepo');
const wabasRepo = require('../repositories/wabasRepo');

const LEAD_FIELDS = 'field_data,created_time,ad_id,ad_name,adset_id,campaign_id,campaign_name,form_id,platform';
const LEAD_TAG = 'Lead Ads';

// Same key lists as Sirah CRM's mapLead: Meta's standard question keys plus
// common custom names. Anything else stays only in field_data.
const KEYS = {
  email: ['email', 'email_address'],
  phone: ['phone_number', 'phone', 'mobile_number', 'mobile', 'whatsapp_number', 'contact_number'],
  first: ['first_name'],
  last: ['last_name'],
  full: ['full_name', 'name'],
};

function mapLead(fieldData) {
  const get = (keys) => {
    const f = (fieldData || []).find((x) => keys.includes(String(x.name || '').toLowerCase()));
    const v = f?.values?.[0];
    return v == null ? null : String(v).trim() || null;
  };
  const name = [get(KEYS.first), get(KEYS.last)].filter(Boolean).join(' ') || get(KEYS.full);
  const rawPhone = get(KEYS.phone);
  const phone = rawPhone ? normalizePhone(rawPhone) : null;
  return { name: name || null, email: get(KEYS.email), phone: phone && isValidPhone(phone) ? phone : null };
}

async function findPage(pageId) {
  const { rows } = await pool.query('select * from meta_lead_pages where page_id = $1', [pageId]);
  return rows[0] || null;
}

// Inserts one lead (idempotent on leadgen_id), links/creates the contact when
// the phone is usable, and forwards lead.received. Returns the new row, or
// null when the lead already existed. Opt-in status is never changed: a lead
// form is not WhatsApp marketing consent.
// forward: false (Hub API import) leaves lead.received out: the partner pulls
// GET /api/v1/leads instead of getting hundreds of webhooks at once.
async function saveLead(page, lead, formName, { forward = true } = {}) {
  const mapped = mapLead(lead.field_data);
  const { rows } = await pool.query(
    `insert into leads (client_id, source, leadgen_id, page_id, form_id, form_name, ad_id, ad_name, adset_id,
       campaign_id, campaign_name, field_data, name, email, phone, created_time)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
     on conflict (leadgen_id) do nothing
     returning *`,
    [page.client_id, lead.platform === 'ig' ? 'ig_lead_ads' : 'fb_lead_ads', String(lead.id), page.page_id,
      lead.form_id || null, formName || null, lead.ad_id || null, lead.ad_name || null, lead.adset_id || null,
      lead.campaign_id || null, lead.campaign_name || null, JSON.stringify(lead.field_data || []),
      mapped.name, mapped.email, mapped.phone, lead.created_time || null]
  );
  const row = rows[0];
  if (!row) return null;

  // The lead is saved; a failure below must not throw, or Meta's retry would
  // find the lead already stored and skip the contact/forward for good.
  try {
    if (row.phone) {
      const contact = await contactsRepo.upsertByPhone(pool, row.client_id, { phone: row.phone, name: row.name });
      const tag = await tagsRepo.findOrCreateByName(pool, row.client_id, LEAD_TAG);
      await contactTagsRepo.add(pool, row.client_id, contact.id, tag.id);
      await pool.query('update leads set contact_id = $2 where id = $1', [row.id, contact.id]);
      row.contact_id = contact.id;
    }
  } catch (err) {
    console.error('leadAds: linking the contact failed', { leadId: row.id, error: err.message });
  }
  try {
    if (forward) await forwardLead(row);
  } catch (err) {
    console.error('leadAds: forwarding lead.received failed', { leadId: row.id, error: err.message });
  }
  return row;
}

async function forwardLead(row) {
  const waba = await wabasRepo.findByClientId(row.client_id);
  if (!waba) return; // forwarding is keyed by the client's WhatsApp account
  // Required lazily: metaWebhook.js pulls in the whole WhatsApp pipeline.
  const { enqueueForwards } = require('../routes/metaWebhook');
  await enqueueForwards(waba, 'lead.received', { lead: toApi(row) });
}

// The public shape (Hub API, forwarding, CSV): never internal ids beyond the lead's own.
function toApi(row) {
  return {
    id: row.id,
    source: row.source,
    leadgen_id: row.leadgen_id,
    page_id: row.page_id,
    form_id: row.form_id,
    form_name: row.form_name,
    ad_id: row.ad_id,
    ad_name: row.ad_name,
    adset_id: row.adset_id,
    campaign_id: row.campaign_id,
    campaign_name: row.campaign_name,
    name: row.name,
    email: row.email,
    phone: row.phone,
    contact_id: row.contact_id,
    status: row.status,
    answers: Object.fromEntries((row.field_data || []).map((f) => [f.name, (f.values || []).join(', ')])),
    created_time: row.created_time,
    created_at: row.created_at,
  };
}

async function formName(formId, token) {
  if (!formId) return null;
  try {
    return (await socialMeta.graph(`/${formId}?fields=name`, { accessToken: token })).name || null;
  } catch { return null; } // best effort: the lead matters, the label does not
}

// Webhook entry for object 'page'. A Graph failure throws, so the webhook
// answers 500 and Meta retries; nothing was stored yet, so the retry is clean.
async function handlePageEntry(entry) {
  for (const change of entry.changes || []) {
    if (change.field !== 'leadgen') continue;
    const value = change.value || {};
    const page = await findPage(String(value.page_id || entry.id));
    if (!page || !page.is_enabled || !value.leadgen_id || !(await partnerPlan.leadAdsAllowed(page.client_id))) continue;
    const exists = await pool.query('select 1 from leads where leadgen_id = $1', [String(value.leadgen_id)]);
    if (exists.rowCount) continue;
    const token = decrypt(page.access_token_encrypted);
    const lead = await socialMeta.graph(`/${value.leadgen_id}?fields=${LEAD_FIELDS}`, { accessToken: token });
    await saveLead(page, { ...lead, id: value.leadgen_id }, await formName(lead.form_id, token));
  }
}

// "Import past leads": every form on the Page, every lead Meta still holds
// (Meta keeps 90 days). Needs pages_manage_ads. Returns counts.
// onProgress is called after every PROGRESS_EVERY leads.
const PROGRESS_EVERY = 25;
async function importPastLeads(page, { forward = true, onProgress = async () => {} } = {}) {
  const token = decrypt(page.access_token_encrypted);
  const forms = await socialMeta.graphAll(`/${page.page_id}/leadgen_forms?fields=id,name&limit=100`, token, 500);
  let imported = 0;
  let skipped = 0;
  for (const form of forms) {
    const leads = await socialMeta.graphAll(`/${form.id}/leads?fields=id,${LEAD_FIELDS}&limit=100`, token);
    for (const lead of leads) {
      if (await saveLead(page, { ...lead, form_id: lead.form_id || form.id }, form.name, { forward })) imported += 1;
      else skipped += 1;
      if ((imported + skipped) % PROGRESS_EVERY === 0) await onProgress(imported, skipped);
    }
  }
  return { forms: forms.length, imported, skipped };
}

// Hub API: starts importPastLeads in the background and returns the claimed row,
// 'running' when one is already going, or 'not_found'. One run per Page; a run
// silent for IMPORT_STALE_MINUTES died with its server and may be replaced.
const IMPORT_STALE_MINUTES = 15;
async function startImport(clientId, pageId) {
  const { rows: [page] } = await pool.query(
    `update meta_lead_pages set import_status = 'running', import_imported = 0, import_skipped = 0, import_error = null, import_updated_at = now()
      where client_id = $1 and page_id = $2
        and (import_status is distinct from 'running' or import_updated_at < now() - make_interval(mins => $3))
      returning *`,
    [clientId, pageId, IMPORT_STALE_MINUTES]
  );
  if (!page) {
    const { rowCount } = await pool.query('select 1 from meta_lead_pages where client_id = $1 and page_id = $2', [clientId, pageId]);
    return rowCount ? 'running' : 'not_found';
  }
  const save = (status, imported, skipped, error = null) => pool.query(
    'update meta_lead_pages set import_status = $2, import_imported = $3, import_skipped = $4, import_error = $5, import_updated_at = now() where id = $1',
    [page.id, status, imported, skipped, error]
  );
  let counts = [0, 0];
  module.exports.lastImport = importPastLeads(page, {
    forward: false,
    onProgress: (...n) => { counts = n; return save('running', ...n); },
  })
    .then((r) => save('done', r.imported, r.skipped))
    .catch(async (err) => {
      console.error('leadAds: importing past leads failed', { pageId, error: err.message });
      const message = String(err.message).slice(0, 500);
      await save('failed', ...counts, message);
      // 190 = Meta no longer accepts the Page token: only reconnecting helps.
      if (err.metaError?.code === 190) await pool.query('update meta_lead_pages set subscribed = false, last_error = $2 where id = $1', [page.id, message]);
    })
    .catch((err) => console.error('leadAds: saving the import result failed', { pageId, error: err.message }));
  return page;
}

module.exports = { startImport, IMPORT_STALE_MINUTES, handlePageEntry, importPastLeads, mapLead, toApi, findPage, LEAD_TAG };
