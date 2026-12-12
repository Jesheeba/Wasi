# Cutover: move Lead Ads + Instagram from Sirah CRM to Wasi

## Purpose
Full move without losing leads. A Meta app sends each webhook object to only one
callback URL, so Sirah and Wasi cannot both receive at once.

## Steps (in order)
1. Wasi features built, tests green, deployed to the VPS with `SOCIAL_*` env set.
2. Meta app "Sirah CRM Leads" (additive, Sirah keeps working):
   add `wasi.sirahagents.com` to App Domains; add the Wasi OAuth redirect URIs
   (Facebook Login + IG config 3830667340420169).
3. Re-onboard clients in Wasi: connect RD Interlock Bricks Page and
   @sirah_digital (and the MLA account) inside their Wasi client accounts.
   Connecting is safe before cutover (`subscribed_apps` is per app, not per URL).
4. Cutover at a quiet hour: in App Dashboard → Webhooks, set the `page` and
   `instagram` callbacks to `https://wasi.sirahagents.com/webhooks/meta-social`
   with `SOCIAL_META_VERIFY_TOKEN`. Set data-deletion + deauthorize URLs to Wasi.
   Point the privacy policy URL to a policy page that covers Wasi.
5. Verify live: a test lead (Lead Ads Testing Tool, or a signed self-POST of a real
   lead), a DM, and a comment from a non-role account.
6. Backfill the gap: run "Import past leads" for each Page (needs `pages_manage_ads`).
7. Rollback: point the callbacks back to Sirah's URLs. Sirah code stays untouched until
   Wasi has run for 7 days with no issues.
8. After those 7 days: switch off Sirah's Meta routes, settings cards and cron steps in
   a Sirah commit (separate repo). Historical leads stay in Sirah unless the owner asks
   to import them.

## Risks
- Leads that arrive between step 4 and step 5 while Wasi is broken: Meta retries for about 36h, and step 6 imports
  any that were missed.
- Clients that pull leads from Sirah's lead feed / relay URLs stop getting data and must
  switch to Wasi Hub API keys.
- The Meta consent screen will still say "Sirah CRM Leads" to Wasi users
  (renaming the app is an owner choice and may trigger re-review).

## Acceptance criteria
- Live lead, DM and comment received in Wasi after the switch; Sirah gets none.
- 0 leads missing per Meta for each connected Page after the import (reconcile check).
