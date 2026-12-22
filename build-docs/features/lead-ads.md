# Meta Lead Ads (Facebook + Instagram lead forms)

## Purpose
New lead-form submissions from a client's Facebook Page / Instagram ads land in
Wasi immediately, become WhatsApp-reachable contacts when they include a phone, and can be
pulled by the client's own systems. Ported from Sirah CRM (`lib/meta.ts`,
`/api/meta/leadgen`, import, lead feed).

## Architecture
- Tables (next free migration numbers):
  - `meta_lead_pages`: client_id, page_id UNIQUE, page_name,
    access_token_encrypted, fb_user_id, is_enabled, subscribed, timestamps.
    RLS + `wasi_app` grant without the token column.
  - `leads`: client_id, source (`fb_lead_ads|ig_lead_ads`),
    leadgen_id (partial UNIQUE where not null), page_id, form_id/name,
    ad_id/name, adset_id, campaign_id/name, platform, field_data jsonb,
    name, email, phone (E.164), contact_id FK nullable,
   , status `new|contacted|qualified|lost`, created_time, created_at.
    Lead-form leads only (Instagram events live in `ig_events`).
- Connect (Owner, Admin or Manager, same as `routes/ads.js`): Facebook Login dialog on the social app with
  `pages_show_list, pages_manage_metadata, pages_read_engagement, leads_retrieval,
  business_management, pages_manage_ads` (scope list proven in Sirah) → code
  → long-lived user token → `me/accounts` → per Page `POST subscribed_apps?subscribed_fields=leadgen`.
  A Page already owned by another client is refused.
- Webhook `leadgen` (`services/leadAdsService.handlePageEntry`): skip if the
  leadgen_id is stored; otherwise `GET {leadgen_id}?fields=field_data,created_time,ad_id,ad_name,adset_id,campaign_id,campaign_name,form_id,platform`
  (+ form name, best effort), then insert ON CONFLICT (leadgen_id) DO NOTHING.
  A Graph failure throws before anything is stored -> 500 -> Meta retries. No
  retry runner. Contact link and forwarding failures after the insert are
  logged, never thrown (a retry would skip the stored lead).
- Field mapping: same key lists as Sirah `mapLead` (email/phone/company/name
  aliases, `full_name` split). Phone normalised with the client's default
  country code.
- Contact link: when the phone is valid, `contactsRepo.upsertByPhone` (name if
  new) and add the tag "Lead Ads". **Opt-in status is not changed**: a lead
  form is not WhatsApp marketing consent unless the form has a consent
  question mapped by the client (follow-up; see Edge cases).
- Import past leads: `{page}/leadgen_forms` → `{form}/leads` (paged), insert
  missing leadgen_ids. Needs `pages_manage_ads`.
- Pull/forward:
  - Hub API `GET /api/v1/leads?since=&limit=` (existing API keys + `apiLimiter`),
    oldest first; `next_since` keeps microseconds so a batch never repeats.
    Documented in `marketing/developers.html`.
  - Forwarding event `lead.received`: added to `WEBHOOK_EVENT_TYPES`, with a
    migration widening the two CHECKs (pattern 032). Enqueued with the
    client's waba; skipped if the client has no waba.
  - CSV export from the Leads view (formula-injection safe, reuse `csvExport.js`).
- UI: the nav item "Ad Leads" (was "Soon") is now "Ads", live, with two tabs:
  **Lead forms** (default: connected Pages with Pause/Resume, Import past
  leads, Disconnect, Connect another Page; leads table 50 per page + Load
  more, form filter, answers in a disclosure, CSV download) and
  **Click-to-WhatsApp** (unchanged, still behind `CTWA_COMING_SOON`).
  Agents still don't see the page (`agentHiddenViews`). Help text updated.

## Access (2026-12-22, owner)
- Lead Ads is on for every account: `partnerPlan.leadAdsAllowed` returns true
  (CRM routes, Hub API `/api/v1/leads`, Pages link, `leadgen` webhook).
  `SOCIAL_CLIENTS` now switches Instagram only. The CRM asks
  `/api/lead-ads/status` for the Ads tab and its Soon badge, separately from
  Instagram's status. Unpaid or suspended accounts are still blocked by the
  usual subscription checks.

## Impact map
- `contacts`, `contact_tags`: inserts only through existing repo functions.
- `webhookEvents.js`, `validate.js` schemas, `client_webhooks.events` and
  `wabas.forward_events` CHECKs, Zapier: `webhookForwarding.test.js` asserts
  the event list, so it must be updated together with the code.
- `enqueueForwards` signature unchanged (waba resolved by client).
- Index nav, `VALID_VIEWS`, `comingSoonPages.test.js` (Ad Leads/CTWA
  placeholder untouched; Leads is a new view).
- Dockerfile COPY list if a new root JS file is added.

## Edge cases
- No phone or invalid phone → lead saved, no contact; UI says "no phone".
- Duplicate webhook / import overlap → unique leadgen_id.
- Page disabled → webhook stores nothing for it (200).
- Page token revoked (Graph 190) → page `subscribed=false`, banner "Reconnect".
- Lead deleted at Meta (90 days) → import can't recover; documented.
- `pages_manage_ads` not granted → Import button disabled with reason; live
  webhook still works (`leads_retrieval` only).
- Data deletion request → logged with a confirmation code for manual
  follow-up in the admin console (same as the WhatsApp app). Deauthorize →
  that person's Pages set `subscribed=false` with a "Reconnect" message.
- Formula injection in CSV; HTML in answers escaped in UI.

## Acceptance criteria
1. Signed `leadgen` fixture → one lead with mapped name/email/phone/ad/form;
   replay creates none.
2. A Graph failure returns 500 and leaves no row, so a retry succeeds.
3. A lead with a phone creates or links a contact, tags it "Lead Ads", and leaves `opt_in_status` unchanged.
4. Import inserts only missing leads; second run inserts 0.
5. `GET /api/v1/leads` is scoped to the key's client and paged by `since`.
6. `lead.received` forwarded and signed; existing event tests still green.
7. Agent role cannot connect/disconnect pages (403).
