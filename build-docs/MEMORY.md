# Project memory

## 2027-01-02 - Instagram: my next post (owner approved)
- A waiting start holds `next:<time>` in `ig_rules.media_id`, never an empty value: empty means any post, and a mistake there would answer everybody.
- No guess: a comment on a post that is not in the client's own list, or when Meta does not answer, gets nothing and a reason.
- Changing the automation keeps the post; pausing while it waits starts the wait again.

## 2027-01-02 - Payment failure warning (owner approved D1-D3 and the UPI step)
- Everyone in the client's team sees the notice; API and flow templates are not blocked; Wasi sends the client no WhatsApp about it (admin copies a message).
- A delivered template does not mean the payment is fixed: some get through during the problem. The rule in `services/paymentProblem.js` closes after 20 deliveries or 48 quiet hours.
- Wasi is a Tech Provider, so Meta bills each client; the balance cannot be read by API.

## 2027-01-02 - Picture type check (owner approved)
- Pictures are judged by their first bytes, never by name or stated type. New picture uploads must go through `checkHeaderFile` or `checkPicture`.
- A refused file stops the campaign or chat send; it must never fall back to the template's default picture silently.
- Pictures uploaded before this are not re-checked: `new_year` on Sirah Digital still has the WebP as its default.

## 2026-12-31 - Campaign scheduling (owner approved D1-D3)
- D1 the people ticked on Review are fixed when scheduled; opt-outs and blocks are still checked at send time. D2 under 2 hours late still sends, later is `Missed`, nothing sent. D3 9 pm to 9 am warns, never blocks.
- Leaving `Scheduled` is always one conditional UPDATE (`broadcastsRepo.leaveScheduled` / `reschedule` / `cancel`); never `markStatus` there, it would undo a Cancel.
- `scheduled_date` is filled with the India day on purpose: older runner code treats an empty date as due now.
- Migration 180 shares its number with feat/team-inbox (180-184): the one deployed second renumbers.

## 2026-12-31 - Button on the first message to a commenter (owner said yes)
- Replaces "text only until tested live" of 2026-12-25, for the accounts in `IG_FIRST_BUTTON_CLIENTS`. Production is `*` (everyone) since 2026-12-31: the owner opened it before the live test #123; if Instagram refuses the button, the text goes alone.

## 2026-12-31 - A file in the DM to a comment (owner: on the button or the word)
- The first DM to a comment never carries the file: Meta documents text only there. The offer is the sent row itself (`ig_sends`: private, human, `file_id`); the button's payload is `wasi_file:c:<comment id>`.
- The delivery is the team's message, sent later: not held by pauses or limits, not a new action of a person (`promised` in `instagramService.send`).

