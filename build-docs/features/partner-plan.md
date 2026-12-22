# Partner plan (Zeedra, ₹2,500 a month, API only)

## Purpose
Zeedra (a Sirah Digital partner product) sells its tenants WhatsApp sending and
Facebook lead pull through Wasi for ₹2,500 a month. Wasi needs a plan for this
that Wasi collects, that does not undercut Growth (₹2,999, full app), and that
turns on what Zeedra calls through the Hub API: templates, template sends,
leads.

## Owner decisions (2026-12-21)
- Wasi collects the money (Razorpay, same checkout as Growth).
- ₹2,500 a month, no conversation limit from Wasi. Meta bills its own
  per-message charges to the tenant's WABA payment method.
- The tenant uses Zeedra for templates, sends and leads.

## Architecture
- Migration (next free number): `plans` gets `partner_app_id text null`
  (references `partner_apps.id`, see `partner-connect.md`) and
  `api_only boolean not null default false`. Seed row
  `('Zeedra', 2500, conversation_limit null, partner_app_id 'zeedra', api_only true)`.
- `GET /api/billing/plans` and `marketing/plans.js` keep showing only public
  plans (`partner_app_id is null`). The Zeedra plan is offered only on the
  partner connect page. Checkout refuses a partner plan unless the request
  carries a valid partner connect session for that partner.
- Payment: unchanged path. `confirmSubscriptionPayment` activates it,
  `renews_at` = +30 days, the existing monthly reminder and day-3/day-5
  non-payment steps apply. No auto-debit (Razorpay Subscriptions not built,
  same as every Wasi client today).
- Unlimited: `conversation_limit null` is already "unlimited" in
  `messagingService.js`. No code change.
- Lead Ads: `socialMeta.clientAllowed` also returns true for a client whose
  active plan has a `partner_app_id`, so no `SOCIAL_CLIENTS` edit per tenant.
- API only: a new middleware after `requireActiveSubscription` on the CRM app
  routers answers 403 `plan_api_only` for an `api_only` plan, except: auth,
  billing, onboarding (WhatsApp connect), Lead Ads connect/status, Settings >
  Developer (keys, webhook, connected apps). The CRM app shows a small
  "Your WhatsApp runs through Zeedra" page with connection, Facebook Pages,
  billing and the disconnect button. Hub API (`/api/v1/*`) is unaffected.

## As built (2026-12-21)
- Migration 142 also creates `partner_apps` (id, name, secret_hash, redirect_uris, webhook_hosts) and seeds `zeedra`; step 2 fills the secret and URLs.
- The API-only check lives in `requireActiveSubscription` (allow-list `API_ONLY_OPEN`: onboarding, lead-ads, client-webhook, marketing-consent, support-tickets), not a second middleware.
- 2026-12-22 (owner): the CRM page now only sends the account back to the partner:
  "Your account is managed in Zeedra", a "Go to Zeedra" link and Log out. The
  status, Facebook Pages and billing buttons are gone (Zeedra has the pay link,
  the Pages link and Disconnect). Unlinked accounts are told to go back and
  Allow. The link is the origin of the partner's first registered redirect URI
  (`/api/auth/me` and login return `partnerUrl`); no link if none is valid.
  Login itself stays: the connect page needs it.
- No self-made API keys (owner, 2026-12-21): `/api/api-keys` is not on the allow-list, so an API-only account's only key is the one its partner gets through Connect. Otherwise anyone could buy the partner plan for unlimited API use outside the partner. Auth and billing are mounted without it.
- `GET /api/billing/plans` = public plans, plus the client's own partner plan when its latest subscription is on one (so it can renew).
- Checkout guard is a plain `partner: 'zeedra'` field for now. Weak on purpose until step 2 replaces it with the signed connect ticket; a client who sends it only buys a cheaper, API-only plan.
- Instagram keeps `SOCIAL_CLIENTS`; only Lead Ads (`partnerPlan.leadAdsAllowed`) opens for partner plans.
- Login, Google login and `/me` return `apiOnly` and `partnerName`; the CRM also switches on the first 403 `plan_api_only`.

## Impact map
- `plans` table, `plansRepo`, `routes/billing.js` (list + checkout guard).
- `utils/socialMeta.js` `clientAllowed` (now needs the plan: one query, cached
  per request). Instagram shares this gate: decide whether partner plans also
  get Instagram (proposed: no, Lead Ads only; split the check).
- `server/src/app.js` router mounting (new middleware), `app.js` / `index.html`
  (API-only screen).
- Payment reminder runner and admin Billing column: partner clients appear
  like any client; admin needs to see the plan name.
- Risk: any CRM route missed by the allow-list stays open (leak of Growth
  features) or a needed one is blocked (tenant stuck). Test both lists.

## Edge cases
- Tenant on Growth later connects Zeedra: keeps Growth, full app; no second
  charge. Connect page skips payment when a paid public plan is active.
- Tenant on the Zeedra plan wants the full app: upgrade to Growth in Billing.
- Non-payment: Hub API returns 402 `payment_required` after suspension; Zeedra
  must show "renew in Wasi" with a link to Wasi billing.
- Plan price change: new row value applies from the next payment only.

## Acceptance criteria
1. The Zeedra plan is not in `GET /api/billing/plans` or the public pricing.
2. Checkout for the Zeedra plan without a partner session is refused.
3. Paying it activates the account; Hub API sends work with no monthly cap.
4. An `api_only` client gets 403 `plan_api_only` on inbox/campaigns/flows
   routes and 200 on billing, onboarding, Lead Ads, Developer settings.
5. An `api_only` client can connect Facebook Pages and `GET /api/v1/leads`
   without being in `SOCIAL_CLIENTS`.
6. Growth clients see no change.
