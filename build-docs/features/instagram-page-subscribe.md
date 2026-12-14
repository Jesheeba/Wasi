# Instagram: subscribe the linked Facebook Page

> **Corrected 2026-12-14:** the premise below did not hold live. @sirah_digital, with no linked
> Page, received comments and DMs; @mentorstnpsc started only after Disconnect + Connect. The
> card's Page warning was replaced (`instagram-account-note.md`); `ensurePage` still runs.

## Purpose
With Facebook Login, Meta sends an Instagram account's comments and DMs only when the
Facebook Page linked to it has the app installed (subscribed to any Page field). Wasi only
subscribed the Instagram account, so a client whose Page lacked the app got nothing, silently
(TNPSC, 2026-12-12).

## Architecture
- Migration 132: `ig_accounts.page_id`, `ig_accounts.page_check` (`subscribed | no_page | failed`, null = not checked).
- `instagramService.ensurePage(account, token)` (never throws):
  1. Candidate Pages: the client's Lead Ads Pages (`meta_lead_pages`, token has
     `pages_manage_metadata`), then `me/accounts` with the Instagram token (may be refused).
  2. The Page whose `instagram_business_account.id` = `ig_user_id`. None -> `no_page`.
  3. `GET /{page}/subscribed_apps`: app already there -> `subscribed`, nothing changed.
     Else `POST subscribed_fields=leadgen` (quiet, proven field) with each token for that Page
     until one works -> `subscribed`; all refused -> `failed` (logged).
- Called after `subscribeAccount` in the connect callback and in `POST /accounts/:id/resubscribe`.
- Account card: warning for `no_page` / `failed`, button "Check Facebook Page" / "Check again".

## Decisions
- Never POST over an existing subscription: Meta replaces the field list, which would drop
  `leadgen` (Wasi Lead Ads, Sirah CRM leads on shared Pages).
- Never unsubscribe the Page on Instagram disconnect: the same app serves Lead Ads and Sirah CRM.
- Lead Ads disconnect keeps the Page subscribed while an active Instagram account uses it.

## Impact map
- `routes/instagram.js` callback + resubscribe; `accountView` adds `pageCheck`.
- `routes/leadAds.js` DELETE page: skip unsubscribe when an Instagram account uses the Page.
- `app.js` Instagram account card. No webhook or ingest change.
- Risk: extra Graph calls at connect; failures only set `page_check`, connect still succeeds.

## Edge cases
- Instagram token cannot list Pages: Lead Ads Pages still checked; none match -> `no_page`.
- Page found, every token refused: `failed`; Check again after fixing permissions.
- Lead Ads Page token dead: skipped. Duplicate Page from both sources: tried with both tokens.

## Acceptance
- AC1 Linked Page without the app: subscribed with `leadgen`, `page_check = subscribed`, `page_id` stored.
- AC2 Page already has the app: no POST to the Page, `subscribed`.
- AC3 No linked Page: `no_page`, connect still `connected`, card shows the warning.
- AC4 Page refuses: `failed`. AC5 Lead Ads Page token used when `me/accounts` is refused.
- AC6 Check again re-runs it; other client 404. AC7 Lead Ads disconnect keeps a Page an Instagram account uses.
