# Instagram login webhooks

## Purpose
Comments and DMs on Instagram accounts connected in Wasi never arrived (zero `ig_events`
for @mentorstnpsc). The Meta app "Sirah CRM Leads" has two Instagram webhook setups:
- "API setup with Facebook login": `instagram` object -> Wasi `/webhooks/meta-social`.
- "API setup with Instagram login" (Instagram app 2891520821219531) -> Sirah CRM
  `/api/ig/webhook`. Meta delivers the account's comments here, signed with the
  **Instagram app secret**, so Wasi never saw them.

## Architecture
- `socialMeta.verifySignature` checks `SOCIAL_META_APP_SECRET`, then `SOCIAL_IG_APP_SECRET`;
  returns `'app' | 'instagram' | false`.
- `socialWebhook.js`: Instagram-signed events are passed on to `SOCIAL_RELAY_IG_LOGIN_URL`
  (Sirah's `/api/ig/webhook`, which checks that signature); app-signed events keep
  `SOCIAL_RELAY_INSTAGRAM_URL` / `SOCIAL_RELAY_PAGE_URL`. Body and signature unchanged.
- `instagramService.handleInstagramEntry` logs `entry.id` (no text) when no active account
  matches, so an id mismatch is visible instead of a silent drop.

## Cutover (owner, App Dashboard)
1. Set `SOCIAL_IG_APP_SECRET` (owner pastes) and `SOCIAL_RELAY_IG_LOGIN_URL` in
   `/opt/wasi/server/.env.production`, restart.
2. Instagram login > Configure webhooks: callback `https://wasi.sirahagents.com/webhooks/meta-social`,
   verify token = `SOCIAL_META_VERIFY_TOKEN`.
3. Comment from another account; check Wasi and Sirah CRM both get it.

## Impact map
- `/webhooks/meta-social` (Lead Ads + Instagram): unchanged for app-signed events.
- Sirah CRM: keeps receiving Instagram-login events through the pass-on, same body/signature.
- Risk: if `SOCIAL_IG_APP_SECRET` is wrong after step 2, Meta's events get 401 and neither
  system gets them until fixed (Meta retries for a while). Do step 1 first.

## Edge cases
- Instagram secret unset: only the app secret is accepted (as before).
- Signature by neither secret: 401, never passed on.
- Instagram-login `entry.id` may differ from the stored `ig_user_id`: shown by the warning
  log; fix the lookup if it appears.

## Acceptance
- Instagram-signed event: 200, stored, passed on to the Instagram-login address.
- App-signed event: unchanged address. Other secret: 401, nothing passed on.
- Live: a real comment shows in Wasi and Sirah CRM (MANUAL_TESTS #51).
