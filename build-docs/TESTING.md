# Testing

## instagram-next-post, 2027-01-02
- New: `igFlowEngine` "Next post ..." (10: NP1-NP7, boosted copy and ad-only post, pause and copy, loading the page, beside "any post"), `igAutomationsUI` "My next post" (pick, Test, Go live, waiting, found; phone dark, axe).
- Found while looking at the screen: after Go live it said "Now comment from another account", with no post to comment on. Now "Now publish your post or reel on Instagram."
- Regression: every Instagram suite, mc6 and mc6b with their screens, help bot, accessibility, one system, brand: pass.
- Not tested: a real post on Instagram, and how soon a new post is in Meta's list (MANUAL_TESTS #131).

## instagram-ask-email, 2027-01-02
- New: `igFlowEngine` "Email ..." (8: EM1-EM5, EM7, asked before, after a comment with the follow step), `igAutomationsUI` "Ask for their email first" (form, Test window = EM8, phone dark, axe), `igWhatHappenedUI` "Emails" (tile, download, Agent, inbox), `mc6bInstagramContactLinkUI` "Ask for email" (EM6, both editors).
- No product fault found by these tests. Regression: every Instagram, flow, flow-builder and automation suite, help bot, accessibility, brand: pass. `aiFlowChangeUI` started without a database hangs and holds port 4000: give it one.
- Not tested: a real answer inside the Instagram app (MANUAL_TESTS #130).

## instagram-link-clicks, 2027-01-02
- New: `igFlowEngine` "Link CL1-CL8" (7), `igWhatHappenedUI` "Link clicks" (desktop light, phone dark, axe, inbox).
- Changed: "Link AC1" and "Link AC7" read the address behind the counted link; what they assert is the same.
- Regression: all Instagram suites, help bot, accessibility, public pages: pass.
- Not tested: a real tap inside the Instagram app (MANUAL_TESTS #129).

## payment-failure-warning, 2027-01-02
- `server/test/paymentFailureWarning.test.js` (16): the rule's edges, account isolation, admin list and copy, campaign stop, Resume, repeated webhooks, other codes, errors inside the check, notice and help in light/dark and phone/desktop (axe), Review warning, UPI step. All pass.
- Regression: campaigns (pause, retry, pacing, detail, scheduling, follow-up, recipient review), status webhooks and forwarding, alerts, notices, help bot, admin, accessibility. All pass.
- Found by tests: the error number in the notice had too little contrast (fixed for every notice); `complete` first required `Sending`, which broke a runner test, so it now only skips `Paused`.

## picture-check, 2027-01-02
- New: `pictureTypeCheck` 9 (AC1-AC5, real routes and database, Meta faked, campaign wizard at 375 px and the chat box).
- Changed: `carouselTemplates` and `hubApiMediaMessages` used plain text as fake pictures; they now start with real JPG/PNG bytes. What they assert is unchanged.
- Regression: template create/edit/carousel/GIF/media, Hub API media and templates, flow and Instagram files, profile discovery, scheduling (+UI), recipient review UI, variable check, broadcast detail, chat UI, quick wins (+UI), oneSystem, publicApiDocs, accessibility: pass.
- Not tested: an upload to the real Meta (MANUAL_TESTS #127).

## campaign-scheduling, 2026-12-31
- New: `campaignScheduling` 14 (AC1, AC2, AC4-AC10, real database and runner, sends recorded) and `campaignSchedulingUI` 6 (AC1, AC3-AC5, browser set to New York time, axe light and dark, 375 px).
- Found by looking at the screens and fixed: the Date column was a day early; buttons stacked on every row.
- Regression pass: broadcast pacing, pause/resume (+UI), retry, detail, smart sending, tags, recipient review (+UI), variable check, follow-up, engaged segment, template approval, automation blocked account and safe display, oneSystem, theme, designSystemPhase1, helpBot (+UI), accessibility, firstTimeGuidance.
- Already failing without this change (checked on origin/master), not touched: `tenantIsolation` test 3 and `templateLanguageHardcodeFixes` flowEngine test.
- Not tested: a real scheduled send through Meta (MANUAL_TESTS #126).

## Instagram guide with pictures (2026-12-31)
- `innerPages` 14 pass (new: every picture loads, Copy works), `marketingBrand` + `seoAeo` 18 pass, site pages in `accessibility` pass. Looked at on laptop, phone and dark.

## Instagram guide page (2026-12-31)
- Added to the page lists of `innerPages` (13 pass), `marketingBrand` + `seoAeo` (18 pass) and `accessibility` (11 pass). Checked on screenshots, laptop and phone.

## Faster answer to "I've followed" (2026-12-31)
- Measured live (Brainlit): 12.1 to 12.9 s from tap to "not yet"; other steps about 4 to 5 s.
- New: `igFlowEngine` "Follow AC9" with the real timer. `igFlowEngine` 97 pass; related Instagram/flow suites 100 pass.

## instagram-first-button, 2026-12-31
- `igFlowEngine` "First button AC1-8" and two screen tests in `igAutomationsUI` (1440 px light, 375 px dark, axe).
- Regression: `igAutomationsUI`, `igAutomationDrafts`, `igAutomationScreensApi`, `igAutomation`, `instagramSafety`, `instagramPastComments`, `mc6InstagramFlows`, `igLiveComments`, `automationRunSafety`, `instagramRich`, `oneSystem`, `themeAndVisualRefresh`: pass.
- Not tested: whether Instagram shows the button on this message for real (MANUAL_TESTS #124).


## instagram-dm-from-comment, 2026-12-31
- `instagramFiles` 33 (6 new: closed box, offer, tap three times, word, button refused by Meta, rule and team offer together, refusals before storing, STOP, failed delivery, other client). `instagramUI` 23 (3 new: one press from Comments, keyboard, hint, size, axe in light 1440 px and dark 375 px).
- One old test changed on purpose: a closed box is no longer a grey field, it offers their comment.
- Regression: all 37 Instagram suites, `flowEngine`, `flowEngineOutcome`, `oneSystem`, `themeAndVisualRefresh`, `accessibility` pass. On the busy computer two suites could not delete their temp folder and `instagramPastCommentsE2E` hit the time limit; all three passed when run again.
- Not tested: a real tap on Instagram (MANUAL_TESTS #121).

## help-bot, 2026-12-31
- New `helpBot.test.js` (10, no database: wordings, off-topic, buttons, prices, odd input) and `helpBotUI.test.js` (8, real browser: AC3-AC6, roles, plans, phone in dark mode with axe).
- Blind score: first version 82% found, 3.8% plainly wrong, below target. After more wordings, a new test set by another tester: 90.0% / 1.4%, 24 of 25 off-topic refused.
- Found by the review and fixed: a typed ticket subject could be replaced; the ticket held our wording instead of theirs; "Open" buttons to pages locked by the plan; "delete a segment" answered with deleting contacts.
- Changed on purpose: `supportPanel` AC2 and AC3 expected the old search box, which the help bot replaces.
- Regression, all pass: supportPanel, firstTimeGuidance, accessibility, oneSystem, themeAndVisualRefresh, designSystemPhase1, chatUiPass, instagramPlansUI, whatsappAdminSwitch, sessionSwitchUI, ticketNotifications, instagramAdminSwitch.
- The whole suite was not run.

## Admin > Billing, final merged version, 2026-12-31
- `adminBillingScenarios` and `adminBillingScenariosDates`: the 10 owner stories run hour by hour on a controlled clock. They found 8 bugs, all fixed (paid but switched off at the same moment, error on a new date whose first month was skipped, void left the renewal check off, a replaced date came back, two tries in one check, free Instagram days lost, two wrong forecasts).
- Security review: 11 findings fixed, each with a test.
- Removed: two scenario steps that moved to a smaller plan in mid-month; fair-plan-changes refuses that. 5b now waits until the end of the month.
- `adminBillingUI` 27 (every tab and dialog, axe, light and dark, 375px).
- All 194 files without a browser: 3 tests fail, the same 3 on the live code (458c148): templateLanguageHardcodeFixes, tenantIsolation 3, teamInviteFallbackAndRemove. The suite needs `META_APP_ID` set and `db:seed:template-library` run, or many more tests fail.
- All 120 browser files on the version that went live. Failing, also on the live code: chatsLastAgentReplyAt (1), errorDialogUI (1), settingsRedesign webhook (expects 4 events, there are 6), flowMediaUpload AC3 (expects no `retryTransient`).
- Not tested: a real Razorpay payment, a real WhatsApp reminder.

## admin-billing merged with fair-plan-changes, 2026-12-31
- `adminCoupons` 17 new tests (54): late payments over the coupon's limits, 20 tries, one connection at a time, no admin fields in the browser, add-on and upgrade orders. `adminBilling` 4 new (31): add-on clients in /month, reminders and the hourly end.
- Changed on purpose: `fairPlanChanges` AC7 (a second tab now gets the same order; the test uses an order older than 30 minutes), `adminCoupons` "leaving a plan with Instagram" (only possible in the last 3 days).
- Regression, all pass: couponSirah1year, instagramPlans, partnerActionLinks, partnerTrial, partnerPlan, renewalCheck, paymentReminder, paymentReminderSchedules, unpaidSignupBlock, whatsappAdminSwitch, instagramAdminSwitch, sirahosPaymentReport, api.
- Not run: `partnerConnectUI` (new coupon wording) and the plan window in a browser.

## fair-plan-changes, 2026-12-31
- New `fairPlanChanges.test.js` (13, Razorpay faked): AC1-AC11.
- Found and fixed: after an upgrade the old plan could win a tie by microseconds; a paid row without a payment reference was not counted, so its days were lost; the "WhatsApp number connected" answer was hidden by the newer "plan running" one.
- Changed on purpose (old rule: full price, days added): `instagramPlans` AC5 and AC10, `instagramPlansUI` AC9, `whatsappAdminSwitch` AC9.
- Regression: instagramPlans, instagramPlansUI, whatsappAdminSwitch, instagramAdminSwitch, renewalCheck, renewalCheckUI, partnerTrial, partnerActionLinks, partnerPlan, couponSirah1year, unpaidSignupBlock, clientSuspensionPaywall, oneSystem, comingSoonPages.
- Not verified: a real Razorpay payment, and how the Razorpay window looks. The whole suite was not run.

## needs-person-alert "Mark done", 2026-12-31
- `needsPersonAlert`: 2 new tests (computer and phone in a real browser; another account gets 404; an "until my team replies" AI pause ends). 4 of 4 pass.
- First version squeezed the button into the header and overlapped Resolve on a phone; moved to its own line.
- Regression, all pass: aiAgentUI, chatUiPass, chatAssignment, oneSystem, accessibility, themeAndVisualRefresh.

## phone reactions, 2026-12-31
- `phoneReplies` 4/4, after the change to emoji only with the name on hover, and chatUiPass 15 again. First: 3/3 (real browser; one new test for reactions from the phone). Regression, all pass: coexistenceEchoIngestion 9, automationHumanTakeover 8, chatUiPass 15, oneSystem and accessibility.
- Real reactions confirmed by the owner (2026-12-31). Meta's page for this event does not list reactions; Wasi reads the shape Meta uses for the customer's reactions and logs any other. The whole suite was not run.

## template-category-change notifications, 2026-12-31
- New `templateCategoryNotify.test.js` 5/5 (real browser). Regression, all pass: templateCategoryChange 8, homeDashboard 10, adminUiRedesign 9, adminSummaryRedesign 4, adminRoleEnforcement 10, oneSystem 8.
- Not verified: a real event from Meta. The whole suite was not run.

## fix(send-from-whatsapp): button removed (2026-12-31)
- `phoneReplies.test.js` (replaces `sendFromWhatsapp.test.js`) 2/2, automationHumanTakeover 8/8, coexistenceEchoIngestion 9/9, chatUiPass 15/15.

## login-one-page, 2026-12-31
- `calmTheme` L1 to L6 rewritten for the approved login: 7 screen sizes, light and dark, owner, team, forgot, admin, reset, invite. 16 of 16 pass.
- Fixed: the panel artwork was not marked as decoration. Test corrected: L1 measured the form while it was still sliding in; `themeAndVisualRefresh` now expects the admin login's own theme button.
- Regression, all pass (22 files): accessibility, oneSystem, themeAndVisualRefresh, designSystemPhase1, marketingBrand, seoAeo, innerPages, adminUiRedesign, homeDashboard, homeScenes, chatUiPass, sessionSwitchUI, partnerPlanUI, teamInviteFallbackAndRemove and others.
- Failing before this change too, not fixed: `errorDialogUI` test 2.
- Not verified: a real phone, Safari, Firefox, a real screen reader, real Google login. The whole suite was not run.

## instagram-comments-workspace, 2026-12-31
- New: `igEngage` (26, Meta faked), `igSuggest` (16, model faked), `igCommentsUI` (18, real browser, axe, 320 to 1440 px, light and dark), `igCommentsShellUI` (11): all 8 acceptance criteria.
- A separate server review: 9 faults, all fixed, each with a test that failed before (nested replies hiding unanswered comments, phone numbers and emails reaching the model, the AI cap passed by parallel presses).
- A separate tester used the page as a shop owner: 11 faults. 10 fixed with tests (two people answering the same comment, new comments not shown on a phone, Undo doing nothing from another view, overlapping tabs with big letters). Not this page and not fixed: an Agent sees "Forbidden for this role" at every start.
- Regression, all pass: every `ig*`, `instagram*` and `mc6*` suite, flowEngine (3), leadAds, aiAgent, mc7aFlowAiStep, accessibility, oneSystem, firstTimeGuidance, comingSoonPages, themeAndVisualRefresh, api, sendFromWhatsapp. Migration 177 goes down and up.
- Not verified: real Instagram (manual test 116), a real phone, a real screen reader. The whole suite was not run.

## send-from-whatsapp, 2026-12-31
- New `sendFromWhatsapp.test.js` (4, real browser, signed webhooks): all 4 acceptance criteria, computer and phone.
- `automationHumanTakeover`, `hiddenPhoneNumbers`, `inboxSharedContent`, `metaWebhookEchoRouting` now set `PHONE_CHAT_CLIENT_IDS`: the phone messages they test are off by default.
- Regression, all pass: chatUiPass, inboxMediaAndUnsupportedUI, coexistenceEchoIngestion, needsPersonAlert, chatAssignment, oneSystem, themeAndVisualRefresh. Accessibility 10 of 11: Analytics in light mode once had low contrast on chart subtitles while the charts were refreshing; not part of this change.
- Failing before this change too, not fixed: `chatsLastAgentReplyAt` test 9 (does not know `contactMerge.js`).
- Not verified: a real phone message and real WhatsApp Web (manual test 115). The whole suite was not run.

## login-home-dark-green (2026-12-30)
- Version 2: calmTheme 13/13 (scene, pause, no-WebGL, next in line); the counts below were run again.
- calmTheme 11/11 (version 1), doodleBackground 3/3, homeDashboard 10/10, designSystemPhase1 19/19, themeAndVisualRefresh 13/13, oneSystem 8/8, accessibility 11/11, chatUiPass 15/15, googleButtonFits 2/2; 33 more page test files run.
- Fixed: `--night-card` had split the dark button block that designSystemPhase1 reads.
- Fail with and without this change: campaignVariableCheck 7, gifTemplatesUI 2, crossTabTenantIsolation 2, errorDialogUI 1, flowMediaUpload AC3.

## instagram-what-happened, 2026-12-30
- New `igWhatHappened.test.js` (19, Meta faked, signed webhooks) and `igWhatHappenedUI.test.js` (4, real browser): all 6 acceptance criteria.
- A separate agent reviewed it: eight findings, all lines that could be untrue, all fixed with tests: a live automation called "switched off"; a stopped run shown as answered; an unclear next message shown as "Went on"; the next run's messages counted in the earlier one; a lost file hidden by a later text; AI handovers counted as answers; STOP noted before the opt-out was saved; "Go to" credited to the wrong automation.
- Found by regression and fixed on the page: "1 person not reached" stood twice on a live automation (the live, and the 30 days).
- Regression, all pass: every `ig*`, `instagram*` and `mc6*` suite, flowEngine (3), accessibility, comingSoonPages, firstTimeGuidance, oneSystem, api. Migration 176 goes down and up.
- Accessibility failed once and passed on the next run: the admin Statistics loading placeholder has a label without a role (`#statistics-loading`), seen only while loading. Older than this feature, not fixed.
- Not verified: real Instagram (manual test 114). The whole suite was not run.

## whatsapp-admin-switch: locked pages, 2026-12-30
- AC9 rewritten for the owner's new rule (grouped, not hidden): menu order, axe on the menu in light and dark, opens all 10 pages, uses a control on each, checks the plans, checks no page load is refused.
- `instagramPlansUI` changed for the same reason: it now checks which pages are not locked.
- Regression, all pass: whatsappAdminSwitch 9, instagramPlansUI 7, instagramAdminSwitch 7, accessibility 11, oneSystem 8, themeAndVisualRefresh 13, firstTimeGuidance, comingSoonPages.
- Not verified: production (manual test 112). The whole suite was not run.

## whatsapp-admin-switch, 2026-12-30
- New `whatsappAdminSwitch.test.js` (9, Meta faked, real browser): all 9 acceptance criteria.
- Found by regression and fixed in the code: Retry checked the account before the message type, so a failed media message got the wrong reason.
- Adapted, not weakened: `instagramPlans` and `instagramPlansUI` set the new switch in the helper that stands in for paying.
- Regression, all pass: instagramAdminSwitch, instagramPlans(+UI), automationBlockedAccount, automationRunSafety, clientSuspensionPaywall, unpaidSignupBlock, partnerPlan, sendRetryQueue, broadcastPauseResume, publicApiDocs, adminRoleEnforcement, hubApiMediaMessages, mc5Sequences, mc6InstagramFlows, needsPersonAlert, whatsappCalling, teamMemberAuth, api.
- `instagramPlansUI` hung once while three groups ran at the same time; it passes alone in 33 s.
- Not verified: production (manual test 112). The whole suite was not run.

## instagram-live-comments, 2026-12-30
- New `igLiveComments.test.js` (18, Meta faked, signed webhooks) and `igLiveCommentsUI.test.js` (6, real browser): all 6 acceptance criteria, with a burst of 500 comments.
- The burst showed that Wasi's webhook refused more than 120 requests a minute. Fixed.
- A separate agent reviewed it: nine findings, all fixed: a slow query in the ordinary limit check; the 300 limit passed when a Webhook step came first; past comments held back by a live; people from a live without any limit for a day; team alerts for missed people; live comments not switched on where links are refused; a full table read per comment; the live line missing after Go live; no name in the flow editor.
- Regression, all pass: every `ig*`, `instagram*` and `mc6*` suite, flowEngine (3), flowValidation, tenantDisconnect, accessibility, comingSoonPages, firstTimeGuidance, oneSystem. Flow editor builds.
- Under full load one instagramPastCommentsUI test timed out once; alone it passes.
- Adapted, not weakened: igLinksAndAds and instagramRich (the list of webhook fields now has live comments).
- Not verified: real Instagram (manual test 111). The whole suite was not run.

## doodle-background, 2026-12-30
- New `doodleBackground.test.js` (3, real browser, light and dark). Found on the way: dark message bubbles and the session bar were see-through; now solid and tested.
- The logo drawings were checked by laying them over the original logos.
- Not verified: scrolling speed on a real phone, Safari, Firefox.

## calm-theme, 2026-12-30
- New `calmTheme.test.js` (13, real browser), named after the acceptance criteria. All pass.
- Every file that opens a page or reads the page files was run (104 files). Pass, except five that fail the same way on master without this change: settingsRedesign 9 (expects 4 webhook events), adminSummaryRedesign 2 (needs a stuck client in the seed), flowMediaUpload 3, teamInviteFallbackAndRemove 11, errorDialogUI 2.
- Found by the tests and fixed: a style named `.now` also changed the public home page (now `.now-panel`); the pause button showed under reduced motion.
- Tests changed because they described the old look: designSystemPhase1, themeAndVisualRefresh, homeDashboard, oneSystem, googleButtonFits.
- Checked by hand in the design sample only: a plant bends away from the pointer and a click ripples.
- Not run: server-only suites (one static file route was added). Not verified: a real phone, Safari, Firefox, a screen reader.

## instagram-links-and-ads, 2026-12-30
- New `igLinksAndAds.test.js` (17, Meta faked, signed webhooks) and `igLinksAndAdsUI.test.js` (11, real browser): all 7 acceptance criteria.
- A separate agent reviewed it: five confirmed defects, all fixed, each with a test that failed first: a question carrying the link got silence; a renamed live link looked live; a second link got the same name; the Rules tab could not handle these starts; an ad tap outside 24 hours alerted the team.
- A downloaded QR code was read back by a QR reader and gave the right link.
- Regression, all pass: every `ig*`, `instagram*` and `mc6*` suite, tenantDisconnect, api, optInKeywordPhase4, csvContacts, accessibility, comingSoonPages, firstTimeGuidance, oneSystem.
- Adapted, not weakened: instagramRich (new field names), instagramSafety (order around rolling back a migration).
- Not verified: real Instagram (manual test 109). The whole suite was not run.

## instagram-automation-screens merged into master, 2026-12-29
- A separate agent reviewed the whole branch: one serious finding (Go live on a released connection) and one small (past comments and clean-up). Both got a test that failed first, then the fix.
- All pass: every `ig*`, `instagram*`, `mc6*`, `automation*` suite, tenantDisconnect, accessibility, firstTimeGuidance, oneSystem, csvContacts, optInKeywordPhase4, api.
- `tenantIsolation` test 3 fails, on master before this merge too.
- instagramPastCommentsE2E needs over 170 seconds: a shorter limit kills the browser and looks like a crash.
- Not verified: real Instagram (manual test 108). The whole suite was not run.

## gif-templates, 2026-12-29
- New `gifTemplates.test.js` (13, Meta faked) and `gifTemplatesUI.test.js` (2, real browser), named after the acceptance criteria.
- Live: `wasi_demo_gif_test` approved by Meta, delivered to 9092766740, plays by itself (owner).
- Failures on the way were test setup only: a wrong table, function and field name in the new tests, META_APP_ID / META_APP_SECRET unset, port 4000 shared by parallel groups.
- Regression, all pass: marketingMessagesApi, mediaHeaderService, templateMediaAssets, templateEdit, apiV1TemplateMediaAndMessagingLimit, hubApiTemplateEditDelete, hubApiMediaMessages, publicApiDocs, flowValidation, mc3FlowSteps, mc5Sequences, broadcast*, sendRetryQueue, automation* (6 files), template* (6 files), campaignVariableCheck, campaignRecipientReview, templateLibraryUI, oneSystem, designSystemPhase1, accessibility. Flow editor builds.
- Not run: the whole suite.

## instagram-comment-clean-up, 2026-12-29
- New `igCommentCleanup.test.js` (12, Meta faked, signed webhooks) and `igCommentCleanupUI.test.js` (6, real browser): all 9 acceptance criteria, look-alikes, refusals, already deleted, roles, other accounts, phone width, keyboard, axe in light and dark.
- Changed on the way: hidden text had too little contrast; a form that failed to load can no longer be saved over the settings; the words box was too tall.
- Regression, all pass: every `ig*`, `instagram*` and `mc6*` suite, socialAccess, accessibility, comingSoonPages, firstTimeGuidance, oneSystem.
- Test setup, not code: a fresh worktree needs `npm run build` in `flow-editor`; instagramPastCommentsUI and mc6InstagramFlowsUI share port 4021 and cannot run at the same time.
- Not verified: real Instagram (manual test 107). The whole suite was not run.

## sales-leads step 2, 2026-12-28
- New `salesLeadCalls.test.js` (16, Google and Meta faked) and `salesLeadCallsUI.test.js` (4, real browser, New York time zone, light and dark, phone, axe): connect and refuse, scopes, token never shown, mail format, lost answers, free times, three people on one time, move, cancel, cut-off booking, reminders, STOP, roles.
- Found and fixed: the confirm button bug above (seen by the browser test); mail subjects in Tamil made lines longer than mail allows.
- Regression, all pass: salesLeads(+UI), salesLeadFollowUps(+UI), googleSheets, ticketNotifications, alertingConfigAndTestAlert, googleLogin, teamMemberAuth, teamInviteFallbackAndRemove, adminLoginAudit, adminRoleEnforcement, adminSecretMasking, adminUiRedesign, oneSystem, marketingBrand, seoAeo, accessibility, consentHardeningPhase1, mc3FlowSteps, flowEngine, webhookForwarding, clientsPlatform, blogSite, paymentNotifications, api.
- `teamInviteFallbackAndRemove` has one test that fails only when `app.js` is checked out with Windows line endings; it passes with normal ones.
- Not run: the whole suite; a real Google account (manual test 105).

## sales-leads steps 3 to 6, 2026-12-26
- New `salesLeadFollowUps.test.js` (21, Meta and Resend faked) and `salesLeadFollowUpsUI.test.js` (6, real browser): code and limits, preferred time, stage messages, all four series, hours, late and repeated steps, reply, STOP, unsubscribe, roles, webinar, survey, report, not-ready page, axe, phone and dark.
- Fixed on the way: the report tables on a phone had columns out of line and could not be scrolled by keyboard; each row is now a labelled card.
- Regression, all pass: salesLeads(+UI), adminUiRedesign, adminSummaryRedesign, adminRoleEnforcement, oneSystem, themeAndVisualRefresh, marketingBrand, seoAeo, innerPages, accessibility, publicApiDocs, blogSite, ticketNotifications, paymentNotifications, alertingConfigAndTestAlert, webhookForwarding, metaWebhookDispatch, optInKeywordPhase4, whatsappQuickWins, googleSheets.
- Test setup, not code: files on port 4000 cannot run at the same time; adminSummaryRedesign needs one `pending_setup` client in the database.
- Not verified: real Meta, real email (manual test 104). The whole suite was not run.

## sales-leads step 1, 2026-12-26
- New `salesLeads.test.js` (13) and `salesLeadsUI.test.js` (5, real browser): add, duplicates (also two at the same moment), bad input, timeline, unpaid accounts in, paid to Won, roles, delete rules, drag and drop, list, export without spreadsheet formulas, failed load, phone and dark.
- Regression, all pass: api, googleLogin, partnerConnect(+UI), partnerTrial, partnerPlan, partnerActionLinks, partnerMarketingConsent, partnerApiFixes, unpaidSignupBlock, adminRoleEnforcement, csvContacts, adminUiRedesign, adminSummaryRedesign, oneSystem, themeAndVisualRefresh, marketingBrand, accessibility (admin part).
- Fixed on the way: wrong plan column in the unpaid-account query. The browser test dragged to a column off the screen; it now scrolls first, as a person does.
- The whole suite was not run.

## google-sheets, 2026-12-26
- New `googleSheets.test.js` (16), Google faked: all 12 acceptance criteria, the page flow through a faked Google sign-in, and axe on the panel. Removing the "look before sending again" check makes the lost-answer test fail, as it should.
- Regression, all pass: integrationsPage, googleLogin, ctwaAdMetrics, partnerPlan, instagramPlans(+UI), homeDashboard, undeliveredLoginCodes, firstTimeGuidance, seoAeo, oneSystem, leadAds, innerPages, accessibility.
- Once, under load, the site axe test caught the signup page mid-animation (`.me` contrast); it passed when run alone. Signup is untouched here.
- Not verified: real Google. See manual test 102.

## small-screens-and-dark, 2026-12-25
- New `googleButtonFits.test.js` (2): login and signup at 320, 360, 390 and 1280. googleLogin, innerPages, themeAndVisualRefresh, inboxMessageCardsUI pass.
- `accessibility.test.js`: all 11 pass, first time since the Health table problem appeared. Run in parts: the test browser crashed twice on a computer low on memory, and the crashed parts passed when run alone.

## website-redesign merged with master, 2026-12-25
- All website, signup, partner, login, blog and API docs suites pass on the merged code (158 tests).
- Failing on master already, not from this work: `accessibility` admin Health table (light, dark); `themeAndVisualRefresh` AC4, a literal white in `index.css` `.msg-photo.is-video .msg-round-btn`.

## website-redesign inner pages, 2026-12-25
- `innerPages.test.js` 13 new, all pass. `homeScenes` 25, seoAeo, marketingBrand, blogSite, blogChecks, publicApiDocs, designSystemPhase1, hubApiMediaMessages: pass.
- On a private local database: googleLogin + partnerActionLinks 22, marketingBannersGroup5 + instagramPlansUI 13, partnerConnectUI 8: pass (needs `ALLOWED_ORIGINS=http://localhost:4000`).
- `accessibility.test.js` 9 of 11: the admin Health table scroll area (light and dark) fails as it did before this work; no admin file changed.
- Found by the tests and fixed: a white tab on the legal pages in dark mode, 320 px header overflow, a long word in a blog FAQ, the connect step wider than a phone, contents marker stale after a jump.
- Homepage code limit now also counts `site.css` (30 KB for the four files, was 29 for three): splitting one file in two compresses slightly worse.

## website-redesign tappable demo, 2026-12-25
- `homeScenes.test.js` 25 (new: "what can be tapped looks like it, and says a reply will come"), seoAeo + marketingBrand 18: all pass.
- Size limit raised from 28 to 29 KB: the send buttons add about 0.5 KB; cutting code comments was the only alternative.
- Fixed: the DM pop-up could sit behind the site header on small phones.

## website-redesign Instagram look, 2026-12-25
- `homeScenes.test.js` 24, seoAeo + marketingBrand 18: all pass. New checks: no payment wording on the page, comments and pop-up pass axe, Instagram story works by keyboard.
- Fixed: comments panel out of place on small phones, keyboard focus lost when the DM opened, "Comments" title invisible in light mode.

## website-redesign demo second pass, 2026-12-25
- `homeScenes.test.js` 24: new Instagram story for all four businesses; the "switch quickly" test became "nothing else can be sent while the bot answers" (design changed); buttons must be on screen on a phone and a short laptop. seoAeo, designSystemPhase1, marketingBrand pass (37).
- Size limit raised from 26 to 28 KB for the new demo.
- Fixed: faint Instagram buttons, menu too wide at 320px, window still tilted when read.
- Drive C was full, which crashed test browsers; temporary files moved to drive D.

## website-redesign homepage v3, 2026-12-25
- `homeScenes.test.js` 23, three new: every business finishes its story, switching mid-chat by keyboard leaves nothing behind, new content is on the page. All pass.
- Regression, all pass: marketingBrand 9, seoAeo 9, blogSite + designSystemPhase1 + instagramPlansUI 42, marketingBannersGroup5 6, googleLogin 10, partnerConnectUI 8. `accessibility` 9 of 11: only the known admin Health table.
- Found and fixed: layout shift 0.030 on phones (now 0.003), faint "Connected" text. One 30 s page-load timeout came from running four browser jobs at once; passes alone, twice.
- Looked at: 1280x720 dark, 820 and 390 light. Not tested: a real phone, Safari, Firefox, a screen reader, 4G load time, real graphics speed.

## website-redesign homepage v2, 2026-12-25
- `homeScenes.test.js` rewritten for the new page (20). All pass. AC4 now tests the pause button instead of "stops within 5 s" (design changed); the accessibility check waits for fades to finish.
- Regression, all pass: marketingBrand 9, seoAeo 9, blogSite 16, instagramPlansUI 7, designSystemPhase1 19, marketingBannersGroup5 6, googleLogin 10, partnerConnectUI 8. `accessibility` 9 of 11: only the known admin Health table (light and dark).
- Login suites need the `npm test` preload (`--require ./test/helpers/activateRegisteredClients.js`), or existing-account tests time out.
- Found and fixed: menu button off screen at 320px, phone off-centre, dark note card contrast, headline shade resizing with the font (layout shift 0.024), 3D not finishing on time at low frame rates.
- Looked at: 1440 light, 1366x680 dark, 820 and 390 light. Not tested: a real phone, Safari, Firefox, a screen reader, 4G load time, real graphics speed (tests use software rendering).

## website-redesign step 1, 2026-12-25
- `homeScenes.test.js` (16: AC1-AC7, opening, try-it). All pass.
- Regression, all pass: marketingBrand, seoAeo, blogSite, instagramPlansUI, designSystemPhase1, marketingBannersGroup5, googleLogin. The last two, partnerConnectUI and accessibility ran on a private embedded Postgres (googleLogin, accessibility and marketingBannersGroup5 as temporary copies on other ports).
- `partnerConnectUI`: 7 of 8; "google on partner login" is intermittent (2 of 3 repeats pass; the miss is signup.html, unchanged here, taking over 10 s to load outside scripts). Needs `ALLOWED_ORIGINS=http://localhost:4000`.
- `accessibility`: 10 of 11; the failure is the known admin Health table (dark).
- Found and fixed: headline re-wrap moved the phone layout (CLS 0.17 to under 0.02); layout jump when home.js never loads; on short laptops the reply buttons fell below the screen.
- Two tests corrected: the "no mixed chats" check matched the word "fees" in the greeting; the landing check raced the animation.
- After updating to the latest master: seoAeo passes; marketingBrand and homeScenes each had one page load time out at 30 s in a parallel run, and both tests passed when repeated. Likely slow outside files (fonts, icons), not proven; step 0 self-hosts them.
- Not tested: a real phone, Safari, Firefox, a screen reader, load time on 4G (AC2's LCP and page weight belong to step 0).

## quality-alerts, 2026-12-25
- `qualityAlerts.test.js` (5, AC1-AC5, Meta faked, browser at 1280 and 375 px). All pass.
- Found by AC5 and fixed: the notice's advice text did not wrap and widened the page.
- Regression, all pass (75): sendability suites (3), messagingTier, metaWebhookDispatch, metaWebhookEchoRouting. Also campaignFollowUp, oneSystem, apiV1TemplateMediaAndMessagingLimit (26), accessibility (CRM and site pages).
- Open, not from this work: accessibility reports the admin Health page table cannot be scrolled with the keyboard (`#panel-health-monitor .table-scroll`).

## campaign-follow-up, 2026-12-25
- `campaignFollowUp.test.js` (5, AC1-AC5, browser at 1280 and 375 px). All pass; nothing sent.
- Bug found by screenshot and fixed: the outcome bar added running totals (12 people drawn as 27). AC4 now checks its percentages.
- Regression, all pass: broadcastDetail, broadcastPacing, campaignRecipientReview (+UI), campaignVariableCheck, contactLists, homeDashboard, oneSystem.
- Tests changed: chatUiPass, firstTimeGuidance and homeDashboard waited for a redirect the invite page no longer does (since 99a5698).

## excel-import, 2026-12-25
- `excelImport.test.js` (7, AC1-AC5; the fixture was written by openpyxl) and `csvImportMapping` "UI Excel" (AC6). All pass, embedded Postgres.
- Regression, all pass: contactsCsvImport, csvContacts, contactLists, phoneDuplicates, csvImportMapping, contactsSearchImportNotes, firstTimeGuidance, chatUiPass.

## instagram-automation-engine, 2026-12-25
- `igFlowEngine` (75), `igAutomationDrafts` (29). Embedded Postgres, Meta faked.
- Independent QA: 12 findings in round 1, fixed with a test each; round 2 found one more (an automation paused while its people were being moved to another one came back), fixed with a test.
- Known, accepted: a person who answers the old automation in the same moment a new one is refused by Instagram loses that one answer.
- Regression: full suite. Failures that are the same without this change: `templateLanguageHardcodeFixes`, `tenantIsolation` #3, `teamInviteFallbackAndRemove`, `themeAndVisualRefresh` AC4, `settingsRedesign` webhook (expects 4 events, now 6), `chatUiPass` team member tests, `firstTimeGuidance` and `homeDashboard` Agent, `errorDialogUI` list, `adminSummaryRedesign` onboarding, `aiFlowBuilder` AC3, `chatsLastAgentReplyAt` source scan, `partnerActionLinks` AC12, `accessibility` admin pages.
- Tests changed: `instagramSafety` rollback test rolls back newer migrations first; `instagramUI` settings expects the new default of 100 an hour.

## message-paragraphs, 2026-12-25
- `flowMediaUpload` AC3 + AC8, `inboxMessageCardsUI` last test. All pass.
- Regression, all pass: mc3FlowSteps (+UI), automationVariables, whatsappQuickWinsUI, instagramBuilderRepairsUI, oneSystem. Test changed: `mc3FlowStepsUI` finds the team message as a textarea.

## flow-media-upload, 2026-12-25
- `flowMediaUpload.test.js` (7, AC1-AC7), storage and sends faked. All pass.
- Regression, all pass: mc3FlowSteps (+UI), mc1FlowTagsFieldsUI, flowValidation, mc6InstagramFlows, instagramFiles, automationOptOut, automationHumanTakeover, automationBlockedAccount, hubApiMediaMessages. Also instagramSafety, automationRunSafety, automationVariables after merging.
- Test changed: `flowSendForm` lacked the stand-in for contact field values added in automation-fix-plan A4 (failed on master before this change).

## instagram-safety, 2026-12-25
- `instagramSafety` (49), `automationRunSafety` (29, races on two connections, restarts, WhatsApp and Instagram), `instagramBuilderRepairs` (7), `instagramBuilderRepairsUI` (10). All pass, embedded Postgres, Meta faked.
- Independent QA found six cases before release, fixed with a test each except the last: a STOP word used as a button label, a question that offers the word "agent", a restart in a team alert before the first text, a past comment held in the last moment, a lost STOP after a person replied, the last edit on closing the editor (code only).
- Regression, all pass: every Instagram, flow, rule, sequence, AI-step, webhook, consent and Hub API automation suite, and their screens.
- Tests changed: `mc6InstagramFlows` AC4 expects the new button payload and still taps the old one; `flowSendForm` and `templateLanguageHardcodeFixes` lacked a stand-in for a check added in automation-fix-plan A1 (failed before this change too).
- Known, not from this change: `accessibility` admin Health (2), `themeAndVisualRefresh` AC4 (white play button on a photo, inbox cards).

## inbox-message-cards, 2026-12-25
- `inboxMessageCardsUI.test.js` (8, AC1-AC8), looked at in light, dark and 375px. All pass.
- `inboxMediaAndUnsupportedUI` AC7 rewritten: a photo now opens by itself, so there is no View button to click.
- Regression pass: inboxSharedContentUI, hiddenPhoneNumbersUI, themeAndVisualRefresh, displayNameChangeUI, aiAgentUI, oneSystem. Same failures as before this change: chatUiPass 2, 3, 5, 9; firstTimeGuidance team invite; accessibility admin Health table.
- Found and fixed: a redraw while a photo was loading fetched it twice.

## inbox-shared-content, 2026-12-25
- `inboxSharedContent.test.js` (5, AC1-AC5), `inboxSharedContentUI.test.js` (2, AC6-AC7), embedded Postgres. All pass. Migration 163 run up, down, up.
- Regression, all pass: inboxMediaAndUnsupported (+UI), hiddenPhoneNumbers (+UI), webhookForwarding, metaWebhookDispatch, metaWebhookEchoRouting, coexistenceEchoIngestion, apiV1, chatsLastInboundAt, publicApiDocs, partnerApiFixes, undeliveredLoginCodes, optInKeywordPhase4, messagesApiKeyAttribution, aiAgentEnqueue, whatsappQuickWins, oneSystem.
- `accessibility`: every CRM page and dialog passes; the 2 known admin Health table failures are not from this change.
- Found and fixed: the Hub API returns raw message rows and would have exposed the new column.

## partner-lead-pages, 2026-12-25
- `partnerLeadPages.test.js` (6, AC1-AC6), embedded Postgres, Meta faked. All pass.
- Regression, all pass: leadAds, leadAdsUI, partnerPlan, partnerActionLinks, partnerApiFixes, publicApiDocs, socialAccess, socialWebhook, webhookForwarding, instagramPage.
- `publicApiDocs` AC5 already failed before this change (`account_blocked` undocumented); fixed in the docs page.

## instagram-past-comments, 2026-12-25
- `instagramPastComments.test.js` (53), `instagramPastCommentsStress.test.js` (50), `instagramPastCommentsUI.test.js` (18, API mocked), `instagramPastCommentsE2E.test.js` (18, real screen + real server): all pass. 17 related Instagram/automation files pass too. Meta faked.
- Found and fixed: a second send after a crash + Stop + Send; import deadlock losing comments; older comment used after the newest was answered; two DMs when a live comment arrived mid-send; share reset by deleting the rule; list slow (14.5 s) right after a big import; a rule taking comments another rule answers; unticked people ticked again when the list reloaded itself; progress off screen on a phone; no Stop for a second manager.
- `aiHandoverPauseOffer` AC6 was unstable before this change too (2 of 3 runs failed on the old code): test DMs a few ms after our send looked older than it (Node vs Postgres clock). The test now waits 50 ms.
- Failing the same way without this change: `accessibility` (2, admin Health scrollable table), `firstTimeGuidance` (1, team invite redirect).
- Accepted: two server processes at once can pass the limit by a few sends (no duplicates).

## instagram-ready-made, 2026-12-25
- `instagramFiles.test.js` (AC1-AC7) and `instagramUI.test.js` (AC8). Meta and storage faked.
- Found: with everything on, one person uses up to 7 automatic replies, and the default limit is 30 an hour. Tests raise the limit; clients are told in the feature doc.

## instagram-file-gates, 2026-12-24
- `instagramFiles.test.js` "Gates AC1-AC6" (22 in the file) and the rule form test in `instagramUI.test.js` (AC7). Meta and storage faked.
- Regression: instagramRich, igAutomation, instagram, mc6InstagramFlows, mc6bInstagramContactLink, instagramUI.

## instagram-rotating-replies and the PDF page, 2026-12-24
- `instagramFiles.test.js` (18: Turns AC1-AC3, Comment file AC1-AC9), `pdfViewerUI.test.js` (AC10), `instagramUI.test.js` (16, Turns AC4). All pass. Auratel's real PDF checked at phone size: 3 pages.
- Regression, all pass: instagramRich, igAutomation, instagram, instagramPage, mc6InstagramFlows, oneSystem, designSystemPhase1, mc6InstagramFlowsUI (except the Visual Editor test, which needs the editor build). Several files at once overload this PC (timeouts, EPERM on temp folders); re-run singly.

## attach file blank page, 2026-12-24
- `instagramUI.test.js`: "attaching a file never scrolls the app off the screen; no page can" (focuses every control on every page) and "Save waits for the file upload". The first failed before the fix with the app moved 551px. File passes 17/17.
- Regression: accessibility, chatUiPass, comingSoonPages, confirmPromptGroup23, firstTimeGuidance, homeDashboard, modalInnerScrollGroup4, oneSystem, sessionSwitchUI, settingsRedesign. Remaining failures (Agent login, admin sign-in, dialog axe, webhook form) are the same without this change.

## instagram-comment-rule-files, 2026-12-24
- `instagramFiles.test.js` "Comment file AC1-AC6" and the rule form test in `instagramUI.test.js` (AC7); Meta and storage faked, throwaway Postgres. Two older checks changed because the behaviour changed on purpose: comment rules may now carry a file, and show the File field.
- Regression: instagramRich, igAutomation, instagram, instagramPage, mc6InstagramFlows, mc6bInstagramContactLink, instagramUI.

## session-switch, 2026-12-23
- `sessionSwitchUI.test.js` (7) maps to AC1-AC6 plus a staff login; throwaway Postgres, real browser. All pass. On the code before the fix AC1, AC2 and AC4 fail.
- Regression: all 84 test files that open a page or read its files, then the affected ones again after the rebase (crossTabTenantIsolation, partnerPlanUI, partnerConnectUI, instagramUI, instagramPlansUI, comingSoonPages, renewalCheckUI). Found and fixed: designSystemPhase1 reads the exact sidebar CSS line, which this change had split.
- Fail on earlier commits too, not fixed here: chatUiPass (2, 3, 5, 9), errorDialogUI details dialog, settingsRedesign webhook form (all three re-run on the old code), firstTimeGuidance and homeDashboard Agent login, accessibility admin Health, adminSummaryRedesign onboarding tiles (listed in earlier entries).

## hidden-phone-numbers, 2026-12-23
- `hiddenPhoneNumbers.test.js` (14) and `hiddenPhoneNumbersUI.test.js` (2) map to AC1-AC11; Meta faked, local Postgres. All pass. Migration 151 run up, down, up.
- `metaWebhookDispatch`: its example of a failed write was a message without `from`, now a supported case; it uses a NUL character instead. Same assertions.
- Regression, all pass (about 440 tests): webhook, echoes, calls (server and browser), consent, Hub API, flows, sequences, Instagram link, campaigns, forms, CSV import, phone duplicates, contacts delete, oneSystem, publicApiDocs.

## undelivered-login-codes, 2026-12-23
- `undeliveredLoginCodes.test.js` (6) maps to AC1-AC7; throwaway Postgres, local webhook receiver, browser check of Home and the chat. All pass. Migration 153 run up, down, up.
- Regression, all pass: webhookForwarding, sendRetryQueue, partnerConnect, metaWebhookDispatch, messagesApiKeyAttribution, publicApiDocs, apiV1, leadAds, partnerApiFixes, hiddenPhoneNumbers, apiV1AuthenticationTemplateSend, oneSystem, needsPersonAlert.
- 6 tests in chatUiPass (2, 3, 5, 9), homeDashboard (Agent login) and settingsRedesign (webhook form) fail, and fail the same on the commit before this one. Not fixed here.

## ticket-notifications, 2026-12-24
- `ticketNotifications.test.js` (5) maps to AC1-AC5; Resend and Meta faked, throwaway Postgres. All pass.
- Regression, all pass: supportPanel, adminUiRedesign, oneSystem, paymentNotifications, alertingConfigAndTestAlert, partnerPlan. paymentReminder does not start (it needs the shared database guard lifted, known).

## instagram-default-off, 2026-12-23
- `instagramAdminSwitch.test.js` (7: AC1, AC9), `instagramPlans.test.js` (10: AC10), `instagramPlansUI.test.js` (7). All pass; throwaway Postgres.
- Instagram suites now create accounts with Instagram on (one line of setup), since the default is off. No assertion was weakened.
- Regression, all pass: instagram, instagramFiles, instagramPage, instagramPostPicker, instagramRich, instagramUI, igAutomation, mc6 and mc6b (API), aiHandoverPauseOffer, needsPersonAlert, socialAccess, comingSoonPages, sessionSwitchUI, adminUiRedesign, unpaidSignupBlock, renewalCheck, partnerTrial.
- Still failing, as before this change: homeDashboard (Agent login), and the two Visual Editor tests in the mc6 and mc6b UI suites (the editor is not built in this folder).

## instagram-locked-page, 2026-12-23
- `instagramPlansUI.test.js` (7) covers AC7 and AC8 of instagram-admin-switch; `instagramAdminSwitch.test.js` (6) checks the Clients list mark. All pass.
- Regression, all pass: instagramPlans, socialAccess, instagramUI, comingSoonPages, oneSystem, themeAndVisualRefresh, adminUiRedesign, supportPanel.
- Still failing, not caused by this: accessibility (admin Health table, light and dark) and settingsRedesign (webhook form).

## instagram-admin-switch, 2026-12-23
- `instagramAdminSwitch.test.js` (6 tests, API and one admin UI) maps to AC1-AC6; throwaway Postgres, Meta faked. All pass.
- A code review found three gaps, fixed and tested: a bot flow waiting on a delay still sent after switch-off, "needs a person" alerts stayed stuck, and a repeated payment confirmation undid a later switch-off.
- Changed because the behaviour changed: `socialAccess`, `comingSoonPages`, `instagramPlans(UI)` switch the account off in the database instead of using `SOCIAL_CLIENTS`.
- Regression, all pass: instagram(UI/Files/Rich/Page), igAutomation, mc6InstagramFlows, mc6bInstagramContactLink, needsPersonAlert, aiHandoverPauseOffer, socialWebhook, leadAds(UI), partnerPlan(UI), partnerConnect, partnerTrial, partnerActionLinks, renewalCheck, unpaidSignupBlock, clientSuspensionPaywall, couponSirah1year, onboardingServerSideDiscovery, adminRoleEnforcement, adminUiRedesign, undeliveredLoginCodes, oneSystem, api.
- Not caused by this change: firstTimeGuidance and homeDashboard Agent login and the settingsRedesign webhook form (fail on earlier commits too); adminSummaryRedesign onboarding tiles needs a stuck client, which an empty test database does not have.

## instagram-plans, 2026-12-23
- `instagramPlans.test.js` (9) and `instagramPlansUI.test.js` (5) map to AC1-AC11; Razorpay and Meta faked, throwaway Postgres. All pass.
- Changed because the behaviour changed: `partnerPlan` AC6 (an unpaid checkout no longer unlocks a plan), `comingSoonPages` (Instagram badge), `settingsRedesign` and `googleLogin` (3 plans, not 1), `firstTimeGuidance` (setup status has 3 Instagram fields), `seoAeo` (plan ids with spaces). `mc6InstagramFlowsUI` read the database before the save finished; it now waits.
- Regression, all pass: partnerConnect(UI), partnerPlan(UI), partnerTrial, partnerActionLinks, couponSirah1year, renewalCheck(UI), unpaidSignupBlock, clientSuspensionPaywall, api, teamMemberAuth, hiddenPhoneNumbers(UI), instagram(UI/Files/Rich/PostPicker), socialAccess, leadAds(UI), mc6InstagramFlows, mc6bInstagramContactLink, setupAgent, marketingConsentAttestation, publicApiDocs, seoAeo, marketingBrand, oneSystem, supportPanel, adminUiRedesign, themeAndVisualRefresh.
- Fail the same on the commit before this one, not fixed here: partnerApiFixes (4), chatsLastAgentReplyAt source scan, settingsRedesign webhook form, firstTimeGuidance and homeDashboard Agent login, accessibility admin Health, the two Visual Editor UI tests (editor not built in this checkout). messagingServiceCoexistence gives no result on either.

## inbox-media-and-unsupported, 2026-12-23
- `inboxMediaAndUnsupported.test.js` (9) and `inboxMediaAndUnsupportedUI.test.js` (5) map to AC1-AC9; Meta faked, local Postgres. All pass.
- Regression, all pass: partnerApiFixes, webhookForwarding, metaWebhookDispatch, metaWebhookEchoRouting, customerLocation, optInKeywordPhase4, consentHardeningPhase1, chatsLastInboundAt, apiV1, publicApiDocs, marketingBrand, messagesApiKeyAttribution, aiAgentEnqueue, whatsappQuickWins(UI), oneSystem.
- `chatUiPass` 2, 3, 5 and 9 (team login) fail, and fail the same on the commit before this one. Not fixed here.

## partner-marketing-consent, 2026-12-23
- `partnerMarketingConsent.test.js` AC1-AC11: 11 acceptance criteria, all pass. Migration 150 run up, down, up on a fresh local Postgres.
- Regression, all pass: publicApiDocs, marketingBrand, marketingConsentAttestation, partnerConnect, partnerPlan, partnerActionLinks, partnerTrial, partnerApiFixes, hubApiIdempotency, apiV1, renewalCheck, consentHardeningPhase1/2, optInKeywordPhase4.
- `partnerConnect` AC2 failed before this change too: it expected Lead Ads off for an unconnected account, out of date since 3461c5f turned them on for everyone. Test line corrected.

## consent-answer-words, 2026-12-21
- `consentAnswerWords.test.js` AC1-AC5: 5/5. Mutation check: against the old word lists 3 of 5 fail.
- Regression on a local embedded Postgres (npm test's activate helper): optInKeywordPhase4, consentHardeningPhase1/2, consentTracking, marketingConsentAttestation, consentAnswerWords: 40/40. `optInKeywordPhase4` test 1 changed: it asserted "yes" opts in, which was the bug.
- Revert script on the local DB with 4 seeded contacts: yes-only -> unknown (+audit_log), STOP+yes -> opted_out, earlier CSV opt-in and later START unchanged; second run finds nothing.
- Production dry run: 1 back to opted out, 19 back to no recorded choice; 11 kept (earlier CSV/Hub API opt-in).

## partner-action-links, 2026-12-21
- New `partnerActionLinks.test.js`, 10 tests AC1-AC10 (feature doc): link from a 402 account, rest of the API still 402; bad purpose 400, `no_plan` 409, no key 401; `social_not_enabled` 403; link info + no-store, bad/expired/wrong-purpose token 404; checkout order for 2500 INR with pending subscription + invoice, bad signature 400 keeps the link, valid one activates and uses it up; another account's order 404; Facebook link state carries account + link, cancel keeps the link, connect returns `#fb=connected&n=1`; CRM Lead Ads callback unchanged. Razorpay and Meta faked. 10/10.
- Docs drift check (`publicApiDocs`) failed first on the new endpoint and its 3 error codes; documented, 7/7.
- Regression (apiV1, clientSuspensionPaywall, ctwaAdMetrics, hubApiIdempotency, instagram, instagramFiles, instagramRich, leadAds, marketingBrand, partnerApiFixes, partnerConnect, partnerPlan, seoAeo, socialAccess, unpaidSignupBlock): all pass.
- UI: accessibility (new page passes axe light + dark; admin Health `scrollable-region-focusable` failure is the known pre-existing one), leadAdsUI, partnerPlanUI, partnerConnectUI, unpaidSignupBlock: pass after the payment-service tidy (28/28).
- Migration 146 up/down/up on the local DB.

## hub-api-idempotency, 2026-12-21
- New `hubApiIdempotency.test.js`, 8 tests mapped to the feature doc's ACs: same key+body sends once and replays; other body 422; in flight 409; 4xx replayed, 5xx frees the key (Meta called twice); another API key unaffected; no header unchanged, bad header 400; expired key reusable; 3 concurrent identical requests send once. 8/8.
- Migration 145 up/down/up on the local DB.
- Regression: publicApiDocs, apiV1, apiV1ErrorShape, apiV1ErrorHandler, sendRetryQueue, partnerApiFixes, apiV1AuthenticationTemplateSend, messagesApiKeyAttribution, hubApiParamsAndRejections, hubApiPhoneValidation (+ the new file): 76/76.

## partner-api-fixes 5 (template id in status webhook, leads error shape), 2026-12-21
- `partnerApiFixes.test.js` +2 tests (one matching template forwards its `wasi_template_id`, unknown is null, status still updated; leads 403 `error.code`). 6/6.
- Regression: templateStatusUpdateLanguageScoping, webhookForwarding, socialAccess, publicApiDocs, partnerPlan, metaWebhookDispatch, templateCategoryChange: 44/44.

## partner-api-fixes 2-4 (status id, partner revoke, customer files), 2026-12-21
- New `partnerApiFixes.test.js` (4 tests: status id known/unknown; document forwarded with `message.media` and downloaded by Wasi id and by WhatsApp id, another account's key 404, Meta failure 502, older than 29 days 410; text message keeps its exact forward keys and 404 `media_not_found`; revoke: wrong secret 401, plain client key untouched, partner key 401 after, webhook removed, repeat ok). 4/4.
- Regression: webhookForwarding, metaWebhookDispatch, publicApiDocs, sendRetryQueue, partnerConnect, partnerPlan, customerLocation, hubApiMediaMessages, apiV1, apiV1ErrorShape, apiV1ErrorHandler, metaWebhookEchoRouting, coexistenceEchoIngestion, partnerApiFixes: 112/112.
- Found on the way: an earlier regression run stalled because `chatsRepo.insertInbound` already wrote `messages.media` before migration 144 was applied to the test DB (every inbound webhook 500'd). Apply 144 before deploying this code.

## partner-api-fixes 1 (rate limit per key), 2026-12-21
- apiV1ErrorShape (rate-limit tests rewritten: the old one asserted the per-IP bucket this change replaces), apiV1, publicApiDocs: 35/35.

## partner-plan fix (no self-made keys), 2026-12-21
- partnerPlan AC4 now expects 403 `plan_api_only` on `GET`/`POST /api/api-keys` for an API-only account. 39/40 across partnerPlan{,UI}, partnerConnect{,UI}, apiKeysSelfServe, settingsRedesign; the 1 failure is the known stale "Sending 4 events" test.

## partner-connect, 2026-12-21
- partnerConnect.test.js 8/8 (AC1 exact redirect, AC2 code -> key + webhook + Lead Ads on, deny, AC3 replay revokes, bad secret/expired/mismatched/webhook host, payment/WhatsApp/webhook-replace checks, AC5 disconnect, AC6 nothing logged) and partnerConnectUI.test.js 4/4 (bad link page, log in -> Allow -> back with a code that exchanges, new account sees only the Zeedra plan and checkout sends the connect request, Settings > Developer Disconnect). Private embedded Postgres :5546; migration 143 rolled back and re-applied.
- partnerPlan AC2 updated: the partner name alone no longer passes the checkout guard (deliberate tightening).
- Regression 133/137 (partnerPlan{,UI}, unpaidSignupBlock, api, settingsRedesign, accessibility, apiKeysSelfServe, clientSuspensionPaywall, leadAds, socialAccess, marketingBrand, oneSystem, publicApiDocs, googleLogin, webhookForwarding). The 4 failures are the same pre-existing ones listed under partner-plan.

## partner-plan, 2026-12-21
- partnerPlan.test.js 6/6 (AC1-AC6) and partnerPlanUI.test.js 2/2 (API-only page on login, and the 403 fallback when login lacks the flag), private embedded Postgres :5546 with migration 142 (applied, rolled back and re-applied).
- Regression 114/118 across clientSuspensionPaywall, ctwaAdsPage, googleLogin, instagramPage, leadAds, leadAdsUI, socialAccess, teamMemberAuth, unpaidSignupBlock, api, settingsRedesign, accessibility, hubApiTemplateEditDelete. The 4 failures are not this change:
  - googleLogin "coupon (UI)": fails identically with this change's code set aside. `server/.env` holds real Razorpay keys, so checkout succeeds and the "no keys" warning it waits for never shows. It also creates a real ₹1 Razorpay order (unpaid, harmless). The test should delete the Razorpay env like partnerPlan.test.js does.
  - settingsRedesign webhook: expects "Sending 4 events"; there are 5 since `lead.received` was added. Stale test.
  - accessibility admin pages (light, dark): `scrollable-region-focusable` on the admin Health monitor table. Admin was not touched here (admin/index.html has another session's uncommitted change).

## hub-api-template-edit-delete, 2026-12-21
- hubApiTemplateEditDelete.test.js 8/8 (private embedded Postgres :5546, all 141 migrations, Meta faked): AC1-AC6 plus orphaned and disconnected cases.
- Regression 60/60: publicApiDocs (new endpoints and codes documented), templateEdit, templateDelete, apiV1TemplateMediaAndMessagingLimit, apiV1, templateApprovalGuard.
- First apiV1 run failed only because the private DB was not seeded (`seed.js`), not a code fault.

## blog-site + first 10 posts, 2026-12-16
- blogChecks 8/8, blogSite 16/16, blogDraft 6/6 (Claude API stubbed), seoAeo and marketingBrand green (46 total). No database.
- New: AC7b axe A/AA on every real post + `/blog`, light 1360px and dark 390px, plus a horizontal-overflow check; AC5b empty topic is 404 and has no chip; AC12 the routes run with `marked` made unloadable (production is `npm ci --omit=dev`).
- Bugs the tests found and fixed: `.blog-layout` overrode the 900px stacking rule, so every post scrolled sideways on phones; Markdown checklists rendered unlabelled checkbox inputs (now drawn boxes); a long inline code word overflowed at 390px (inline code now wraps); `require('marked')` at module top would have crashed the production server; a relative `distDir` broke `res.sendFile`; build crashed with EPERM on Windows when `blog/dist` was open (now empties the folder).
- Landing page (nav Blog link): axe clean light/dark/390px by a direct run. `accessibility.test.js` not run: it needs a TEST_DATABASE_URL.
- Content: 10 posts each fact-checked against Meta's pages, product-checked against the code, SEO-checked against current top results by a separate reviewer agent; corrections listed in CHANGELOG.

## csv-import-mapping follow-up (unreadable names), 2026-12-14
- csvContacts.test.js +1 (all-"?" name -> number, "Ravi ????" -> "Ravi", "What?" kept),
  csvImportMapping.test.js 10/10 (+AC9 existing name kept / new contact gets its number /
  not a rejected row, +UI AC10 popup "1 name could not be read").
- Regression 75/75: csvContacts, csvImportMapping, contactsSearchImportNotes,
  phoneDuplicates, contactsCsvImport, contactLists, broadcastPacing, contactsDelete.
- Run on a fresh private embedded Postgres (port 5544, UTF-8, all migrations to 140): the
  shared local DB on 5432 had been rolled back to migration 117 by another session (no
  `leads` table, so the merge tests failed there). A first private DB created with the
  Windows WIN1252 encoding failed the emoji tests; recreated as UTF-8.

## csv-import-mapping, 2026-12-14
- csvImportMapping.test.js 8/8 (local Postgres): AC1 column guesses; AC2 preview points at an
  existing field; AC3 renamed columns, new field created, values saved, empty cell skipped,
  tag for everyone; AC4 update existing off keeps / on replaces / empty never erases; AC5 a
  value that does not fit its field type is listed, contact imports; AC6 missing field, no
  phone, bad JSON refused with nothing written; AC7 Agent cannot create a field, can fill
  one; UI AC8 guesses, two phones refused, import, choices remembered.
- Bug found by the tests and fixed: "Student Name" was not guessed as the name column (the
  rule only knew full/customer/contact/lead/first name); now any "... name" except company,
  course, father, last, user and similar.
- Regression: contactsSearchImportNotes (updated for the window and the new summary),
  phoneDuplicates, csvContacts, contactsCsvImport, contactLists, broadcastPacing,
  contactsDelete, oneSystem, consentHardeningPhase2 green; accessibility: every CRM page
  and dialog green. Failures not caused by this change: chatUiPass team-member tests 2, 3,
  5, 9 (fail the same on a clean HEAD copy) and the admin axe check (Health / Payment
  Reminders table scroll areas, admin files not touched here).

## mc-7b-intent-triggers, 2026-12-14
- mc7bIntentTriggers.test.js 14/14 (own embedded Postgres, migrations incl. 140; model,
  WhatsApp send and the AI assistant queue stubbed; messages go in through
  flowEngine.evaluate): AC1 a 20-case English/Tamil/Tanglish eval routes each message to
  its rule or none (one model call each; the prompt lists meanings, examples, "data, not
  instructions"), the webhook returns intent_pending without waiting and the assistant is
  queued once, after the check; AC2 zero model calls for a number not allowed, no consent,
  cap reached, suspended account, allowlist unset, and no intent check when a keyword rule
  matched, a flow is running or the message is not text; AC3 no match -> "*" replies,
  then the assistant is queued with "nothing engaged"; AC4 one ai_replies row per call
  (intent_matched, cost), replies_used +1, a cache hit (normalised text) answers in the
  webhook with no call and no row, editing a rule changes the cache key; edges: model
  error -> intent_failed, not cached or counted, falls to "*"; a newer customer message
  makes the check stale; a matched flow rule starts its flow; a gate error still lets "*"
  reply; route: meaning + 3-5 examples, up to 10, pilot and consent needed only when
  enabled, keyword/intent switches never reuse the old text.
- mc7bIntentTriggersUI.test.js 1/1 (browser): the drawer shows the meaning fields for
  "A message means something (AI)", refuses 2 examples without a request, saves 3 (blank
  lines dropped) turned off in one POST, the list shows "Means: ...", reopening fills it.
- Bugs found by the tests and fixed in the feature: the stale check compared a JS Date
  (milliseconds) with Postgres microseconds, so every message looked newer than itself
  and nothing ever replied (compared in SQL now); an intent gate error would have
  blocked "*" (now falls through).
- Regression, 55 files one at a time on the local Postgres (MC-7a's 53 plus the two
  above): 474 pass, 2 fail = the pre-existing admin axe pair (accessibility.test.js; CRM
  pages and dialogs incl. the new fields pass). Rule-engine and API-docs files re-run on
  the final code: all green.

## mc-7a-flow-ai-step, 2026-12-14
- mc7aFlowAiStep.test.js 12/12 (own embedded Postgres, migrations incl. 139; model and
  WhatsApp send stubbed): AC1 classify follows the picked outcome, "none" -> No outcome
  fits, model error -> Failed + step_failed row; extract saves a valid city, skips an
  invalid date, continues; answer sends through the normal send path with the
  assistant's knowledge, NEEDS_HUMAN and practice mode send nothing and take Failed;
  AC2 zero model calls for a number not allowed, allowlist unset, no consent, no key,
  cap reached, and none while the webhook starts the flow; AC3 replies_used +1, activity
  counts flow steps and cost; AC4 activation refuses a missing Failed branch, an
  unrouted outcome, no allowlist, no consent; Instagram flow refuses the step; a message
  arriving while the step waits takes no branch (AI assistant stays silent).
- mc7aFlowAiStepUI.test.js 2/2 (browser): List view builds classify and extract steps,
  offers Outcome / No outcome fits / Failed branches and maps a typed outcome name to its
  id, hides the step on Instagram; Visual Editor palette (WhatsApp only), outcome rows,
  branches switch with the mode.
- Bugs found by the tests and fixed in the feature: an outcome branch was refused with
  "not one of this randomizer's paths" wording (message now names the AI step); an AI
  step could get two "Failed" branches (now one per outcome, like a condition).
- Regression, 53 files one at a time on the local Postgres (same 50 as MC-6b plus
  mc6bInstagramContactLink{,UI} and openaiProvider): 459 pass, 2 fail = the pre-existing
  admin axe pair (accessibility.test.js). mc6InstagramFlowsUI's expected list of steps
  hidden on Instagram now includes ai_step (test updated: the step is WhatsApp-only by
  design); on the rerun it once failed reading the new flow row before it was visible
  (line 88, a timing flake in that test), then passed 3/3 twice.

## mc-6b-instagram-contact-link, 2026-12-14
- mc6bInstagramContactLink.test.js 10/10 (own embedded Postgres, migrations incl. 138;
  Meta faked): number parsing (91 added, typed country code kept, Singapore +65 8
  digits, bare non-Indian 10 digits refused); AC3 step refused on a WhatsApp flow,
  dead-end/empty question flagged, Instagram delay over 23h refused (23h and WhatsApp
  delays fine); AC4 new number -> contact created and linked, tag step after it tags
  the contact, a later run reuses the link, inbox shows contact + flow; existing number
  -> not linked, tag skipped, no second contact, inbox suggests it, link/unlink via
  PUT with audit rows; link refuses another account's contact, bad id, unknown chat;
  re-ask once then timeout branch, AI silent; no timeout branch -> run ends; linked chat
  keeps its link on a new number; contact delete unlinks; merge moves the link; runner
  timeout on the question.
- mc6bInstagramContactLinkUI.test.js 2/2 (browser): Add Step offers the step only on
  Instagram flows and saves question/retry/timeout; Visual Editor palette likewise;
  inbox flow badge, "Link to <name>", Unlink.
- Bugs found by the tests and fixed in the feature: the re-ask lookup compared a
  timestamp with an untyped parameter (cast added); "+65 9123 4567" was refused (typed
  country code now allows 10 digits).
- Regression, 50 files one at a time on the local Postgres (flow*, automation*,
  aiFlow*, aiAgent*, mc*, botFlow*, ig*/instagram*, sequence*, phoneDuplicates,
  contactsDelete, contactsBulkTags, apiV1Automation, metaWebhookDispatch,
  webhookForwarding, accessibility, publicApiDocs, whatsappQuickWins*, segmentBuilderUI,
  optInKeywordPhase4, comingSoon*): 437 pass, 2 fail = the pre-existing admin axe pair
  (accessibility.test.js, unchanged since MC-5). phoneDuplicates first failed only
  because the local database lacked migration 138; 6/6 after migrating it.

## mc-6a-instagram-flows, 2026-12-14
- mc6InstagramFlows.test.js 12/12 (own embedded Postgres, all migrations incl. 137;
  Meta faked): matchRule (story mention, DM keyword before "*", "*" only when allowed,
  comments unchanged); AC3 channel rules (WhatsApp-only steps refused on an Instagram
  flow, opt-in flagged, WhatsApp rule refuses an Instagram flow, Go to Flow across
  channels flagged); AC2 rule checks (Instagram flow required, comment flow must start
  with text, DM rule with a post refused, story mention saved as "*"); AC1 comment ->
  private reply -> rests -> DM continues; buttons as quick replies with payload ids,
  tap and typed label both pick; story mention; DM "*" once per 24h after keyword
  rules; AI and "*" silent while a flow waits; tag step skipped and logged without a
  linked contact; AC5 paused account stops the run on the runner's next step (skipped
  send, chat flagged); runner sends after a delay; migration 137 constraints.
- mc6InstagramFlowsUI.test.js 3/3 (browser): New Flow channel choice, Instagram badge,
  Add Step hides send_template/form/list and set_opt_in; Visual Editor palette and Go
  to Flow list filtered; Instagram rule drawer "Start a bot flow" (only Instagram flows
  listed, draft shown, list switch keeps the flow) and story mention without keywords.
- Root cause found by the regression: the "DM continues a run resting on a send step"
  branch also caught WhatsApp runs (flowEngineRunToRest.test.js failed). Fixed in the
  feature: the branch now applies to Instagram runs only.
- Test changed on purpose: igAutomation.test.js no longer expects a DM "*" rule to be
  refused (it is the approved MC-6 catch-all). A DM rule with a post is still refused
  (the refusal had been dropped while building; restored).
- Regression, 61 files run one at a time (flow*, automation*, aiFlow*, aiAgent*, mc*,
  botFlow*, broadcast*, consent*, ig*/instagram*, bulk tags, Hub API automation, quick
  wins, public API docs, metaWebhookDispatch, webhookForwarding, campaign review,
  segment builder, opt-in keyword, accessibility): all pass except the known
  accessibility.test.js admin axe pair (pre-existing, see mc-5). aiFlowChangeUI and one
  aiAgentUI test failed in the first run only because another session's test held port
  4000 at the same time; both passed when re-run with the port free. Flow, mc and
  Instagram engine files re-run after the fix: all pass.

## contacts-delete, 2026-12-14
- contactsDelete.test.js 8/8 (local Postgres, :4000): AC1 single delete removes the
  contact, its tags and field values, keeps the chat (contact_id null), one audit row,
  second delete 404; AC2/AC3 bulk deletes 2 of 3 (opted-out skipped, duplicate id deduped),
  one audit row; AC3 single delete of an opted-out contact 409, consent history kept; AC4
  Agent 403 on both routes; AC5 other client 404 / deletes 0, empty or bad ids 400; AC6
  the same number written again re-links the old chat (one chat per number); UI panel
  delete + bulk delete with confirm, toast says opted-out kept, selection cleared; UI Agent
  sees neither button.
- First UI run failed on the test itself: `waitForSelector(sel, { hasText })` ignores
  `hasText` and matched the earlier toast. Changed to `.toast:has-text(...)`; the
  assertion is unchanged.
- Regression (impact map: findOrCreateByContact callers, contacts routes): contactsBulkTags,
  broadcastPacing, apiV1, webhookForwarding, contactsCsvImport, contactTimeline,
  consentHardeningPhase2, broadcastDetail, chatAssignment, mc5Sequences,
  metaWebhookDispatch all pass (87/88). The 1 failure, flowEngineRunToRest "target of a
  matched edge deleted", loads neither changed file; it exercises flowEngine.js and
  contactFlowStateRepo.js, which another session is editing (uncommitted MC-6 work).

## mc-5-sequences, 2026-12-14
- mc5Sequences.test.js 10/10 (no DB, clock passed in): AC1 3 steps each sent when due,
  params from the contact, next due = delay after the previous, then completed; AC3 a
  sent or in-flight step is never sent again; AC4 >24h overdue skipped and logged, 23h
  still sent; send window waits for the next India-time start; AC2 opted-out contact
  stopped (also when the send guard refuses); pending/missing template pauses with the
  reason; other errors retry 1h x3 then skip; paused / archived sequence; AC5 flow step
  enrols / removes / refuses a non-active sequence; validation flags missing, deleted,
  archived sequences.
- mc5SequencesUI.test.js 7/7 (local Postgres, migration 136): step checks against real
  templates (unmapped param, pending, missing, bad window), on needs valid steps, no
  enrol into a draft, never enrolled twice; AC3 six concurrent claims, one wins; AC1
  real claimDue + runner sends step 1, logs the message id, schedules step 2, lease
  stops a second claim; AC2 consentRepo opt-out stops the enrolment in the same
  transaction; resume; drawer loads/saves steps (wait, param, window, status On),
  refuses a step without a template; Contacts bulk bar enrols; flow List view offers
  Add to Sequence.
- mc4RuleTriggersUI.test.js 4/4 re-run with the new hidden-picker checks (found while
  building MC-5: `.form-group{display:flex}` beat `hidden`; fixed in index.css).
- Test-only fixes: wrong column name (`enrolled_at`), and the drawer's existing
  discard-typed-input confirm had to be accepted. Runner and routes unchanged.
- Regression (local Postgres, 46 files: flow*, automation*, aiFlow*, mc*, botFlow*,
  broadcast*, consent*, bulk tags, Hub API automation, quick wins, public API docs,
  metaWebhookDispatch, campaign variable/recipient review, segment builder, opt-in
  keyword, accessibility): 366/368. The 2 failures are accessibility.test.js "every
  admin page passes axe" (light, dark): scrollable-region-focusable on the Health and
  Payment Reminders tables. Pre-existing, not MC-5: same result with HEAD's index.css
  swapped in, and MC-5 changes nothing else admin loads. Likely data-driven (rows in
  the local DB make those tables scroll). Open: give those .table-scroll regions
  tabindex="0" + a label.
- Migration 136 applied, rolled back and re-applied locally.

## mc-4-triggers, 2026-12-14
- mc4RuleTriggers.test.js 11/11 (no DB): match-mode table (whole word / exact /
  contains, Tamil, NFC); old rules unchanged; ad id beats any ad, boosted post counts,
  no referral = no ad rule; ad once per chat and beats a keyword; QR exact text only,
  deleted QR never; new chat on request_welcome or first message, once; no source
  trigger inside an active flow; claim released when nothing ran or the send threw;
  disabled source rule skipped, "*" last.
- mc4RuleTriggersUI.test.js 4/4 (local Postgres, migration 135): labels, 409 on a
  second new chat / same ad rule, bad ad id, missing / foreign QR, keyword required,
  switching ad -> keyword, status-only edit keeps the trigger, seen-ads list; real-DB
  engine runs (ad once, QR twice, first message, request_welcome after a welcome does
  not refire); deleting a QR disables its rule; drawer: list labels, short "anywhere"
  warning, seen ad in the picker, duplicate warning, refused save keeps the drawer
  open, exact keyword saved, ad rule reopens with its ad.
- Failure found and fixed: the real-DB test called the engine without storing the
  message first (the webhook always stores it), so a second message looked like the
  chat's first. Test fixed; engine unchanged.
- Regression (local Postgres, 38 files: flow*, automation*, aiFlow*, mc*, aiAgent*,
  botFlow*, chatNotes*, tag audience, bulk tags, Hub API automation, WhatsApp quick
  wins, public API docs, CTWA, metaWebhookDispatch): 329/329. Migration 135 applied,
  rolled back and re-applied locally.

## mc-3b-flow-webhook, 2026-12-14
- mc3bFlowWebhook.test.js 12/12 (no DB): http/credentials/localhost/private IP
  refused; guarded DNS lookup refuses private answers (incl. `all`), real
  https.request through it (rebinding case); redirect not followed; timeout,
  oversize and 5xx are failures; POST body JSON-escaping and decrypted header sent;
  secrets masked, kept on resave, dropped on rename; config checks; engine saves
  mapped values (skips wrong type / missing), follows success/failure, completes
  without a branch; edge legality; activation check.
- mc3bFlowWebhookUI.test.js 4/4 (local Postgres): header encrypted in the DB and
  masked by the API, survives an edit; one branch per outcome; activation refused for
  a 169.254 URL; List view creates the step and offers Succeeded/Failed branches;
  Visual Editor card and handles.
- Regression (local Postgres, 28 files: flow*, automationFlow*, aiFlow*, mc1-3,
  aiAgent*, automationRule*, botFlow*, chatNotes*, tag audience, bulk tags, Hub API
  automation): 257/257. No failures found.

## mc-3a-flow-steps, 2026-12-14
- mc3FlowSteps.test.js 17/17 (no DB): randomizer distribution over 1,000 seeded runs
  (70/30 within 5 points, 0% never picked) and config checks; path routing and
  path_chosen log; go_to_flow switch, draft/missing target stall, A->B->A loop stops
  at the step cap; media send + window refusal; list send, list_reply routing, Meta
  limits; notify note + mention + escaped email, owner fallback, mail failure keeps
  going, removed member stalls; handoff reason; edge legality; activation checks.
- mc3FlowStepsUI.test.js 5/5 (local Postgres, migration 134): path branch API rules
  and activation gate; Change with AI refusal; real-DB engine run (go to flow moves
  contact_flow_state.flow_id, list tap routes, handoff flags, human reply clears);
  List view creates all five steps and routes option/path branches by name; Visual
  Editor handles and pickers.
- Regression (local Postgres, 25 files: flow*, automationFlow*, aiFlow*, mc1-3,
  aiAgent*, automationRule*, botFlow*, chatNotes*, tag audience, bulk tags): 232/232.
- No failures found. Migration 134 applied, rolled back and re-applied locally.

## mc-2-flow-condition, 2026-12-14
- mc2FlowCondition.test.js 18/18 (no DB): every subject/operator (number vs text,
  dates, unset/deleted fields, IST time windows, all/any), static checks, engine
  Yes/No branching + run log, missing branch, loop guard, edge legality,
  activation validation, AI flow builder round trip.
- mc2FlowConditionUI.test.js 3/3 (local Postgres, migration 133): API branch rules and
  activation gate; List view builder + Yes/No branch options; Visual Editor card.
- Regression (local Postgres): all flow*/aiFlow*/automationRule*/mc1*/aiAgentEnqueue
  suites incl. flowSendFormUI and aiFlowChangeUI: 178/178.
- Failure found: the activation-refusal assertion matched text inside JSON-escaped
  output; the test now checks the issue code (logic was right).
- Migration 133 applied, rolled back and re-applied on the local DB.

## mc-1-flow-tags-fields, 2026-12-14
- mc1FlowTagsFields.test.js 14/14 (no DB): AC1-AC5 + edge cases (deleted tag/field,
  no contact, wrong type, empty value) and the AI flow builder round trip.
- mc1FlowTagsFieldsUI.test.js 2/2 (Playwright, local Postgres): List view adds and
  summarises all four steps; Visual Editor palette + field picker.
- Regression (local Postgres): aiFlowBuilder, broadcastTagAudienceMultiTag,
  automationRuleViewEdit, contactsBulkTags, analyticsTagsMultiTag, flowEngine*,
  flowValidation, aiAgentEnqueue: 129/129 + 3/3.
- Failure found: aiFlowBuilder "fromNodeConfig is the inverse" failed because its
  fixture used `assign_tag`, which the model schema no longer offers (now normalised
  to `add_tag`). Fixture updated to `add_tag`; logic unchanged. Before this change the
  same file failed 20/20 under the default runner (needs a local DB, not a regression).
- flow-editor `npm run build` passes.

## seo-aeo, 2026-12-11
- seoAeo.test.js 8/8 (no DB): AC1-AC8 from `features/seo-aeo.md`.
- Regression: publicApiDocs 7/7, marketingBrand 9/9, themeAndVisualRefresh
  13/13, designSystemPhase1 19/19.
- Not run: oneSystem, accessibility (need :4000, held by another session's
  server, plus a local Postgres). Instead axe-core (wcag2a/aa, 21aa, 22aa)
  on /, /developers, signup, privacy, terms on an ephemeral port: zero
  violations, zero page errors. Change is head-only (meta + JSON-LD).

## pro-redesign-program phase 8, 2026-12-04
- accessibility.test.js 11/11 (local Postgres, :4000): AC1 axe-core 4.14
  (wcag2a/aa, 21a/aa, 22aa) zero violations on CRM sign-in + every CRM nav
  page (disposable client with a tagged contact), every admin page, all 9
  site pages, light and dark. AC2 every `.modal-overlay` in CRM and admin
  opened in turn and scanned, both themes. AC3 skip link is the first Tab
  stop and focuses main (CRM, admin, 4 site pages); nav opens with Enter and
  Space; focused nav item draws a ring; password toggle name + aria-pressed.
- Mutations, each caught: emerald faint back to #87938A; broadcast filter
  label removed; column chart back to role img (nested focusables); Audit Log
  scroller not focusable; skip link handler not focusing; aria-pressed not
  updated.
- Manual scan against the demo account (more data) also zero: pages and
  dialogs, both themes.

## pro-redesign-program phase 7, 2026-12-04
- marketingBrand.test.js 9/9 (no DB; ephemeral port): AC1 no hex outside
  marketing.css's token block, legacy names map to shared tokens, no Poppins,
  serif headlines at weight 400, Inter + Instrument Serif linked, .webp gone.
  AC2 every page has the CRM's identical theme script before the first
  stylesheet and one toggle; toggle sets dark + wasi-theme, Signature brand,
  and /app opens dark. AC3 every page in dark has no near-white surface;
  every page at 375px (light + dark) has no element cut off past the right
  edge (body clips overflow, so document width alone is not enough). AC4
  body/muted text >= 4.5:1 in both themes (hero, sections, cards, prices,
  footer, FAQ, wizard, docs, legal). AC5 signup draws Google's button
  filled_black in dark and redraws it outline after the toggle (Google
  script stubbed).
- Mutations, each caught: a hex in a rule; dark step badge fix removed (white
  tile); muted lede set to faint (contrast); a 600px element in the hero
  (first version of the phone check missed it - fixed the check, not the
  test's expectation); Google theme forced to outline.
- fix (same day): designSystemPhase1 19/19 incl. new "!" icon only with a
  message; mutation (rule removed) caught.
- Regression: marketingBrand, marketingBannersGroup5, googleLogin,
  publicApiDocs, hubApiMediaMessages, designSystemPhase1,
  themeAndVisualRefresh, oneSystem, supportPanel: 88/89; the 1 failure is the
  known pre-existing signup coupon UI test.
- Visual review: contact sheets of all 9 pages, desktop light/dark, 375px
  light/dark, full landing page in dark.

## pro-redesign-program phase 6, 2026-12-04
- oneSystem.test.js 8/8 (local Postgres, :4000): AC1 static - index.html
  keeps only display:none inline; no inline colour in CRM/admin markup or
  render code except tag/swatch user data; no runtime colour/cssText; no
  `[style*=` in any stylesheet; phase-6 classes used and defined. AC2 browser -
  every CRM nav page in dark has no near-white surface; every CRM page fits
  375px in light and dark (view and panes measured, not just the document);
  every admin page in dark and at 375px. Review test: Analytics title clear of
  the phone menu button; Payments/Forms empty state has icon and its action,
  which opens the create drawer.
- Mutations, each caught: a white box in dark; a 600px-wide element on a
  phone; Analytics phone indent removed; Payments empty action removed.
- Full UI regression (33 Playwright files + oneSystem, supportPanel,
  adminSummaryRedesign):
  217/219; the 2 failures are the known pre-existing ones (errorDialogUI details list, signup coupon), unchanged by this phase.
- Visual review: contact sheets of every page, desktop light/dark and 375px.

## pro-redesign-program phase 5, 2026-12-04
- supportPanel.test.js 8/8 (local Postgres, :4000): AC1 ticket from the panel
  on Campaigns stores page=Campaigns, shows in My tickets with status, admin
  Tickets shows "From the Campaigns page"; page validated (max 60, optional),
  blank subject 400. Edge: Agent raises a ticket (201) and reads the contact;
  no connected demo WABA -> link and hours hidden; connected demo WABA ->
  wa.me link from display_phone_number, only {whatsapp, hours} returned,
  SUPPORT_WHATSAPP_NUMBER wins; offline (aborted POST) keeps both fields,
  form open, error in role=alert. AC2 search finds Campaigns, no-match
  message, a result opens page help on top, Escape back to panel, then closes
  with no discard prompt. AC3 named button, dialog labelled, focus in on
  Enter, back to the button on Escape, aria-live status, labelled search.
- Mutation checks, each caught: page not sent; search input marks the drawer
  dirty; failed send clears the form; extra field in the contact response;
  WhatsApp link shown with no number.
- Local note: `.env` sets TEST_ADMIN_EMAIL to the production admin, so local
  runs must also export TEST_ADMIN_EMAIL=admin@wasi.local; the local admin's
  password had drifted from the seed default and was reset (local DB only).

## hub-api-media-messages, 2026-12-04
- hubApiMediaMessages.test.js 9/9, no database (Meta and the file host faked
  via global.fetch, media URL a public IP literal): AC1 schema, AC2 Meta media
  shape, AC3 upload once per file+number (sequential and 5 concurrent), changed
  file re-uploads, failure not cached, AC4 wrong type refused before upload, AC5
  `cannot_retry_media` + replayable, AC6 `/api` 302, AC7 MCP snippets/Dockerfile.
- publicApiDocs.test.js: `cannot_retry_media` added to the inbox-only exclusions.
- Mutation: cache hit disabled -> both AC3 fail; `sendMediaMessage` removed from
  the replay list -> AC5 fails. Restored.
- Regression: publicApiDocs, mediaHeaderService, designSystemPhase1, chartKit,
  adminRoleEnforcement, templateParams + this file: 123/123.
- Manual: `npm pack` tarball served by the real app at `/downloads`, run with
  `npx -y http://localhost:.../wasi-mcp-server-0.1.0.tgz`: MCP initialize and
  tools/list answered. Docs page screenshots (desktop + 375px): no overflow,
  no script errors.
- Not verified live: a real image send (MANUAL_TESTS #31).

## public-api-docs, 2026-12-04
- publicApiDocs.test.js 6/6, no database: AC1 /developers and /docs/api serve
  the page without auth; AC2 every router.<verb> path in routes/apiV1*.js is on
  the page; AC3 no /api/admin, env var names, repo paths or real-looking keys;
  AC4 every WEBHOOK_EVENT_TYPES event + signature header; AC5 every MessagingError
  and sendApiError code; AC6 landing footer links to /developers.
- Mutation checks: renaming one endpoint path or one error code on the page
  fails AC2/AC5. Found: the first AC5 regex silently matched only 6 of 15
  MessagingError codes (multi-line arguments) - rewritten, now asserts it finds
  session_window_closed and plan_limit_reached so it can't go blind again.
- Browser (Playwright, 1366 and 375 wide): 0px sideways overflow, 26 copy
  buttons, no console errors. Found and fixed: the global `section` padding left
  88px gaps under every docs section; a deep link (#webhooks) stopped short
  after web fonts loaded (re-aligned on document.fonts.ready); doubled scroll
  offset (80px) removed. Deep links now land at the header line on both widths.
- Regression: publicApiDocs, designSystemPhase1, chartKit, adminRoleEnforcement,
  templateParams 103/103.

## pro-redesign-program phase 4, 2026-12-01
- firstTimeGuidance.test.js 9/9 (local Postgres, :4000): AC1 fresh account
  0 of 6, WhatsApp first and opens Settings > WhatsApp; ticks from real state,
  failed send is not "sent", other accounts never tick; hide persists and
  comes back from help; Agent gets no checklist, no request, 403. AC2 empty
  states explain why, Support empty state opens a ticket. AC3 every nav page
  has help + a "?" button, drawer is a dialog, textContent only. AC4 tour
  offered not forced, focus on Next, Enter advances, Escape skips, never
  re-offered; phone shows it centred without a hidden highlight; "No thanks".
- Mutation checks: failed send counted as sent -> fails; tour not
  remembered -> fails; Agent fetching/showing the checklist -> fails.
  Removing only renderHomeSetup's own Agent check survives (renderHome
  already returns before it for Agents) - kept as defence in depth.
- Found while building: phone tour invite squeezed to one word per line and
  checklist rows cramped (wrap on <=640px); Home title sat under the phone
  menu button; tour step 2 said "on the left" on a phone (reworded).
- Regression: Playwright UI files + analytics/API suites 249/251, the 2 known
  pre-existing failures (errorDialogUI details list, signup coupon).
  chatUiPass needs JWT_SECRET/SERVER_SECRET exported (.env has none locally).

## pro-redesign-program phase 3, 2026-12-01
- homeDashboard.test.js 10/10 (local Postgres, :4000): Home first + landing;
  sentence equals the chart total; plain shares (92% -> "9 in 10", not
  "almost all"); tiles; problem line; period buttons re-scope; attention
  counts + opens the queue; failure reasons plain (no raw code), days
  validation; an Agent (real invite flow) sees only their work and makes no
  analytics request; campaign outcome draws only non-empty parts; admin
  Statistics 31 IST days, no Chart.js, no curves; inbox Wasi colours,
  previews WhatsApp-faithful.
- Mutation check: removing the Agent guard fails the Agent test.
- Existing tests updated because the requirement changed (Wasi colours, kit
  in admin): chart palette snapshot, canvas colours, admin chart test.
- Found while building: clipped "Not enough yet" in tiles (text values now
  smaller); shares shown under "too few to judge" (journey counts only below
  20); admin date labels collided (short labels, three per chart); empty
  campaign drew an empty frame; sentence vs chart could differ by window
  (totals aligned to IST days); app.js name clashes (plural, statTile).
- Regression: all Playwright UI files + analytics/admin/API suites 270/272,
  the 2 known pre-existing failures.

## pro-redesign-program phase 2, 2026-12-01
- analyticsDaily.test.js 8/8 on local Postgres (India-time moments built in
  SQL so the machine clock cannot change results): 00:30 IST counts on
  today and 23:30 IST on yesterday; buckets by furthest stage; own-phone
  echo excluded; today partial; equal-window previous; rates with counts and
  `enough`; unknown days null before data starts; new account has nothing
  known and no comparison; tenant isolation; days validation + login;
  admin stats IST text dates.
- Mutation check: plain `sent_at::date` instead of IST fails the rule 9 test.
- Migration 116 down + up clean on local Postgres.
- Found while testing: inbound rows never use status `received` (allowed:
  pending/sent/delivered/read/failed) - test data fixed; route counts
  customer messages by direction only.
- Regression: all Playwright UI files + analytics/admin/API suites
  (apiV1, chatSlaLogs, conversationPricing, ctwa*, metaAnalytics,
  messageReferral, teamMemberAuth, analyticsTagsMultiTag) 260/262; the 2
  failures are the known pre-existing ones.

## chart-placement simplification, 2026-12-01
- chartKit 13/13 (+3: share never rounds to all/none, journey measures
  against the first step + problem line + full table, every guide card has
  a question and an answer); design + theme + flow-editor suites green
  (48/48 total). Found while simplifying: "10 in 10" shown for 97.8%
  delivered, and a "6 in 10" sentence beside a 65% bar - both fixed.
- App pages unchanged (the kit is not loaded in the CRM/admin yet), so the
  UI regression from 7e49246 (183/185) still applies.

## chart-placement (chart kit), 2026-12-01
- chartKit.test.js 10/10 (no DB): served + Dockerfile, no second-axis option,
  palette tokens equal the validated set, zero baseline, null = gap (two
  runs), hollow partial point + "so far", percent axis 0-100%, stacked parts
  sum to the table/tooltip total, arrow-key readout + table toggle, labels
  as text (injection test), ranked order, segmented shares, empty state,
  sample-data badges, numbers not in the serif, redraw on theme change.
- Mutation check: drawing nulls as points makes the gap test fail.
- Failures found and fixed: last two date ticks collided; legend/toggle and
  badge wrapped; my no-second-axis regex matched the SVG `y2` attribute (test
  was wrong, narrowed to chart options).
- Palette: validate_palette.js light (#FFFFFF) and dark (#141B17) pass for
  the 5-hue order; gold WARN (<3:1 on white) relieved by legend + table view;
  ordinal ramps pass --ordinal in both modes.
- Regression: all Playwright UI files 183/185, the 2 known pre-existing.

## pro-redesign-program premium direction, 2026-12-01
- designSystemPhase1 + themeAndVisualRefresh + flowEditorSharedTokens 35/35.
  New: primary text >= 4.5:1 on both gradient stops for every brand and
  theme; six button states present; loading keeps width and spins; focus
  ring offset; Signature sidebar text >= 4.5:1, gold active mark.
- Failures found and fixed: Classic gradient top #23913F gave white text
  4.04:1 (now #1F8637, 4.64); guide sidebar swatch read page tokens instead
  of the sidebar scope (probe element added); the test cascade model missed
  the second :root / dark blocks (fixed in the test, colours were fine).
- One test changed because the requirement changed: "cards have no shadow"
  became "depth only via --shadow-card, none in Classic" (owner premium
  direction).
- Regression: all Playwright UI files 173/175; the 2 failures are the known
  pre-existing ones (errorDialogUI multi-reason, googleLogin coupon).

## pro-redesign-program phase 1, 2026-12-01
- designSystemPhase1.test.js 18/18 (no DB): contrast of 9 text pairs +
  accent 3:1 for emerald/graphite in light and dark (cascade reproduced from
  breakpoints.css); brand token sets complete in dark; head script identical
  in CRM/admin/design; brand applies before paint, persists, CRM reads it,
  bad value -> classic; /design/ served + in Dockerfile + all sections;
  every new class defined and shown; guide renders error-free per brand and
  theme with all swatches at their minimum; dialog Escape + focus return;
  MIT notice kept.
- Failures found and fixed: graphite accent 2.15:1 (now #2E9E3B, 3.5:1);
  emerald gold 4.3:1 (now #7A5C24); demo toasts invisible (missing .show);
  a swatch judged a graphics colour by the text threshold.
- Regression: all Playwright UI files + flowEditorSharedTokens 169/171 on
  local Postgres; the 2 failures are the known pre-existing ones
  (errorDialogUI multi-reason, googleLogin coupon), identical on HEAD.

## astryx-inspired-redesign, 2026-12-01
- themeAndVisualRefresh.test.js 13/13 (no DB): AC1 control height / table
  headers / hairline cards; AC2 contrast (primary 5.1:1 light, 7.7:1 dark;
  text and secondary text >= 4.5:1 both themes); AC3 default light, cycle
  Light -> Dark -> System, OS change followed, persists, applied before first
  paint, blocked/invalid storage falls back to light, CRM/admin scripts
  identical, flow editor reads the key; AC4 every colour token has a dark
  value, no literal white surface left in the app stylesheets; AC5 charts.
- Failures found and fixed: tabular-nums on every table cell spaced out
  hyphens in Inter (kept on numbers only); dark block in flow-editor
  styles.css used hex literals, breaking flowEditorSharedTokens (now routed
  through shared tokens); my own white-surface check matched the safety-net
  selectors (test narrowed to declarations - selectors declare nothing).
- Regression, local embedded Postgres: all 28 Playwright UI files 151/153.
  The 2 failures fail identically with the HEAD versions of every changed
  front-end file (pre-existing): errorDialogUI "multi-reason" expects Create
  Template to open its form directly (it now opens a type chooser first);
  googleLogin "coupon (UI)" needs a WASIMR10 coupon the local DB lacks.
  chatUiPass needs `--require dotenv/config` (file loads no .env): 15/15.
  Source-reading tests (flowEditorSharedTokens, templateCategoryChange,
  androidNoInAppCheckout, walletTopUpRemoved, apiV1TemplateMedia...) 32/32.
- Visual check (screenshots, both themes): login, chat list + open chat,
  contacts, campaigns, templates, create-template modal, add-contact drawer,
  settings, analytics, automation; admin dashboard, clients, statistics,
  templates review. Flow editor production build OK, theme script kept.

## send-retry-queue, 2026-11-25
- sendRetryQueue.test.js 6/6: classification, inline recovery (201), queued
  (202, pending, stored call without token), runner sends it, reschedule /
  give up / permanent error on retry, permanent first error still 502.
- Mutation check: disabling the queue branch fails AC3-AC5.
- Regression (56 files: every send path, broadcasts, flows, webhooks incl.
  webhookForwarding key-set check, Hub API): 473/473.

## meta-send-pacing, 2026-11-25
- metaSendPacing.test.js 8/8: spacing, independent numbers, burst queues,
  130429 retried then succeeds, retries capped, other errors not retried,
  retry:false, queue limit, end-to-end retry (201), end-to-end burst of 20.
- Mutation check: a pass-through pacer fails both end-to-end tests.
- broadcastRetry.test.js first failed (inline retry made the recipient sent
  where the runner expects to reschedule): fixed in the code, not the test,
  by retryThrottled:false for broadcasts.
- Send-path regression (51 files: apiV1*, hubApi*, broadcast*, flow*,
  automation*, chat*, woocommerce, whatsappFlows, productMessages, aiAgent,
  consent*, templateApprovalGuard, limitedTimeOffer, ctwa*, quick wins,
  payment notifications): 438/438.

## hub-api-guards (param check + rejection log), 2026-11-25
- `hubApiParamsAndRejections.test.js` 6/6 (AC1-AC5 + checkSendParams unit).
- Mutation check: disabling the route check fails AC1/AC2; disabling the log
  fails AC3-AC5.
- `apiV1.test.js` 6-8 changed on purpose: they sent a `{{customer_name}}`
  template without params (Meta would reject it); they now send it. 14/14.
- Regression (apiV1*, hubApi*, marketingConsent, templateApprovalGuard,
  templateParams, limitedTimeOffer, alerting*, adminRole*, consent*,
  messagesApiKey, optInKeyword): 207/210 before the apiV1 fix, the 3 being
  those tests. Admin UI suites 13/13. mcp-server 21/21.

## hub-api-phone-validation, 2026-11-25
- `hubApiPhoneValidation.test.js` 4/4: normalizer cases (incl. U+202C, U+200E,
  BOM), invalid `to` values -> 400 `invalid_phone` with no contact created,
  formatted number stored digits-only, consent + lookup normalize.
- Mutation check: removing the send-route check fails the invalid_phone test.
- `marketingConsentAttestation.test.js` phone helper changed to 12 digits (it
  produced 18-digit numbers, which are not phone numbers).
- Regression: apiV1*, csvContacts, contactsCsvImport, messagesApiKeyAttribution,
  consentTracking, unpaidSignupBlock, marketingConsentAttestation: 126/126.

## sirahos-payments, 2026-11-25
- `sirahosPaymentReport.test.js` 7/7 (SirahOS host stubbed, local DB): request
  shape + secret header, off without secret/client/reference/amount, never
  throws on 404 or network error, webhook reports once in rupees, webhook stays
  200 when SirahOS is down, unknown order reports nothing, client-side
  verify-payment does not report (no double).
- Mutation check: removing the webhook call fails the "reports once" test.
- Regression: `unpaidSignupBlock` 7/7, `clientSuspensionPaywall` 8/8.

## marketing-consent-attestation, 2026-11-25
- `marketingConsentAttestation.test.js` AC1-AC8, 6/6 (local embedded Postgres).
- Mutation check: removing the attestation pass fails AC1/AC2/AC8; removing the
  opted-out branch fails AC3/AC8.
- `consentTracking.test.js` #2 changed on purpose: an opted-out contact now
  returns `contact_opted_out`, not `consent_required` (new, distinct code).
- Impact-map run (consent*, optIn*, apiV1*, broadcast*, csv*, flowEngine*,
  templateApprovalGuard, limitedTimeOffer, messagesApiKeyAttribution,
  productMessages, whatsappFlows, woocommerce, aiAgent, settingsRedesign):
  304/305. The one failure, settingsRedesign "discarding a dirty drawer"
  (element not stable), passed 3/3 when rerun alone: timing flake.
- mcp-server tests 21/21 (error hints edited).

## ctwa-ad-metrics
`ctwaAdMetrics.test.js` (Meta faked), 8/8. `ctwaAdsPage.test.js` 6/6
after a deliberate change: the old "never show spend" check became "never
invent it" (no account connected -> "-" and no spend tile). ctwaConversions
5, metaAnalytics 4.

Port 4000 was held by a local `run-local.js` dev server, so the browser
suites were run on `127.0.0.2:4100` through temporary copies (deleted
afterwards). app.js only redirects API calls to :4000 for localhost and
127.0.0.1, so 127.0.0.2 stays same-origin.

## whatsapp-flows phase 3
`whatsappFlowsPhase3.test.js` (Meta faked), 6/6:
- Attribute map: an unknown field or a foreign attribute is 400.
- A completed form copies the choice as text into a text field and skips
  text into a number field.
- CSV header and row.
- Template: emoji 400; FLOW button with navigate + screen (and
  data_exchange for live forms); a `message_templates` row; a second one
  409.
- Sending outside 24 h: a pending template is refused with no call; an
  approved one goes out as the template with the flow-token button
  parameter.
- Bookings: listed, cancelled once, no longer counted.

The first run caught the booking date being shown a day early.
Regression, all green: whatsappFlows 17, flowLiveBooking 9,
chatsLastAgentReplyAt 17, metaWebhookDispatch 3, webhookForwarding 8,
productMessages 6, whatsappQuickWins 11.

## hub-api-template-media, messaging-limit-visibility, template-preview-crop (2026-11-24)
`apiV1TemplateMediaAndMessagingLimit.test.js` (local embedded Postgres, Meta
faked), 13/13 first run: AC1 multipart image -> handle in Meta payload,
meta_template_id stored, default media cached; AC2-AC6 missing file / wrong
type / http URL / file with TEXT header / wrong field -> clear 400s, no Meta
call; AC7 duplicate name 409; AC8 plain JSON unchanged; AC9 used-today counts
only first-contact non-failed sends (open-window reply and failed send
excluded, 30h-old inbound counted); AC10 /api/v1/account messaging_limit;
AC11 unknown tier claims nothing; AC12 card wiring; AC13 preview CSS.
Regression: 28 files (apiV1*, broadcast*, template*, carousel, LTO,
mediaHeaderService, messagingTier, wabasMessagingTier) 246/246.
Browser (Playwright, local): limit card on Campaigns and Settings, no page
errors; 1069x1471 poster previews at 173x238, uncropped.

## google-login
`server/test/googleLogin.test.js` (API + Playwright on own port 4108 opened as
http://[::1]; a test RSA key stands in for Google's signing key, so the real
verifier runs; Google's gsi/client script is replaced by a stub in the browser).
AC1 config + no button without GOOGLE_CLIENT_ID; AC2 new account verified,
password-less, pending_setup, internal columns never returned, session works,
UI goes Google -> business name -> plan step; AC3 no business name / login
intent never create; AC4 existing account linked across email case, password
still works, found by Google id after email change, 409 on takeover, UI login
enters the app and unknown account goes to signup; AC5 forged tokens (wrong
aud/iss, expired, other key, unknown kid, unverified email, HS256, garbage) all
rejected; limiter: 21st attempt is 429. 9/9, stable x3. First runs caught the
auth limiter (20/15 min/IP) blocking the test's own later calls - fixed by
giving API calls their own X-Forwarded-For (app trusts one proxy hop).
Regression (private-port copies): teamMemberAuth 12, tenantIsolation 4,
marketingBannersGroup5 6 pass. Pre-existing on plain master, unrelated: api
onboarding test (stale, CLAUDE.md), chatUiPass test 10 (CSV import),
embeddedSignupConnectRuntime runtime 1 (CLAUDE.md), crossTabTenantIsolation
0/2 (waits for #app-shell visible, which Playwright misreads in this layout;
same 0/2 on master 1685bd2).

## whatsapp-flows phase 2 (live booking)
`flowLiveBooking.test.js` (Meta faked, real RSA/AES encryption), 9/9:
- Config limits; open days, today excluded, capacity filtering.
- Flow JSON: data_api_version, routing model, data_exchange footers.
- Encryption round trip matches Meta's scheme.
- First live form uploads the key form-urlencoded, sets endpoint_uri, and
  stores the private key encrypted; the key is uploaded only once.
- Endpoint: unsigned 432, wrong key 421, ping, a foreign token 427; INIT
  date window; free slots only; booking -> SUCCESS with the chat linked; a
  taken slot is refused with the remaining slots.
- 3 simultaneous bookings of the last place: exactly 1 wins.
- Out-of-hours slots and past dates are refused.
- Chat send uses data_exchange with the chat in the token.

Regression, all green: whatsappFlows 17, whatsappFlowsUI 4,
productMessages 6, chatsLastAgentReplyAt 17, metaWebhookDispatch 3,
webhookForwarding 8, apiV1 14, whatsappQuickWins 11, woocommerce 13,
chatUiPass 15. chatUiPass first showed 2 failures, then a port-in-use
abort: the other Claude session was starting its own server on :4000
mid-run. A clean re-run passed 15/15.

## catalog-product-messages
`productMessages.test.js` (Meta faked), 6/6:
- Builder: product, list (deduplicated, 30 max, heading required, section
  titles), catalog; cart text.
- Catalog: non-numeric id 400; save; "find" with a Meta refusal 502 and a
  hint, and success.
- Send refused outside 24 h with no call; a list sent with the saved catalog
  and shown in the chat, recording a human reply.
- Bad input 400 before Meta; a failed send can't be retried.
- An incoming order is stored as readable text.

Regression, all green: whatsappFlows 17, woocommerce 13, woocommerceUI 3,
chatUiPass 15, chatsLastAgentReplyAt 17, metaWebhookDispatch 3,
webhookForwarding 8, whatsappQuickWins 11, apiV1 14.

## ai-agent: UI (unit 2)
`server/test/aiAgentUI.test.js` (Playwright, own port 4107 opened as
`http://[::1]` so app.js calls its own origin, every request to :4000 aborted -
another session's dev server holds :4000 against the real DB; model and key
check stubbed). Settings: consent, key saved and cleared from the field,
profile + staff days, Q&A added with token meter, try-it bubble, switch on
(starts in practice mode); a non-pilot client sees the pilot note and the
toggle reverts on the server's refusal; inbox: needs-a-person pill and queue,
header note, assistant badge, pause sets only ai_muted (cooldown kept); a
client without the agent sees no AI controls; 375px no overflow. 5/5, stable
over 4 consecutive runs after fixing two test races (waiting on a condition
already true before the save; waitForFunction treating a Promise as truthy).
Screenshots reviewed at 1440 and 375; the Mode labels were cut off and were
shortened. Regression, same private-port technique on temporary copies:
settingsRedesign 11, chatUiPass 15, confirmPromptGroup23 6,
modalInnerScrollGroup4 4 - all pass. Migration renumbered 102 -> 103 (another
session's 102_messages_reply_and_reactions); up and down both exercised
locally, local DB left at 101 so the other session's 102 is not blocked.
**After rebasing onto master (568f79d, other session's 102 landed):** local DB
migrated in order 101 -> 102 -> 103. aiAgent 19, aiAgentUI 5, aiAgentEnqueue 7,
aiJobs 13, chatsLastAgentReplyAt 17, chatAssignment 13, webhookForwarding 8,
metaWebhookDispatch 3, flowEngineOutcome 17, settingsRedesign 11,
confirmPromptGroup23 6 - all pass. chatUiPass 14/15: test 10 (contacts CSV
import, "Imported 2 contact" never shown) fails identically on plain master
568f79d without the AI commits (2 of 2 runs) - pre-existing, not investigated.

## ai-agent: backend (unit 1)
`server/test/aiAgent.test.js` (real local Postgres, disposable clients, model and
send stubbed - nothing reaches Anthropic or Meta). SPEC 16.1 gate table (every row,
incl. 23h59m vs 24h01m, 14 vs 16 min, schedule by timezone, muted vs cooldown);
prompt (rules first, no phone, user turn first, 500-char turns, refusal token
anywhere); cost in integer paise, no temperature; knowledge compile + history
seeder; AC9 consent Owner-only, key validated then encrypted, never returned;
AC8 pilot/staff-hours enable checks, honest handover wording; knowledge budget
refusal writes nothing; try-it; AC2 sent + metered + AI-marked + idempotent;
AC3 refusal -> handover, cooldown, token never sent; AC4 human reply clears
handover and silences 15 min; unmute keeps cooldown; model/send failure not
metered; shadow never sends; other numbers: no model call; window closed,
empty knowledge, cap notified once, new month resets; AC7 invisible when off;
AC6 activity reconciles; revoke switches off. 19/19. Bugs found by the tests
and fixed: two Promise.all on one tenant connection (pg deprecation). Regression:
aiAgentEnqueue 7, aiJobs 13, chatsLastAgentReplyAt 17, flowEngineOutcome 17,
chatAssignment 13, webhookForwarding 8, metaWebhookDispatch 3 - all pass.

## automation-rule-view-edit: live test on production (2026-11-23)
Migration 094 applied to production (only 094; `up 1`). Deployed with a
temporary lock (63572a3): demo-account rules replied only to 9092766740, and
`*` stayed dormant for every other client. Playwright (headed, owner logged
in as the demo account by hand; the harness aborted every send request)
created two rules through the UI. Real WhatsApp from 9092766740 to the demo
number: "Hi" at 13:46:15 IST got the catch-all reply at 13:46:18 (delivered,
read); "Dont understand what?" at 13:47:14 got no reply (24h throttle,
`chats.auto_reply_at` set). Both rules then deleted through the UI. Not
exercised live: the keyword rule (message not sent in the window; covered by
the automated tests). Lock removed afterwards by reverting 63572a3.

## ctwa-conversions
`ctwaConversions.test.js` (Meta faked), 5/5:
- No click id -> 409 with no call.
- A Meta refusal -> 502 and nothing recorded.
- The dataset is created once and stored; event payload as documented;
  a repeat is refused with no call.
- A sale needs an amount and sends value + INR, reusing the dataset.
- The list exposes hasClickId and conversions.

Regression, all green: ctwaAdsPage 6 (UI), metaAnalytics 4,
messageReferral 3.

## meta-analytics
`metaAnalytics.test.js` (Meta faked), 4/4:
- The exact `pricing_analytics` field syntax and the 7-day window.
- Category, free-message and per-day totals; the 11.78 rounding case (it
  failed first, then was fixed).
- A bad period falls back to 30 days; a Meta error gives 502 with its text.
- The template switch refused without confirm; then sent and recorded.
- 12 templates fetched in batches of 10 and summed; only `amount_spent`
  counted as cost.

`metaAnalyticsUI.test.js` (Playwright), 1/1: the cost tile and table; the
template tab's Turn on stays disabled until the box is ticked, then shows
numbers.

Regression, all green: analyticsTagsMultiTag 3, chatSlaLogs 10,
conversationPricing 7, ctwaAdsPage 6, messageReferral 3.

## whatsapp-quick-wins
`server/test/whatsappQuickWins.test.js` (API, Meta faked), 11/11:
- Read ticks: no inbound message -> no call; marks the newest inbound;
  typing adds the indicator; a Meta error still answers 200.
- Block: a 24h refusal (failed_users 131047) gives 409 with the reason and
  marks nothing; block/unblock use POST/DELETE with "+phone" and track
  state.
- QR: 141 characters -> 400 with no call; create stores the image URL;
  edit; delete works even when Meta already removed the code.
- Starters: read mapping; 5 prompts, emoji and duplicate commands are
  refused before Meta; "/hours" is saved as "hours".
- Green tick: status; 4 links -> 400; fields mapped; app-registered
  numbers are refused.
- request_welcome -> "Opened the chat"; role gates.

`whatsappQuickWinsUI.test.js` (Playwright), 2/2: opening a chat sends one
read call; typing is throttled to one indicator; Block via the menu flips
to Unblock; QR create shows the image and link; starters save the right
Meta body; green-tick status and form shown.

Regression, all green: chatUiPass 15, settingsRedesign 11,
confirmPromptGroup23 6, modalInnerScrollGroup4 4, chatsLastAgentReplyAt 17,
metaWebhookDispatch 3, webhookForwarding 8, coexistenceEchoIngestion 9,
whatsappFlows 17, whatsappFlowsUI 4, apiV1 14.

## woocommerce-integration
`server/test/woocommerce.test.js` (fake store + fake Meta via global.fetch,
fake DNS via publicUrl.resolver, local Postgres), 13/13:
- Phone normalisation (Indian local, 0-prefixed, international, refusals);
  triggers, fields, param mapping (empty -> "-").
- AC5: http, localhost, 127.x, 169.254.x, a host resolving to 10.x, and
  credentials in the URL are all refused, with no request made.
- Connection: bad keys 502 and leave nothing; keys connect sends Basic auth
  with redirect: 'error', creates 2 webhooks with our delivery URL and a
  secret, and stores keys encrypted; no secret in the response; a second
  store is refused (409).
- AC4: rules refuse Marketing, pending and unmapped templates; unknown keys
  are dropped.
- Webhooks: ping 200; bad signature 401 with nothing stored.
- AC2: order placed sends the template to 9198... with mapped params and
  creates the contact.
- AC3: duplicate sends nothing; no rule is logged; an unusable phone and a
  STOP'd contact are skipped with a reason.
- Page data has no secrets; one-click callback connects and the token is
  single-use; disconnect removes both webhooks.

The first runs caught the `.end()` commit trap (see CHANGELOG).
`woocommerceUI.test.js` (Playwright), 3/3: private URL error shown, keys
connect, rule drawer offers only approved Utility templates and auto-maps
same-named variables, a signed event shows as Sent, disconnect, the
Integrations card, 375px.

Regression, all green: integrationsPage 5, comingSoonPages 3, ctwaAdsPage
6, whatsappFlows 17 (+2 commit assertions, mutation-checked against
`.end()`), whatsappFlowsUI 4, chatUiPass 15, settingsRedesign 11, apiV1
14, webhookForwarding 8, metaWebhookDispatch 3, consentHardeningPhase1 8,
chatsLastAgentReplyAt 17, apiKeysSelfServe 9.

## whatsapp-flows
`server/test/whatsappFlows.test.js` (API, Meta faked via global.fetch,
local Postgres): builder output (7.3, complete footer, `${form.x}`
payload, opt ids), limits and duplicate/empty options, token round-trip;
create sends LEAD_GENERATION + inline JSON; bad wording 400s with no Meta
call; Meta validation errors stored and block publish; draft edit uploads
multipart flow.json; send refused outside 24h; draft sends with mode draft
and our token and sets last_agent_reply_at; emoji CTA rejected; failed
form retry -> cannot_retry_form with no send; publish -> edit 409 ->
duplicate copies wording; published sends without draft mode; delete rules
(published 409, retired local-only, draft deletes on Meta); nfm_reply ->
readable message + one response despite redelivery; malformed reply still
stored. 17/17 (first run caught answers coming back in jsonb key order).
`whatsappFlowsUI.test.js` (Playwright): empty state, booking form with live
preview, payload sent to Meta, publish via confirm (Duplicate replaces
Edit), wording errors shown in the drawer, chat Send form, 375px fit. 4/4.
Regression: chatsLastAgentReplyAt 17, metaWebhookDispatch 3,
metaWebhookEchoRouting 9, webhookForwarding 8, apiV1 14,
coexistenceEchoIngestion 9, messageReferral 3, consentHardeningPhase1 8,
chatUiPass 15, flowEngine* 29, aiAgentEnqueue 7, chatSlaLogs 10, all green.

## automation-rule-view-edit: audit fixes
Bugs A and B reproduced first against local Postgres (flow delete: check-
constraint error; `*` vs a normal message: not handled). Added 6 tests to
`server/test/automationRuleViewEdit.test.js`: H whole-word/phrase/Tamil
matching; B catch-all after keyword rules, once per 24h, again after 24h;
B never inside a flow, claim released on a failed send; A flow delete 204
and its rule gone; I+F delete 204/404, bad id 400 on DELETE and PATCH, blank
trigger 400, other client's rule 404; D+G+I UI draft-flow badge and drawer
warning, duplicate-keyword warning, delete from drawer. 12/12. Sends are
stubbed; nothing reaches Meta. Regression (every suite touching rules,
flows or the engine): aiAgentEnqueue 7, broadcastTagAudienceMultiTag 4,
chatSlaLogs 10, chatsLastAgentReplyAt 17, consentHardeningPhase1 8,
contactTimeline 4, flowEngine 19, flowEngineCaptureReply 6,
flowEngineCaptureReplyEndToEnd 4, flowEngineOutcome 17, flowEngineRunToRest
3, mediaHeaderService 11, metaWebhookEchoRouting 9, settingsRedesign 11,
templateLanguageHardcodeFixes 4, templateParamMapping 12,
confirmPromptGroup23 6 - all pass. api 12/13: the one failure is the known
stale onboarding test (unstubbed listPhoneNumbers, see CLAUDE.md), unrelated.

## integrations-page
`server/test/integrationsPage.test.js` (Playwright + API, :4000, local
embedded Postgres): AC1/AC4 status reflects seeded key, webhook, Zap,
deliveries (newest wins; webhook vs Zapier told apart by URL) and payment
links, with no secret/hash/raw key/URL in the body; empty client all-off;
AC5 Admin/Manager gate + Agent nav hidden; AC1-3 UI badges (Failing,
Connected, Coming soon), Shopify has no button, Manage/Create key/Open
Payments navigate to the right section; empty client sees Not set up + the
connect-WhatsApp notice. 5/5 (first run caught the notice always showing).
Regression: apiKeysSelfServe 9/9, apiV1Subscriptions 6/6, webhookForwarding 8/8.

## ctwa-ads-page
`server/test/ctwaAdsPage.test.js` (Playwright + API, :4000, local embedded
Postgres): AC2 leads are distinct chats, totals don't double count across
ads, organic excluded, 30-day range filters, bad `since` 400s; AC3 chats per
ad incl. an ad with no source_id/headline; AC6 empty client zeros + tenant
isolation; AC5 route sits behind the Admin/Manager gate; AC1-4 UI: nav,
tiles, range, `javascript:` ad link not rendered, drill-down, Open chat lands
in Chat; AC6 UI empty state. 6/6. Mobile 375px checked by screenshot (cards
stack, no overflow). Regression: comingSoonPages 3/3, messageReferral 3/3,
analyticsTagsMultiTag 3/3, chatSlaLogs 10/10, conversationPricing 7/7,
teamMemberAuth 12/12, chatUiPass 15/15.

## automation-rule-view-edit
`server/test/automationRuleViewEdit.test.js` (Playwright + API, :4000, local
embedded Postgres via TEST_DATABASE_URL, disposable clients deleted in
after(), no WhatsApp send - engine test stubs messagingService). AC1+2 row
opens a prefilled drawer, full reply in the bubble, live preview, edit
PATCHes (no duplicate row); AC3 table switch disables, persists across
reload, re-enables, never opens the drawer; drawer switch saves Disabled on
create; AC4 disabled rule not matched by automationEngine; AC5 action/flow_id
stay exclusive both ways, both at once 400, status 'Active' 400; AC6 another
client's flow_id 400. 6/6 pass first run. Screenshots at 1440 + 375 found the
sixth "View" column clipped off the card at 1440, so it was dropped (the row
opens the drawer), and the one-line reply input became a textarea; re-run
6/6. Regression (`.wasi-toggle` moved to design-system.css, Create Rule
drawer changed): settingsRedesign 12/12, adminUiRedesign 9/9,
adminSummaryRedesign 4/4, confirmPromptGroup23 6/6, modalInnerScrollGroup4
4/4.

## coming-soon-pages
`server/test/comingSoonPages.test.js` (Playwright, :4000, local embedded
Postgres): each of the 5 pages has a nav entry with a Soon badge, opens on
click, updates the hash and says coming soon; none of the old fake figures
remain in index.html; Flows/Ads/Ecommerce/Integrations are in the Agent
hidden list, Instagram is not. 3/3. Regression: adminUiRedesign 9/9,
chatUiPass 15/15, settingsRedesign 12/12, confirmPromptGroup23 6/6,
modalInnerScrollGroup4 4/4.

## settings-forms-admin-redesign (steps 1-6, complete)
`server/test/settingsRedesign.test.js` (Playwright, :4000, local embedded
Postgres via TEST_DATABASE_URL, disposable client deleted in after()):
tags inline add saves the chosen colour and never opens the modal (AC4);
canned drawer live preview, Escape-with-input asks, Cancel keeps text,
Discard clears, clean drawer closes without asking (AC5/6); attribute saves
as `number` (the 400 fix, AC8); 375px no overflow + full-width drawer
(AC9). Step 3: wallet chips set amount + aria-pressed, quick recharge
POSTs {amount_inr} through the existing form (AC2); all plans rendered,
Choose pre-selects in checkout (AC3); billing tiles + empty state. 375px
check covers all nine sections. Step 4: invite POSTs the role picked from
the cards (Agent), row + tiles update; webhook form-when-unset, secret stays
visible after first save, summary after reload, Edit/Cancel restores; not-
connected WhatsApp shows the guide with tabs hidden. 11/11 pass. Message
Link builder not browser-tested (needs a connected WABA locally).
chatUiPass re-run 15/15. Step 5: all 7 converted pop-ups are drawers; Add
Contact 201s from the drawer, payment link POSTs the same body with no
gateway field, Create Rule saves and lists. confirmPromptGroup23 caught a
real regression (API-key button hidden) from the page-wide inner-tab
handler; fixed + covered by the WhatsApp test. 12/12 + confirmPromptGroup23
+ modalInnerScrollGroup4 = 22/22. Step 6:
`server/test/adminSummaryRedesign.test.js` - tile counts match the API and
filter (status + unpaid, dropdown clears unpaid), a populated onboarding
stage filters to its exact count, invite drawer sends the card's role
(POST intercepted, no admin row written), client strip has 5 tiles. 4/4.
adminUiRedesign 9/9. Needs TEST_ADMIN_PASSWORD=dev-only-admin-password
against the local DB. Regression: chatUiPass 15/15 (needs JWT_SECRET set; it
doesn't load .env), confirmPromptGroup23 + modalInnerScrollGroup4 pass.
errorDialogUI test 2 fails identically on the pre-change tree (it predates
the template type picker, 88bc697) - stale test, not a regression.

## flow-editor-shared-tokens
`server/test/flowEditorSharedTokens.test.js` (static, no DB): the editor links
`/breakpoints.css`; every shared-palette `--wf-*` is `var(--token, fallback)`;
no literal colour outside the `:root` block or in the JSX/constants; the app
serves `/breakpoints.css` and the Dockerfile ships it. 4/4 pass; mutation check
(re-adding one `#F9FAFB`) fails the suite as expected. Live check: `createApp()`
on :4000 + Playwright, `/flow-editor/` loads the shared sheet, `--wf-accent` =
`#4AC959`, and overriding `--brand` turned `.wf-btn-primary` red.

## carousel-templates
`server/test/carouselTemplates.test.js` - real DB writes through a
disposable test client (same pattern as `limitedTimeOfferTemplates.test.js`);
every Meta call (createUploadSession/uploadFileBytes/uploadMedia per card +
message_templates) stubbed. Mapped to the feature doc's acceptance criteria:

| Test | Criterion |
|---|---|
| 1-card carousel rejected locally (400) | #2 |
| Mismatched card button shapes across cards rejected locally (400) | #2 |
| Non-Marketing category rejected locally (400) | #2 |
| Header alongside a carousel rejected locally (400) | #2 |
| Card file count must match card count (400), no Meta call | #2 |
| Valid 2-card carousel submits with the documented lowercase `body`/`carousel`/`header`/`buttons` shape (not this app's usual uppercase); one media upload per card; local row stores `cards` with no transient `headerHandle`; one default media asset cached per `card_index` | #1 |
| Sending resolves one media id per card and sends a `carousel` component with per-card `card_index` + header | #3 |

Result: 7/7 pass. Regression: re-ran the full template/broadcast/consent
impact map (`limitedTimeOfferTemplates`, `templateEdit`,
`templateMediaAssets`, `templateSync`, `templateLibrary`,
`templateCategoryMismatchWarning`, `templateLanguageHardcodeFixes`,
`consentTracking`, `consentHardeningPhase1/2`, `optInKeywordPhase4`,
`apiV1AuthenticationTemplateSend`, `broadcastRetry`, `broadcastPacing`,
`broadcastSmartSending`) - 111/111 pass, all pre-existing ones unaffected.

**Known gap, documented not hidden**: `POST /:id/header-media` (uploading
a NEW media asset to an existing template after creation) is not yet
card-aware - only the creation-time per-card upload path works. A
carousel template's card media can only be set at creation; re-uploading
a card's image later needs a future pass, same two-pass history this
app's single-header media-asset feature itself had (`templateMediaAssets.test.js`'s
whole premise). Not a blocker for the acceptance criteria above - just
not built yet.

**Frontend scope note**: the create-modal's per-card editor supports one
optional URL button per card (not the full QUICK_REPLY/PHONE_NUMBER mix
Meta allows) - matches the common "image + text + link" pattern from the
reference screenshot, deliberately simpler than building two full button
editors for a first pass.

## fix(cross-tab-tenant-isolation)
`server/test/crossTabTenantIsolation.test.js` - real browser (Playwright),
two tabs sharing one context/storage, against `wasi-test-postgres`
(port 5433), served on port 4005 with `page.route` redirecting app.js's
hardcoded `:4000` API calls (port 4000 was already held by the user's own
locally-running dev server, left untouched per project convention).

| Test | Criterion |
|---|---|
| Tab A open on account A; tab B (auto-resumes A via shared storage) logs out and into account B | Tab A gets forced back to the login screen, never renders B's data under A's chrome |
| Tab B performing the switch | stays logged in as B, unaffected |
| Tab B re-authenticates as the SAME account with a fresh token (no logout) | Tab A is NOT kicked out - decoded tenant id still matches |

2/2 pass. `confirmPromptGroup23.test.js` (the other test that also
hardcodes port 4000) could not be re-run in this session for the same
pre-existing port-4000 collision already documented in the
limited-time-offer-templates entry above - unrelated to this change, no
diff on that file.

## client-suspension-paywall
`server/test/clientSuspensionPaywall.test.js` - stubs only (no DB), same
discipline as `sessionInvalidation.test.js`. Mapped to the feature doc's
acceptance criteria:

| Test | Criterion |
|---|---|
| `requireClientAuth`: active/suspended owner both pass, `req.clientStatus` set | widened select doesn't self-block (billing/auth-me depend on this) |
| `requireClientOrTeamAuth`: owner branch sets status from `clients` | #2 |
| `requireClientOrTeamAuth`: team_member branch sets status from the JOINED owning client, not the team member | #3 |
| `requireActiveSubscription`: active passes | #4 |
| `requireActiveSubscription`: `pending_setup` passes (explicitly not gated) | scope decision in feature doc |
| `requireActiveSubscription`: `suspended` → 402 `subscription_suspended` | #1 |

Result: 7/7 pass. Run: `node --test --test-concurrency=1 test/clientSuspensionPaywall.test.js`.

Also re-ran `sessionInvalidation.test.js` (unchanged, 10/10 pass) as the
regression check for `requireClientAuth`/`requireClientOrTeamAuth`, since
those two files were edited directly.

**Known gap, not caused by this feature**: `teamMemberAuth.test.js` and the
other 67 files using `createApp()` for a real HTTP+DB round trip currently
fail under `npm test` - `dbSafety.js`'s guard refuses any DB connection
under a test context without `TEST_DATABASE_URL`, which this project
doesn't have yet. Pre-existing, already tracked
(`project_orphaned_test_clients_cleanup` memory). This meant criteria #5
(live session torn down mid-use) and the full owner/team-member HTTP flow
couldn't be exercised end-to-end here - covered at the middleware-unit
level only, consistent with the one test style that currently works in
this repo.

**Update, 2026-11-16**: this gap is now closable locally - stood up a
disposable local Postgres 17 via `docker run ... postgres:17-alpine` on
port 5433 (exactly `.env.example`'s documented recipe), ran
`node-pg-migrate up` + `db/seed.js` + `db/seedTemplateLibrary.js` against
it, then `npm test` with `DATABASE_URL`/`TEST_DATABASE_URL` both pointed at
it (plus `TEST_ADMIN_PASSWORD` overridden back to the seed default - the
committed `.env`'s `TEST_ADMIN_PASSWORD` is the real rotated production
admin password, which doesn't exist on a fresh local seed). The full
`createApp()`-based suite (101 files) runs for real against this, not just
the stubs-only style. The container isn't part of this repo/commit - it's
a one-off local tool, recreate with the same docker command whenever a
real DB-backed test run is needed.

## limited-time-offer-templates
`server/test/limitedTimeOfferTemplates.test.js` - real DB writes through a
disposable test client (same pattern as `templateMediaAssets.test.js`);
every Meta call stubbed. Run against the local test Postgres above (migrations
091/092 applied there first). Mapped to the feature doc's acceptance criteria:

| Test | Criterion |
|---|---|
| LTO + non-NONE header rejected locally (400), no Meta call | #2 |
| LTO offer text over 16 chars rejected locally (400) | #2 |
| LTO coupon code over 15 chars rejected locally (400) | #2 |
| LTO with no coupon code rejected locally (400) | #2 |
| LTO + footer rejected locally (400), no Meta call | #2 |
| LTO on a non-Marketing category rejected locally (400) | #2 |
| Valid Marketing + LTO (no header) submits to Meta with a `LIMITED_TIME_OFFER` component AND the Meta-required `COPY_CODE` button (`example` = the literal code, not the strip text); local row stores `limited_time_offer` | #1 |
| Sending with `hasExpiration` requires `limitedTimeOfferExpirationMs`; valid value forwarded to Meta as `expiration_time_ms` + the required `copy_code` button component | #3, #4 (via `limited_time_offer_expiration_required` rejection) |

Result: 8/8 pass (grew from an initial 5/5 - 3 more added after a real
Meta submission caught 2 real bugs the stubbed tests couldn't: see the
feature doc's "Correction after real Meta submission" section). Regression:
re-ran every file in the feature doc's impact map plus the template/
broadcast/consent suites most likely to interact - `templateEdit`,
`templateMediaAssets`, `templateSync`, `templateLibrary`,
`templateCategoryMismatchWarning`, `templateLanguageHardcodeFixes`,
`consentTracking`, `apiV1AuthenticationTemplateSend`, `broadcastRetry`,
`broadcastPacing`, `broadcastSmartSending` - 82/82 pass (incl. the 8 LTO
tests), all pre-existing ones unaffected by this change.

Also ran the full 101-file suite once as a final check: 767 tests, 753
pass, 13 fail, 1 skipped. All 13 failures are in files this feature never
touched (confirmed via `git status` - zero diff on any of them) and none
are in the impact map above:
- 11 UI test files (`adminUiRedesign`, `broadcastPauseResumeUI`,
  `chatUiPass`, `confirmPromptGroup23`, `errorDialogUI`,
  `marketingBannersGroup5`, `modalInnerScrollGroup4`, `modalScrollGroup1`,
  `segmentBuilderUI`, `smartSendingUI`, `templateLibraryUI`) all fail with
  the identical pre-existing cause: `app.listen(4000)` (not `listen(0)`
  like the properly-isolated tests) collides with an unrelated process
  already bound to port 4000 on this machine (confirmed via `netstat`/
  `Get-Process` - a node process started independently of this session,
  left untouched rather than killed without knowing what it is).
- 2 subtests (`api.test.js`'s coexistence onboarding case,
  `embeddedSignupConnectRuntime.test.js`'s runtime-1 case) fail with a
  502 instead of 200 - both about WhatsApp Embedded Signup/Coexistence
  connection flows, unrelated to templates/broadcasts/messaging, not
  investigated further here (out of this feature's scope).

## flow-send-form (+ onboarding form kind), 2026-11-24
- `server/test/flowSendForm.test.js` (10, stubbed engine, AC1-AC8) and
  `server/test/flowSendFormUI.test.js` (1, Playwright, AC9): all pass.
- Regression: flowEngine*, flowValidation, aiAgentEnqueue (now lists
  `flow_form_submitted` as silent), whatsappFlows, whatsappFlowsPhase3,
  flowLiveBooking, productMessages, automationRuleViewEdit, whatsappFlowsUI:
  134 + 5 pass, local embedded Postgres with migration 107 applied.
- No failures found during the build.
- Live check pending: MANUAL_TESTS.md #16.

## merge master + custom-forms, 2026-11-24
- Full suite on the merged branch (local embedded Postgres): 1050/1055 pass.
  The 4 failures also fail on a clean origin/master checkout, so they are
  pre-existing: api.test.js coexistence onboarding and
  embeddedSignupConnectRuntime runtime 1 (already in CLAUDE.md), chatUiPass
  #10 contacts CSV import (expects the old upload-on-pick flow; the opt-in
  modal now opens first), errorDialogUI details-array dialog (timeout).
- First run failed 113 files: master added @anthropic-ai/sdk, not installed
  locally. npm install fixed it (environment, not code).
- custom-forms: customForms.test.js (6, AC1-AC6) and whatsappFlowsUI builder
  test (AC7) pass. whatsappFlowsUI booking test updated to the builder's
  selectors (the old fixed-field editor no longer exists).
- Regression: whatsapp*, flow*, metaWebhook*, webhookForwarding,
  productMessages, coexistenceEchoIngestion, aiAgentEnqueue, comingSoonPages,
  settingsRedesign: 194/194. Screenshots at 1440 and 390 px: no overflow, no
  page errors.

## template-category-change, 2026-11-24
- templateCategoryChange.test.js: 8/8 (AC1 CRM create, AC2 Hub create, AC3
  sync change, AC4 Meta previous/correct_category, AC5 fallback when Meta
  rejects the fields, AC6 webhook advance + completed, AC7 name/en-US match,
  AC8 UI static). Meta faked, local Postgres.
- Regression: template*, apiV1*, metaWebhook*, webhookForwarding,
  consentTracking, coexistence echo: 289/289.
- Browser check (Playwright): both card notes render, filter shows 2 cards, no
  page errors.
- No failures found during the build.

## template-approval-guard, 2026-11-24
- `server/test/templateApprovalGuard.test.js` AC1-AC7: 7/7 (local DB, faked Meta).
- Mutation check: guard disabled -> AC1, AC2, AC4, AC7 fail.
- Regression: 60 files (template/apiV1/broadcast/flow/chat/messaging/consent/
  ecommerce/alert) 526/526.
- Fixture updates (tests relied on sending unapproved templates): two stubbed
  template rows gained `status: 'approved'`; consentTracking's no-WABA draft
  templates are marked approved in its helper. Broadcast suites needed no
  change once create stores Meta's returned APPROVED status.

## preexisting-test-failures, 2026-11-24
Four files failed on master. No app code changed; three tests were stale.
- `api.test.js` onboarding connect: never stubbed `metaClient.listPhoneNumbers`
  (register decision reads Meta's is_on_biz_app since 2026-09-08), so it hit
  real Meta -> 502. Stubbed; added a case: number reported on the Business app
  is not registered even without via_coexistence. 13/13.
- `embeddedSignupConnectRuntime.test.js` runtime 1: same missing stub in the
  shared beforeEach. 5/5.
- `chatUiPass.test.js` test 10: CSV import now opens a confirm modal (opt-in
  step, 2026-11-23); the test expected an immediate upload. Test now clicks
  Import. 15/15.
- `crossTabTenantIsolation.test.js`: 2/2 with no change (earlier failure was
  environmental).
- Run note: set `DATABASE_URL` and `TEST_DATABASE_URL` as separate literals;
  `export A=x B=$A` expands `$A` before it is set.

## ai-handover-wording, 2026-11-24
- `aiAgent.test.js` "15 handover wording": inside hours, later today, tomorrow,
  next week, no hours, edited message, no time promise. aiAgent 20/20.

## google-signup-email-and-coupon, 2026-11-24
- `googleLogin.test.js` 10/10: AC2 (UI) asserts the Google email is filled and
  read-only; AC4 (UI) asserts the login -> signup handover (email filled, read
  once, account created with only a business name); new coupon (UI) test
  (invalid code, WASIMR10 -> Rs 1, checkout body carries couponCode, plan switch
  clears it).
- Mutation check: with the old signup.js/app.js the 3 UI tests fail.

## unpaid-signup-block, 2026-11-24
- `unpaidSignupBlock.test.js` AC1-AC7 7/7; `googleLogin.test.js` 10/10 (UI: unpaid
  account sees "Complete your payment"; signup has no Next without payment);
  `clientSuspensionPaywall.test.js` updated: its "pending_setup passes" test
  encoded the old decision, now asserts 402 payment_required.
- Full suite: 1084/1088. Failing: tenantIsolation #3 and errorDialogUI (both
  fail identically on master without this change), optInKeywordPhase4 #6
  (intermittent, 1 in 3; millisecond timestamp tie in alertRunner, fixed
  separately).
- Test fixture: `test/helpers/activateRegisteredClients.js` preloaded by
  `npm test` activates clients signed up through Node fetch.

## hub-api-conversations-paging, 2026-11-25
- `hubApiConversationsPaging.test.js` AC1-AC4 4/4 (local embedded Postgres).
- Mutation check: with the old conversations route all 4 fail (AC4 via the
  rate limiter after AC1 looped; loop now bounded).
- Regression: apiV1Reads 12, apiV1 14, apiV1ErrorShape 14,
  hubApiParamsAndRejections 6, hubApiPhoneValidation 4, chatAssignment 13,
  chatNotes 7, chatsLastAgentReplyAt 17, consentTracking 8, contactTimeline 4,
  marketingConsentAttestation 6, unpaidSignupBlock 7: all pass.

## contacts-bulk-tags, 2026-11-26
- `contactsBulkTags.test.js` AC1-AC6 6/6 (local embedded Postgres).
- Browser check (Playwright, :4000, disposable client): select 2 of 3
  contacts, create "Chennai" from the modal, add existing "VIP", remove "VIP";
  table chips and toasts correct, selection kept, no page errors.
- Regression: analyticsTagsMultiTag, apiV1, broadcastTagAudienceMultiTag,
  consentHardeningPhase2, contactSegments, contactTags, contactTagsWrite,
  contactsCsvImport, contactLists, settingsRedesign: 87/87 pass.

## admin-failed-sends-summary + ctwa-coming-soon, 2026-11-26
- `adminFailedSendsSummary.test.js` AC1-AC5 5/5 (local embedded Postgres;
  AC5 is a Playwright check of the admin Activity tab, table + empty state).
- `ctwaAdsPage.test.js`: the "no longer marked Soon" assertion encoded the
  2026-11-23 decision; now asserts Soon, and the UI test opens the page with
  `wasi_preview_ctwa=1` so the hidden page keeps its coverage. 6/6.
- Regression: comingSoonPages 3, ctwaAdMetrics 8, ctwaConversions 5,
  metaMessageErrorMessages 5, broadcastDetail 6, adminSummaryRedesign 4,
  adminUiRedesign 9, hubApiParamsAndRejections 6, messagesApiKeyAttribution 3,
  adminRoleEnforcement 10: all pass.

## marketing-messages-api, 2026-11-26
- `marketingMessagesApi.test.js` AC1, AC2 (x2), AC4-AC7 7/7 (local embedded
  Postgres, faked Meta). Mutation check: with the route decision disabled,
  4 fail.
- Browser check (Playwright, :4000, disposable client): WhatsApp tab card
  shows status and per-route table; toggle saves (db true), no page errors.
  Card moved to full width after the first check showed it cramped.
- Regression 24 files, 198 tests, all pass: templateApprovalGuard, apiV1,
  sendRetryQueue, metaSendPacing, broadcastRetry, broadcastPacing,
  webhookForwarding (key set), metaWebhookDispatch, metaWebhookEchoRouting,
  adminRoleEnforcement, adminFailedSendsSummary, customerLocation,
  apiV1AuthenticationTemplateSend, marketingConsentAttestation,
  hubApiParamsAndRejections, messagesApiKeyAttribution, chatsLastAgentReplyAt,
  coexistenceEchoIngestion, messagingTier, broadcastDetail,
  templateCategoryChange, metaMessageErrorMessages, consentTracking,
  apiV1TemplateMediaAndMessagingLimit.

## mm-activity-sharing, 2026-11-26
- `marketingMessagesApi.test.js` 8/8: new AC8 (default off, Manager reads
  but gets 403 on change, Agent 403, Owner and Admin change it, audit rows,
  value sent to Meta, admin sees it); AC1 now asserts an explicit false.
  Mutation check: without the Admin gate on PUT, AC8 fails.
- Browser check (Playwright, :4000, disposable client): card shows, toggle
  saves (db true), "Last changed by the account owner", no page errors.
- Regression: whatsappQuickWins 11, whatsappQuickWinsUI 2, settingsRedesign 11,
  adminRoleEnforcement 10, templateApprovalGuard 7, apiV1 14, sendRetryQueue 6,
  webhookForwarding 8, metaSendPacing 8, broadcastRetry 4,
  adminFailedSendsSummary 5, teamMemberAuth 12: all pass.

## hub-api-automation-toggle, 2026-11-30
- `apiV1Automation.test.js` 8/8 on local embedded Postgres (AC1-AC6: list incl.
  a rule created later, rule off/on seen by the CRM route, archived-flow
  warning + `will_run false`, broken flow refused `flow_invalid` with issues,
  cross-client 404 + row untouched, no key 401, bad id/status/extra field 400,
  audit rows name the key).
- Two failures on first run, both test fixtures, fixed in the test: a flow with
  no steps passes `validateFlow` (not "broken"; fixture now has a dead-end
  delay), and registration creates a default key so the audit check picked the
  wrong key (now selected by name).
- Regression: apiKeysSelfServe, apiV1, apiV1ErrorHandler, apiV1ErrorShape,
  apiV1Reads, apiV1Subscriptions, automationRuleViewEdit, flowValidation,
  hubApiConversationsPaging, hubApiParamsAndRejections, hubApiPhoneValidation:
  112/112 with the new file.
- Mutation check: activation check removed -> AC4 fails; client scoping
  removed from the rule update -> AC2/AC3 fail. Restored, 8/8 again.
- 2026-11-30, Sirah Digital only (env `AUTOMATION_API_CLIENT_IDS`): new AC7
  (account not listed -> 403 `feature_not_enabled` on all 4 routes, unset ->
  nobody). 9/9. Mutation: guard removed -> AC7 fails. Regression
  apiV1ErrorShape, apiV1ErrorHandler, hubApiParamsAndRejections + this file:
  34/34.

## remove-admin-template-approve, 2026-11-30
- `api.test.js` + `adminUiRedesign.test.js` 22/22 on local embedded Postgres.
  AC1: admin `PATCH /api/admin/templates/:id` is 404, status and `approved_at`
  unchanged, list still works. AC2: no Approve/Reject in the list or the
  detail popup, View shows the body.
- The removed Approve-confirm test was also the only check that a failed
  confirm keeps the dialog open; moved to the payment-reminders confirm with
  the send request intercepted (nothing sent). Passes.
- Mutation: old route, schema and repo function restored -> AC1 fails.
  Restored the change, 22/22.

## messaging-limit-field, 2026-12-01
- `messagingTier.test.js` new AC1-AC5 on local embedded Postgres, Meta faked
  per field: new field stored and requested on v27.0 (legacy call skipped);
  new field 400 -> legacy stored; new field absent -> legacy; neither ->
  `unknown`; `TIER_2K` = 2000. Existing tier tests unchanged and green.
- Regression: messagingTier, sendabilityMessages,
  apiV1TemplateMediaAndMessagingLimit (limit card, `/api/v1/account`),
  wabasMessagingTier: 46/46.
- Not verified live: the new field's real value on production numbers
  (MANUAL_TESTS #29).

## agentic-flow-builder, 2026-12-07
- `aiFlowBuilder.test.js` 14/14 on local embedded Postgres (migrations 117,
  118 applied there), model stubbed: AC1 draft saved with engine config shapes,
  entry and positions, zero editor issues; prompt carries only approved
  template names and the client's own ids, no contact data; AC2 draft only,
  no rule, never sends; AC3 one repair call then 422 with zero rows; AC4
  refusal not repaired; AC5 not_supported + keyword-in-use; AC6 Agent 403,
  off-allowlist `feature_not_enabled`, Manager allowed; AC7 cap 429, model
  error not counted; no key 503; short description 400; checkDraft units.
- Mutation check: removing the attribute-id check makes the tenant test fail.
- Regression: aiAgent, aiAgentEnqueue, aiAgentUI, apiV1Automation, flowEngine*,
  flowSendForm(UI), flowValidation, flowEditorSharedTokens: 119 pass.
  automationRuleViewEdit, oneSystem, settingsRedesign, accessibility: run as
  temporary copies on `[::1]:4123` because another session's `run-local.js`
  holds :4000 (copies deleted): 40/42. The 2 failures are admin-only
  (`scrollable-region-focusable` on Health and Payment Reminders tables, data
  in the shared local DB makes them overflow); no admin file is touched by
  this change. The new dialog passed the CRM dialog axe check.
- Not verified: a live Anthropic call (no key yet) and the AC8 eval set of 20
  descriptions - both need the owner's key (MANUAL_TESTS #32).

## agentic-onboarding step 2 (setup assistant core), 2026-12-07
- `setupAgent.test.js` 10/10 on local embedded Postgres (migration 119),
  model stubbed (`model.callTools`), sends stubbed to throw. Covers AC1
  (cards only, nothing applied; duplicates skipped; no contacts/other
  tenant in tool results), AC2 (source guard: no send/Meta/rule/consent
  path, strict tools), AC3/AC5 (apply idempotent, edited input, same
  validation text as `POST /api/contact-attributes`, failure writes nothing,
  retry), AC4 (Agent 403, Manager ok, other client 404), AC6 (cap 429 with no
  call, failed call not counted, chat still usable), 8-round stop, max_tokens
  tool drop, busy lease, feature off, 90-day purge.
- Failure found and fixed: card order flaked (2 of 5 combined runs) - all
  cards of a turn had the same `now()` created_at; default changed to
  `clock_timestamp()` in migration 119 (not yet deployed anywhere).
- Mutation: removing the savepoint rollback fails AC3/AC5.
- Regression: aiAgent, aiAgentEnqueue, analyticsDaily, analyticsTagsMultiTag,
  cannedResponses, contactAttributeValues, contactTags(+Write),
  flowValidation, flowEngineOutcome, statementTimeout, crossTabTenantIsolation,
  aiFlowBuilder, consentHardeningPhase1, dormantClientVisibility,
  optInKeywordPhase4: all pass. firstTimeGuidance (the shared `/setup` query)
  passes on a temp copy at [::1]:4123 (port 4000 held by another session).
  tenantIsolation #3 fails, pre-existing and unrelated: it broadcasts a
  pending template, which the template approval guard (2026-11-24) refuses.

## agentic-onboarding step 3 (Home drawer + more cards), 2026-12-07
- `setupAgent.test.js` 14/14 (4 new): template/flow cards open only (409 on
  apply, no template or flow row; bad templates skipped with the modal's own
  reasons: numbered params, missing sample, OTP text), business profile card
  (live read, replacement, Manager 403, owner apply, Meta error on the card),
  AI profile + knowledge (applied through the aiAgent code, never enabled or
  consented, budget refusal leaves nothing), business-profile routes after
  the move into a service. AC2 source guard now forbids setEnabled /
  recordConsent / setKey / createMessageTemplate / saveDraft / callStructured.
- `setupAssistantUI.test.js` 2/2 (Playwright, temp copy on [::1]:4123): chat
  -> cards, apply, edit+apply, owner profile apply, template opens prefilled
  and is not submitted, reopen keeps the chat; feature off hides the card.
- Mutation: removing the owner-only check fails the business profile test;
  removing the "opens" check fails the template/flow test.
- Regression: aiAgent 20/20; accessibility (every CRM dialog incl. the new
  drawer passes axe, light + dark), firstTimeGuidance, oneSystem,
  settingsRedesign, templateLibraryUI 8/8: pass. accessibility "every admin
  page" (2 tests) fails on health / payment-reminders scrollable tables:
  pre-existing, admin only, not touched here.

## agentic-flow-builder step 4 (change a flow with AI), 2026-12-08
- `aiFlowBuilder.test.js` 19/19 (5 new, model stubbed): a change makes a new
  draft "<name> (AI edit)" while the original flow, nodes and edges stay
  byte-identical and its rule is untouched and named back; the server's
  change list (added / changed / branches); untouched steps keep stored
  config (templateLanguage) and canvas position; no-change -> 422 counted;
  still-broken draft -> one repair -> 422; other client's flow / unknown id
  -> 404, no model call, nothing counted; Agent 403, allowlist off, model
  error 503 uncounted, cap 429; fromNodeConfig inverts toNodeConfig for
  every step type. The 14 describe-a-flow tests pass unchanged after the
  model loop moved into `draftWithModel`.
- `aiFlowChangeUI.test.js` 2/2 (Playwright, temp copy on [::1]:4123): the
  editor's Change with AI opens the modal above the editor in change mode,
  the copy opens with the change note and rule name, the original keeps one
  step, Describe a flow reopens in describe mode; button hidden when off.
  Found a real bug: `hidden` did not hide the button or the example chips
  (`.btn-auto` / `.chip-row` display rules win); fixed with a scoped
  `[hidden]` rule in `index.css`.
- Mutation: always re-mapping config, dropping the no-change check, and
  renaming the original each fail a Step4 test.
- Regression: setupAgent, apiV1Automation, contactTimeline, flowValidation,
  automationRuleViewEdit, flowSendFormUI, setupAssistantUI, oneSystem,
  themeAndVisualRefresh, accessibility (CRM dialogs, light + dark): 109/111.
  The 2 failures are the same pre-existing admin axe pages (health,
  payment-reminders scrollable tables).

## recently-engaged-segment, 2026-12-08
- Local embedded Postgres. `recentlyEngagedSegment.test.js` 7/7 (AC1-AC7:
  schema 1-365 whole days, bound parameter, preview counts per window, any
  qualifying chat counts, no-chat/never-wrote excluded, tenant isolation,
  AND/OR with a tag, save/list, broadcast audience resolution).
- `segmentBuilderUI.test.js` 6/6 incl. new 5 (chip creates, selects, shows
  "1 contact", second click reuses, no duplicate) and 6 (builder "Last
  reply" row previews the same count).
- Regression: contactSegments 16/16 (incl. real broadcast against a
  segment), oneSystem 8/8, accessibility: every CRM page and dialog passes
  axe light + dark; "every admin page" (2 tests) fails on health /
  payment-reminders scrollable tables: pre-existing, admin only, not
  touched here.
- Production read-only timing: Fortune Innovatives (2,265 contacts) 7/30/90
  days = 139/602/1,059 contacts, ~2 ms each.

## whatsapp-calling phase 1, 2026-12-08
- whatsappCalling.test.js 16/16 (local Postgres, Meta stubbed): AC1 one
  ringing row, retried webhook ignored; AC2 ringing list; AC3/AC4 pre_accept
  then accept with the same SDP, second Answer 409, hang up only by the
  claimer or Owner/Admin (403 otherwise); AC5 decline sends reject; AC6
  terminate sets completed + duration or missed, 90 s sweep marks missed;
  pre_accept refused releases the claim (mutation-checked: without the commit
  before the 502 the release is rolled back and the test fails); accept
  refused marks failed + terminates; AC7 history has no SDP; AC8 settings
  Owner/Admin only, audited, Meta refusal shown; AC9 tenant isolation; AC10
  call statuses never reach message status forwards; username caller and
  business-initiated events handled.
- whatsappCallingUI.test.js 8/8 (Playwright, fake mic, real WebRTC against a
  second page acting as Meta): ring on Home, answer/connect/mute/hang up,
  customer hangs up, decline, missed, mic blocked keeps it ringing, chat
  timeline, settings switch, axe WCAG 2.2 AA on the call bar in light and
  dark at 1360 and 390 px.
- Regression: webhookForwarding, metaWebhookDispatch, metaWebhookEchoRouting,
  customerLocation, coexistenceEchoIngestion, chatsLastInboundAt,
  messagesApiKeyAttribution, whatsappQuickWins, aiAgent 97/97 with the new
  tests; whatsappQuickWinsUI, oneSystem, settingsRedesign,
  themeAndVisualRefresh pass; chatUiPass 15/15 (needs dotenv preloaded, the
  file never loads it; pre-existing); accessibility 9/11, the 2 failures are
  the pre-existing admin Health / Payment Reminders
  scrollable-region-focusable issues, no CRM page or dialog fails.
- Not tested: a real call (needs a Cloud API number with a limit of 2,000+
  and the `calls` webhook subscribed), MANUAL_TESTS #36.

## whatsapp-calling phase 2, 2026-12-08
- whatsappCallingPhase2.test.js 12/12 (local Postgres, Meta stubbed): AC1
  permission state, request only inside the window, Meta's limit shown;
  decision 1 roles (Agent 403 until the switch is on); AC2/AC3 the reply
  is stored readably and starts no flow, rule or forward (mutation-checked:
  without the skip the test fails); AC4-6 outbound connect, Meta's answer
  only to the caller, ACCEPTED/REJECTED/terminate, outgoing calls never in
  the ringing list (mutation-checked); one live outgoing call per chat;
  Meta 138006 in plain words; AC8 settings audited; AC9 tenant isolation.
- whatsappCallingPhase2UI.test.js 8/8, run twice (Playwright, real WebRTC
  against a page acting as Meta): Ask to call -> allow -> Call; call,
  connect, hang up, timeline duration; declined; Call back on a missed call
  + cancel while ringing; disabled button explains why (keyboard); mic
  blocked; settings switches; axe WCAG 2.2 AA light/dark, 1360/390 px.
- Failures found and fixed: the timeline kept the browser's duration
  estimate because Meta's terminate webhook arrives after the post-hang-up
  refresh (now refreshed again 6 s later). Test fixes (not weakening): the
  fake Meta peer now sends audio back; the permission reply is sent a second
  after the request (Meta's timestamps are whole seconds); the missed call
  rings before it ends, as a real one does; meta state restored in finally.
- Not tested: a real outgoing call (MANUAL_TESTS #40).
- Fix, same day (found on production by the owner): the fakes said DISABLED
  and still answered the permission read; real Meta says NOT_SET and refuses
  with 138000 (read on production). Fakes now match; the server test failed
  (502) and a new browser test "no Call button" failed (button visible)
  before the fix. Mutation-checked: without `#chat-call-btn[hidden]` the
  browser test fails. Phase 2 12/12 + 9/9, phase 1 16/16 + 8/8.
- Fix: Meta 141000 (Coexistence number, seen on production) in plain words
  and kept in the card. New server assertion and browser test failed before
  the fix. Phase 1 16/16 + 9/9, phase 2 12/12 + 9/9.

## campaign-variable-check, 2026-12-08
- Local embedded Postgres. `campaignVariableCheck.test.js` 7/7: AC1 rules
  (name/phone/attribute/static defaults) + UI preselection; AC2 rules + live
  warnings for the test1.4 mapping; AC3 review shows "Example message (for
  Priya)" with the phone number in both places and 2 warnings; AC4 Launch
  with warnings opens the confirm, Cancel creates no broadcast, "Send
  anyway" creates one, a clean mapping launches with no confirm and stores
  `{customer_name: contact_field name, appointment_time: static}`.
- The UI test uses its own port (4017) and routes app.js's localhost:4000
  API calls to it, so it can run while another session holds 4000.
- Regression: templateParams, oneSystem, smartSendingUI, segmentBuilderUI,
  modalScrollGroup1, broadcastDetail, broadcastSmartSending: 91/91 with the
  new file. Accessibility: every CRM page and dialog passes axe light +
  dark; "every admin page" (2 tests) fails on health / payment-reminders
  scrollable tables, as before this change (admin untouched).

## display-name-change, 2026-12-08
- `displayNameChange.test.js` 10/10 (local embedded Postgres, Meta faked):
  AC1 live name saved; AC2 request sent, pending shown, same/short/emoji
  names refused with no Meta call, Meta refusal shown with its reason; AC3
  WhatsApp Business app number: not editable, 409, approval never reaches
  /register or the PIN call; AC4 approval re-registers once with a fresh
  6-digit PIN, redelivery does nothing, rejection stores the reason,
  another number / a name not requested from Wasi is not auto-finished;
  AC5 Manager reads but gets 403 on change/finish, Agent 403, team Admin
  can change; AC6 failed re-register kept with error + 14-day deadline,
  retry from the button succeeds, then 409 nothing to finish.
- `displayNameChangeUI.test.js` 3/3 (Playwright): real name replaces the
  placeholder on the profile card; confirm before sending, pending note
  after; approved-not-finished shows the Finish button and last error.
- Regression (apiV1Reads, marketingMessagesApi, setupAgent, whatsappQuickWins
  + UI, metaWebhookDispatch, webhookForwarding, settingsRedesign, oneSystem,
  onboardingServerSideDiscovery, accessibility): 93/95. The 2 failures are
  "every admin page passes axe" (health / payment-reminders scrollable
  tables), recorded as failing before this change; admin untouched.
- Run note: export `TEST_ADMIN_PASSWORD=dev-only-admin-password` for the
  local seed, or admin-login suites fail in `before()`.

## openai-provider, 2026-12-08
- `openaiProvider.test.js` 9/9 (local embedded Postgres, fetch stubbed for
  api.openai.com only): AC6 provider from key, model never crosses
  providers; AC4 history converts both ways (thinking dropped, call ids
  kept, invalid tool arguments never throw); AC2 callModel request shape
  (gpt-6-luna, key only in the header, one retry on 500, cost); AC1 401 ->
  invalid_api_key, not retried; AC3 structured output schema + refusal; AC1
  key save validated with OpenAI, encrypted, model reset to gpt-6-luna,
  Claude model refused, bad key stores nothing; AC2 real reply job sent and
  `ai_replies.model` = gpt-6-luna, failed call recorded under gpt-6-luna;
  AC3 Describe a flow + Change with AI recorded as gpt-6.2-sol; AC4 setup
  assistant tool loop round trip.
- Failure found and fixed: system prompt blocks were sent as an array in
  `instructions` (OpenAI needs a string).
- Mutation check: letting `modelFor` keep a model of the other provider
  fails 6 of 9.
- Regression: aiAgent, aiFlowBuilder, setupAgent, aiAgentEnqueue 60/60;
  aiAgentUI, setupAssistantUI, aiFlowChangeUI, marketingBrand, accessibility
  26/29 then 27/29: setupAssistantUI asserted the old disclosure wording
  ("an AI provider"), updated to the new text; the 2 remaining failures are
  the pre-existing admin axe (health / payment-reminders tables).

## campaign-recipient-review, 2026-12-08
- Local embedded Postgres. `campaignRecipientReview.test.js` 11/11: AC1
  colour rule (30-day reply, opt-out and not-opted-in only for Marketing,
  131049 only for Marketing and only with no reply since); AC2 preview ==
  recipients actually created for tag (both tag sources), list, segment,
  everyone; other clients' contacts/list/segment never appear; AC3
  `excludeContactIds` leaves contacts out, foreign ids change nothing, bad
  ids 400. Mutation check: disabling the exclusion clause fails AC3.
- `campaignRecipientReviewUI.test.js` 5/5 (port 4018, routes app.js's
  localhost:4000 calls): "Sending to 2 of 3; 1 left out", red unticked,
  axe WCAG 2.2 AA clean on the filled step in light + dark, filters keep
  choices, Launch creates only ticked contacts, all unticked refuses Launch.
  Desktop and 390px screenshots checked (phone stacks phone + reason under
  the name).
- Regression: 28 campaign-related files 195/196 + UI set 52/54. Failing,
  not caused by this change (same result with the three server files put
  back to HEAD): `tenantIsolation` test 3 (its template is never approved,
  so the broadcast is refused since the approval guard). Accessibility
  "every admin page" x2 (health / payment-reminders tables), as before.

## meta-social-foundation, 2026-12-11
- Local embedded Postgres. `socialWebhook.test.js` 12/12: AC1 social-signed
  `page` payload reaches its handler; WhatsApp-signed payload refused on the
  social URL and social-signed refused on `/webhooks/meta` (401); missing
  signature 401; unknown object 200; handler error 500; not configured 503 /
  handshake 403; social verify token handshake. AC3 data deletion status URL
  under `/webhooks/meta-social/data-deletion` resolves, WhatsApp-signed
  refused. Deauthorize audit-logged / invalid 401. Regression: WhatsApp data
  deletion URL unchanged.
- Regression (seeded embedded Postgres, scratchpad runner): 19 WhatsApp
  webhook / forwarding / calling / flows / tier files 157/158. The 1 failure is
  `comingSoonPages.test.js`: `playwright` not installed in this worktree
  (environment, not this change).

## lead-ads (server), 2026-12-11
- Local embedded Postgres, Meta faked. `leadAds.test.js` 11/11: mapLead;
  AC7 Agent 403, connect URL on the social app with leads scopes; callback
  stores the Page token encrypted, subscribes `leadgen`, status never returns
  a token; another client cannot take the Page; forged state -> expired. AC1/
  AC3 signed leadgen -> mapped lead, contact tagged "Lead Ads",
  opt_in_status stays `unknown`, `lead.received` queued, replay adds none.
  AC2 Graph failure -> 500 and no row, retry succeeds. Disabled/unknown Page
  stores nothing. AC4 import follows paging, second run imports 0. AC5 Hub
  API scoped per key, `since` paging without repeats. Leads list/CSV
  (formula neutralised), Agent 403. Deauthorize, disconnect.
- Mutation check: removing the Page-ownership clause in the callback upsert
  fails the "another client cannot take" test.
- Regression: `socialWebhook` + 14 WhatsApp webhook/forwarding/API files
  102/103 (the 1 is `integrationsPage.test.js`, playwright not installed);
  `publicApiDocs.test.js` 7/7 after documenting `GET /api/v1/leads` and
  `lead.received`.

## lead-ads (UI), 2026-12-11
- `leadAdsUI.test.js` 5/5 (Playwright, port 4019, embedded Postgres): opens on
  Lead forms, Page listed "Receiving leads", 50 rows + Load more -> 55,
  answers expand; form filter; empty client gets Connect button and empty
  state; Click-to-WhatsApp tab still says Coming soon, arrow keys switch
  tabs; axe WCAG 2.2 AA clean light + dark. Desktop and 390px screenshots
  checked.
- Failures found and fixed: `hidden` lost to `.btn-*`/toolbar `display`
  (Load more and toolbar stayed visible) -> `[hidden] { display: none }`
  rule; dark-mode contrast on two `btn-ghost` buttons -> `btn-secondary`.
  Test fixes (the tests were wrong): answers regex made case-insensitive
  (CSS capitalises question names); test form ids made numeric (Meta form
  ids are numeric and the API rejects others). One run reported a
  file-level error after all 5 passed; 3 later runs clean.
- Changed by intent: `comingSoonPages` (Ads no longer "Soon"),
  `ctwaAdsPage` (Soon badge 0; opens the Click-to-WhatsApp tab first).
- Regression (seeded embedded Postgres): comingSoonPages, ctwaAdsPage,
  ctwaAdMetrics (needs META_APP_ID, normally from .env), ctwaConversions,
  integrationsPage, publicApiDocs, socialWebhook, leadAds pass.
  `firstTimeGuidance` 8/9: the Agent invite test times out the same way with
  the UI changes stashed (pre-existing, not this change). `accessibility`
  9/11: the 2 are the known admin-page axe failures.

## instagram-automation IG1 (connect + activity page), 2026-12-11
- `instagram.test.js` 12/12 (embedded Postgres, Meta faked): connect callback
  (account saved, fields subscribed, other client's account refused), webhook
  parsing of DM/echo/story/comment/mention, duplicates ignored, hooks run once
  per new event and a failing hook still answers 200, DM window and private
  reply once/7 days enforced, token error 190 marks the account expired,
  tenant isolation. Mutation check: removing the DM window check fails a test.
- `instagramUI.test.js` 6/6 (Playwright, port 4020): no Soon badge, account
  listed, Needs a person filter, thread shows inbound and replies, DM reply
  sent to Meta, public comment reply, DM box disabled with no window, Mark done,
  Agent has no Connect/Disconnect, empty client gets Connect, axe WCAG 2.2 AA
  clean light + dark. Desktop and 390px screenshots checked.
- Failures found and fixed: axe `listitem` - the `<ul>` itself had
  `role="tabpanel"`, so its items lost their list; moved the role to a wrapper
  `div`. Test fix (the test was wrong): it clicked Mark done after a human
  reply, which already clears Needs a person by design; Mark done now first.
- Changed by intent: `comingSoonPages` (no page is Soon now; asserts 0 badges).
- Regression: instagram, socialWebhook, leadAds, leadAdsUI, comingSoonPages,
  ctwaAdsPage, publicApiDocs pass; `accessibility` 9/11, the 2 are the known
  admin `health` panel failures (CRM pages, including Instagram, pass).

## instagram-automation IG2 + IG3 (rules, auto DM, AI DM replies), 2026-12-11
- `igAutomation.test.js` 15/15 (embedded Postgres, Meta and the model
  stubbed): matching (priority, whole words, `*` comments only, post filter);
  AC3 comment rule public + private reply once, replay sends nothing; AC4 DM
  and story keyword rules; AC5 10-min per person, pause, hourly cap, blocklist
  (no rule, no AI, Needs a person); rules/settings API (Agent 403, invalid
  rules 400, other client 404, test box, posts); AC6 AI: legal gate, switch,
  answers from knowledge with an Instagram prompt and usage counted, rule
  beats AI, refusal -> handover + cooldown, shadow, model error, person active.
  Mutation checks: removing the legal gate, the 10-min limit or the blocklist
  each fails a test.
- `instagramUI.test.js` 8/8: adds Rules tab (create with post, list, try,
  edit, off, delete; DM rule shows DM box only), Settings tab (save, AI
  explains why unavailable), Agent has no Rules/Settings tabs, axe light +
  dark on all three tabs. Screenshots checked.
- Failures found and fixed: "Try a message" ignored post-limited rules when no
  post was picked (found by the UI test) -> it now finds them and says so.
  `chatsLastAgentReplyAt` source scan flagged `ig_conversations.last_agent_reply_at`
  (from IG1; not run then) -> column renamed `last_human_reply_at` (migration
  125 never deployed) instead of loosening the WhatsApp guard. Test fix: a
  Playwright wait on an `<option>` needs `state: 'attached'`.
- Environment: this folder's `.env` sets `TEST_ADMIN_*` to production values;
  against embedded Postgres the run needs the seeded demo admin
  (`TEST_ADMIN_EMAIL=admin@wasi.local TEST_ADMIN_PASSWORD=dev-only-admin-password`).
- Regression: aiAgent, aiAgentEnqueue, aiJobs, openaiProvider, setupAgent,
  apiV1Automation, automationRuleViewEdit, instagram, socialWebhook, leadAds,
  publicApiDocs, chatsLastAgentReplyAt 158/158; comingSoonPages, ctwaAdsPage,
  leadAdsUI, instagramUI, aiAgentUI pass; `accessibility` 9/11, the 2 are the
  known admin `health` panel failures.

## meta-social per-client switch + pass-on, 2026-12-12
- `socialAccess.test.js` 7/7: listed client gets Lead Ads + Instagram; others
  get `{enabled:false}` / 403 `social_not_enabled` (tenant routes, connect,
  `/api/v1/leads`), connect callbacks redirect `not_enabled`, their webhook
  events are not stored; empty = nobody, `*` = all. Pass-on: body
  byte-identical with Meta's signature to the Page / Instagram address; bad
  signature never passed on; a failing other system leaves Wasi's 200; unset
  or http:// = off. Mutation checks: removing the webhook switch or the route
  switch fails tests.
- Changed by intent: feature tests set `SOCIAL_CLIENTS='*'`; `comingSoonPages`
  (client not listed: Instagram + Ads show Soon again), `ctwaAdsPage`,
  `leadAdsUI`, `instagramUI` count visible Soon badges (the badge stays in the
  page, hidden, for listed clients).
- Environment: the local demo held port 4000, which many UI tests use; first
  runs were invalid and were rerun with the port free. Two page-load timeouts
  on a busy machine passed on rerun.
- Regression: server suites (AI agent, automation, Instagram, Lead Ads,
  webhooks, public API docs, data deletion) pass; comingSoonPages,
  ctwaAdsPage, automationRuleViewEdit, leadAdsUI, instagramUI, aiAgentUI,
  integrationsPage pass; `accessibility` 9/11 (known admin `health` panel).

## Instagram DM files, phase A (2026-12-12)
- New `server/test/instagramFiles.test.js` 5/5: file checks (type, size, renamed file,
  empty), DM byte limit (1000 English chars sent, 400 Tamil chars refused before Meta),
  PDF send (private bucket, signed link to Meta, caption after, UTF-8 Tamil file name,
  thread shows file without path/link, 10-minute view link, other client 404),
  refusals (bad file 400, storage unset 409, window closed 409, nothing uploaded),
  Meta refusal (502 with Meta's reason, failed row keeps its file, image type).
- `instagramUI` 9/9 with a new test: sent PDF shows in the thread, Attach/Remove, the
  send is multipart and "not set up" is explained; axe passes light and dark.
- Failure found and fixed: the chosen-file box stayed visible after Remove (CSS
  `display:flex` beat `[hidden]`).
- Failure found and fixed (environment): embedded Postgres on Windows was WIN1252 and
  could not store Tamil; `test/support/embeddedPostgres.js` now uses UTF-8 / C locale.
- Regression: all 9 embedded-Postgres suites 88/88 (AI jobs, IG automation, Instagram,
  Instagram files, Instagram UI, Lead Ads, Lead Ads UI, social access, social webhook);
  `oneSystem` + `themeAndVisualRefresh` 21/21 against a throwaway seeded database.

## Instagram DM files, phase C (2026-12-12)
- `instagramFiles.test.js` 7/7 (2 new): Agent cannot upload (403), bad file 400,
  manager upload 201 (id/name/kind/bytes only), file-only DM rule allowed, comment rule
  with a file 400, another client's file 400, 1200-byte Tamil rule text 400, rule with
  neither text nor file 400; webhook DM "FEES" -> Meta gets the text then the PDF
  (signed link), both `ig_sends` rows recorded with the rule id and file id.
- `instagramUI` 10/10 (1 new: DM default, File field hidden for comment rules,
  upload without storage explains why). One existing test changed by intent: it
  relied on new rules defaulting to Comment; it now picks Comment explicitly.
- Regression: `igAutomation`, `instagram` pass (37/37 with the UI file).

## Instagram DM files, phase B (2026-12-12)
- `instagramFiles.test.js` 9/9 (2 new): DM with photo (via an in-CDN redirect), PDF,
  shared post, view-once and a `169.254.169.254` link: photo/PDF stored under
  `ig/<client>/in/` with mime/kind/size, share kept as a link, view-once kept without
  URL, the non-Meta link never fetched and marked not saved; thread exposes file ids
  (no Meta link for stored media); `/files/:id` opens received media; list shows
  "Photo, File, Shared post". Expired link (403) recorded; storage off leaves links.
- `instagramUI` 10/10: received photo button + shared-post link (`noopener noreferrer`);
  axe passes with attachments in the thread.
- Regression: `igAutomation`, `instagram`, `socialWebhook` (49/49 with the UI file).

## Instagram rich DMs, phase D (2026-12-12)
- New `instagramRich.test.js` 11/11 (embedded Postgres, Meta + storage faked): message
  shapes (quick replies, heart, MEDIA_SHARE, cards web_url vs postback); composer buttons
  reach Meta and show in the thread, over-long / no-text / 14 buttons refused before Meta;
  heart and post share; quote sends `reply_to.mid`, another conversation's message 400;
  react/unreact with `love`, other client 404, closed window 409 before Meta; their
  reaction set and cleared on our send, unknown mid ignored; postback stored once as a DM
  with the label and a keyword rule answers it; rule validation (comment rule, cards
  without text, http link, 11 cards, PDF as card picture, unknown picture); rule sends
  cards with a signed picture link then text with buttons, no signed link in the thread;
  webhook field fallback, resubscribe route, total refusal marks not subscribed.
- `instagramUI` 12/12 (2 new): resubscribe button, heart/quote/buttons/heart sticker/post
  share from the inbox; rule form buttons + card saved, hidden for comment rules; axe passes
  with a card open.
- First run failed on the test itself (a fixed 2025 timestamp closed the 24h window).
- Regression: instagramFiles, igAutomation, instagram, socialWebhook 48/48; socialAccess 7/7.

## Instagram phase E (2026-12-12)
- `instagramRich.test.js` 13/13 (2 new): seen/typing sent as `mark_seen`/`typing_on`,
  nothing sent outside the window, other client 404; starters + menu POST body (web_url vs
  postback), read back, clearing the menu sends DELETE `persistent_menu`, Meta refusal
  502 with Meta's text and nothing stored, 5 starters / http link / 81 chars 400, client
  without an account 409.
- `instagramUI` 13/13 (1 new): open DM -> one `mark_seen`; three keystrokes -> one
  `typing_on`; starters/menu saved and shown after reload; axe passes on Settings.
- Regression: instagramFiles, igAutomation, instagram, socialWebhook, socialAccess 55/55;
  oneSystem + themeAndVisualRefresh 21/21.

## Instagram post picker (2026-12-12)
- `instagramPostPicker.test.js` 3/3 (new): 150 posts over two pages returned in order with
  2 Graph calls (second carries `after`); no account = empty list, no call; rule picker lists
  151 options, search "group 4" leaves one reel selected, clearing keeps the choice.
- Regression: instagramUI, instagram, instagramFiles 34/34.

## Instagram login webhooks (2026-12-12)
- `socialAccess.test.js` 9/9 (2 new): event signed with the Instagram app secret is accepted,
  stored for the connected account and passed on to `SOCIAL_RELAY_IG_LOGIN_URL` with Meta's
  signature; app-signed events keep `SOCIAL_RELAY_INSTAGRAM_URL`; any other secret, or the
  Instagram secret when unset, gets 401 and is never passed on.
- Regression: instagram, instagramFiles, instagramPostPicker, instagramRich, instagramUI,
  leadAds, leadAdsUI, socialWebhook 78/78.

## Instagram linked Page subscribe (2026-12-12)
- `instagramPage.test.js` 7/7 (new, AC1-AC7): linked Page found via `me/accounts` subscribed with
  `leadgen` using that Page's token; Page that already has the app gets no POST; no linked Page =
  `no_page` and connect still succeeds; refused = `failed`; Lead Ads Page token used when the
  Instagram token cannot list Pages; Check again re-runs (other client 404); Lead Ads disconnect
  keeps the app on a Page an Instagram account uses.
- `instagramUI.test.js` 14/14 (1 new): warning shown, axe clean light and dark on the account
  card, Check again subscribes the Page and clears the warning.
- `instagramRich.test.js`: resubscribe answer now also carries `pageCheck`; the exact-shape
  assertion was updated (test out of date, not weakened).
- Regression: instagram, instagramFiles, instagramPostPicker, leadAds, leadAdsUI, socialWebhook,
  socialAccess, igAutomation all pass.
- Flake (environment, not code): on this PC, embedded Postgres 18 `io_worker` processes outlive
  their server; a test file can then hang or hit EPERM in `stop()` after all tests pass. Rerun passes.

## One contact per WhatsApp number (2026-12-14)
- `phoneDuplicates.test.js` 6/6 (new, AC1-AC5): `withIndiaCode` cases; CSV parse/import adds 91
  and reports `codeAdded`; Add/Edit contact normalise, letters 400, duplicate 409; a full `91...`
  number reuses a typed contact (with and without `wa_id`) and leaves a WhatsApp-created `65...`
  contact alone; merge moves tags/fields/lists/consent/messages and keeps the saved name, dry run
  rolls back, re-run finds no pairs; a short-only chat moves to the kept contact.
- Failure found and fixed: the adopt step first matched any 10-digit contact, so `916591230000`
  took over a real Singapore contact `6591230000`. Fixed by adopting/merging only `wa_id` null.
- Regression (local Postgres): 23 files, 198/198 (Hub API, lists, CSV, bulk tags, lead ads,
  consent, webhook, WooCommerce, segments, campaigns, messaging tier).
- UI on port 4000: contactsDelete, settingsRedesign, firstTimeGuidance, leadAdsUI, woocommerceUI
  34/36; the 2 failures (settingsRedesign webhook text, firstTimeGuidance Agent invite redirect)
  fail identically on pre-session commit c8e5c8d, so they are already broken and unrelated.

## Contacts CSV multi-line cells, phone search, import notes (2026-12-14)
- `csvContacts.test.js` 22/22 (2 new): quoted multi-line cell stays one row (CRLF and LF,
  escaped quotes); error row numbers count a multi-line cell as one row.
- `contactsSearchImportNotes.test.js` 1/1 (new, UI): a multi-line message CSV imports with one
  real rejection; "See 2 notes" opens the dialog listing Row 3 and the ignored column; search
  finds the contact by "73054 26819" and "+91-73054-26819".
- Real file check: Fortune Innovatives' `00_Test_List.csv` went from 4 imported / 44 rejected
  to 4 imported / 0 rejected.
- Regression: contactsCsvImport, contactLists, phoneDuplicates, contactsDelete,
  broadcastPacing, contactsBulkTags pass; settingsRedesign webhook test still fails as before
  (pre-existing, unrelated).
- Follow-up (rejected rows shown inline): `contactsSearchImportNotes.test.js` 2/2 - invalid,
  missing and duplicate rows listed under the summary with the person's name; 25 rejected
  rows show 20 plus "See all 25" opening all 25. With csvContacts, contactsCsvImport,
  contactLists, phoneDuplicates: 48/48.
- Popup version: `contactsSearchImportNotes.test.js` 2/2 - popup opens by itself with the 3
  reasons, link reopens it, 25 rejections all in the popup, a clean import opens no popup.
  Import suites 49/50; the 1 failure (`errorDialogUI` template-placeholder test) fails the same
  on 906875f, before these fixes (pre-existing, unrelated).
- Names from import: `phoneDuplicates.test.js` +3 (number-only name filled, WhatsApp name kept,
  no-name row changes nothing, trimmed; replace-names replaces; list import fills) and
  `contactsSearchImportNotes.test.js` +1 (UI checkbox, "1 name updated from the file").
  With csvContacts, contactsCsvImport, contactLists, broadcastPacing, contactsDelete: 65/65.

## Instagram account note (2026-12-14)
- `instagramUI.test.js`: the old "no linked Page warns, Check again fixes it" test replaced by
  two: nothing received -> reconnect advice, no Page text, no Page-check button, axe light/dark;
  received -> "Last comment or DM received", status API `lastEventAt`.
- instagramUI, instagramPage, instagramRich, instagram: 47/47.
- Regression: igAutomation, instagramFiles, instagramPostPicker, mc6InstagramFlows (39/39);
  mc6InstagramFlowsUI, socialAccess, socialWebhook (24/24). mc6InstagramFlows passes but its
  process does not exit after the last test (open handle, file untouched here; killed after
  30 min). accessibility.test.js not run: needs TEST_DATABASE_URL (guard refuses shared DB);
  the Instagram card's axe check runs inside instagramUI.

## home-message-costs, 2026-12-14
- `metaAnalytics.test.js` +2: "home costs: Meta charges in the account currency plus
  the AI estimate, same period" (AC1, AC2, period fallback) and "a Meta failure or an
  unknown currency does not hide the rest" (AC3, no WABA). metaAnalytics 6/6.
- Browser check (Playwright, local DB, Meta faked): card shows ₹323.42 / 412 messages
  and ₹34.00 AI; 7-day button refetches; "WhatsApp cost details" opens the cost tab (AC4).
- Regression: firstTimeGuidance, oneSystem, accessibility, metaAnalyticsUI 28/29. The
  failure ("an Agent gets no checklist") waits for a redirect the invite page dropped in
  99a5698 (2026-12-08); unrelated, not fixed here.
- Local embedded DB was behind; migrated it to 140 first (local only).

## needs-person-alert, 2026-12-14
- needsPersonAlert.test.js 2/2 (own embedded Postgres; no WhatsApp send): API lists only
  the caller's open handovers, WhatsApp + Instagram, newest first (resolved, no-handover
  and another account's excluded); browser: a chat already waiting at login shows only
  the count, a new handover pops up with name + reason, Open opens the chat and closes the
  pop-up, resolving drops the count.
- Regression (local crm_dev / own DBs): accessibility, oneSystem, aiAgent, aiAgentUI,
  chatAssignment, designSystemPhase1, instagramUI, themeAndVisualRefresh,
  whatsappCallingUI green. themeAndVisualRefresh AC4 caught a literal #fff on the Open
  button; fixed (#FEF3C7). chatUiPass 2/3/5/9 fail before and after this change: the
  invite page shows "Open Wasi" instead of redirecting since 99a5698 (stale test).
  settingsRedesign webhook card expects 4 events, the working copy has 5 (another
  session's uncommitted lead-form event), not this change.

## ai-handover-pause-and-offer, 2026-12-14
- aiHandoverPauseOffer.test.js 9/9 (own embedded Postgres, model/send stubbed, Meta faked): pause units
  (Infinity, gate detail "person"), chosen minutes and until-person pause, offer once after 2 messages
  (buttons), Off and shadow never offer, person reply/resolve ends until-person pause but keeps a timed
  one, webhook "I'll wait" quiet / "Yes, please" AI answers with a "yes" keyword rule present (rule never
  fires), settings values + Manager 403, Instagram offer as quick replies + tap handling + human send.
- Mutation: forcing `offerAnswer = null` in metaWebhook fails the webhook test (rule fires).
- Regression (local crm_dev + own DBs) 129/129: aiAgent, aiAgentEnqueue, aiAgentUI, igAutomation,
  mc6InstagramFlows, mc6bInstagramContactLink, needsPersonAlert, webhookForwarding, metaWebhookDispatch,
  chatAssignment, instagramUI, flowEngine. aiAgent AC3 (2 h cooldown) still passes on the default 120.

## coupon-sirah1year, 2026-12-21
- couponSirah1year.test.js 5/5 (own embedded Postgres, Razorpay faked): AC1 preview Rs 1 +
  invoice stores the code, AC2 other plan refused, AC3 unpaid checkout does not use it up / paid
  one does / other account still can, AC4 expiry boundary 23:59:59 vs 00:00 IST, AC5 WASIMR10 + unknown code.
- partnerConnectUI updated (owner decision: coupon box now shown on the Zeedra plan); applies
  SIRAH1YEAR in the browser and checkout carries it.
- Regression (embedded Postgres): partnerConnectUI, partnerPlan, googleLogin, unpaidSignupBlock 26/27.
  googleLogin "coupon (UI)" fails identically with my changes stashed (pre-existing, noted 2026-10-01).

## renewal-check, 2026-12-22
- renewalCheck.test.js 8/8 (embedded Postgres, Razorpay faked): AC1 suspended + 402 after 3 days, AC2 grace
  works with `paid_until`/`renewal`, AC3 offline/no date/unchecked/trial untouched, AC4 paying lifts it and
  extends from the end (both confirmations agree), AC5 admin suspension kept, AC6 admin on / Paid stops it,
  migration 149 TNPSC rule.
- partnerTrial AC4 now repeats the confirmation: fails with the f80dc3e code (renews_at moved), passes now.
- renewalCheckUI.test.js 2/2. Found and fixed: `.banner` is display:flex, so `hidden` did not hide the empty
  banner for every account; the test fails without the `#renewal-banner[hidden]` rule.
- Regression 129/131 (partner*, unpaidSignupBlock, clientSuspensionPaywall, paymentReminder(+Schedules), api,
  apiV1, publicApiDocs, googleLogin, teamMemberAuth, adminRoleEnforcement); couponSirah1year 5/5. The one
  failure, googleLogin "coupon (UI)", comes from the local `.env` Razorpay keys (checkout opens Razorpay);
  passes with them blanked. partnerConnectUI, partnerPlanUI, oneSystem green; accessibility admin axe
  light/dark still failing as before.

## partner-trial, 2026-12-22
- partnerTrial.test.js 8/8 (embedded Postgres, Razorpay faked): AC1 trial without paying, AC2 Hub API/API-only/
  Lead Ads/consent not blocked, AC3 runner blocks at the end (402, pay link still 201, no second trial),
  AC4 paying early: renews_at = trial end + 30 days, runner leaves it alone, AC5 once per account / not for
  paid or non-partner, AC6 one per number (+ connect hook), AC7 `trial_ends_at` on GET /api/v1/account.
- partnerConnectUI 5/5 incl. new "partner-trial AC1 (UI)" (button, request body, banner, status trial).
- Regression: partnerConnect (exact /app shape now has `trial_days`: expectation updated, intended change),
  partnerActionLinks, partnerApiFixes, partnerPlan, unpaidSignupBlock, clientSuspensionPaywall, paymentReminder(+Schedules),
  onboardingServerSideDiscovery, api, apiV1, publicApiDocs: 108/108; couponSirah1year 5/5 (hung once at its
  own embedded-Postgres stop in the combined run, passes and exits alone). partnerPlanUI, marketingBrand green.
  Failing, not caused here: accessibility admin axe light/dark (known pre-existing); adminSummaryRedesign
  "onboarding stage tiles" needs a stuck client in the local DB (none: the test helper activates signups).

## coupon-sirah1year (pay link), 2026-12-21
- partnerActionLinks.test.js 12/12 (embedded Postgres, Razorpay faked): AC11 pay-link preview Rs 1,
  checkout 100 paise + invoice code + Razorpay note, refused codes make no order, used after paying;
  AC12 browser: coupon box, bad code message, "Pay ₹1", checkout body carries the code.
- Regression 43/44: couponSirah1year, partnerConnectUI, partnerPlan, googleLogin, unpaidSignupBlock;
  googleLogin "coupon (UI)" pre-existing. seoAeo + marketingBrand green. accessibility "every admin
  page passes axe" (light/dark) fails identically with these changes stashed (pre-existing, admin only).

## partner-plan: sent back to Zeedra, 2026-12-22
- partnerPlanUI 2/2: page shows only "Your account is managed in Zeedra", "Go to Zeedra" (href = origin of the
  registered redirect) and Log out; unlinked message, plain message once linked. partnerPlan AC4 checks `partnerUrl`.
- Screenshots light/dark checked (link had an underline, fixed). Regression 109/111 (partner*, renewalCheck(+UI),
  api, googleLogin with Razorpay keys blanked, teamMemberAuth, unpaidSignupBlock, clientSuspensionPaywall,
  oneSystem, accessibility); the 2 failures are the known admin axe light/dark.

## fix(partner-connect) straight to Allow, 2026-12-22
- partnerConnectUI 8/8 incl. new "after WhatsApp connects in partner mode the page goes straight to Allow" (Meta faked:
  embeddedSignup.js and the connect call stubbed in the browser, wabas row written by the test).
- partnerPlanUI 2/2: the API-only page now asserts the "not linked to this account yet" message.

## fix(partner-connect) Google on the connect page, 2026-12-22
- partnerConnectUI: "google on partner login" (button shown in login mode, `intent: 'login'`, reaches Allow, stays on signup.html) and "google on partner signup" (existing Google account, `created: false`, stays in the flow). Google script and `/api/auth/google` faked.
- Regression 24/25 on local embedded Postgres: partnerConnectUI 7/7, partnerConnect, googleLogin. googleLogin "coupon (UI)" times out identically with the change stashed (pre-existing).

## feat(lead-ads) on for every account, 2026-12-22
- `socialAccess.test.js` new "lead-ads-for-all" (an account outside `SOCIAL_CLIENTS`: CRM status enabled, `/api/lead-ads/leads` 200, Hub `/api/v1/leads` 200); Instagram tests still gated. 10/10.
- Tests that asserted the old Lead Ads gate updated to the owner decision: partnerActionLinks AC4 (Pages link 201), partnerApiFixes (`/api/v1/leads` 200), partnerPlan AC5 (Growth enabled), comingSoonPages (Ads has no Soon badge; waits for the status answer before counting).
- Local embedded Postgres, file by file: comingSoonPages 3/3, leadAdsUI 5/5, ctwaAdsPage 6/6, socialAccess 10/10, partnerPlan 6/6, partnerActionLinks 12/12, partnerApiFixes 6/6, instagramUI 15/15.
- accessibility 9/11: admin Health and Payment Reminders `scrollable-region-focusable`, admin only (not touched here), the known pre-existing one.

## fix(automation-optout) A1, 2026-12-23
- `automationOptOut.test.js` 11/11 (own embedded Postgres, real signed webhook, sends recorded not sent): TC-0161, 0162/0345/0721/0723, 0340/0720, 0503, 0736, 0168, 0725, 0412 (run already claimed by the runner), 0368/0369, opt-out from the Contacts screen, no-regression flow.
- Test first: against the old code 9 fail; 0368/0369 already passed (sequences were already stopped in the consent transaction) and the no-regression test passes either way.
- DB-free tests (flowEngineCaptureReplyEndToEnd, flowEngineOutcome, flowEngineRunToRest, mc2, mc3, mc3b) stub the new `contactFlowStateRepo.isRunning` (their fake db has no query); assertions unchanged. Green after.
- Regression: flowEngine, flowEngineCaptureReply, flowValidation, mc1, mc4, mc5, mc6, mc6b, mc7a, mc7b, aiAgentEnqueue, consentAnswerWords, metaWebhookEchoRouting green; on local crm_dev (migrated to 155): aiAgent 20/20, apiV1Automation, automationRuleViewEdit, consentHardeningPhase1/2, consentTracking, metaWebhookDispatch, optInKeywordPhase4, webhookForwarding green.

## fix(automation-blocked-account) A2, 2026-12-23
- `automationBlockedAccount.test.js` 10/10 (own embedded Postgres, real signed webhook): TC-0738/0745/0177, 0743, 0739/0356 (held, then continues), 0740 sequence held, 0741 campaign held, 0748 retry not sent, 0746 Instagram refused, real send rejects `account_blocked`, 0747 API-only run ends, no-regression.
- Test first: against the old code 8 fail; the two no-regression checks pass either way.
- Harness: `stop()` calls `server.closeAllConnections()` first (TC-0743 left a keep-alive socket and the file never exited). An earlier full-file hang did not reproduce after leftover postgres processes were gone; the file now exits on its own in 25 s.
- `metaWebhookEchoRouting.test.js` (stub-only, fake `pool.query` returns no client) stubs the new `partnerPlan.automationBlockReason`; assertions unchanged.
- Regression on local crm_dev: 555 tests across broadcast*, mc1-7, flowEngine*, flowValidation, consent*, instagram*, igAutomation, apiV1*, sendRetryQueue, clientSuspensionPaywall, unpaidSignupBlock, partnerPlan/Trial, renewalCheck, aiAgent*, automation*, metaWebhook*, webhookForwarding, optInKeywordPhase4, templateApprovalGuard: green, except automationRuleViewEdit (port 4000 held by another session at the time, re-run green) and the echo-routing stub above. UI re-run: automationRuleViewEdit, mc4RuleTriggersUI, mc5SequencesUI, instagramPlansUI green.

## fix(automation-human-takeover) A3, 2026-12-24
- `automationHumanTakeover.test.js` 8/8 (own embedded Postgres, real signed webhooks): TC-0708/0350 inbox reply ends the run, TC-0709/0349 assign, TC-0710/0348/0711 resolve then a fresh start, TC-0702/0703 phone reply (smb_message_echoes) ends the run and the next answer is not captured, TC-0090/0091 `*` quiet while a person is on the chat (control answers), TC-0351/0549 Hand off ends the run, TC-0785 Instagram reply from the app ends the run (our own echo does not), no-regression.
- Test first: against the old code 7 fail; the no-regression test passes either way.
- `test/support/embeddedPostgres.js`: Postgres 18 `io_worker` children outlived `taskkill /t` and held the test runner's pipes, so files hung after their last test. Fixed with `io_method=sync` and destroying the child's pipes on stop; 3 runs in a row exited on their own.
- Regression on local crm_dev, 77 files (broadcast*, sequence*, mc1-7, flowEngine*, flowValidation, consent*, instagram*, igAutomation, apiV1*, retry, suspension/unpaid, partnerPlan/Trial, renewal, aiAgent*, automation*, metaWebhook*, webhookForwarding, optIn, templateApproval, chat*, coexistence/echo, lastAgentReply, humanActivity, handover, needsPerson, whatsappCalling, productMessages, whatsappFlows): 709 tests, 707 pass. Both failures predate A3: the `chatsLastAgentReplyAt` source scan flags `services/contactMerge.js` (chat merge keeps the later value, since 1528e94), and `chatUiPass` tests 2/3/5/9 wait for a redirect the invite page no longer makes (since 99a5698; first run also hit port 4000 in use).

## fix(automation-variables) A4, 2026-12-25
- `automationVariables.test.js` 10/10 (own embedded Postgres, real signed webhook): unit (any-case names, "$&" literal, fallback, Meta-safe params), TC-0075 rule reply, TC-0403/0404/0406/0405 flow text, TC-0538/0553 Set field + Notify, TC-0417/0632/0435/0440 template values from contact fields + cleaned static + URL button, TC-0393/0419/0420/0421 go-live refuses unmapped / half-mapped / bad-field / button params, TC-0425 live flow after a template edit (check shown, send stalls with the reason), TC-0404/0537 unknown variable + text into a number field, rule API refusal, no-regression.
- Test first: against the old code 8 fail; the unit test (new module) and the no-regression test pass either way.
- DB-free tests (flowEngineCaptureReplyEndToEnd, flowEngineOutcome, flowEngineRunToRest, mc2, mc3, mc3b) stub `contactAttributeValuesRepo.listForContact` (their fake db has no query); assertions unchanged. 177/177 green with flowEngine*, flowValidation, aiAgentEnqueue, templateParams.

## fix(automation-safe-display) A5, 2026-12-25
- `automationSafeDisplay.test.js` 6/6 (own embedded Postgres): TC-0734 real `sendChatMessage` refuses text and template with `contact_blocked` before any message row; campaign recipient skipped; sequence stopped "Contact blocked"; TC-0716/0344 blocking from the inbox (Meta answer faked) ends the run and the delay never sends; TC-0942/0943 List view escapes minutes and weights (source check of `nodeConfigSummary`); no-regression.
- Test first: against the old code 5 fail; the no-regression test passes either way.
- `publicApiDocs` needs `contact_blocked` on the developers page (added).
- A4 follow-up found by the regression on the rebased commit (fixed in A4 before its push): rule text replies read contact fields only when the reply has `{{` (mc4RuleTriggers stub db), and the go-live variable check reads the field list only for names that are not built in (mc1FlowTagsFields). A4 on 818cc81: 613 tests (automation*, automationRunSafety, instagramSafety, flowEngine*, flowValidation, mc1-7, igAutomation, broadcast*, sequence*, metaWebhook*, consent*, webhookForwarding, aiFlowBuilder, campaignVariableCheck, echo, lastAgentReply, humanActivity), 612 pass; the one failure is the chatsLastAgentReplyAt source scan (contactMerge.js, since 1528e94).

## fix(automation-no-silent-stall) B3, 2026-12-25
- `automationNoSilentStall.test.js` 4/4 (own embedded Postgres): TC-0410/0481/0554/0622 a text step after the 24h window (real `sendChatMessage`) stalls and the chat gets "Flow stopped: ..."; TC-0554 go to a missing flow; TC-0767 the stall reason is on the event and the flag; TC-0069 an archived flow writes `rule_skipped`, nothing sent.
- Test first: all 4 fail on the old code.
- Fixed before push (found by the deploy agent's run): a failed `rule_skipped` write no longer turns "nothing engaged" into handled (`flowEngineOutcome` O11, `mc4RuleTriggers`); on Instagram the stall keeps a reason set a moment earlier in the same pass (igFlowSteps' "Bot flow stopped: ...", `mc6InstagramFlows` AC5). Migration renumbered 166 -> 167 (Instagram phase 1 took 166).

## fix(automation-24h-window) B4, 2026-12-25
- `automationWindow.test.js` 10/10 (own embedded Postgres, the real window rule in the send stub): TC-0601/0607/0608/0609 text, media, list and question steps send the fallback and end the run; TC-0602 a 30 h timeout branch; TC-0601 no fallback stalls and flags; TC-0298/0313/0458/0510/0606/0618 go live refuses the long-wait paths (also through a condition), allows a fallback, a 23 h wait and a template step, and flags a missing or unapproved fallback; TC-0615/0800 a call reopens the window.
- `automationWindowUI.test.js` 1/1: Add Node offers only approved templates without variables, saves `window_template`, shows it in the summary.
- Test first: 8 of 10 fail on the old code (the 2 that pass were already true: B3's stall flag, and flows that need no fallback).
- Meta rules checked in the docs (pricing and calling pricing pages): a message or a call opens the window, answered or missed; reactions are not named, so they still do not count (TC-0616).
- `automationNoSilentStall` TC-0410 now also ages `chats.last_inbound_at`, since the window reads it.
- `mc6bInstagramContactLink` AC3 changed on purpose: a WhatsApp flow with a 3-day wait then a text used to go live; under the approved B4 rule it is refused with `window_closed_after_wait` (never the Instagram delay error). 10/10.

## fix(automation-send-retry) B6, 2026-12-25
- `automationSendRetry.test.js` 4/4 (own embedded Postgres, nothing reaches Meta): TC-0411 a step Meta could not take holds the run, the next step waits, all three go out in order after the retry; TC-0328 every flow send passes `retryTransient: false`; retries after 1, 2 and 4 minutes, then the run stalls and the chat is flagged; a permanent error (code 100) stalls at once with no retry.
- Test first: 3 of 4 fail on the old code (the permanent-error case already stalled at once).
- B5 not built: production has no account with more than one `wabas` row (read-only check, 2026-12-25), and connecting a number updates the one row, so TC-0794-0796 cannot happen.
- Tests changed on purpose: `mc3FlowSteps` send_media/send_list now expect `retryTransient: false` in the send. `whatsappFlowsPhase3` "send outside 24h" also ages `chats.last_inbound_at`: it had failed since B4 (the window reads that column too), found in this regression run.
- Regression (file by file, embedded Postgres or crm_dev): automation* (8 files), flowEngine* (5), mc1-mc7a (9), whatsappFlows, whatsappFlowsPhase3, instagramSafety, inboxMediaAndUnsupported, partnerApiFixes: all pass. `automationSafeDisplay` TC-0942 needs app.js, not in that server-only export; it passed on the full export.

## fix(automation-number-health) B7, 2026-12-25
- `automationNumberHealth.test.js` 7/7 (own embedded Postgres, nothing reaches Meta): TC-0357 a disconnected number pauses the run, flags the chat once, waits 15 min then 1 h, and the run finishes in order after reconnecting; Meta 133010, 131031, 368, 131048 and 190 each pause with the reason and resume; TC-0642 after 7 days paused the run stops and the chat says so.
- Test first: 7 of 7 fail on the B6 code (it stopped the run at once).
- Test databases ran under `D:\wasi-work\tmp` (TMP/TEMP): drive C was full.

## fix(automation-merge-and-payloads) B8, 2026-12-25
- `automationMergeAndPayloads.test.js` 9/9 (own embedded Postgres, nothing reaches Meta): TC-0342 both contacts with a live run, the dropped run ends with a `merged` record and moves with its history; a live run moves when the kept contact has none; TC-0343 a clashing sequence enrolment is stopped and kept; TC-0669 two customers in one webhook keep their own names; TC-0685 the business number writing in is ignored; TC-0665 an unknown status (`deleted`) is skipped and the next status in the batch still applies; TC-0570 a webhook step is not called during the webhook, then runs on the next runner tick; TC-0315 60 due runs drain in one tick; TC-0121 QR text from Meta replaces the stored text.
- Test first: 8 of 9 fail on the old code (a live run already moved when the kept contact had none).
- TC-0305 not changed: the app and database clocks are both synced; the expected result already holds.
- Tests changed on purpose: `messageStatusMonotonicGuard` now expects an unknown status to be refused with a reason (storing it broke the webhook); `mc3bFlowWebhook` engine tests run the step as flowRunner does (`inRunner`).
- Fixed before push: a first version guarded flowRunner ticks against overlapping; `automationRunSafety` (10 failures) showed one stuck pass would then stop the runner for good. Removed: claims are already taken once each.
- Regression (file by file; test databases under `D:\wasi-work\tmp`, a UTF-8 crm database on D): automation* (11 files), flowEngine* (5), mc1-mc7a (10), whatsappFlows, whatsappFlowsPhase3, instagramSafety, coexistenceEchoIngestion, hiddenPhoneNumbers, messageStatusMonotonicGuard, metaWebhookDispatch, metaWebhookEchoRouting, phoneDuplicates, socialWebhook, templateStatusUpdateLanguageScoping, webhookForwarding, whatsappCalling, whatsappCallingPhase2, whatsappQuickWins: all pass.

## feat(instagram-follow-first), 2026-12-31
- `igFlowEngine.test.js` "Follow AC1-7" (own embedded Postgres, Meta faked) and the screen test in `igAutomationsUI.test.js`: all pass.
- `flowMediaUpload.test.js` AC3 expected the send without `retryTransient` (added by fix plan B6); the test was out of date, corrected.
- Not tested: a real follow on Instagram (`MANUAL_TESTS.md` #122).

## feat(instagram-link-buttons), 2026-12-31
- `igFlowEngine.test.js` "Link AC1-6": 6/6. All Instagram, flow engine, help bot and accessibility files run in four lanes.
- One failure under load: `igLiveComments` "500 comments at once" (slowest answer 1.8 s while four lanes ran); passes alone. Timing only, no code change.
- Not tested: a real Instagram message (MANUAL_TESTS #124).


- Live test by the owner 2026-12-31 (Chrome): follow check, "I've followed" and "Open link" worked. Then the double link was removed from the text: igFlowEngine 97/97, igAutomationsUI 63/63, files, rich, flows, API and help bot 103/103.