## 2026-12-31 - Google login needs our address (Referrer-Policy)
- "The given origin is not allowed for the given client ID" was `Referrer-Policy: no-referrer` (helmet's default), not Google Cloud. Keep `strict-origin-when-cross-origin` for pages. Same family as the popup-policy bug of September: check helmet's defaults first.
## 2026-12-31 - Help bot (owner)
- No AI: keyword answers for every logged-in client, separate from the AI Assistant. AI may be added later only for questions with no match.
- A new or changed feature must update its answers in `help-content.js` in the same change, or the bot tells people the wrong thing.

## 2026-12-31 - Never pay twice (owner)
- The server alone decides the price (`services/planQuote.js`); the screen shows its answer. New payment screens must use `GET /api/billing/quotes`.
- Part payment for the days left was chosen over "full price, days added", which looked like paying Instagram twice.
- `subscriptions.addon_channel` rows are not the account's plan: every query for "the plan" must leave them out.

## 2026-12-31 - One login page (owner approved)
- All logins use one card (`login-one-page.md`), modelled on NUSI and DifAi. No 3D scene or motion behind a form again: the teams found it disturbing.
- Admin keeps its own address and login check; the public login must not link to it.
- Doodles go around the card, never behind the fields.

## 2026-12-31 - Instagram Comments page
- Features 5, 6 and 7 are one page, not three. "To answer" has one definition, `ANSWERS` in `igEngage.js`; use it, do not write another.
- AI suggestions are sent only by a person, so schedule and cooldown gates do not apply; legal gate, consent, key, knowledge and cap do (AI spec decision 29, Claude's choice, owner to confirm).
- Likes stay closed until App Review and one live test: Meta documents them for Facebook Login only, and locks an account for an hour after 50 in 5 seconds.

## 2026-12-31 - Normal messages after 24 hours (owner)
- Only the WhatsApp Business app on the same number can send them. Wasi opens it; no QR-scan "unofficial" connection, ever.
- Send from WhatsApp button removed the day it went live (owner, 2026-12-31): it left Wasi, needed its own login and opened whichever number WhatsApp Web was logged in to. Phone replies in the inbox stay. Do not build a WhatsApp Web hand-off again.
- `PHONE_CHAT_CLIENT_IDS`: `*` (everyone) since 2026-12-31, owner: the clients only use the API and our own team manages their inboxes. `smb_message_echoes` subscribed the same day. Meta's `smb_message_echoes` is app-wide, so the same list decides whose phone messages are stored.

## Decision 2026-12-30: login and Home in dark green, no leaves
- Owner's team rejected the leaves (plants on login, leaf shapes on Home). A plain split login and flat Home panel were "basic" to the owner: use the website's own quality (3D scene, depth, real data). No plant or leaf decoration again; the logo stays.

## 2026-12-30 - WhatsApp switch per account (owner)
- `clients.whatsapp_enabled` (default true, migration 175) decides WhatsApp access, not the plan. Paying changes it only when the plan changes it.
- WhatsApp pages are not hidden: they sit under one "WhatsApp" heading with one "Add" button, lighter, and using one shows the plans (owner chose this over a "Locked" word on every page).
- Off holds campaigns, sequences and WhatsApp flows; it does not cancel them. Customer messages are still stored and forwarded.

## 2026-12-30 - Doodle background (owner: "clustered doodles on the login screen and the chat screen")
- Only those two screens. Drawn by us; WhatsApp's own pattern is not copied, and the colours stay Wasi's.
- Auratel and NUSI were redrawn over the original logos the owner sent; Sirah Digital and TNPSC Mentors were checked the same way. Change a drawing in `make-tile.js` (build-docs/design-concepts/login-dashboard/e-doodles), run it, and raise `?v=` in `index.css`.

## 2026-12-30 - Calm theme (owner: "start to build")
- Corrected the same day (owner: "i just wanted to redesign the login and the home page"): only the layouts of login and Home are new. Then "make sure they also follow the design system": both use the shared Signature colours, typefaces, buttons, cards and number tiles. Calm has no palette or font of its own any more. Ask before a page design is spread to other pages.
- A chat that needs a person is counted once, under "need a person", not also under "waiting to be picked up". The Unassigned queue still lists both.
- Google Play link: Home only, not login (owner). Hidden inside the Android app. Plain button, not Google's badge.
- Login motion is slow on purpose (owner asked twice): one sway is about 22 s. It needs its pause button (WCAG 2.2.2).
- MapAnything makes 3D from photos; it cannot animate a drawing, so it is not used.

## 2026-12-29 - Routes that free the database connection
- `await` a function that calls `reacquireDb()` on its own line. In `fn(req.db, await check(req))` the old connection is passed on.

## 2026-12-29 - GIF templates (owner approved)
- Built only after a live test: the message was delivered to 9092766740 and the owner saw it play by itself.
- Send parameter is `{"type":"gif","gif":{"id"}}` (not in Meta's pages). Template created and sent on Graph v24.0, so GIF create/edit uses the Marketing Messages version, not the app default.
- Only clients with the Marketing Messages switch on can create one; MP4 only, no `.gif` conversion.
- Limit is 3,500,000 bytes, the smaller reading of Meta's "3.5MB": a larger file silently shows as a video.

## 2026-12-29 - Instagram engagement (owner: "write the plan and start building it")
- Clean-up only hides, never deletes by itself; deleting is a person's click. Off until the client turns it on.
- A comment with a phone number is a lead: answer first, then hide. Offered, but not ticked at first.
- Live videos have their own limit of 300 people per live (built 2026-12-30), not counted in the hourly and daily limits.
- A live comment waits at most 10 minutes. Nobody is alerted about missed ones: they are counted on the automation's page.
- Live work is a list in memory after the webhook has answered; a restart is covered by the waiting line, so no queue library.
- Links and ads (built 2026-12-30): a link visit opens the 24-hour window (Meta), an ad tap without a message is treated as not opening it (Meta does not say). Link names are checked at Go live only, no unique index.
- Meta spells the webhook field `messaging_referral` on some pages and `messaging_referrals` on others: Wasi tries both and falls back to the old fields.
- "Try it" and live use the same function, so the preview cannot promise something else.
- "What happened" (built 2026-12-30) is worked out from the stored sends and runs, not kept as a second history. Only a reason that leaves no trace is noted on the event. Older events show no line rather than a guess.
- Results count people, not messages, over 30 days.
- Likes need `instagram_manage_engagement`, App Review and a live test with our token. Follow-to-get-it breaks Meta's rules.

## 2026-12-26 - Google Sheets
- Only Google's `drive.file` permission, and Wasi makes the sheet itself. The wider `spreadsheets` permission needs a longer Google review, and a shared "robot" email would let one client write into another's sheet.
- Google's return page only passes the code on; the logged-in page finishes, and the state must belong to that account.
- Sending a WhatsApp message when a row is added is deliberately not built: Google does not say which row changed.

## 2026-12-25 - Website redesign: homepage look approved, inner pages follow it
- Owner approved the homepage look and asked for signup, developer, blog and legal pages to match.
- `signup.js` stays untouched by design work: payment and WhatsApp connection depend on it.

## 2026-12-25 - Payment links pay Wasi, not the shop (found, not fixed)
- `POST /api/payment-links` creates every client's link with Wasi's `RAZORPAY_KEY_ID`. No split or payout exists. Planned fix: each shop connects its own Razorpay keys (no Meta approval needed). Separate session.
- Until then the website must not say shops can take payments.

## 2026-12-25 - Website redesign: write for shop owners
- Owner asked for better content that connects, inspired by 10-12 providers. Decision: speak to shops, clinics, coaching centres and salons; developers come last. Borrow ideas, never wording, numbers or customer names.
- "3,000 conversations" stays on the cards until the owner answers D2.

## 2026-12-25 - Website redesign: real 3D for the opening
- Owner: first version "very basic, only 30%". Decision: one hand-written WebGL scene (`marketing/bubbles.js`), used at the start and the end only. Replaces "CSS only, no WebGL" below. Still no libraries.
- The 3D must mean something: the bubbles are customers' messages and they form the Wasi mark.

## 2026-12-25 - Website redesign: approach approved by the owner
- Same stack (static HTML, CSS, small vanilla JS); 3D is CSS only, no WebGL or animation library. Limited 3D by the owner's request.
- Third-party research code stays outside this repo (`Desktop/wasi-website-research/`), owner's instruction.
- The finished picture is in the HTML; `home.js` only adds motion. Demo data is invented and labelled.
- Open: D1 trial, D2 "3,000 outgoing messages", D3 GST in Rs 2,999, D4 provider switching.

## 2026-12-25 - Small gaps (Excel, follow-up, quality)
- Follow-up goes through a contact list and the normal New Campaign wizard on purpose: one send path, so consent, limits and review always apply.
- Quality ratings seen in Wasi before this change can be months old. Do not use them for any past conclusion.
- `phone_number_quality_update` is only a "check now" signal until a live payload confirms its shape.

## 2026-12-25 - Instagram automations: one stored truth
- The live rows (`flow_nodes`, `flow_edges`, `ig_rules`) are what runs; the draft is one JSON document beside them. No second engine.
- "New" means `automation_flows.published_at` is set. New behaviour hangs on that, so older flows never change by themselves.
- Pausing never touches a start's own on/off (`ig_rules.enabled`); `igAutomation.enabledRules` leaves out a paused automation's starts.
- A published step is never deleted, only marked `removed_at`; a step id never changes its type.

## 2026-12-25 - Flow files share the Instagram file store
- `ig_files` + the private bucket now also hold Send Media files (no second table). PDF limit is our storage's 25 MB, not WhatsApp's 100 MB.

## 2026-12-25 - Instagram flow builder approved; step 1 is safety
- Order: safety (this one), engine, list + quick setup + test + go live, builder, history, then the old Rules tab retires once every rule feature exists in the new screens.
- Owner's settings: new accounts get 100 automatic replies an hour and 600 a day (existing accounts keep theirs); a silent person leaves after 7 days without any message or flag; an answer not understood is asked once more, then goes to the team (new automations only); Agents may look, not change.
- The first message to a commenter is text only until buttons on it are tested live: Meta does not document them, and a refused message may use up the only reply.
- STOP counts in DMs only, not in comments. It is remembered per Instagram conversation, separate from the WhatsApp opt-out.

## 2026-12-25 - Inbox cards
- Photos load by themselves (owner wanted a good design); videos, voice and files still wait for a click. No real map tiles: privacy.
- Owner confirmed live: photo, voice, PDF, location, contact and replies all work (MANUAL_TESTS #79, #80 steps for normal numbers, #91).

## 2026-12-25 - Shared locations and contacts are stored, for the inbox only
- Replaces the 2026-11-25 decision "location not stored". `messages.shared`; `body` is unchanged so rules, flows and AI see what they saw before.
- Not sent to webhooks or the Hub API. Maps link only, no embedded map.

## 2026-12-25 - Instagram rules to past comments (owner approved D1-D3)
- A run uses at most half of the hourly/daily automatic-reply limits; the rest stays for new comments and flow answers.
- "Both" rules also post the public reply under old comments. A comment another active rule would answer is left to that rule.
- An interrupted send is never retried (somebody may already have it). Imported comments never trigger automation and only comments matching the rule are stored.
- Live read-only check 2026-12-24 (Sirah Digital): `/{media}/comments` returns `from.id`, the same id as the webhook for the 2 people that could be compared.
- Not visible to Wasi: DMs typed in the Instagram app. Meta policy: `*` rules get a caution (no keyword = weak opt-in).

## 2026-12-23 - Automation fix plan approved (owner: "go with your recommendations")
- Plan: `features/automation-fix-plan.md` (releases A safety, B reliability, C rules, D builder; 1,000 test cases).
- D1 a person replying, assigning or resolving STOPS the flow for that customer (not pause).
- D2 a run waiting with no reply ends after 7 days.
- D3 only "menu"/"restart" always leave a waiting flow; other keywords do not replace it.
- D4 the stricter go-live checks also block in the Hub API (tell Sirah Digital before that deploy).
- D5 a flow button titled "Stop" counts as an opt-out (opt-out wins over the button).
- A1: an opt-out from ANY path (STOP, Contacts screen, CSV, Hub API) ends running flows in the consent
  transaction (`contactFlowStateRepo.endActive`, event `run_ended`, migration 155). A STOP message never
  reaches flows, rules or the AI (`flowOutcome` how `opted_out`). Not built: Meta `user_preferences`
  (TC-0137/0732), payload never captured.
- A2: one rule for "account may send": `serviceAccess.accountBlockReason` (clients.status in pending_setup/suspended).
  `sendChatMessage` throws `account_blocked` for every caller; the runners' claim queries skip blocked clients so
  their rows stay due (held, not stalled) and resume on payment. API-only plans end waiting runs instead of
  holding them (automation never runs there) - `partnerPlan.automationBlockReason`, checked in the webhook.
- A3 (D1): a person acting ends the run, never pauses it: `contactFlowStateRepo.endForChat(chatId, reason)` from
  `chatsRepo.personActed` (assign/resolve), `markAgentReplyNonFatal` (inbox reply), `insertEcho`; Instagram from the human
  send and from echoes. An Instagram echo is "a person" only if no `ig_sends.provider_id` matches it after 5 s
  (our own sends echo too). `*` skips when `humanActivity.isHumanActive`. Hand off = end of run.
- A4: one renderer, `utils/renderVariables.js`; `flowEngine.withVariables` loads field values once per step.
  An unknown {{name}} renders '' at run time and is a go-live issue (`unknown_variable`); "{{ }}" stays as typed.
  {{customer_name}} with no fallback keeps the old behaviour (the phone when Meta gave no name). Template URL
  button params are mapped as `button_<position>`; `unmappedParams` refuses a send with any parameter missing
  (flows only; broadcasts unchanged). The visual editor has no mapping UI yet: its templates with variables are
  blocked until the step is added again from the List view (no step editing there either).
- A5: `sendChatMessage` refuses `contact_blocked` when `contacts.whatsapp_blocked_at` is set (one rule for every
  sender; broadcasts skip, sequences stop, Hub API 409). Blocking from the inbox ends the run (`endForChat`,
  reason `contact_blocked`). Only Wasi's own block sets that column; a block made in the phone app is not seen.
- B3: every stall goes through `flowEngine.recordStall` (event + `ai_handover_reason` "Flow stopped: <reason>",
  WhatsApp chat or Instagram conversation); flowRunner's crash catch still stalls without a flag. `rule_skipped`
  (migration 167) when a matched rule's flow did not run. Rebuilding the event-type check must keep every value.
- B4: `config.window_template` {templateName, paramMappings} on WhatsApp free-form steps; on `session_window_closed`
  runSteps sends it via executeSendTemplate and completes the run (event detail `windowFallback`). Go-live check
  follows a delay/timeout over 1380 min through non-sending steps; single waits only, not the sum of shorter ones.
  The visual editor has no field for it yet. lastInboundAt = greatest(inbound messages, chats.last_inbound_at).
- B6: flow sends pass `retryTransient: false` (formSender takes it too); a transient error (`isTransientMetaError`)
  rests the run held at that step (context {at started:false, held, tries}, same path as Instagram limits) for
  1/2/4 min, then recordStall. Each failed try leaves its own failed message row. The AI step still uses the queue.
- B5 dropped: one `wabas` row per account (upsertForClient updates in place); no `chats.waba_id`.
- B7: `numberProblem(err)` (waba_not_connected or Meta 190/368/131031/131042/131048/131057/133010) holds the run
  at the step (context {at, held, heldSince, holds}), retries 15/60/180/360 min (last repeats), flags the chat once
  (`flagChat`), stalls after 7 days. Checked before the transient retry. Each Meta-refused try leaves a failed
  message row (about 30 over 7 days). No immediate resume on reconnect: the next retry picks it up (max 6 h).
- B8: contactMerge ends the dropped live run (`endActive` 'merged') before moving runs; clashing enrolments are
  stopped. metaWebhook `contactEntry(value, from, userId)` per message and call; own `display_phone_number` skipped.
  decideStatusTransition rejects unknown statuses (messages.status CHECK has 5 values). http_request steps rest
  (due now, journal at) unless `chat.inRunner` (set by flowRunner). flowRunner loops claims up to DRAIN_MS 4 s,
  `ticking` guard, lag warning. GET /qr-codes syncs prefilled text from Meta (best effort, connection released).

## 2026-12-23 - Customers who hide their phone number
- WhatsApp's user ID is stored in `contacts.phone`/`chats.phone` while the number is hidden, instead of making
  `phone` nullable: it is the address every send uses, so no send path needed its own case.
- The webhook sends `contact.wa_id: null` in that case, never the ID in `wa_id`: a client CRM would store it as a number.
- A message with neither number nor ID is skipped and logged. Failing it made Meta resend the whole batch.

## 2026-12-21 - Zeedra uses Wasi as its WhatsApp gateway (built: a14647f, partner plan, partner connect)
- Zeedra (`Desktop/zeedra_crm`, Next.js) is a Sirah partner product. Its session
  proposed a separate WhatsApp gateway service; challenged: Wasi already is one
  (Embedded Signup, tokens, forwarding, templates, Lead Ads, Hub API).
- Owner: each Zeedra tenant pays ₹2,500/month, collected by Wasi, no Wasi
  conversation limit (Meta bills its own charges to the tenant's WABA).
- Owner: tenants create templates, send and pull Facebook leads from Zeedra.
  The plan is API-only so it does not undercut Growth (approved with "start building
  everything", 2026-12-21).
- Templates are managed from Zeedra (option 1): the Hub API got PUT/DELETE
  `/api/v1/templates/{id}` rather than leaving Wasi's Templates page open.
- Owner chose "Connect with Wasi" over manual key pasting. Design hands Zeedra a
  normal Hub API key via a single-use code, not OAuth access/refresh tokens.
- Built (2026-12-21): the connect page is the signup wizard in partner mode
  (`signup.html?partner=`), not a second wizard, so signup, payment and
  WhatsApp connect stay one code path. Facebook Pages are connected later from
  the API-only page (its Lead Ads callback returns to the CRM).
- The partner plan checkout needs `partner` + a registered `partnerRedirectUri`.
  Anyone can still open a Zeedra connect link and buy the plan; they get an
  API-only account that can create its own API keys (Settings > Developer is
  open). Owner decided (2026-12-21): API-only accounts cannot make their own
  API keys (`/api/api-keys` answers 403 `plan_api_only`); their only key is the
  one the partner receives through Connect. Admin can still issue one.
- Docs: PLAN.md 2026-12-21, `features/partner-plan.md`, `features/partner-connect.md`,
  `features/hub-api-template-edit-delete.md`.

## 2026-12-14 - ManyChat parity ("from tag to AI flow")
- Owner approved the 7-phase plan (PLAN.md) and asked to build phase by phase.
- MC-1: the flow "Assign tag" step overwrote `contacts.tag_id` and never wrote
  `contact_tags`. Now `assign_tag` is an alias of `add_tag` (attach the chip;
  primary tag only if none), so stored flows keep working. No migration:
  `flow_nodes.config` is free jsonb.
- Set-field values support `{{customer_name}}` only (the engine's one placeholder),
  not the `{{name}}`/`{{phone}}` the first draft of the doc named.
- DB-backed tests run against the local embedded Postgres
  (`server/scripts/dev-postgres.js`, migrated with node-pg-migrate), never prod.
- MC-2: time checks use per-check days/hours in Asia/Kolkata, not the AI agent's
  staff_hours (only the AI agent has those). Runs are capped at 50 steps that never
  wait (`MAX_STEPS_PER_RUN`), so a looping condition stalls with a reason instead of
  spinning. Migration 133 must be applied on production before deploying MC-2.
- MC-3 split: MC-3a (media, list, randomizer, go to flow, notify team, handoff flag)
  now; http_request alone as MC-3b (security-sensitive). Migration 134 already holds
  MC-3b's types. List rows reuse button_id branches; media is an https link; notify =
  chat note + email (no notification store); handoff sets `chats.ai_handover_reason`,
  the same "needs a person" flag as the AI handover. Apply 133 then 134 before deploying.
- MC-3b webhook step: own SSRF guard in `utils/flowHttp.js` (checks the address at

## 2026-12-24 - Ticket notifications (owner)
- New tickets go to support@sirahdigital.in (email) and to the WhatsApp number on the Sirah Digital account (riyaz.livechat@gmail.com), sent from the support account's number.
- No email has ever been set up on the live server (`RESEND_API_KEY` missing), so password reset and invite emails do not go out either.

## 2026-12-23 - Instagram off by default without an Instagram plan (owner)
- Replaces the default in the entry below: off unless the account pays for a plan with Instagram or an admin switches it on. Migration 156 switched existing accounts off, but kept Auratel-Sirah Digital, Sirah Digital and TNPSC mentors NEW on, because they already have Instagram connected. Whether those pay is the owner's call.

## 2026-12-23 - Instagram on for every account, admin switch (owner)
- `clients.instagram_enabled` (default true, migration 154) decides Instagram access, not the plan. It replaces the `SOCIAL_CLIENTS` env list, which is ignored. An unpaid or suspended account still has none.
- Switched per account on admin Client Detail (full and support admins). Off keeps the connected account and rules; events while off are not stored. Paying for a plan with Instagram switches it on.
- Growth accounts getting Instagram free: closed by the entry above.

## 2026-12-23 - Instagram plans (owner)
- Instagram ₹800 + GST = ₹944; Growth + Instagram ₹3,799 + GST on the ₹800 only = ₹3,943. Growth and Zeedra stay without a GST line.
- One combined plan, not a second subscription: Wasi keeps one current plan per client.
- `partnerPlan.instagramAllowed` decides Instagram access (since the entry above: the admin switch, not the plan). AI replies on Instagram are not in either plan.
- The current plan is the newest paid or trial subscription; an unpaid checkout never counts.
- Open: days left on ₹944 count as full days after an upgrade; no GST invoice document or GSTIN.

## 2026-12-23 - Partner apps may record marketing consent (owner)
- Only the key from Connect with Wasi, never an ordinary API key: the confirmation binds the business.
- The partner must send the wording version it showed; `confirmed_by` is stored as reported, unverified.
- Open: the partner's written promise that only an owner/admin confirms; legal review of the wording (still draft).
- Open: `marketing/privacy.html` does not cover partner apps, and its AI and hosting statements are out of date. Draft: `build-docs/legal/privacy-policy-changes-draft.md`, not published. No AI on client accounts before it is.

## 2026-12-21 - Meta `page` webhook now points at Wasi (owner asked)
- Social app 1671800907458020: `page` (leadgen, messages, feed) moved from
  `https://sirah-crm-tfvi.vercel.app/api/meta/leadgen` to `https://wasi.sirahagents.com/webhooks/meta-social`.
  Wasi passes every Page event on unchanged to `SOCIAL_RELAY_PAGE_URL` (= that Sirah address).
- Risk accepted: the pass-on is tried once, not retried; if Sirah CRM is down that event is lost for Sirah.
- Seen while checking: Sirah's address answered 200 to an unsigned empty POST (does it check signatures?).
- Undo: `POST /{app-id}/subscriptions` object=page with the Sirah callback_url and the same fields.
- `user` webhook still at Sirah CRM.

## 2026-12-21 - Coupon SIRAH1YEAR (owner)
- Rs 1 for the first month of the **Zeedra plan only** (not a year, despite the name: owner
  chose first month). Once per account, expires end of 31 Dec 2026 IST.
- Zeedra signup now shows the coupon box (was hidden). Partner pay link has no coupon.
- Feature doc: `features/coupon-sirah1year.md`.

  connect time via a guarded DNS lookup, so a hostname that resolves public then
  private is still refused); header values encrypted with `encryption.encrypt` and
  masked in every API answer. No redirects followed. No new migration.
- MC-4 triggers: ad / new chat once per chat (`automation_rule_runs`), QR every time
  (exact prefilled text is the only signal on wa.me links). Order: ad, QR, new chat,
  then keywords, then `*`; source triggers never interrupt an active flow. Migration
  135 must be applied on production before deploying MC-4 (after 133, 134).
- MC-5 sequences: approved templates only; joining is from a flow step ("Add to
  Sequence"), the Contacts bulk bar or the API (a rule joins via a flow, no new rule
  action). Each step is sent at most once (`sequence_sends` claimed first); more than
  24h overdue = skipped, never burst; send window in India time; an opt-out stops
  enrolments in the same transaction. Migration 136 (apply 133-136 before deploying).
  Contact-panel view of a contact's sequences deferred (API ready).
- MC-6 identity (owner, 2026-12-14): an Instagram chat is linked to a WhatsApp contact
  only through an "Ask for WhatsApp number" step; a new number creates the contact, an
  existing number is offered for manual linking in the inbox (anyone can type someone
  else's number). Rejected: phoneless contacts (whole-app change), messaging-only.
- MC-6a (2026-12-14): Instagram DM / story-reply rules may use "*" (was refused in IG2
  "the AI answers the rest"): it is the approved "DM default reply", runs once per
  conversation per 24h, only after keyword rules and never while a flow is active.
  A flow channel is fixed at creation; rules and Go to Flow never cross channels.
- MC-6b (2026-12-14): a WhatsApp number typed in an Instagram flow creates and links a
  contact only when the number is new; a number that is already a contact, or a chat
  already linked, is never relinked by the bot (a person links from the inbox). Typed
  numbers get no consent event (opt-in stays unknown). Instagram flows refuse a Delay
  over 23h (blocking, not a warning: validation has no warning level).
- MC-7 (2026-12-14): the owner answered "yes apply and continue" to "reverse the
  2026-12-07 'no AI step in live flows' decision for MC-7, or stop at MC-6?". Read as yes:
  the 2026-12-07 decision is reversed for MC-7 only. Every MC-7 model call sits behind
  the AI assistant's legal gate (AI_LIVE_ALLOWLIST for the contact's number, recorded
  consent, an API key, client in good standing, monthly cap), so it stays inert for real
  clients until the legal gate (SPEC decision 24) clears. No separate path.
- MC-7a AI step: the model call runs in flowRunner (the step rests with due_at = now),
  never in the webhook. It needs consent but not the assistant's on/off switch (that
  switch is for automatic replies; adding a step is its own choice). Calls count toward
  the assistant's monthly cap and are logged in ai_replies (flow_node_id set), so the
  AI Assistant activity cost includes them. WhatsApp flows only for now.
- MC-7b intent triggers: the model call runs in the background after the webhook (the
  webhook answers Meta only after processing, so a call there would hold Meta's
  request). Accepted cost: a server restart during the 1-15 s check drops that message's
  automatic reply (the message is saved). Intent sits between keyword rules and "*";
  never inside a flow; text messages only. In-memory 24 h cache, no table. A closed gate
  writes no log row (would be one per message). Uses the builder model like the AI step;
  a cheaper model (Haiku 5.5) is a later evaluation, not done.

## 2026-12-12 - Instagram DMs: files and rich messages (IG4)
- Owner asked for "all the possible things" in Instagram DMs. Plan approved: order
  A (send files) -> C (files in automation) -> B (incoming media) -> D (buttons,
  carousels, reactions) -> E (ice breakers, menu, typing, 7-day human agent).
- File storage: owner asked for "a reliable one". Chosen: Supabase Storage (same
  project as the database), private bucket. Why: survives a rebuilt/lost VPS (no VPS
  backups exist) and does not grow the database (also unbacked). Rejected: VPS disk,
  Postgres bytea.
- Files are kept (no automatic deletion) so old threads still open; revisit if storage
  cost grows.
- Phase C caveat: a private reply to a comment may be text-only (not stated by Meta);
  live-test before relying on a file inside it.
- Instagram: never make a follow, like or share a condition for a file or offer; Meta's spam
  policy forbids it. Invite after sending instead (owner, 2026-12-25). The number question asks
  at most twice, then the file goes.
- Instagram opens a raw PDF through a Facebook warning page and only downloads it, so PDFs from
  comment rules open on Wasi's own page `/f/...` (2026-12-24). Buttons in a private reply do work.
- Comment rules carry a file by offering it (button or typed word) and sending it on the
  person's DM (2026-12-24). A button in a private reply is undocumented, so Wasi falls back
  to text only when Meta refuses it.
- Buttons/carousels are not shown on Instagram desktop: always include plain text.
- Phase D: Wasi's heart reaction is "love" only (Instagram's send API). A button/ice
  breaker tap is stored as a DM with the button label as text, so rules and AI need no
  separate payload handling. A rule with quick-reply buttons sends its text last
  (buttons vanish once another message arrives). Cards require reply text.
- Phase E: starters/menu are stored in Wasi only after Meta accepts them. The 7-day
  human agent tag is not built (needs Meta App Review + unconfirmed request shape).
- 2026-12-12, owner said yes: Meta's `instagram` webhook (Sirah CRM Leads app) moved from
  Sirah CRM to `https://wasi.sirahagents.com/webhooks/meta-social`. Sirah CRM keeps getting
  every Instagram event through Wasi's pass-on (`SOCIAL_RELAY_INSTAGRAM_URL` =
  `https://sirah-crm-tfvi.vercel.app/api/meta/instagram-webhook`). `page` (Lead Ads) and
  `user` webhooks NOT moved. Meta accepted `message_reactions` (field name confirmed).
  To undo: point the `instagram` object back at Sirah CRM's URL.
- 2026-12-12, owner asked me to fix it: @mentorstnpsc moved in the DB from the demo client
  (00000000-...-0001, "Sirah Digital") to "TNPSC mentors NEW" (2efbb748), the login TNPSC
  actually uses (153 chats, messages daily; old "TNPSC mentors" b1adaffc idle since 4 Nov).
  No Instagram history existed yet. Audit row `ig_account_moved`. The demo client's "Test"
  rule (every comment, public reply) no longer applies to @mentorstnpsc.

## 2026-12-11 - Lead Ads + Instagram move from Sirah CRM to Wasi (approved, building)
- Owner: Meta approved the Instagram review on the "Sirah CRM Leads" app
  (1671800907458020). That app powers Lead Ads + Instagram in Wasi only; the
  WhatsApp app is unchanged. Full move: Sirah's versions are switched off after cutover.
- Scope (narrowed by owner): ad lead pull, Instagram AI DM replies, comment
  automation, auto DM. No approval workflow. Branch `feature/meta-social`,
  merge only after owner confirms. Defaults taken: IG AI follows the AI legal
  gate; Leads tab inside the Ads page. Plan: PLAN.md 2026-12-11 section. Replaces the 2026-11-23 "on hold".
- Own webhook URL + secret (`/webhooks/meta-social`, `SOCIAL_*`) so
  WhatsApp signature checks and tests are not touched.
- Unified Login only for Instagram; branch `feature/instagram-phase-1` not landed.
- Lead forms do not set WhatsApp opt-in.
- Meta approved submission of 2026-12-11 in full: pages_manage_ads,
  instagram_basic, instagram_manage_comments, instagram_manage_messages; the
  rest renewed. RD Interlock Bricks and the MLA already have Wasi accounts.
- IG AI legal gate fails closed (changed from "shadow for the rest"): only
  clients in `AI_IG_LIVE_CLIENTS` reach a model; shadow would still send
  real customer text to a model. Inside it, `ai_agents.mode` picks live/shadow.
- IG AI has no job table: runs after the webhook answers; a restart loses
  that one reply (DM stays in the inbox). Revisit if volume grows.
- Owner (2026-12-11): ship to master but live only for TNPSC Mentors for
  testing (`SOCIAL_CLIENTS`); RD Interlock Bricks and Fortune Innovates stay on
  Sirah CRM for now (moving them later is fine). Meta's webhook can then point
  at Wasi, which passes every event on to Sirah (`SOCIAL_RELAY_*_URL`).
- The 2026-10-12 "commits stay local" rule is superseded: owner asked to push
  to master (2026-12-11); deploys are push, `git pull` on the VPS, deploy.sh.
- Owner chose (2026-12-11) to build in the main clone `clone_crm_sirah`, not a
  worktree. Master WIP there (customer location etc.) is in `git stash@{0}`.

## 2026-12-11 - SEO/AEO for the public site
- Site was not indexable in practice (no robots/sitemap, never submitted).
  Built: `features/seo-aeo.md`. Search Console verification needs the
  owner's Google account. IndexNow key is public by design.
- Bare "wasi" is dominated by WebAssembly (WASI); target "Wasi WhatsApp CRM".
- Copy issues seen, not changed (owner to decide): landing says "Start Free
  Trial" / "No credit card to start" though unpaid signups are blocked
  (unpaid-signup-block); FAQ says Meta bills "per conversation" (Meta moved
  to per-message pricing 2025-07-01).

## 2026-12-08 - `calls` webhook field subscribed
- Owner asked Claude to do it. Added through `POST /{app-id}/subscriptions`
  with only `fields=calls` (additive: the 6 existing fields kept their
  versions, `messages` stays v25.0). Meta set `calls` to v25.0. Once per
  app, not per client; each client still switches calling on in Settings.

## 2026-12-08 - WhatsApp calling, phase 2 approved
- Owner: build phase 2 (the business calls the customer). Doc:
  `features/whatsapp-calling-phase2.md`. Built before phase 1 was confirmed
  live, by the owner's choice; a phase 1 refusal on these numbers blocks it.
- Who may place calls (they cost money): Owner/Admin/Manager; a per-account
  switch (default off) lets Agents call too. Callback-permission switch
  default off. Both owner-accepted recommendations.
- Permission is not stored: Meta is the source of truth (customer can revoke,
  expiry has no webhook). A permission reply never starts flows, rules or the
  AI and is not forwarded.

## 2026-12-08 - WhatsApp calling, phase 1 approved
- Owner: build phase 1 (customer calls ring in the browser inbox, answer /
  decline / hang up), then test every case. Doc: `features/whatsapp-calling.md`.
- Inbound only (free). Business-initiated calls + permission flow = phase 2,
  separate approval. Web only; Android app needs mic permission + Play release.
- No push channel exists: a 2 s ringing poll on every page (tab visible).
- Unconfirmed, not guessed: whether Coexistence numbers can enable calling
  (Meta requires "not the WhatsApp Business app"); Wasi shows Meta's answer.
  Needs a number with a messaging limit of 2,000+. Owner must subscribe the
  `calls` webhook field in the App Dashboard.
- Calling Graph version pinned separately (`META_CALLING_GRAPH_API_VERSION`,
  default v24.0); global version untouched.

## 2026-11-30 - Admin template Approve/Reject removed
- Owner misclicked Approve on Sirah Digital's `auratel_reminder_24h` (pending
  on Meta). Undone on production with owner approval: status pending,
  `approved_at` null, audit `template_approval_reverted`. The admin panel's
  "set to Pending" would not have been enough: `approved_at` stays set and
  pending + `approved_at` counts as sendable (edit under re-review).
- Decision (owner): remove the buttons and the route. Template status comes
  from Meta only. Doc: `build-docs/features/remove-admin-template-approve.md`.

## 2026-11-30 - Automation on/off through the Hub API
- Sirah Digital asked for the NUSI rules to be switched from its own CRM
  ("Riyazlivechat"; no key has that name, any active key works - suggested a
  new key named Riyazlivechat). Owner chose option 2 (API) over a Manager login.
- Any active key of a client can switch any of its rules and flows: Wasi has no
  per-key scopes. Owner approved knowing this.
- Owner, same day: Sirah Digital only. Gated by env `AUTOMATION_API_CLIENT_IDS`
  (comma-separated client ids, unset = nobody; 403 `feature_not_enabled`)
  rather than a per-client admin switch, which needs a migration and UI.
  Revisit if a second account asks.
- No clickable GET toggle link: the key would sit in the URL and link
  previewers (WhatsApp, Slack, email) fetch GET links and would flip it. Signed
  per-rule links are a possible later item, not built.
- Flagged, not changed: "NUSI - New contact auto-reply" is a `*` catch-all on
  Sirah Digital's shared number, so turning it on answers every customer of the
  account, not only NUSI's. "NUSI ad reply" flow is archived, so "NUSI - Ad
  enquiry" does nothing until it is activated.


## 2026-11-26 - MM API activity sharing is the client's choice
- Owner: add the switch inside Wasi. Built in client Settings > WhatsApp,
  Owner/Admin only, default Off (privacy policy does not cover the sharing
  yet), history in audit_log. Wasi now always sends message_activity_sharing
  true/false, replacing the earlier "omit it, business setting applies".
- Competitors (AiSensy, Wati, Interakt, Gupshup): nothing public on how they
  set it; Meta's default after onboarding is to share.

## 2026-11-26 - Marketing Messages API (MM API, formerly MM Lite)
- Owner approved; Wasi accepted the MM API terms in the App Dashboard
  (Claude clicked Continue on the owner's instruction). That dialog also
  agrees to share event activity data with Meta (opt-out in Business
  settings).
- Rollout: per-client admin switch, off by default; pilot = demo client,
  switched on after deploy. `message_activity_sharing` not sent: each
  business's own WhatsApp Manager setting applies.
- Meta's claim is up to 9% more delivered in India for engaged messages; it
  does not remove 131049 or the messaging tier. Measured per route in admin.
- MM calls pin META_MM_GRAPH_API_VERSION (v24.0); global version untouched.

## 2026-11-26 - Ad Leads back to Coming soon; admin failed sends
- Owner: show Ad Leads as Coming soon. Leads counting works without Meta
  approval; only spend/clicks/CPL wait on ads_read review. Kept the code, hidden
  behind `CTWA_COMING_SOON` (app.js) so it comes back with one line.
- Leaders Connect failures (investigated read-only): 12 Nov campaign, all 31 =
  Meta 131042 payment method; 25 Nov n8n send of
  mirai_2026_early_bird_reminder = 584 x 132000 (n8n sent params the template
  doesn't have, retried ~4x per contact), 131 x 130429, 66 x 131049. Number is
  TIER_250. Admin now shows this grouped (Client Detail > Activity).

## 2026-11-25 - send retry queue
- Owner: no message may be lost to network/our side; queue and retry.
- Decisions (owner): retry all network errors, accepting a rare duplicate when
  Meta got the message but the answer was lost (same rule broadcasts already
  used); Hub API answers 202 queued.
- Production before this: 5 sends lost in 4 days to "fetch failed" (Fortune
  CRM x4, TNPSC OTP x1), cause not recorded. Cause is recorded now.
- A concurrent session was editing Hub API files (client_id optional,
  apiV1Account/Conversations, admin API guide) at the same time; only this
  feature's hunks were committed.

## 2026-11-25 - Hub API phone validation
- Owner approved. 10-15 digits after cleanup; no automatic country code
  (not all clients are Indian), so a 10-digit number without 91 still passes.
- Junk contacts already in production (`undefined` LEADERS CONNECT,
  `not-a-number` Sirah Digital, `x` demo, Fortune's number with U+202C) are NOT
  cleaned up yet: needs the owner's OK.

## 2026-11-25 - code edited directly on the VPS
- `git pull` on /opt/wasi failed: `razorpayWebhook.js` had an uncommitted edit
  calling an untracked `utils/sirahosPayments.js` (SirahOS invoice reporting,
  live in production). Brought into the repo as-is (no secret in it; reads
  SIRAHOS_URL/SIRAHOS_SECRET), placed after `confirmSubscriptionPayment`,
  webhook only so a payment is never reported twice.
- Rule: never edit code on the VPS. Change it in the repo, push, pull, deploy.
  `deploy.sh` does not pull; run `git pull origin master` first.
- The VPS also has ~20 untracked diagnostic scripts in /opt/wasi and
  `server/.env.production.bak-2026-11-23` (secrets; keep out of git).

## 2026-11-25 - marketing consent: account attestation + Hub API opt-in
- Owner chose options B + C ("use b and c"). Reverses the 2026-09-22 rule that
  only opted_in contacts may get Marketing: production had ~4,350 real contacts
  'unknown' and ~9 opted in, so Marketing (incl. n8n sends) was blocked for
  almost every client.
- Now: opted_out always blocked (new code contact_opted_out); opted_in sent;
  unknown sent only after an Owner/Admin attests in Settings > Marketing consent.
  Matches Meta (duty on the business, enforced via quality) and other providers.
- Attestation is append-only (migration 111), verbatim statement + version.
  Owner/Admin only (same as AI consent): it binds the business legally.
- Hub API: POST /api/v1/contacts/consent and optIn on /api/v1/messages, source
  hub_api, actor_type api_key. Opt-out stays sticky (only START lifts it).
- Risk accepted: a client that attests without real consent lowers its own
  number's quality. Statement wording is draft, pending legal review.
- Not done: Meta user_preferences ("Stop promotions") opt-out is still unhandled;
  n8n-nodes-wasi (untracked folder) has no optIn field yet.

## 2026-11-23 - pricing correction, migration numbers
- Meta charges service (non-template) messages from 2026-10-01, at utility
  rates, with 1,000 free per business number per month (from secondary
  sources, not confirmed by Meta: the owner is asking Meta, SPEC decision 27). In-window Forms are
  not unconditionally free any more. This also affects the AI-agent spec's
  per-reply Meta fee assumption (SPEC decision 27): its owner should
  re-check it.
- 2026-11-24 merge into master: production had applied up to
  104_clients_google_sub, so Forms phase 3 / ad accounts / Send form were
  renumbered to 105 / 106 / 107 (node-pg-migrate refuses out-of-order).
- Green tick: OBA has no fee documented by Meta. Meta Verified is paid and
  bought only in the WhatsApp Business app; Wasi can only show the steps.

## 2026-11-24 - template category changed by Meta
- Owner: "templates submitted as utility and changed into marketing, the
  system is not even flagging them - fix that".
- Flag only; never resubmit or change the template automatically.
- Not forwarded to Hub/webhook consumers yet (needs a forward_events CHECK
  migration); Hub API exposes it via the template fields and `warnings`.
- template_category_update must be subscribed in the App Dashboard (owner).

## 2026-11-24 - client event-template follow-ups (owner: "fix them all")
- Three fixes in one commit (they share app.js/index.css/docs/one test file):
  Hub API media templates, limit visibility, preview crop.
- Hub API media: both multipart and `headerMediaUrl`; carousel via API
  still out of scope.
- Limit "used" estimate changed to Meta's rule (exclude open-window replies
  and failed sends); still Wasi-only sends.
- API key audit: the key in local server/.env matches no api_keys row at all
  (not a revoked key). That client's working key is a separate, active one.

## 2026-11-23 - WooCommerce first
- Owner: "Add woocommerce for now - build". The Ecommerce page is
  WooCommerce order messages. Shopify, abandoned carts and catalog product
  messages are shown as Coming soon on that page.
- Decisions: order messages use approved Utility templates only; one store
  per client; contacts who sent STOP are skipped; store URLs must be public
  https.

## 2026-11-23 - Flows testing, Instagram on hold
- Owner: test WhatsApp Flows on the demo account, demo names, and send test
  messages only to 9092766740. No other recipient.
- Owner: Instagram stays "Coming soon". Instagram App Review is submitted;
  build only after approval. Do not rebase the instagram branch until then.

## 2026-11-23 - placeholder pages approved
Owner approved building the 5 hidden placeholder pages in this order:
CTWA Ads, Integrations, Ecommerce, WhatsApp Flows, Instagram (PLAN.md).
- Ecommerce = catalog/product messages only; abandoned-cart recovery
  (needs a Shopify app) stays "Coming soon".
- WhatsApp Flows = fixed authored set (lead, booking, survey) with
  editable labels, not a visual designer. SUPERSEDED 2026-11-24 (owner:
  "the form UI is a bit complicated, dont we create a custom form?"): forms
  are built question by question; templates only prefill. Still a single
  screen and no free-form designer (custom-forms.md).
- Every page shows in the nav with a "Coming soon" badge until it ships;
  no fake data on any of them.
- CTWA shows leads per ad only: no clicks/spend/CPL (no Marketing API).
- Repo is public (GitHub API answers unauthenticated), so per the
  2026-10-12 owner rule commits stay local, not pushed.

## 2026-11-21 - open issues found during the settings redesign
- Admin roles (support/billing/super_admin) are stored but never checked by
  any route: every admin has full access. Surfaced in the UI, not fixed
  (permissions change, out of a layout pass). Needs an owner decision.
- errorDialogUI.test.js test 2 is stale (predates the template type
  picker, 88bc697); fails on the pre-redesign tree too.
- WhatsApp Message Link builder is not browser-tested (needs a connected
  WABA locally).

## 2026-11-21 - settings/forms/admin redesign approved
Owner approved the plan ("build end to end"). Layout + visuals only, zero
server diffs. Drawers are `.modal-overlay.as-drawer` (same markup and ids)
rather than a second dialog system, so the global focus trap/Escape code is
reused. Wallet shows top-ups only: nothing in the app records wallet
spending, so no "spent" figure is shown (would be invented). Found while
building: Add Attribute had always failed (capitalised type vs lowercase
enum) - fixed client-side.

## 2026-11-16 - client-suspension-paywall scope
Decision: the "pay to continue" hard block gates on `clients.status ===
'suspended'` only, NOT `pending_setup`. Reason: `pending_setup` is a
separate, already-known bug - 5 real, currently-working clients (Brainlit,
RD interblocks, Know Mind, both Sirah accounts) are wrongly stuck there
despite sending fine, because nothing in this app sets
`payment_confirmed`/`active` for a client not onboarded through a Razorpay
subscription. Gating the paywall on `pending_setup` too would have shown
those 5 a false payment wall. Flagged to the user before implementing;
proceeded with `suspended`-only per the recommended option, no objection
raised. If `pending_setup` is ever fixed (see
`project_pending_setup_status_bug` in the global memory file), this scope
decision should be revisited.

## 2026-11-14 - GV Mart root cause (context for the above)
GV Mart's actual send failures that day were Meta's own error 131042
("Business eligibility payment issue") - a Meta-side WABA billing flag,
unrelated to this app. Separately, GV Mart's `clients.status` was found
stuck at `pending_setup` despite a connected WABA (the bug above). The user
manually flipped it to `active` in admin; investigated whether that itself
had any code-level effect on sending (it doesn't - `clients.status` gated
nothing before this feature) and whether the timing was coincidental with
Meta's own block clearing - not conclusively resolved, not re-investigated
further since the account was confirmed working.

- 2026-11-24 template-approval-guard: only approved templates send. An edited
  approved template (status back to pending) stays sendable via `approved_at`
  (migration 110 trigger) because Meta keeps the old version live. Decided not
  to block on local status alone: one live Meta re-check before refusing.

- 2026-12-01 astryx-inspired-redesign (user asked: take inspiration from
  github.com/meta/astryx, keep Wasi identity, add dark mode, build end to end).
  Decisions: (1) no Astryx code or packages - it is React+StyleX, Wasi is
  vanilla CSS; only its principles (semantic light/dark tokens, shape by
  role, one control height, quiet depth) are used. (2) Primary fills use
  `--brand-strong` #1D7F34, not #4AC959, for 4.5:1 white text; bright green
  stays the accent. (3) Default theme is Light; Dark/System are opt-in, so
  existing users see no surprise. (4) Theme script is inline in index.html
  and admin/index.html (no new root file = no Dockerfile COPY risk); a test
  keeps the two copies identical. (5) A `[style*=...]` dark safety net in
  design-system.css covers legacy inline styles; new markup must use tokens.
  (6) Marketing site not themed (public brand pages, own palette).

- 2026-12-01 pro-redesign-program approved ("yes start building"): port
  Astryx into the existing code (owner chose this over a React rewrite),
  Wasi luxury brand, all four areas. Phase 1: brand previews live behind
  localStorage `wasi-brand`; Classic stays the default until the owner picks
  Emerald or Graphite on /design/. Still owed by the owner before phases 3/5:
  Home as the landing page (yes/no), support WhatsApp number + hours, who
  reviews help text.
- 2026-12-01 premium direction (owner: "luxurious and premium", "buttons must
  be worked on", research first): Signature (key `emerald`) made the default
  brand without a separate pick, because the owner asked for the premium
  design to be applied; Classic/Graphite stay selectable on /design/ and
  switching back is one line (default in the head scripts). Gold is never
  small text except #7A5C24.
- 2026-12-01 charts: own SVG kit (charts.js) instead of Chart.js so the
  honesty rules (no dual axis, zero baseline, gaps, table view, keyboard)
  are built in, not per-page options. Dataviz skill overrode my earlier
  serif-numbers choice: data figures stay sans. Chart palette is brand-
  independent (same in Classic/Signature/Graphite) so data colour means the
  same thing everywhere. Placement plan awaits owner approval; phase 2 waits
  on it. Not charted on purpose: conversations_billed (never written), tag
  "conversion" (a proxy), agent response time (no sender column).
- 2026-12-01 phase 2: admin message volume switched from usage_logs to
  messages rather than changing usage_logs to IST dates, because usage_logs
  also meters plan usage (monthToDateSent) - not worth touching a billing
  input for a chart. "Messages sent" in admin now means outbound attempts
  (incl. failed), from the messages table. Index 116 built plainly (24k rows);
  switch to CONCURRENTLY past a few million rows.
- 2026-12-01 phase 3 decisions: Home is the landing page (owner: yes); Agents
  see only their own work on Home (owner: yes) - enforced client-side by not
  calling analytics, server-side by the existing Admin/Manager route gate.
  Wasi colours replace the teal Signature (owner: "looks exactly like
  WhatsApp"); WhatsApp colours kept only where a preview must match the
  customer's phone. Owner greeting has no name (the account name is the
  business name); team members get their first name.
- 2026-12-01 phase 4 decisions: the tour is OFFERED (Home card + page help),
  never auto-opened - a modal on login stands between people and the work
  they came to do, and would also cover every test that logs in. Setup status
  lives at `GET /api/analytics/setup` to reuse the Admin/Manager gate (no new
  table, no new router). Managers see the consent step but only Owner/Admin
  can attest - the step links there and the page explains it. Guide choices
  are per person in localStorage (`wasi-setup-hidden:<actorId>`,
  `wasi-tour-done:<actorId>`), so a shared browser does not hide them for
  someone else.
- 2026-12-04 phase 5 decisions: support WhatsApp number = the Wasi Demo
  Client's connected number (owner, 2026-12-04), read live from its WABA via
  `clientNotifier.resolveSenderWaba` so it follows a reconnect;
  `SUPPORT_WHATSAPP_NUMBER` can override. Support hours were not given:
  shown only when `SUPPORT_HOURS` is set, never invented. The ticket page is a
  real column (migration 117), not text appended to the message, so admin can
  show and search it and the client's own words stay untouched. The panel
  reuses the existing ticket drawer instead of a second form.
- 2026-12-04 phase 6 decisions: `display:none` that JS toggles stays inline -
  it is state, and moving it to classes would touch every show/hide call for
  no visual gain. Colours allowed inline only when they are user data (tag
  colours, swatch). Shared utilities live in one block at the end of
  `design-system.css` (loaded last, so one class beats component rules); add
  there, never a new inline style. The `[style*=...]` safety net is removed and
  a test forbids it returning.
- 2026-12-04 phase 7 decisions (owner): marketing + signup move to the CRM's
  Signature brand; dark mode yes (same `wasi-theme` key, so the choice
  carries into the app); serif headlines like the CRM. marketing.css keeps
  its legacy variable names as a thin map onto shared tokens (fewer edits
  than renaming every rule); hex only in that token block. Code blocks on
  the docs page stay dark in both themes on purpose. Razorpay's checkout
  stays light (theirs). The unused `marketing/img/*.webp` were deleted
  (recoverable from git; the film brief already advised fresh screenshots).
- 2026-12-04 phase 8 (owner chose the accessibility pass): WCAG 2.2 AA via
  axe-core (root devDependency, not in the Docker image) is test-enforced
  on every page and dialog. Rules that follow: every field needs a `<label
  for>` or `aria-label`; an aria-label must contain the visible text; text
  colours pass 4.5:1 (`--text-faint` is the lightest allowed for text); an
  SVG with focusable parts is `role="group"`, not `img`; the CRM/admin skip
  link focuses in JS (never change the hash - it routes).

- 2026-12-01 messaging limit: read `whatsapp_business_manager_messaging_limit`
  (Meta's replacement; `messaging_limit_tier` is deprecated) with the old field
  as fallback, not a straight swap, because Meta documents only `TIER_250` as
  a value and the new field's live shape is unconfirmed. Partner-led business
  verification (lifts a client to 2,000/day) is only for Select and Premier
  Solution Partners; Wasi is a Tech Provider, so clients must verify their own
  business. Wasi shows the limit per number; Meta sets it per business portfolio.

- 2026-12-07 agentic onboarding + agentic flow builder approved ("approve and
  start building"); the open decisions took the recommended answers: Wasi's
  platform key (`ANTHROPIC_API_KEY`) unless the client added their own key,
  `claude-sonnet-5-5`, caps 30 flow drafts and 60 assistant turns per client
  per month, demo account first via `AI_BUILDER_CLIENT_IDS` (unset = nobody),
  privacy-policy wording drafted by Claude (not legal-reviewed - owner to
  decide on a lawyer). Rule for both: the AI proposes, a person applies;
  never sends, submits to Meta, activates, consents. Runtime "AI step" inside
  live flows is out of scope (SPEC decision 15).
- Flow builder: one row per generation in `ai_builder_calls` (both model
  calls costed); a model/network error is not recorded or counted. Draft
  saved only after every id is checked against the client's own data.
- 2026-12-07 setup assistant step 2 (server core): one card per suggested
  item; apply reuses the manual route's schema + repo inside a savepoint (no
  route refactor needed, same error text). Not streamed yet. Meter = one
  `ai_builder_calls` row per message (feature 'setup'), cap
  `AI_SETUP_AGENT_MONTHLY_CAP` default 60. Chats deleted after 90 days by
  alertRunner. Cards ordered by `clock_timestamp()` (several are inserted in
  one transaction, where `now()` ties).
- 2026-12-07 setup assistant step 3: template and flow cards only OPEN their
  screen prefilled (Meta submission and flow generation stay the person's
  click). WhatsApp business profile card is owner-only to apply, matching
  the owner-only Settings route (a team Admin/Manager could not change it
  before, so the assistant must not widen that). Business-profile and
  knowledge-save logic moved into shared functions instead of copied.

## 2026-12-08 - held-back marketing sends (Meta 131049)
- Owner accepted only the "recently engaged" audience filter
  (features/recently-engaged-segment.md). Not accepted: auto-retry of
  held-back recipients, pausing repeatedly held-back contacts, and a
  "held back by Meta, not charged" campaign note. Do not build them unless
  asked again.
- Found: `server/scripts/backfill-last-inbound-at.js` was never run with
- 2026-12-08 step 4 "change this flow with AI" approved ("continue build 4").
  The change is saved as a NEW draft "<name> (AI edit)", never an in-place
  edit: the original is often active, with contacts mid-flow (flow_runs
  point at its node ids) and rules pointing at it. The "diff before apply"
  is a server-computed list of added/removed/changed steps, not the model's
  claims. Applying = the person activating the copy and repointing the rule.
  Counts against the same 30-a-month flow meter.
  `--apply` after migration 086; 1,640 chats with inbound messages
  (Jul-Oct 2026) had `last_inbound_at` null. Applied 2026-12-08 with owner
  approval: 1,640 filled, 0 left fillable.

## 2026-12-08 - campaign variable check
- Mapping warnings are advice, never a block: Launch with a warning asks
  "Send anyway?" and sends if confirmed. An unusual mapping can be intended.
- Defaults are guessed from the variable name only (same-named contact
  field > phone/mobile/whatsapp > a person's name > empty Static Value).
  Logic lives in `templateParams.js` (`guessParamSource`,
  `paramMappingWarning`), shared by browser and server.
- Not changed: the flow editor's send-template step still defaults every
  variable the old way. Follow-up if wanted.
- The recipient colours / count / exclusion idea was built the same day
  (features/campaign-recipient-review.md).

## 2026-12-08 - display name change
- Owner approved: Owner/Admin change the name; Manager can view; Agents
  don't see the panel. On Meta's approval Wasi sets a new random two-step
  PIN and re-registers the number itself (connect already uses a random,
  unstored PIN, so nobody knows the old one).
- Auto-finish only when the approved name is the one requested from Wasi;
  a name changed elsewhere gets a Finish button (never reset a PIN unasked).
- WhatsApp Business app numbers: no edit, app steps only. Meta refuses
  /register for them; unknown `is_on_biz_app` is treated as "on the app".
- Routes live in `/api/whatsapp-tools` (team-aware), not `/api/onboarding`
  (owner-only token).
- Failure handling: error + 14-day deadline shown on the screen with a
  retry; no ops alert (decided visible-in-UI is enough for v1).
- Live payload of `phone_number_name_update` confirmed from production
  audit_log (Evokz, 2026-11-26/27): `rejection_reason` is the string "NONE".

## 2026-12-08 - OpenAI as a second AI provider
- Owner asked for OpenAI keys ("yes build"). The key decides the provider:
  `sk-ant-` is Anthropic, any other `sk-` key is OpenAI; no picker, no
  migration. A stored model of the other provider is never sent: each call
  uses the key's provider default (`model.modelFor`).
- OpenAI Responses API with plain fetch (no new dependency). Chat
  Completions does not support function calling on some current models;
  the setup assistant needs it.
- Models (OpenAI pricing page, 2026-12-08): replies `gpt-6-luna` (default),
  `gpt-6.1-terra`, `gpt-6.2-sol`; builders `gpt-6.2-sol`. Not gpt-5-mini /
  nano (retired 2026-12-11). `reasoning.effort: 'low'`; reply output budget
  1,500 tokens because reasoning tokens count against it.
- Structured output and tools use `strict: false` (strict needs every field
  required); safe because `checkDraft` and the card zod schemas check every
  answer.
- Platform key (`ANTHROPIC_API_KEY`) stays Anthropic only.
- AI consent statement v`2026-12-08-draft` names "Anthropic or OpenAI"
  (production had 0 consents, so nobody needs to re-consent). Privacy
  policy and in-app disclosures updated; still draft, not legal-reviewed.
- Found by the tests: the assistant's system prompt is a list of text
  blocks; OpenAI's `instructions` must be one string (`instructionsOf`).

## 2026-12-08 - campaign recipient review
- Owner: 30 days with no reply is the cutoff (green = replied within 30
  days). Red ("Unlikely") starts unticked by default (proposed, owner said
  "yes build").
- Colours follow the real send rules, not a separate guess: opted out and
  "not opted in without the account attestation" are red only for
  Marketing templates; Meta 131049 is red only for Marketing and only if
  the contact has not written since the hold-back.
- One SQL rule for an audience (`broadcastRecipientsRepo.audienceCondition`)
  serves both the preview and recipient creation, so the list shown is who
  gets the message. Excluding happens on the server.
- List capped at 5,000 rows (red first); contacts past that are always
  included and the screen says so.

## 2026-12-12 - Instagram: linked Facebook Page
- Meta delivers Instagram (Facebook Login) events only when the app is on the linked Page.
  Wasi checks and adds it on connect / "Check again" (features/instagram-page-subscribe.md).
- Never POST `subscribed_apps` on a Page that already has the app: the call replaces the field
  list and would drop `leadgen` (Wasi Lead Ads and Sirah CRM share this app). New installs use `leadgen`.
- Never remove the app from a Page on Instagram disconnect; Lead Ads disconnect skips it while an
  Instagram account uses the Page. Open risk (not changed): Lead Ads disconnect on a Page Sirah
  CRM also uses removes the app for Sirah too.

## 2026-12-14 - Deleting contacts
- Opted-out contacts are never deleted: `consent_events` cascades with the contact, so a
  re-import would bring the number back as `unknown` and Marketing could reach someone who
  said STOP. Default chosen by Claude, pending owner confirmation (alternative: a
  phone-number suppression list, then allow the delete).
- `chatsRepo.findOrCreateByContact` re-links a chat with the same phone and no contact
  before creating one, so deleting a contact never splits a number into two chats.
- Found, not fixed: 14 contact pairs across 6 clients are the same number stored with and
  without the 91 country code (10-digit CSV/manual entry vs WhatsApp's 91...). 43
  production contacts have 10 digits, 57 have 11. Proposal (auto +91 on import, merge
  tool) sent to the owner 2026-12-14, not approved yet.

## 2026-12-14 - One contact per WhatsApp number
- Owner approved auto +91 and merging duplicates. Rule that separates real foreign numbers
  from Indian numbers typed without 91: `contacts.wa_id`. Production: all 14 duplicate short
  copies were typed (`wa_id` null); all 22 ten-digit `65...` contacts are real Singapore
  numbers from WhatsApp (`wa_id` set). Never rewrite a contact with `wa_id` set.
- Sends to the 10-digit copies were delivered (Meta added the code); the harm was split
  contacts and chats, not failed sends.
- Add/Edit contact still does not check length (only digits): many tests create 16-19
  digit numbers. Tightening to 10-15 is a follow-up.
- Hub API `to`/`phone` are not normalised (external contract).

- 2026-12-14: Import fills a contact's name only when it is just its number (or blank);
  replacing real names (incl. WhatsApp names) needs the explicit "Replace existing names"
  checkbox. A webhook rename of number-only contacts was offered, not built.

- 2026-12-14: CSV import is one window (owner chose this over a 6-step wizard after
  comparing AiSensy / Wati / Interakt): the person picks what each column is; "Update
  contacts already in Wasi" is ticked by default (owner wants file names applied), empty
  cells never erase. New fields are created as Text. Agents can fill existing fields but
  not create new ones. The Campaign list import was not changed.

## 2026-12-14 - Instagram: Page link not needed; reconnect is the fix
- Live: @sirah_digital (demo client, no linked Page) got comments, replies and DMs right after
  connecting; @mentorstnpsc got nothing until Disconnect + Connect (Page link alone did not help).
- Decision (owner asked): card warns no more about the Page; it shows last received event or
  reconnect advice. `ensurePage`/`page_check` kept server-side. See features/instagram-account-note.md.

## 2026-12-14 - "Needs a person" alert is in Wasi, not WhatsApp or email
- Owner chose an in-Wasi alert (pop-up, sound, desktop notification, menu count) over the
  2026-12-08 WhatsApp-alert design (still unapproved) and email. Reaches only people with
  Wasi open in a browser; the Android app WebView gets the pop-up and count, no desktop
  notification. Polling every 15 s (no push channel), like calls.
- Owner thinks the 2-hour post-handover pause can be changed by an admin; it can't, it is
  fixed in `aiAgent/agentService.js`. Left as is (owner: "leave it").

## 2026-12-16 - Blog program: 10 reviewed posts a day, not 100
- Owner asked for 100 unique blog posts a day (1,000+). Challenged: Google's
  scaled-content-abuse policy targets the whole domain (app, signup, docs share
  wasi.sirahagents.com), 100 a day cannot be reviewed, and repeats Meta figures we
  have not verified. Owner chose the paced plan, then set at least 10 a day.
- Decision: 10 a day after a 3-week ramp; every post human-reviewed with sources;
  build refuses near-duplicates; pause at day 60 if under half are indexed.
  Needs about 2 reviewers and a 1,000+ row topic map. See features/blog-program.md.
- Blog output lives in `blog/dist` (outside `marketing/`) so unreleased posts can't
  be served by the /marketing static mount; Dockerfile needs its own COPY line.

## 2026-12-16 - Blog: agent review, honest byline, facts sheet beats older notes
- Owner: review by 2-10 agents and publish (no human reviewer). Each post gets a
  writer agent and a separate reviewer agent (fact vs Meta's pages, product vs code,
  SEO vs current top results). Risk: agents can still miss things; owner spot-checks
  (MANUAL_TESTS #67). This replaces "every post human-reviewed" above.
- Byline "Wasi Team" (organisation, not a made-up person); `reviewed_by` is internal.
- Meta India rates are quoted from `build-docs/blog/facts.md` (WhatsApp rate
  calculator, 2026-12-16), dated "at the time of writing". This supersedes SPEC
  decision 27's "unverified" for blog use; GST stays unconfirmed.
- Owner asked for 30 a day: challenged (scaled-content risk, review quality), no
  answer yet. Pace stays 10 a day after the ramp until the owner decides.
- Open owner questions: what "3,000 conversations / month" means in the plan (code
  counts outbound messages); landing page says "Start Free Trial" but signup needs
  payment; the words-per-variable template rule warns in the editor but the server
  refuses it (400 "Invalid template body").

## 2026-12-22 - Zeedra tenants get a 7-day free trial (owner asked)
- Partner signup offers a 7-day trial instead of paying first (`partner-trial.md`).
- One trial per account and per WhatsApp number (owner chose per number too), checked
  when the number connects; `trial_numbers` keeps numbers after an account is deleted.
- Paying early keeps the free days (paid month starts at the trial end).
- Known gap, owner informed: `renews_at` is never enforced, so after the first payment
  nothing blocks a tenant who stops paying (only admin's manual Unpaid). Next change.

## 2026-12-22 - Renewal check: online-paid accounts blocked 3 days after the paid month (owner asked)
- Only accounts that paid through Wasi (a subscription with `renews_at`); offline billing untouched.
- Owner chose 3 days of grace and to leave TNPSC mentors NEW out: migration 149 marks every
  already-lapsed paid row `renewal_checked = false` (only TNPSC today).
- Admin turning an account on, or marking it Paid, stops the check (billed offline from then on).
- Sets `suspended` + `auto_suspended_for_nonpayment` only; not `payment_status`, no WhatsApp
  (the manual Paid/Unpaid runner would send its own messages).
- Fixed in the same change: the webhook's second confirmation of a trial payment restarted the
  month from today (lost trial days). Period start is now computed without the order's own row.

## 2026-12-23 - Undelivered login codes (owner approved all three parts)
- Meta drops an Authentication message after 10 minutes without promising a failed webhook, and delivers it only to the primary phone. Wasi waits 11 minutes, then flags it.
- `messages.status` stays `sent` (no new status value); `undelivered_at` carries the flag, so a late "delivered" needs no special case.
- New event `message.undelivered` instead of a new `message.status` value: connected apps must not break. Off for existing accounts; new webhook setups and new partner connections get it.
- Login codes only. Utility and marketing messages can still arrive for up to 30 days, so "not delivered" would be wrong for them.

## 2026-12-23 - Account switch in the same tab
- Ending a session reloads the page instead of clearing `state` field by field: a new cache or panel added later cannot be forgotten. Do not go back to hiding the dashboard.
- A tab signed out because another tab changed account stays on the login page (`wasi-signed-out`), it does not open the other account by itself.
- The admin panel still shows its login page briefly on refresh; not changed.

## 2026-12-26 - Sales leads in Admin (approved; step 2 on hold)
- Modelled on NUSI's lead document, for Wasi's own leads. Owner chose: all sources (demo form, unpaid signups, webinar, survey, by hand), Google Calendar for Meet links, free setup help as the only offer.
- Deliberate differences from NUSI (templates, a reply pauses, opt-out, permission): `features/sales-leads.md`.
- `sales_leads` holds businesses that may buy Wasi. `leads` is clients' Meta Lead Ads leads. Never mix them.
- An account becomes a card one hour after signup if unpaid. The page itself brings them in when opened (no background job yet). Partner signups are left out.
- Paying moves a card to Won once; a later move by the team is kept.
- Owner: meetings (Google Calendar, Meet, reminders) on hold, build the rest. So the demo form takes a preferred time and never says a call is booked.
- Lead messages go from Wasi's own number (`clientNotifier.resolveSenderWaba`), as Marketing templates. STOP there also ends the lead's emails.
- All message texts live in `salesLeadTexts.js`. A changed WhatsApp text needs a new template name.
- Email replies are not visible to Wasi; the team pauses the card by hand.
- Sending templates to Meta and switching follow-ups on stay buttons for a full-access admin. Code never does either.

## 2026-12-28 - Google hosts demo calls and sends Wasi's email
- Owner: use the support@sirahdigital.in calendar and mailbox, not Resend. One "Connect Google" button in Admin > Leads. Resend stays only as the fallback when Google is not connected.
- Permissions: calendar events, busy times, send mail. Never a read-mail scope, so email replies still need a manual pause.
- `emailService.sendEmail` picks the sender, so every existing email uses it. All of them appear in that mailbox's Sent folder, password reset links too: keep that mailbox to people who may see them.
- Gmail cannot drop a repeated mail, so an error with `unsure` is never tried again. Follow-ups wait while email is off; they are not used up.
- Google ends all permissions of an account at once. So disconnecting here is not reported to Google while a client's Google Sheet uses the same account, and the other way round.
- Calls are changed in Wasi, not in Google Calendar: Wasi does not read changes made there.
- Call messages are Utility templates; their keys carry the booking number (`call_1h#3`), so each booked time gets its own set once.

## 2026-12-26 - Instagram automations: screens
- Test in the browser uses the server's own matching file, not a copy, so it cannot say something else than the live result.
- An old rule becomes an automation only when somebody changes it and goes live. No bulk conversion.
- "Go live" with past comments is all or nothing; the person can always choose to go live without them.
- A disconnected browser does not cancel a save. A handler that never answers loses its connection after 60 seconds.

## 2026-12-31 - Coupons and payment follow-ups in admin (owner approved, live a5b3e33)
- Found: follow-ups start only when an admin clicks Unpaid, and that has never
  led to a warning; most clients get two reminders a month (schedule + joining day).
- Found: WASIMR10 is Rs 1 on every plan, no end, no limit.
- Proposed: Unpaid stays manual; coupons can include only plans and the
  Instagram/WhatsApp switches. Open questions are in the two feature docs.

## 2026-12-31 - Instagram "only after they follow you" is each client's choice (owner)
- Reverses the removal of 2026-12-25. Owner was told Meta's spam policy forbids it and that accounts can be limited or blocked.
- Off by default, warning at the switch and in the Go live checks. Do not switch it on for a client or put it in a ready-made automation.
- When Instagram does not say whether they follow, the person gets the content.

## 2027-01-02 - Instagram link clicks, email, next post, shared posts (owner approved D1-D3)
- D1: links to WhatsApp, Instagram and other apps are not counted until tested on a real iPhone and Android.
- D2: an email is kept on the Instagram chat (`ig_conversations.email`), with one CSV for all automations.
- The email is asked before the file or link, after the follow check, as ManyChat and CreatorFlow do. Nobody is held back: "no", "skip" or two wrong answers still get the rest. Instagram has no one-tap email button (Meta disabled it there).
- It is the `ask_whatsapp_number` step with `config.collect = 'email'`; check `igMatch.asksEmail` before treating that step as a number.
- D3: if a shared post cannot be matched to the client's own posts, only the inbox label is built.
- Counting never costs anyone the message or the link: every failure sends or opens the real address.
- `ig_links` rows are never cleaned up: links in old messages must keep working.
