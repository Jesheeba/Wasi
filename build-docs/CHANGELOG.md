## feat(instagram-next-post): set up an automation before you publish (2027-01-02)
- "Which post is it for?" has "My next post": the first post or reel published after Go live gets the automation. Older and later posts get no answer from it. The page says "Waiting for your next post" until Wasi finds it, at its first comment or when the Automations page is opened. Help bot answer and public guide (with a new picture) updated. No migration.

## feat(instagram-ask-email): ask for an email before sending the file or link (2027-01-02)
- Switch "Ask for their email first" in an Instagram automation (after the follow check, before the file or message, as other tools do). Asked again once; "no", "skip" or a second wrong answer still gets the rest. Not asked again once given. Results show "Gave their email" with a CSV download; the inbox shows the address. In both flow editors. Migration 182.

## feat(instagram-link-clicks): see how many people opened your link (2027-01-02)
- Automation results show "Opened your link, 3 of 12", the inbox shows "Opened the link" with the time. Works for automations already live, for messages sent from now on. Links to WhatsApp, Instagram and other apps go out unchanged and are not counted. Privacy page now describes Instagram data (draft wording). Migration 181.

## feat(payment-failure-warning): say when Meta can't take payment, and stop the campaign (2027-01-02)
- When Meta cannot charge a client (131042), a notice shows on every page with the count and a "See how" answer. Admin Dashboard lists the accounts, with Copy message for client, and raises an alert. A campaign stops on its third payment failure and says why; Resume continues. Review warns before launch.
- Setup now explains paying Meta: UPI with money added first, or a card billed later. No migration.

## feat(picture-check): a wrong picture is refused when you choose it (2027-01-02)
- Pictures are checked by their content, not their name: a WebP, GIF or HEIC named .jpg is refused with the reason, in templates, campaigns, chat, the profile picture and the API. A campaign or chat no longer goes on with the template's default picture after a refusal. No migration.

## feat(campaign-scheduling): send a campaign later (2026-12-31)
- New Campaign step 4: Send now or Send later, India time, 5 minutes to 30 days ahead. The list has Change time, Send now and Cancel; new statuses Missed (with the reason) and Cancelled. Help bot answer updated. Migration 180.

## feat(instagram-guide): step-by-step with pictures, and 5 samples (2026-12-31)
- `/guides/instagram` shows all 8 steps on real screenshots of a sample shop, and 5 complete set-ups to copy (price list, link or WhatsApp channel, choices, ad leads, story thank-you), each with a picture of the result.
- Pictures are made by `server/scripts/guide-shots.js`; run it again when the Automations screen changes.

## feat(instagram-guide): public guide for clients (2026-12-31)
- `/guides/instagram`: set-up steps, how words match, Instagram's rules, Wasi's limits, ads, checklist, fixes. Wasi branding, light and dark. No migration.

## fix(instagram-link-buttons): the link is not written twice (2026-12-31)
- With an "Open link" button, the link and the button's name are left out of the text. Checked live: buttons work, also on a computer. No migration.

## fix(instagram-follow-first): faster answer to "I've followed" (2026-12-31)
- When Instagram says they do not follow yet, Wasi answers about 6 seconds after the tap instead of about 12. Answers Wasi did not understand are also asked again sooner. No migration.

## feat(instagram-link-buttons): links people can tap (2026-12-31)
- A link in an Instagram message now has an "Open link" button under it (up to 3), and "Open our profile" for your own page. Before, it went as plain text that often could not be tapped.
- If Instagram refuses the button, the plain text goes as before. Go live warns about a link in the first message to a comment. No migration.

## feat(instagram-first-button): a button on the first message after a comment (2026-12-31)
- "Yes, send it" instead of only "Reply YES"; typing still works, and the text goes alone if Instagram refuses the button. Choices become real buttons there too. Open for `IG_FIRST_BUTTON_CLIENTS`; every client since 2026-12-31.

## feat(instagram-follow-first): only after they follow you (2026-12-31)
- A client can switch on "Only after they follow you" for a file or a message in an Instagram automation. Wasi checks with Instagram, asks people who do not follow, and sends once they do. Off by default, with a warning that it is against Instagram's rules. No migration.

## feat(instagram-dm-from-comment): answer a comment by DM, with a file (2026-12-31)
- A closed chat no longer shows a grey box: it offers "Reply in DM" to their comment, or says when you can write again.
- "Reply in DM" on the Comments page opens the box at once.
- Attach file in that DM: they get your message with a button, and the file when they tap it or reply "PDF". The chat shows offered, then sent.
- Heart and Quote show only while a direct message is possible.

## fix(google-login): Google accepts the login button again (2026-12-31)
- Our server hid the site address from other sites, so Google refused the button on login and signup. It now sends the address only, never the page or a token. The Google Cloud setting was right all along. No migration.
## feat(help-bot): ask a question in Help and support (2026-12-31, not deployed)
- The search box in Help and support is now a chat: steps and a button to the right page, "Did you mean", or a ticket with the question already in it.
- 107 written answers matched by keywords, with spelling mistakes, Tanglish and Hinglish. No AI, no cost, nothing sent to a server. No migration.

## feat(admin-coupons): Admin > Billing (live 2026-12-31)
- One place with five tabs: This month (who has paid, what happens next), Reminders, Follow-ups, Coupons, Subscriptions.
- Coupons: rupees off, percent off or a fixed price; plans; free Instagram or WhatsApp days; first and last day; limits; on/off; who used it. The two codes that were in the code are now rows.
- Reminders: change or skip only the next date, see who gets it, send now.
- Follow-ups: the days for warnings and switching off, extra time per client, payments received outside Wasi.
- Service is not switched off when the warning could not be sent. A coupon paid more often than allowed gives days for the money paid.
- Joining-day reminders use the India date and go at 10:00 am (before: from 5:30 am). Migration 179.

## fix(fair-plan-changes): Razorpay window shows our logo and green (2026-12-31)
- The logo was blocked: our server let only Wasi pages load `/img`. Now other sites may load images there.
- Colour is the design system's dark green.

## fix(fair-plan-changes): never pay twice for a channel (2026-12-31)
- Adding WhatsApp to paid Instagram (or the other way): pay only for the new one, only for the days left. The end date stays.
- A channel that is on without a Wasi payment is not charged: the new channel is paid on its own and ends on its own.
- A plan that would drop a paid channel is refused until 3 days before the end.
- The plan window says what is paid and why; the button shows the amount.
- Razorpay window: logo, "Wasi", readable green, client details filled in. Migration 178.

## fix(needs-person-alert): "Mark done" on WhatsApp chats (2026-12-31)
- After 24 hours nobody can type a reply, so a chat handled by phone kept its "Needs a person" tag. The full reason now shows under the chat header with a "Mark done" button that closes it and leaves the chat open, as on Instagram. All roles. No migration.

## fix(phone-replies): reactions say who reacted (2026-12-31)
- The badge shows the emoji; hovering says "Customer" or "You". The next message no longer covers it.
- A reaction made on the client's phone goes on the message it belongs to, instead of a separate "[reaction]" line; taking it off removes it. Older "[reaction]" lines stay: their emoji was never stored. No migration.

## feat(template-category-change): Home and the admin Dashboard say when Meta changes a category (2026-12-31)
- Home names the template and the date; the admin Dashboard counts changes of the last 7 days and opens the list across clients.
- Meta now tells Wasi by itself (`template_category_update` on). No migration.

## feat(login-one-page): one login page for everyone, with doodles (2026-12-31, live)
- Owner, team, forgot password, Wasi admin, reset password and team invite share one card: green panel left, form right.
- Doodles on the dark green around the card; on phones on the green panel.
- Wrong details and forgot password now show on the card, not in a pop-up.
- The 3D message scene is gone from the login. The website is unchanged. No migration.

## fix(whatsapp-admin-switch): adding a channel offers one plan (2026-12-31)
- "Add WhatsApp" and "Add Instagram" show only the plan that adds it, with the price split, instead of all three plans.

## fix(send-from-whatsapp): Send from WhatsApp button removed (2026-12-31)
- Owner: no use, it opened the wrong WhatsApp number. Button and `GET /api/chats/phone-send` gone. Messages sent from the phone still show in the chat.

## fix(instagram-admin-switch): menu says "Add", not "Locked" (2026-12-31)
- Instagram off: the menu item is lighter with an "Add" label, like the WhatsApp pages. The page behind it is unchanged.

## feat(instagram-comments-workspace): answer every comment and mention from one page (2026-12-31)
- Instagram > Comments: To answer, All, Mentions, Posts. Reply in the row; after Send the next comment is ready.
- Mentions are shown for the first time and can be answered. Comments on or off per post.
- If somebody else answered meanwhile, nothing is sent until the person decides.
- AI reply suggestions, sent only by a person. Closed until the legal texts are approved (`AI_IG_LIVE_CLIENTS`).
- Likes. Closed until Meta approves the permission (`IG_LIKES_CLIENTS`).
- When Instagram refuses private messages, every Instagram tab says so and how to fix it.
- Migration 177.

## feat(send-from-whatsapp): normal messages after 24 hours, from WhatsApp itself (2026-12-31)
- After 24 hours the chat shows "Send from WhatsApp": opens the customer in WhatsApp Web (or the app) with the typed text. Only for numbers that are also on the WhatsApp Business app.
- Messages sent from the client's phone appear in the chat and clear "needs a person".
- Only for accounts in `PHONE_CHAT_CLIENT_IDS`. No migration.

## feat(instagram-what-happened): see what Wasi did with every comment and message (2026-12-30)
- Inbox: one line under each comment and message, e.g. "Answered by "Brick prices"." or "Not answered: no automation listens for these words."
- Automations > What happened: the newest ones, All / Not answered / Answered. A row opens the chat.
- Each automation shows its last 30 days: people reached, wrote back, gave their number, reached the end, not reached and why.
- Migration 176.

## feat(whatsapp-admin-switch): WhatsApp pages grouped in the menu, with the plans (2026-12-30)
- WhatsApp off: what works comes first, then all WhatsApp pages under one heading with an "Add" button. They open; using anything on them shows the plans.
- After paying, the page reloads so the new plan's pages work at once.

## 2026-12-30 - login-home-dark-green (branch, waiting for the owner)
- Login: the website's 3D message scene behind a raised form card. Home: dark green header with number tiles and "Next in line" (real chats, one click to open). Leaves and plants removed. See `features/login-home-dark-green.md`.

- A plan that already includes WhatsApp, a team member and the Android app get "Message the Wasi team" instead.
- No migration.

## feat(whatsapp-admin-switch): WhatsApp on/off per account (2026-12-30)
- Admin > Client Detail > Service & Payment has a WhatsApp switch, beside Instagram. For accounts that buy only Instagram.
- Off: the client sees only the Instagram app, nothing is sent on WhatsApp, campaigns and flows wait. The number stays connected and customer messages are kept.
- Asks first only when a number is connected. The Clients list shows "WhatsApp off".
- New API error `whatsapp_off`. Migration 175.

## feat(instagram-live-comments): answer comments on a live video (2026-12-30)
- New start "Comments on my live video": a word or any comment, one private message per person per live.
- During the live: "Live now: 84 sent, 3 waiting". Afterwards: how many, who was missed and why.
- Own limit of 300 people per live; ordinary replies keep theirs.
- Fixed on the way: Wasi refused Instagram events above 120 a minute, which a busy live reaches.
- Migration 174.

## feat(doodle-background): our own doodles behind the login and chat screens (2026-12-30)
- A clustered line pattern: the logos of Wasi, Auratel, NUSI, DifAi, Sirah Digital and TNPSC Mentors, and what each product does. Not on Home or any other page.
- One picture (`img/doodle-tile.svg`, 58 KB) coloured by the theme, light and dark. It stays still while messages scroll.
- Message bubbles and the session bar are now solid in dark mode, so the pattern never shows through words. No migration.

## fix(calm-theme): only login and Home are redesigned, on the shared design system (2026-12-30)
- Login and Home keep their new layouts but use the shared design system: same colours, fonts, buttons, cards and number tiles as every other page.
- The menu and every other page are back on the earlier forest green theme (owner). Checked by comparing pictures with the version before the redesign.
- Kept: readable number tiles on Analytics, centred help text in empty lists, no stray gap beside titles on tablets.

## feat(calm-theme): new look for login, Home and the whole client app (2026-12-30)
- New theme "Calm" (light and dark): near-white pages, light sidebar with a leaf on the current page, serif headings.
- Login: one page with plants that sway slowly like in water, bend away from the mouse or finger and ripple on a click. Pause button; still when the device asks for less motion.
- Home: "Needs you now" as two big leaves plus cards, setup shows the next step (all six on request), Google Play card.
- Fixed: number tiles on Home and Analytics showed every number in small grey text (a typo in the check); buttons used the browser's own font; help text in empty lists was off centre; a stray gap beside page titles on tablets.
- Admin and the public site keep their look. No API or database change, no migration.

## feat(instagram-links-and-ads): start an automation from a link, QR code or ad (2026-12-30)
- New starts "My link or QR code" and "My Instagram ad", alone or beside the start an automation already has.
- Copy link and Download QR on the page. One ad, or any ad; the link or ad wins over words.
- Says when something is missing (starter question, link visits not switched on) with one button each.
- The inbox shows how somebody came. Test can play a link visit or an ad.
- New dependency `qrcode-generator` (MIT). Migration 173.

## feat(instagram-automation-screens): new Automations page on Instagram (2026-12-29)
- List, quick setup, phone preview, Test and Go live are on master (built 2026-12-26, merged with comment clean-up).
- Fixed: Go live and Turn on again could use a database connection already given back. A refused Go live could then still be live.
- Past comments leave out the ones clean-up would hide. A phone number still counts as a lead.
- Agents do not see the Clean-up tab.

## feat(gif-templates): GIF header on Marketing templates (2026-12-29)
- New header choice "GIF": an MP4 of up to 3.5 MB that plays by itself in the chat. CRM, campaigns, flows, sequences and the Hub API.
- Only for clients with the Marketing Messages switch on, and only Marketing templates (Meta's rule). Everyone else sees why; campaigns and flows are stopped before they start.
- New error code `gif_not_available`. Sent with STRICT, so Meta never falls back to a route that cannot carry a GIF.
- Before this, a GIF template made in WhatsApp Manager and synced was sent without its header.
- No migration.

## feat(instagram-comment-clean-up): hide, delete and automatic clean-up of comments (2026-12-29)
- Conversations: Hide, Show again and Delete on every comment. Agents cannot delete.
- New Clean-up tab: hides comments with links, bad words, the client's own words or phone numbers. Off at first.
- "Try it on your comments" shows what would be hidden before turning it on; "This one is fine" never hides that person.
- Hidden comments get no automatic reply, also not from past comments or the waiting line. Phone numbers are answered first.
- A refusal by Instagram is shown with its reason and "Try again". Migration 172.

## feat(sales-leads): demo calls in Google Calendar, email from support@ (step 2, 2026-12-28)
- Admin > Leads > Follow-ups and forms: Connect Google. Checked by reading the calendar and sending a test email before it counts as connected.
- The demo form offers only free times and books at once: calendar event, Google Meet link, invite, confirmation. Without Google it still takes a wish.
- The team books, moves and cancels a demo on the card. New "Demos today" tile. Reminders 1 day, 1 hour and 5 minutes before.
- All of Wasi's email goes from the connected address when Google is connected, else through Resend as before.
- Fixed in Admin: after one confirmed action, the confirm button of the next dialog stayed greyed out until the page was reloaded.
- Google sign-in code shared with Google Sheets (`utils/googleAuth.js`). Migration 171.

## feat(sales-leads): demo form, follow-ups, webinar, survey and report, steps 3 to 6 (2026-12-26)
- `/marketing/book-demo.html`: a visitor proves their WhatsApp number with a code and asks for a time. Someone who stops halfway is still a lead.
- Moving a card can send a WhatsApp message, an email, both or nothing. Four automatic follow-up series, all off at first.
- A WhatsApp reply pauses follow-ups; STOP or the unsubscribe link ends them. Each message goes once.
- Webinar and survey forms, opened and edited in Admin. Report tab on Leads.
- The team gets the ticket alert for each demo request. Migration 170. Meetings are on hold.

## feat(sales-leads): Leads page in Admin, step 1 of 6 (2026-12-26)
- Admin > Leads: every business that may buy Wasi, as a board or a list. Add by hand, drag between stages, notes and history, follow-up date, search, filters, CSV.
- Accounts that signed up but have not paid appear by themselves after one hour, and move to Won when they pay. Zeedra signups are left out.
- Billing admins cannot open it; only full-access admins can delete. No messages are sent yet. Migration 169.

## feat(google-sheets): new enquiries, leads and form answers become rows in the client's Google sheet (2026-12-26)
- Integrations > Google Sheets. Wasi makes the sheet in the client's Drive and can open no other file. One switch per tab.
- A background job every 30 seconds; WhatsApp message handling is not touched. No row is added twice when Google's answer is lost.
- Sheet deleted or access removed: shown on Integrations and Home; connecting again adds what was missed in the last 30 days.
- Privacy policy names Google. Migration 168. Off until `GOOGLE_CLIENT_SECRET` is set.

## feat(instagram-automation-screens): Automations tab for Instagram (2026-12-26)
- New Instagram > Automations: list, post picker, quick setup with a phone preview, Test, Go live, also to people who already commented. Old rules open there too; the Rules tab stays. No migration.
- Fixed: a browser that disconnects during a save no longer leaves it half saved, on any page.

## fix(small-screens-and-dark): login width, video button, Health table (2026-12-25)
- CRM login and signup: the Google button now fits the phone; before, it pushed the page past the edge.
- Inbox: the video play button is no longer a white disc in dark mode.
- Admin Health: the Monitor table can be scrolled with the keyboard.

## fix(automation-merge-and-payloads): merged contacts, unusual WhatsApp messages and big bursts (2026-12-25)
- Merging two contacts that are both in a flow or the same follow-up sequence now ends the duplicate's one with a record instead of deleting it.
- When WhatsApp sends several customers in one go, each keeps their own name. A message from your own number is ignored. A delivery status Wasi does not know no longer blocks the others.
- Webhook steps in flows run in the background, so WhatsApp is never kept waiting; large bursts of flows (a campaign) are worked through faster.
- QR code text changed in WhatsApp Manager is picked up when you open the QR codes page. No migration.

## fix(automation-number-health): flows pause while the WhatsApp number has a problem (2026-12-25)
- If WhatsApp refuses a flow message because of the number itself (not connected, connection expired, account locked or restricted, payment or quality problem), the flow now waits at that step instead of stopping, and carries on by itself once the number is fixed. The chat shows "Flow paused" with the reason. After 7 days the flow stops. No migration.

## feat(website-redesign): signup, API reference, blog, templates and legal pages in the new look (2026-12-25)
- Same header, footer and dark opening band everywhere. Signup shows a side panel that follows the form.
- Fixed: header too wide on 320 px phones; blog contents lists dropped underscores (`whatsappbusinessmanagement`); "Start Free Trial" gone from the API reference.
- Old landing page CSS removed.

## feat(website-redesign): demo messages look tappable (2026-12-25)
- Each message on the phone is now a typed message with its own Send / Post / Open button, a "get a reply" line and a short pulse on the next tap.

## feat(website-redesign): Instagram demo looks like Instagram; payment hints removed (2026-12-25)
- Post, comments panel, message pop-up and DM in Instagram's look. Sample chats no longer mention paying.

## feat(website-redesign): cleaner demo with Instagram comment to DM (2026-12-25)
- Tap messages on the phone itself; switch WhatsApp / Instagram; pick the business from a menu.

## feat(website-redesign): version 3, content for shop owners (2026-12-25)
- Demo for four kinds of business, missed-chats section, saree-shop Instagram story, before/after campaign lists, product pieces in the steps, clear bills, 8 plain FAQs, aligned pricing.
- Ideas from 12 WhatsApp and Instagram providers; every line checked against the product report.
- Fixed: page jump on phones while fonts load, demo heading colliding with the 3D messages, Instagram DM covering the post on small laptops.

## feat(website-redesign): whole homepage rebuilt around a 3D opening (2026-12-25)
- Customer messages in seven languages fly in 3D, form the Wasi mark on scroll, then open into the product. Pause button; still picture where 3D cannot run.
- New sections: Instagram story, 600-message campaign you can filter, feature tiles, keep the app, developers. FAQ, structured data and llms.txt corrected to what Wasi does.
- Removed until confirmed: "Switching providers".
- Fixed: menu button cut off on 320px screens, unreadable note card in dark mode.

## feat(website-redesign): step 1, new homepage opening and flow story (2026-12-25)
- Hero: WhatsApp and Instagram messages fly into a Wasi inbox; visitors can send three sample messages and see the phone and inbox react.
- Flow story: a bot flow draws itself as you scroll (laptops); a plain list on phones.
- "Start Free Trial" is now "Get started" on the landing page and pricing cards (Wasi has no general free trial).
- Fixed: the top menu disappeared after the first screen; the headline re-wrapped while its font loaded and pushed the page down.

## fix(automation-send-retry): a flow message WhatsApp could not take is tried again, in order (2026-12-25)
- If WhatsApp could not take a flow message for a moment, the flow waits at that step and tries again after 1, 2 and 4 minutes; later messages wait for it, so they never arrive out of order. After that the flow stops and your team is told. No migration.

## fix(automation-24h-window): flows after a long wait send a template instead of failing (2026-12-25)
- A text, buttons, list, media, question or form step can name a template to send when the customer's 24-hour window has closed; the flow then ends and their reply starts fresh. Without one, the flow stops and your team is told.
- A flow with a wait of more than 23 hours before such a step cannot go live until it has that template or a shorter wait.
- A customer's WhatsApp call now opens the 24-hour window, as Meta allows. No migration.

## fix(automation-no-silent-stall): a stopped flow tells your team (2026-12-25)
- When a flow stops on its own (the 24-hour window closed, a step or flow was deleted, a send failed), the chat is marked "needs a person" with the reason, so the inbox alert fires.
- A rule whose flow is archived, a draft, for Instagram or empty now leaves a `rule_skipped` entry in the flow history. Migration 167.

## feat(quality-alerts): clients are told when Meta lowers their number's quality (2026-12-25)
- A notice on every page for medium and low quality, with what to do. The rating is now refreshed every 4 hours and when Meta reports a change; before, it stayed as it was on the day of connecting. No migration.
- Admins no longer get a quality alert for numbers Meta has not rated.
- Fixed: the notice left an empty strip below it, and long text ran off the side of the screen.

## feat(campaign-follow-up): follow up with people who read, replied, tapped or were missed (2026-12-25)
- In a campaign's View window: choose a group, "Create follow-up campaign" opens New Campaign with those people chosen. No migration.
- Fixed: the coloured outcome bar in the same window double-counted people, so its percentages were wrong.

## feat(excel-import): upload an Excel file wherever a contact CSV is taken (2026-12-25)
- Contacts > Import contacts, and the list upload in New Campaign, take `.xlsx` as well as CSV. No migration, no new dependency.

## feat(instagram-automation-engine): drafts and "Go live" for Instagram automations (2026-12-25)
- API and engine for the coming automation screens: a draft next to the live version, checks before going live, pause, turn on again, copy. Migration 166.
- New automations: up to 13 choices, one more try when an answer is not understood and then the team, files in a step, public reply after the private message, once a day per person and post.
- New accounts: 100 automatic Instagram replies an hour and 600 a day. Existing accounts keep their limits.
- Older flows, rules and WhatsApp flows behave as before.

## fix(message-paragraphs): line breaks are kept in captions, replies and chat bubbles (2026-12-25)
- Send Media caption, Notify team and "ask again" texts, and the inbox reply box are multi-line (Shift + Enter in the inbox).
- Wasi shows the line breaks in chat, captions, flow list and campaign preview.

## fix(automation-safe-display): blocked contacts get nothing; flow step values shown safely (2026-12-25)
- A contact you blocked on WhatsApp no longer gets any message from Wasi: inbox, flows, rules, follow-ups (stopped), campaigns (skipped) and the Hub API (409 `contact_blocked`). Blocking a contact also ends their running flow.
- The flow List view shows a step's wait time and path weights as plain text, never as page code. No migration.

## feat(flow-media-upload): upload a PDF, photo or video in the Send Media step (2026-12-25)
- "Upload file" in both flow editors, next to the link. No database change.
- Fixed: empty blue bar and stale messages at the top of the Visual Editor.

## fix(automation-variables): {{variables}} are filled everywhere, or caught before go live (2026-12-25)
- Keyword rule replies, flow messages, buttons, lists, captions, forms, Notify team and Set field now fill {{customer_name}}, {{customer_phone}} and any contact field by its name ({{order_id}} for "Order ID", any capitals). Names with "$" print as typed. {{customer_name|there}} uses "there" when the contact has no real name.
- Flow templates can take their values from contact fields; values are cleaned of new lines and long spaces for Meta; a link button ending in {{1}} gets its value too.
- Before a flow goes live (CRM and Hub API) it is refused when a {{variable}} is not a contact field, a template parameter has no value, or a number / yes-no / date field would be filled from text. A rule reply with an unknown variable is refused. A live flow whose template later gained a variable shows the problem and stops with a clear reason instead of sending blank. No migration.

## fix(instagram-safety): STOP, one next step, a waiting line and a steadier flow editor (2026-12-25)
- Instagram DMs: STOP and START work, "talk to a person" goes to the team, answers over the sending limit wait in line. Migration 164.
- Bot flows on both channels: a run nobody answers ends after 7 days, two messages at once give one next step, a restart never sends a step twice, an old button does not answer the current question.
- Flow editor: typing keeps its place and saves in the background; Instagram flows show the rules that start them.
- "Send to past comments" says when Instagram shares fewer comments than it counts.

## feat(inbox-message-cards): proper cards for photos, voice, files, locations and contacts (2026-12-25)
- Photos show by themselves, voice notes have a player, files, locations and contacts have cards. Full-size photo and video viewer.
- Settings > WhatsApp shows the phone number. No database change.

## feat(inbox-shared-content): shared locations and contact cards readable in the inbox (2026-12-25)
- A shared location shows its name, address and an "Open in Google Maps" link; a shared contact shows name, company, numbers and email. Migration 163 (`messages.shared`), before the code.
- Automation, webhooks and the Hub API are unchanged. Older messages keep `[location]` / `[contacts]`: their details were never stored.

## feat(partner-lead-pages): partner apps can list connected Pages and pull past leads (2026-12-25)
- New Hub API calls: `GET /api/v1/pages` and `POST /api/v1/pages/{id}/import-leads` (background). Migration 162.
- Developers page: both documented, plus the missing `account_blocked` code.

## feat(instagram-past-comments): send a comment rule to people who already commented (2026-12-25)
- Instagram > Rules: "Send to past comments" lists the last 7 days' matching comments, also those from before Instagram was connected; tick, confirm, Wasi sends slowly, Stop at any time. Migration 161.
- Also for new comments: two automatic replies to one person at the same moment can no longer both go out.

## feat(instagram-ready-made): follow invitation, reminder and ready-made Instagram flows (2026-12-25)
- "They must follow you first" is gone (Meta's spam policy forbids it); an invitation to follow can be sent after the file instead.
- One optional reminder, 1-20 hours after the file, to people who went quiet.
- Instagram > Rules starts with three ready-made flows: Send a PDF, Fees enquiry, Book a demo. Migration 160.

## feat(instagram-file-gates): follow, WhatsApp number and buttons around a comment rule's file (2026-12-24)
- Before the file: "they must follow you first" (opened per account, Auratel first) and "ask for their WhatsApp number" (saved as a contact). After it: cards with up to 3 buttons. Each step asks at most twice, then the file is sent. Migration 159.

## feat(instagram-rotating-replies): replies take turns, and PDFs open on a Wasi page (2026-12-24)
- An Instagram rule can hold up to 10 public replies and 10 DMs that take turns, one per person. Migration 158.
- A PDF from a comment rule opens on a Wasi page inside Instagram ("Open PDF" button), with Download, instead of Facebook's warning page and a download under a random name.

## fix(instagram-comment-rule-files): attaching a file no longer blanks the page (2026-12-24)
- Clicking "Attach file" low on a page pushed the whole app off the top, leaving a blank page until a refresh. Cause: the hidden file input was laid out against the window, so focusing it scrolled the window. Fixed for every page: the app shell can no longer be scrolled, and hidden inputs belong to their own page.
- "Save rule" waits for the upload ("Uploading file..."); before, saving early dropped the file silently. A file from a cancelled form no longer lands in the next rule. No migration.

## feat(instagram-comment-rule-files): send a PDF from a comment rule (2026-12-24)
- An Instagram comment rule that replies by DM can carry a PDF, photo, video or audio file. The DM goes with a "Send me the PDF" button; the file follows when the person taps it or replies "PDF". No migration.

## fix(automation-human-takeover): a person replying, assigning or resolving stops the flow (2026-12-24)
- When someone on the team replies from the inbox, assigns the chat, resolves it, or replies from their own phone (WhatsApp Business app) or from Instagram, any running flow for that customer ends at once. The customer's next message is not taken as an answer to the flow.
- The "*" catch-all rule stays quiet while a person is on the chat (assigned, or replied in the last 15 minutes).
- A flow's Hand off step now ends the run. No migration.

## fix(automation-blocked-account): an unpaid or suspended account sends nothing automatically (2026-12-23)
- A suspended account, or an account whose partner trial ended, no longer runs flows, keyword rules, "*" replies, follow-ups (sequences), campaigns or queued retries, and no message of any kind is sent from it (`account_blocked`). Instagram sends are refused the same way.
- Waiting flows, sequence steps and scheduled campaigns are held, not lost: they carry on once the account is paid or switched back on.
- An API-only partner account (Zeedra) never runs flows or rules; a flow already waiting there is ended. No migration.

## fix(automation-optout): STOP ends running flows and nothing answers it (2026-12-23)
- A customer's STOP (any case, Tamil words, with emoji or invisible characters) ends every running flow and follow-up at once; later waits, texts and templates are never sent. Opting someone out on the Contacts screen, by CSV or the Hub API ends their flows too.
- No flow step, keyword rule, "*" reply or AI reply answers a STOP, including a tap on a flow button titled "Stop". Migration 155 (flow event `run_ended`).

## feat(ticket-notifications): tell the Wasi team about every new ticket (2026-12-24)
- A new ticket emails support@sirahdigital.in and sends a WhatsApp message to the number on the Sirah Digital account. Admin Tickets shows whether each one went out, and why not. Migration 157.
- Needs an email key on the server and the template `wasi_support_ticket` approved by Meta. At most 20 tickets an hour per account.

## feat(instagram-default-off): Instagram only for accounts that pay for it or are switched on (2026-12-23)
- New accounts have no Instagram. Existing ones are switched off, except those with an Instagram plan or an Instagram account already connected. Migration 156.
- Changing from a plan with Instagram to one without it switches it off; a renewal keeps what an admin chose. The admin Clients list now marks accounts that have Instagram.

## feat(instagram-locked-page): a clear page when Instagram is not allowed (2026-12-23)
- With Instagram switched off, the client sees "Locked" in the menu and a page saying it is not in the plan, what it does, the price with GST, "Add Instagram" and "Message the Wasi team". If the plan already includes it, there is no buy button.
- An open tab no longer keeps offering Connect after the switch. Admin Clients list shows "Instagram off"; the switch message names the account's email.

## fix(session-switch): no trace of the previous account after switching, loading screen on refresh (2026-12-23)
- Logging out and into another account in the same tab showed the first account's page and data under the second account's name until its data loaded (reported: Auratel's Instagram inside Fortune Innovatives). Only the browser page was wrong; the server never returned another account's data. Ending a session now reloads the page.
- Refreshing no longer shows the login page: a loading screen in the dashboard layout, then the same page. Server unreachable: "Try again", login kept.
- No migration, no API change.

## feat(instagram-admin-switch): Instagram on for every account, switched off per account in admin (2026-12-23)
- Every account has Instagram. Admin > Client Detail > Service & Payment has an Instagram switch (one click, audited; not for billing admins). The connected account and rules are kept while off; comments and DMs that arrive while off are not stored. Migration 154.
- `SOCIAL_CLIENTS` is no longer used. Paying for a plan with Instagram switches it back on. The Home checklist of WhatsApp accounts no longer asks to connect Instagram.

## feat(undelivered-login-codes): say when a login code never arrived (2026-12-23)
- A login code with no delivery update after 11 minutes shows "Not delivered" in the chat and on Home (app, number, time), and sends a new webhook event `message.undelivered` to accounts that switch it on. A late "delivered" corrects it. Migration 153.

## feat(instagram-plans): sell Instagram on its own or with Growth (2026-12-23)
- Plans "Instagram" (₹800 + ₹144 GST) and "Growth + Instagram" (₹3,799 + ₹144 GST) on the landing page, signup, Billing and admin. Paying switches Instagram on; no env change per client. Migration 152.
- Instagram-only accounts see only Instagram screens and steps; WhatsApp changes answer 403 `plan_no_whatsapp`.
- Fixed on the way: an unpaid checkout counted as the current plan (an API-only account could open the whole app by starting a checkout, and a paid client lost its message limit).

## feat(hidden-phone-numbers): receive and answer customers who hide their number (2026-12-23)
- Messages, calls and phone replies from customers with a hidden number are saved in their own chat instead of being lost; replies, campaigns, flows and the Hub API reach them by WhatsApp user ID. Migration 151.
- A known customer stays in the same chat; when the number becomes visible the contact gets it or is merged. Merging now also keeps running flows and sequences.
- Webhook `contact.user_id` (`wa_id` null while hidden), Hub API accepts the ID, new error `phone_number_hidden` for one-time codes.

## feat(inbox-media): open customer files, keep second copies, explain unsupported messages (2026-12-23)
- The inbox opens photos, videos, voice notes and stickers, downloads documents, and shows captions.
- `[unsupported]` is replaced by the reason; Meta's kind and code are saved. If Meta sends the real content later under the same id, it fills the same message.
- Media downloads (inbox and Hub API) try every connected number of the client and accept non-English file names. No migration.

## feat(partner-marketing-consent): partner apps record marketing consent (2026-12-23)
- `PUT /api/v1/account/marketing-consent` (partner-connection keys only) and `marketing_consent` with the exact wording in `GET /api/v1/account`, so Zeedra tenants can confirm or withdraw without the Wasi app. Migration 150.
- The Allow screen says the partner can record it; Settings names who confirmed in the partner app.

## feat(lead-ads): Lead Ads on for every account (2026-12-22)
- `partnerPlan.leadAdsAllowed` is true for all; `SOCIAL_CLIENTS` gates Instagram only.
- CRM: the Ads page's Lead forms tab and Soon badge follow `/api/lead-ads/status`, not Instagram's.

## feat(partner-plan): Zeedra tenants are sent back to Zeedra (2026-12-22)
- A partner-plan account that logs in to the Wasi app sees only "Your account is managed in Zeedra", a "Go to Zeedra" link and Log out (owner decision); status, Facebook Pages and billing buttons removed (all in Zeedra).
- `/api/auth/me` and login return `partnerUrl` (origin of the partner's registered redirect URI).

## fix(partner-connect): go straight to Allow after WhatsApp connects (2026-12-22)
- Kl Solar Tech connected its number, saw "Connected" with a Next button and closed the window before Allow, so Zeedra never got a key. In partner mode the page now opens Allow at once.
- The CRM's partner page tells an account with no partner link to go back to Zeedra, click Connect WhatsApp and Allow.

## fix(partner-connect): Continue with Google on the Zeedra connect page (2026-12-22)
- "Log in instead" no longer hides the Google button; there it signs in an existing account (`intent: 'login'`) and stays in the connect flow.
- On "Create your account", a Google account that already has Wasi was sent to `/app`, dropping the connect; in partner mode it now continues to plan / WhatsApp / Allow.

## feat(renewal-check): block online-paid accounts 3 days after their paid month ends (2026-12-22)
- Hourly: an account whose Wasi-paid subscription ended more than 3 days ago is suspended (auto, Hub API 402); paying lifts it.
- Paying early extends from the current end. Fixes the trial bug where the webhook's second confirmation restarted the month from today.
- `GET /api/v1/account` `paid_until`; CRM banner from 3 days before the end. Offline billing, admin-activated accounts and TNPSC left out. Migration 149.

## feat(partner-trial): 7-day free trial for Zeedra tenants (2026-12-22)
- Partner signup can "Start 7-day free trial" instead of paying; pay any time, the paid month starts at the trial end.
- One trial per account and per WhatsApp number (`trial_numbers`); expired trials blocked hourly (402).
- `GET /api/v1/account` returns `trial_ends_at`; admin Clients shows "trial until". Migration 148.

## feat(blog-posts): 10 OAuth and access-token posts (2026-12-21)
- Embedded Signup OAuth, Facebook Login for Business config_id, Cloud API access tokens, error 190, WhatsApp permissions, OAuth vs API keys, OAuth state/redirect_uri, COOP and OAuth popups, Google ID token vs access token, storing tokens safely (topics 164-173, cluster integrations).
- Written and reviewed by separate agents (fact, product, SEO); sources and checks in `build-docs/blog/review-notes/2026-12-21/`. No post claims Wasi offers third-party OAuth; posts state what Wasi does, not its security gaps.
- Blog headings and card titles now wrap long tokens (`overflow-wrap: anywhere`), found by the 390px overflow test.

## feat(coupon-sirah1year): coupon on the Zeedra pay link
- The partner pay link page has a coupon box: SIRAH1YEAR makes it ₹1 (same rules: Zeedra plan,
  once per account, until 31 Dec 2026 IST). `POST /api/partner/link/coupon`, `couponCode` on checkout.
- Coupon rules moved to `services/coupons.js`, shared by signup, CRM renewal and the pay link.

## feat(coupon-sirah1year): Rs 1 first month on the Zeedra plan with SIRAH1YEAR
- Zeedra plan only, once per account (a paid invoice uses it up), until the end of 31 Dec 2026 IST.
- Coupons can now be limited by plan, expiry and once per account; WASIMR10 unchanged.
- Zeedra's connect signup shows the coupon box. Migration 147 (`invoices.coupon_code`).

## fix(consent-answer-words): "yes" no longer opts in, "cancel" no longer opts out
- A one-word "yes"/"aam"/"ஆம்"/"resume" (typed or a button tap) opted contacts in to marketing; "cancel" opted them out. Removed from the keyword lists.
- `scripts/revert-answer-word-optins.js` restores contacts whose latest consent came only from such a word; `consentRepo.resetOptInToUnknown`.

## feat(blog-posts): 10 more reviewed posts (2026-12-21)
- New: get-whatsapp-business-api-india, whatsapp-shared-inbox-multiple-agents, woocommerce-whatsapp-order-notification, import-contacts-csv-whatsapp, whatsapp-template-with-image-header, edit-approved-whatsapp-template, whatsapp-keyword-auto-reply, whatsapp-flows-lead-form, send-whatsapp-message-api-curl, whatsapp-stop-unsubscribe (topic-map rows marked published).
- Each: writer agent checked Wasi claims against code; separate reviewer agent re-read every official source and the code. Notes with every claim and URL in `build-docs/blog/review-notes/2026-12-21/`.
- facts.md: Flows example list corrected; pointer to the new facts.

## feat(partner-action-links): pay or connect Facebook Pages from a partner app, no Wasi login
- `POST /api/v1/account/links` gives a partner (Zeedra) a one-time link for its tenant: pay the plan with Razorpay, or connect the Facebook Pages whose lead forms feed `GET /api/v1/leads`. Works even when the account is unpaid or suspended (the API's 402), so Zeedra can show "Pay now".
- A link lasts 30 minutes and works once; only its hash is stored. Page: `/marketing/partner-action.html`. Migration 146.
- Razorpay's signature check is now one shared function for billing and these links.

## feat(hub-api-idempotency): safe retries for Hub API sends
- `POST /api/v1/messages` accepts an `Idempotency-Key` header: a retry with the same key and body within 24 hours gets the first answer (`Idempotent-Replayed: true`) instead of sending the message again. Asked for by Zeedra. Migration 145.

## fix(partner-api-fixes): template id in status webhooks, leads error shape
- `message_template_status_update` webhooks now carry `wasi_template_id` (the template's id in Wasi), so partners no longer match by Meta's numeric id or name + language.
- `GET /api/v1/leads` without Lead Ads now answers the standard Hub API error shape (`error.code` = `social_not_enabled`).

## feat(partner-api-fixes): Wasi message id in status webhooks, partner revoke, customer files
- `message.status` webhooks now carry `wasi_message_id` (the `id` a send returned), so a send queued with no WhatsApp id yet can be matched.
- `POST /api/partner/revoke`: a partner app (Zeedra) can cancel a tenant's key from its own side; same effect as Disconnect in Wasi.
- Customer photos, videos, voice notes, stickers and documents: `message.received` gains `message.media`, and `GET /api/v1/messages/{id}/media` downloads the file (fetched from WhatsApp each time, kept by WhatsApp about 30 days). Migration 144.

## fix(partner-api-fixes): Hub API rate limit counted per API key
- 300 requests a minute now apply to each API key, not to the whole server address, so one Zeedra tenant's burst cannot block the others.

## fix(partner-plan): no self-made API keys on the Zeedra plan
- A Zeedra-plan account can no longer create its own API key, so the ₹2,500 plan only works through Zeedra. Zeedra still gets its key through Connect with Wasi; Disconnect still works.

## feat(partner-connect): Connect with Wasi for partner apps (Zeedra)
- A Zeedra tenant clicks Connect in Zeedra, signs up or logs in to Wasi, pays, connects WhatsApp and allows Zeedra; Zeedra's server then gets a Wasi API key and webhook secret once. No key copying.
- Wasi checks the return address exactly, codes work once for 10 minutes, a reused code cancels its key, and the client can disconnect Zeedra in Settings > Developer.
- Buying the Zeedra plan now needs a real Zeedra connect request, not just the partner name.

## feat(partner-plan): Zeedra plan, ₹2,500 a month, API only
- New plan for Zeedra tenants: Wasi collects ₹2,500/month by Razorpay, no Wasi conversation limit, Facebook lead pull included.
- The plan is API only: the CRM shows a short page (WhatsApp status, Facebook Pages, billing) and its other screens answer 403 `plan_api_only`. The Hub API is unchanged.
- Not offered on the public pricing or the CRM plan picker; only Zeedra's connect flow (next step) offers it.

## feat(hub-api-template-edit-delete): edit and delete templates through the Hub API
- `PUT /api/v1/templates/{id}` edits a template on Meta and in Wasi (same rules as the CRM edit); `DELETE /api/v1/templates/{id}` deletes on Meta, then locally.
- Needed for Zeedra (partner product) tenants, who manage templates from Zeedra. Documented on `/developers` and in `crm-integration-guide.md`.
- Plan for the Zeedra partner plan and "Connect with Wasi" added (PLAN.md 2026-12-21).

## feat(blog-site): /blog with the first 10 reviewed posts and /whatsapp-templates
- Public blog at `/blog` (topics, RSS, related posts) and 37 template pages at `/whatsapp-templates` from the Template Library, all in the sitemap; Blog and Template library links on the landing page and in `llms.txt`.
- First 10 posts (coexistence, 24-hour window, API cost per month in India, 250 limit, template rejected, Utility moved to Marketing, error 131049, clinic reminders, coaching institutes, n8n). Each written by one agent from `build-docs/blog/facts.md` (Meta's official pages, checked 2026-12-16) and `product-notes.md` (Wasi code), then reviewed by a second agent. Reviewers fixed, among others: "five price changes" (six dates), an incoherent 250-limit timeline, unsourced claims about what counts toward the limit, costs that implied held-back 131049 messages are free, wrong INR billing scope, and a plan-allowance explanation the owner has not confirmed.
- Template pages no longer say Utility messages in the window are free (charged since 1 Oct 2026).
- Blog buttons say "Get started", not "Start Free Trial" (signup needs payment).

## feat(needs-person-alert): pop-up, sound and desktop alert when a chat needs a person
- When a chat gets "Needs a person" (AI assistant handover, a flow's Hand off step, an
  Instagram handover), everyone logged in to Wasi gets a pop-up with Open, a short sound
  and, if the browser allows, a desktop notification, on any page, within 15 seconds.
  Chat and Instagram menu items show how many are waiting.
- `GET /api/chats/needs-person`; every tab polls it every 15 s. Chats already waiting at
  login only show in the count. No migration.

## fix(instagram-account-note): replace the Facebook Page warning with a received note
- The card said Meta sends nothing without a linked Facebook Page; live, @sirah_digital had no
  Page and worked, and @mentorstnpsc started after Disconnect + Connect. Warning and "Check
  Facebook Page" button removed.
- Card now shows "Last comment or DM received <date>", or, if nothing has arrived, how to test
  and to Disconnect then connect again. `GET /api/instagram/status` returns `lastEventAt`.

## fix(csv-import-mapping): names turned into "????" by a non-UTF-8 file are not saved
- A name made only of "?" (a CSV saved without UTF-8, which turns Tamil letters into "?")
  is no longer saved: an existing contact keeps its name, a new one gets its number. The
  import popup lists them as "names could not be read" and says to save the file as
  "CSV UTF-8". "Ravi ????" is saved as "Ravi".
- Fortune Innovatives: the 9 contacts imported as "????" were reset to their numbers.

## feat(mc-7b-intent-triggers): rules that start on what a message means
- New automation rule trigger "A message means something (AI)": a plain-words meaning
  plus 3-5 example messages (up to 10 such rules). Checked after keyword rules and before
  "*", for text messages outside a flow, in English, Tamil or Tanglish.
- The model call never runs in the webhook: a background check runs the matched rule, or
  falls through to "*" and the AI assistant. Same legal gate as the AI step
  (AI_LIVE_ALLOWLIST for the number, consent, key, good standing, cap); an enabled
  intent rule can't be saved without the pilot and consent. Results cached 24 h; each
  model call is logged in ai_replies (intent_*) and counts toward the monthly cap.
  Migration 140.

## feat(csv-import-mapping): import window asks what each column is
- Contacts > Import CSV opens one window listing every column of the file with examples and
  a guessed "Use as": Name, Phone number, Tags, Opt-in, an existing contact field, a new
  contact field, or Don't import. Choices are remembered for files with the same columns.
- "Add a tag to everyone in this file", and "Update contacts already in Wasi with this
  file's names and field values" (ticked by default; empty cells never erase).
- New `POST /api/contacts/import/preview`; `/import` takes `mapping`, `tagAll`,
  `updateExisting` and returns new / already-in-Wasi counts, fields created and values
  saved. Values that do not fit a field's type are listed in the popup. No migration.

## feat(mc-7a-flow-ai-step): AI step in bot flows
- New WhatsApp bot flow step "AI step": sort the customer's latest message into 2-6
  outcomes, pick details out into contact fields, or answer from the AI Assistant's
  knowledge. Every mode has a "Failed" branch (AI not allowed, model error, "needs a
  person", nothing sent in practice mode).
- The model call runs in the flow runner, never in the webhook, behind the AI
  assistant's gate (AI_LIVE_ALLOWLIST for the number, consent, API key, monthly cap).
  Calls are logged in ai_replies and count toward the cap; AI Assistant activity shows
  how many came from flow steps. Migration 139. Reverses the 2026-12-07 "no AI step in
  live flows" decision for MC-7 (owner, 2026-12-14).

## feat(phone-duplicates): import fills names saved as numbers, optional replace
- Contacts already in Wasi under only their number take the name from the imported file
  (Contacts and Campaign list import). "Replace existing names with the names in this file"
  replaces WhatsApp names too. The summary says how many names were updated.

## feat(mc-6b-instagram-contact-link): link Instagram chats to WhatsApp contacts
- New Instagram flow step "Ask for WhatsApp number": a new number creates the WhatsApp
  contact and links the chat, so later tag, field and sequence steps act on it; a number
  that already belongs to a contact is shown in the Instagram inbox with "Link to
  <name>" for a person to confirm. Not a number: asked again once, then the "no reply"
  branch. Migration 138.
- Instagram inbox shows the linked contact (with Unlink) and the bot flow the person is
  in. Instagram flows refuse a wait over 23 hours. Merging duplicate contacts keeps the
  link.

## fix(phone-duplicates): popup with the reason for every row a CSV import rejected
- After an import that rejected rows, a popup lists each one (row, name, phone, reason);
  "See why N rows were not imported" on the page reopens it.

## fix(phone-duplicates): show which rows a CSV import rejected and why
- The rows not imported are listed under the import summary with row number, name, phone
  and reason (first 20; "See all" for the rest). Skipped columns are named on one line.

## fix(phone-duplicates): multi-line CSV cells, phone search with spaces, all import notes
- A CSV with a multi-line message column no longer reports each message line as a rejected
  row (4 contacts were shown as "44 rejected").
- Contacts search finds a number typed with spaces or dashes ("73054 26819").
- "See N notes" after an import opens every rejected row and ignored column in a dialog.
- Production: the 11 duplicate pairs left were merged with `merge-phone-duplicates.js --apply`
  (the other 3 found earlier were deleted by the client in between); a re-run finds 0.

## feat(phone-duplicates): one contact per WhatsApp number
- Numbers typed without the country code (CSV import, contact-list import, Add/Edit
  contact) get 91: `9876543210` and `09876543210` become `919876543210`. Numbers typed with
  `+` keep their own code. The import says how many had 91 added.
- When a full `91...` number arrives (WhatsApp, Lead Ads, WooCommerce, Hub API) and a
  contact was typed without the code, that contact is reused and its number corrected,
  instead of a second contact. Contacts that came from WhatsApp (e.g. +65 numbers stored as
  `65...`) are never touched.
- `server/scripts/merge-phone-duplicates.js` (dry run by default) merges existing pairs:
  saved name, tags, fields, lists, consent and chat history go to the `91` contact.

## feat(contacts-delete): delete contacts from the CRM
- "Delete contact" in the contact panel and "Delete" in the Contacts selection bar, each
  after a confirm. Owner/Admin/Manager only; hidden for Agents.
- New `POST /api/contacts/bulk-delete`. `DELETE /api/contacts/:id` now refuses an
  opted-out contact (409): deleting it would erase their STOP record.
- Chat history stays in the inbox. A deleted contact who writes again gets their old chat
  back instead of a second chat for the same number.

## feat(mc-6a-instagram-flows): bot flows on Instagram
- A flow can be created for Instagram (New Flow > Channel). Both editors then offer
  only the steps Instagram can send (no templates, forms, lists or opt-in); a WhatsApp
  rule can't start an Instagram flow and Go to Flow stays on the same channel.
- Instagram rules can "Start a bot flow". From a comment, the flow's first message goes
  as the comment's private reply and the flow continues when the person replies by DM.
  Buttons go as quick replies, also written out for Instagram on a computer, where
  typing the option works too.
- New rule type: someone mentions you in their story. A DM / story-reply rule with
  keyword "*" answers once a day per person when nothing else matched and no flow is
  running. While a flow waits, the AI stays quiet.
- Flow messages count toward the account's hourly/daily limits; over a limit the flow
  stops and the chat shows Needs a person. Tag, field and sequence steps are skipped
  (and logged) until Instagram chats can be linked to WhatsApp contacts (MC-6b).
  Migration 137.

## feat(mc-5-sequences): drip sequences of approved templates
- Automation > Sequences: a sequence is up to 20 steps, each an approved template sent
  a set time after the previous one (days + hours), optionally only inside a send window
  (India time). Turning one on checks every template is approved and every {{param}} has
  a value.
- Contacts join from a flow step ("Add to Sequence" / "Remove from Sequence", both
  editors), the Contacts selection bar, or the API; never twice at once. An opt-out
  stops them at once; a step more than 24h late is skipped, not sent; a pending
  template pauses the contact with the reason (Resume in the sequence drawer). Migration 136.

## fix(mc-4-triggers): hide the ad and QR pickers for keyword rules
- `.form-group` set `display:flex`, which beat the `hidden` attribute, so the ad and QR
  pickers always showed in the rule drawer. Added `.form-group[hidden]{display:none}`.

## feat(mc-4-triggers): rules start on new chat, ad click or QR code
- Automation rules have a "When": a keyword (now with whole word / exact message /
  anywhere matching), a customer opening a new chat, arriving from an ad (a chosen ad
  or any ad), or scanning a QR code / chat link. Ad and new chat run once per chat.
- Only one rule per new chat / ad / QR code is allowed; deleting a QR code turns its
  rule off. Hub API rule listing shows the trigger type. Migration 135.

## feat(mc-3b-flow-webhook): webhook step in flows
- New Webhook step in both editors: GET or POST to an https URL with headers and a
  JSON body ({{customer_name}}, {{customer_phone}}), saves values from the JSON answer
  into contact fields, then follows a Succeeded or Failed branch.
- Safety: private and internal addresses refused (also at connect time), redirects not
  followed, 10 s timeout, 64 KB answer cap. Header values (API keys) are encrypted and
  never shown again after saving. No migration (types are in 134).

## feat(mc-3a-flow-steps): media, list, randomizer, go to flow and notify team steps
- New flow steps in both editors: Send Media (image/video/document from an https link),
  Send List (up to 10 options, each its own branch), Randomizer (2-5 paths by share),
  Go to Flow, Notify Team (chat note + email, nothing to the customer).
- Hand off to a human now marks the chat "needs a person" in the inbox (optional reason).
- Activation checks for every new step; the API refuses a second branch for a path.
- Migration 134 widens the flow node, branch and event checks (also for MC-3b's webhook step).

## feat(mc-2-flow-condition): if/else condition step in flows
- New Condition step in both editors: checks on tag, contact field (is, contains,
  greater/less, set/empty), opt-in status and time of day (India time), all or any.
  Branches Yes / No; nothing is sent. Each evaluation is logged with the values compared.
- Activation is refused without both branches or with a broken check; the API refuses a
  second Yes or No branch. A run stops after 50 steps that never wait (loop guard).
- Visual Editor: value boxes save after typing stops (also fixes the MC-1 Value box).
- Migration 133 widens the flow node, branch and event checks.

## feat(mc-1-flow-tags-fields): add/remove tag and set/clear field steps in flows
- New flow action steps in both editors: Add Tag, Remove Tag, Set Contact Field, Clear
  Contact Field. Broken steps (deleted tag/field, wrong value type) block activation and
  stall with a readable reason at run time.
- Fix: the old "Assign Tag" step replaced the contact's primary tag and never added to
  the contact's tag list, so segments and bulk tags missed flow-tagged contacts. It now
  adds the tag (alias of Add Tag). The AI flow builder knows the new steps.

## feat(instagram-page-subscribe): add Wasi to the Instagram account's linked Facebook Page
- Meta sends comments and DMs only when the app is on the account's linked Page; Wasi only
  subscribed the Instagram account. On connect and "Check again" Wasi now finds the linked Page
  (Lead Ads Page tokens, then the Instagram token) and adds the app with `leadgen` if missing.
- Account card warns when no Page is linked or Meta refuses. Lead Ads disconnect keeps the app
  on a Page an Instagram account uses. Migration 132.

## fix(instagram-webhooks): accept Instagram-login webhooks
- No comment or DM on @mentorstnpsc ever reached Wasi: the app's "API setup with Instagram
  login" product sends them to Sirah CRM's own address, signed with the Instagram app secret.
- `/webhooks/meta-social` now also accepts that signature (`SOCIAL_IG_APP_SECRET`) and passes
  those events on to `SOCIAL_RELAY_IG_LOGIN_URL`; an event for an unknown account is logged (ids only).

## feat(instagram-post-picker): list every post and reel, searchable
- Rule "On which post" and inbox "Share a post" showed only Instagram's first page (~20).
  `GET /api/instagram/media` now follows paging (up to 500); both pickers get a caption search.

## feat(instagram-rich-messages): conversation starters, menu, seen and typing (IG4 phase E)
- Settings: up to 4 conversation starters and 5 menu buttons, saved on Instagram
  (Meta's error shown if refused). Taps reach rules and the AI as text.
- Inbox: "seen" when a DM is opened, "typing..." while replying (best effort).
- 7-day human agent tag not built (needs Meta App Review). Migration 131.

## feat(instagram-rich-messages): buttons, cards, hearts, quotes and reactions in Instagram DMs (IG4 phase D)
- Inbox: quick-reply buttons, Send heart, Share a post, Quote a message, Heart on a
  message; the thread shows buttons/cards sent and the person's reaction.
- DM/story rules: quick-reply buttons and a card carousel (picture, 3 buttons each).
- Button taps arrive as messages (the label), so other rules and the AI answer them.
- Webhook fields re-requested with a fallback chain; older accounts get a button.
  Migration 130.

## feat(instagram-dm-files): show and keep media people send (IG4 phase B)
- Photos, videos, voice notes, files and story mentions in a DM are copied from
  Meta's expiring CDN link into private storage in the background and open from
  the thread; shared posts and reels stay links to Instagram; view-once media says
  Instagram does not share it. The conversation list shows "Photo", "Voice note", etc.
- Only Meta media hosts are fetched (https, fbcdn/cdninstagram/fbsbx/facebook/
  instagram), redirects re-checked, 25 MB cap, 30 s timeout; a failed copy is shown
  as "not saved" with the reason. Migration 129 (`ig_events.attachments`).

## feat(instagram-dm-files): DM rules can send a file (IG4 phase C)
- DM and story-reply rules get "Attach file": the file is uploaded once
  (`POST /api/instagram/files`, Owner/Admin/Manager) and sent right after the
  rule's reply through a fresh 1-hour signed link. A rule may be file-only.
- Comment rules cannot carry a file (Meta does not document attachments in a
  private reply; owner does not want comment automation). New rules start as DM rules.
- Rule DM text checked in bytes (1000) like inbox DMs. Migration 128 (`ig_rules.file_id`).

## feat(instagram-dm-files): send PDFs, images, video and audio in Instagram DMs (IG4 phase A)
- Instagram inbox: "Attach file" for PDF (25 MB), PNG/JPEG (8 MB), MP4/MOV/WEBM/OGG/AVI
  and AAC/M4A/WAV (25 MB); an optional message goes right after the file.
- Files are stored privately in Supabase Storage (`utils/objectStorage.js`), never a
  public link; Meta downloads through a 1-hour signed link, the CRM opens a 10-minute one.
- Sent files show in the thread and open from there (`GET /api/instagram/files/:id`).
- Fix: DM text is limited to Meta's 1000 BYTES (about 330 Tamil characters), checked
  in Wasi with a live byte count, instead of 2200 characters that Meta then refused.
- Migration 127 (`ig_files`, `ig_sends.file_id`). New env: `SUPABASE_URL`,
  `SUPABASE_SERVICE_ROLE_KEY`, `STORAGE_BUCKET` (default `wasi-media`).
- Test database helper now creates UTF-8 databases (Windows defaulted to WIN1252).

## feat(meta-social-foundation): Lead Ads + Instagram per client, events passed on to Sirah CRM
- `SOCIAL_CLIENTS` lists who gets Lead Ads + Instagram (first: TNPSC Mentors).
  Everyone else still sees "Soon".
- `SOCIAL_RELAY_PAGE_URL` / `SOCIAL_RELAY_INSTAGRAM_URL`: Wasi forwards Meta's
  events unchanged to Sirah CRM, so its clients keep working when the
  webhook points at Wasi.

## feat(instagram-automation): keyword rules, auto DM and AI DM replies (IG2 + IG3)
- Rules tab: comments, DMs or story replies with a keyword get a public reply
  and/or a DM; one post or any; "Try a message" box.
- Settings tab: pause, hourly/daily limits, blocked words (go to Needs a
  person), AI replies to DMs no rule answered.
- AI uses the WhatsApp AI assistant's knowledge, key and monthly limit; only
  for clients Wasi lists in `AI_IG_LIVE_CLIENTS`. Hands over to a person when
  it cannot answer.
- Migration 126: `ig_rules`, `ig_settings`, AI model/cost on `ig_sends`.

## feat(instagram-automation): connect Instagram, see comments and DMs, reply (IG1)
- Instagram page (no longer Soon): connect an account (Instagram Login,
  social Meta app), comments/mentions/DMs/story replies by webhook,
  conversations with a Needs a person filter, reply publicly, in DM, or by DM.
- Sends check Meta's windows first and record skipped/failed with a reason.
- Migration 125: `ig_accounts`, `ig_conversations`, `ig_events`, `ig_sends`.

## feat(lead-ads): Ads page with a Lead forms tab
- "Ad Leads" (Soon) is now "Ads": Lead forms tab (connect Pages, leads list,
  form filter, CSV, import) and the Click-to-WhatsApp tab (still coming soon).

## feat(lead-ads): Facebook/Instagram lead-form leads into Wasi (server)
- Connect Facebook Pages (social Meta app), receive leads by webhook, link
  or create the contact (tag "Lead Ads", opt-in unchanged), import past leads.
- Pull: `GET /api/v1/leads`; push: new `lead.received` webhook event.
- Migration 124: `meta_lead_pages`, `leads`, event CHECKs widened.

## feat(meta-social-foundation): second Meta app webhook for Lead Ads + Instagram
- `/webhooks/meta-social`: handshake, signature check with the social app's
  secret, dispatch by webhook object (handlers added by the next features).
- Data-deletion and deauthorize callbacks for the social app.
- `SOCIAL_*` settings in `.env.example`. The WhatsApp webhook is unchanged.

## feat(seo-aeo): robots, sitemap, structured data, llms.txt, IndexNow
- `/robots.txt`, `/sitemap.xml`, `/llms.txt`, IndexNow key file (were 404).
- Landing page: canonical, Open Graph/Twitter card with `img/og-wasi.png`,
  JSON-LD (Organization, WebSite, SoftwareApplication + INR plans, FAQPage).
- Canonical + OG on developers, signup, privacy, terms, delete-account;
  noindex on the CRM app, admin, reset/verify/invite pages, old landing.html.

## feat(team-invites): Send on WhatsApp from the invite dialog
- When the invite email is not sent, the dialog has a Send on WhatsApp
  button: opens the inviter's own WhatsApp (wa.me) with a ready message
  (name, company, link, Organization ID); they pick the contact.
- Plan for one login without Organization ID: `build-docs/features/unified-login.md` (not built).

## fix(team-invites): reopened invite link says "already used", shows Organization ID
- A used invite link now says the account is already active and links to
  login, instead of "invalid or has expired".
- After activating, the page shows the Organization ID (needed to log in
  as a team member) and an Open Wasi button.

## fix(team-invites): remove members, resend invites, no false "Invite sent"
- Production has no `RESEND_API_KEY`, so no invite email was ever sent while
  the page said "Invite sent". The invite route now returns the invite link
  and organization ID when the email is not sent; the page shows them with
  Copy link. Re-inviting an active member is refused (409).
- Team rows have Remove (confirm; access ends at once, invite link dies) and
  Resend invite. Hidden for Agents and on your own row.
- Security: the roster read was `select *` and sent every member's
  password hash to the browser, Agents included. Now explicit columns.
- Test: `server/test/teamInviteFallbackAndRemove.test.js`.

## fix(secret-inputs): browser no longer saves an API key as the login password
- Found by the owner: an OpenAI key typed into Settings > AI Assistant was
  saved by Chrome as the login password and autofilled on the login page.
  Chrome ignores autocomplete="off" on type="password".
- The AI key and WooCommerce consumer secret are now text inputs masked with
  `.secret-input` (`-webkit-text-security`), with password-manager ignore
  hints. Login fields say `username` / `current-password`.
- Test: `server/test/secretInputsNoPasswordSave.test.js`.

## feat(campaign-recipient-review): see and choose who gets a campaign
- Campaign Review step lists every contact in the audience: "Sending to X of
  N", a colour per contact (Likely / Unsure / Unlikely, with the reason),
  filters, search and a tick box each.
- Green = replied in the last 30 days; yellow = older or never; red = opted
  out or not opted in (Marketing), or held back by Meta (131049) in the last
  30 days with no reply since. Red starts unticked.
- Unticked contacts are left out (`excludeContactIds`, checked on the
  server). New `POST /api/broadcasts/audience-preview`; tag, list and
  segment audiences now share one SQL rule for preview and sending.

## fix(whatsapp-calling): WhatsApp's refusal shown in plain words in the Voice calls card
- Switching calling on for a number also in the WhatsApp Business app: Meta
  refuses with 141000 "not a valid Cloud API number" (seen on production).
  Now said in plain words, and kept in the card after the toast fades.

## fix(whatsapp-calling-phase2): calling switched off showed a broken Call button
- Found on production: with calling never switched on (Meta status NOT_SET)
  Meta refuses the permission read (138000), so the check failed and the
  chat showed "Voice calls are not available" instead of hiding the button.
- The setting is now read first; the permission only when calling is on.
- The Call button's hidden state was overridden by `.btn-secondary`'s
  display rule, so it never actually hid.
- A failed check now shows Meta's reason.

## feat(whatsapp-calling-phase2): call customers from the chat
- Chat header: "Ask to call" sends WhatsApp's call permission request
  (inside the 24-hour window, Meta's limits shown); once the customer allows
  it the button becomes "Call" and places the call from the browser.
- The customer's allow/decline reply shows in the chat and never starts a
  flow, rule or AI reply, and is not forwarded.
- "Call back" on a missed call; outgoing calls in the timeline (duration,
  declined, no answer, cancelled).
- Owner/Admin/Manager may call; a switch lets Agents call too. A second
  switch lets customers who call be called back for 7 days. Both audited.
- Migration 123. Calls the business places are charged by Meta.

## feat(campaign-variable-check): campaign message variables checked before sending
- Each {{variable}} starts on the source its name suggests (same-named
  contact field, phone, person's name, else an empty Static Value) instead
  of always Contact Name.
- A live warning under a variable whose source does not fit its name
  (e.g. Contact Phone on {{appointment_time}}).
- Review step shows the real message for one contact and every warning;
  Launch with a warning asks "Send anyway?" first.
- Prompted by campaign test1.4, which sent "Hi 9190..., your appointment is
  scheduled for 9190...".

# Changelog

## feat(whatsapp-calling): answer customer WhatsApp calls in the browser (phase 1)
- A customer calling the business number rings in Wasi on every page; one
  person answers in the browser (mute, hang up), others can decline.
- Missed and answered calls show in the chat timeline, with who answered.
- Settings > WhatsApp > Voice calls (Owner/Admin) switches calling on Meta.
- Migration 121 (`whatsapp_calls`). Web only; the Android app says to answer
  on the website. Business-initiated calls are phase 2.

## feat(recently-engaged-segment): one-click recently engaged audience
- Campaigns > By Segment: "Replied in last 7 / 30 / 90 days" buttons create
  (or reuse) that segment, select it and show the contact count.
- Segment builder: new "Last reply within N days" condition (1-365), can be
  combined with tags and attributes.
- Production: `chats.last_inbound_at` backfilled for 1,640 older chats.

## feat(agentic-flow-builder): change a flow with AI
- The flow editor has "Change with AI": describe a change ("add a Location
  button") and get a changed copy as a new draft. The original flow is never
  changed; the copy lists exactly which steps were added, removed or changed
  and which rules still start the original.
- Same allowlist, key and 30-a-month meter as "Describe a flow".
- Fixed: the AI button and example chips ignored `hidden`.

## feat(mcp-npm): MCP server and n8n node published to npm
- `@sirahdigital/wasi-mcp-server` 0.1.0 and `@sirahdigital/n8n-nodes-wasi`
  0.3.0 are on npm. The app, admin API guide, developer docs and README now
  say `npx -y @sirahdigital/wasi-mcp-server`; the download link still works.

## feat(agentic-onboarding): setup assistant on Home
- Home has "Set up with the assistant": a chat drawer where you describe your
  business and the assistant suggests tags, contact fields, quick replies,
  templates, a first bot flow, WhatsApp business profile text, and the AI
  assistant's profile and answers. Each suggestion is a card: Apply, Edit or
  Skip. Templates and flows open in their own screen to finish there.
- Nothing is sent, submitted to Meta or switched on by the assistant. Only
  the account owner can apply a business profile change.
- Privacy policy says what the setup assistant sends.

## feat(agentic-onboarding): setup assistant core (server)
- `/api/setup-agent`: chat with a manual tool-use loop (Sonnet 5.5, effort
  low, max 8 rounds) that reads the account and suggests tags, contact fields
  and quick replies as cards; a person applies each card (same validation as
  the manual screens). Migration 119 (`setup_agent_sessions`,
  `setup_agent_proposals`, RLS). Shared monthly meter (60 messages), 90-day
  chat retention. No UI yet (step 3).

## feat(agentic-flow-builder): describe a flow, get a draft
- Automation > Flows has "Describe a flow": write what the flow should do and
  the AI drafts it, using only your own approved templates, contact fields,
  tags and forms. It opens in the editor switched off, with a note listing
  anything it could not build and an optional keyword rule to start it.
- Nothing is sent or switched on by the AI. 30 drafts per account per month.
- Only for accounts on `AI_BUILDER_CLIENT_IDS` (demo account first).
- Privacy policy names Anthropic and says what this tool sends.

## feat(pro-redesign-program): phase 8 - accessibility pass
- Every app, admin and website page and every pop-up now passes an automatic
  WCAG 2.2 AA check in light and dark; a test keeps it that way.
- Fixed: unlabelled fields and icon buttons, faint grey text too light to
  read (now 4.5:1), tag badges, the login link, chart keyboard reading.
- "Skip to main content" link on every page for keyboard users.

## feat(pro-redesign-program): phase 7 - marketing site and signup on the same brand
- Landing page, signup, password reset, email verify, team invite, developer
  docs and legal pages now look like the app: Wasi's emerald brand, serif
  headlines, the same buttons.
- Light / Dark / System on every page; the choice carries into the app.
- Google's sign-in button turns dark in dark mode (signup and app login).
- Removed 11 unused screenshot files.

## fix(pro-redesign-program): no error icon under empty form fields
- Signup no longer shows a red "!" under every field before anything is typed.

## feat(pro-redesign-program): phase 6 - all screens on one system
- Inline styles in the CRM and admin replaced by shared classes; the dark-mode
  safety net that patched inline colours is gone.
- Phone fixes: Analytics title no longer under the menu button, Template
  Library rows readable, Payments table stacks.
- Payments and Forms empty states explain why and offer the next step.
- Admin Team page says what each role can do (the old warning was out of date).

## feat(pro-redesign-program): phase 5 - help and support panel
- Help button beside the theme icon on every page: search help, message the
  Wasi team (the page you are on goes with the ticket), WhatsApp us, support
  hours, your recent tickets and their status.
- Admin Tickets shows which page a ticket came from (migration 117).
- A ticket that fails to send keeps what you typed and says why.

## feat(hub-api-media-messages): send images and documents, MCP from our own site
- Hub API sends image/video/document by URL; the same file is uploaded to
  WhatsApp once per number, so a daily poster to many is one upload.
- MCP server installed from wasi.sirahagents.com/downloads, never npm.
- /api points to the docs; docs answer the common integration questions.

## feat(public-api-docs): public API reference at /developers
- One page for outside developers: every /api/v1 endpoint, webhooks with
  signature checks, error codes, versioning. Linked from the landing footer.
- A test fails if an endpoint, webhook event or error code is missing.

## feat(pro-redesign-program): phase 4 - first-time guidance
- Home setup checklist (6 steps, ticks itself from `GET /api/analytics/setup`,
  hideable per person, Agents never see it).
- "?" help beside every page title, text in `help-content.js`.
- Optional 1-minute tour offered on Home and from help; keyboard + screen
  reader friendly, remembered once taken or declined.
- Empty states say why each list matters; Support gets a real empty state.
- Phone: Home title no longer under the menu button.

## feat(pro-redesign-program): phase 3 - Home, charts in the app, Wasi colours
- Home is the landing page: "Needs you now" for everyone; overview, sending
  limit and recent campaigns for Admin/Manager (Agents see only their work).
- Analytics > Message: same overview + plain-language failure reasons
  (`GET /api/analytics/failures`). Campaign detail: one-line answer + bar.
- Admin Statistics on charts.js: every IST day, straight lines, table view;
  Chart.js CDN removed.
- Wasi colours instead of WhatsApp-like teal: forest sidebar/buttons, logo
  greens, inbox in Wasi green (previews stay WhatsApp-faithful).
- /daily totals now cover the chart's exact IST days (sentence = chart).

## feat(pro-redesign-program): phase 2 - daily analytics API in India time
- `GET /api/analytics/daily?days=7|30|90`: IST days, unknown days null
  (before the account's data starts), today marked partial, equal-window
  current vs previous totals, rates with counts and a minimum-sample flag;
  delivered/seen by furthest stage; own-phone echoes excluded.
- Migration 116: index on messages (client_id, sent_at).
- Admin Statistics days now IST, dates as plain text; message volume from
  `messages` (usage_logs untouched).
- `charts.js` loaded in CRM and admin, ready for phase 3.

## fix(messaging-limit-field): read Meta's current messaging-limit field
- The tier refresh asks Meta for `whatsapp_business_manager_messaging_limit`
  first (own call, Graph v27.0, `META_LIMIT_GRAPH_API_VERSION`) and falls back
  to the deprecated `messaging_limit_tier`. Fortune, Know Mind, A1 Sivakasi and
  TNPSC showed "unknown" because the old field is gone for them. `TIER_2K`
  now maps to a 2,000 cap.

## fix(chart-placement): charts simplified for first-time users
- Answer-first cards (question, plain-sentence answer, then the chart);
  one idea per chart; WhatsApp words (✓✓, blue ticks); "x in 10" shares that
  never round to all/none; journey replaces the 4-part stacked bars on Home;
  3-part campaign outcome. Placement plan updated.

## feat(chart-placement): premium chart kit on /design/ + placement and data-honesty plan
- `charts.js`: dependency-free SVG kit (line, stacked columns, ranked bars,
  tall segmented bar, sparkline) with honesty built in: zero baselines, no
  second axis, null = gap, "so far" for the current day, table view,
  keyboard readout, text-only labels. Palette validated with the dataviz
  script in both modes (emerald, blue, gold, rose, violet; emerald stage
  ramp; red only for failed).
- `/design/#charts` shows every chart with sample data, badged as such.
- Data figures moved back to the UI sans (serif only on page titles).
- `build-docs/features/chart-placement.md`: where each chart goes, its real
  source, and what will not be charted because it would mislead.

## feat(pro-redesign-program): premium Signature brand and crafted buttons
- Researched premium/luxury UI (restraint, serif display, hairlines, crafted
  button states) and applied it: Signature brand (deep emerald, antique gold
  accent, ivory, emerald sidebar, Instrument Serif titles and numbers) is now
  the default; Classic and Graphite remain on /design/.
- Buttons rebuilt in every brand: lit primary with a darker edge, raised
  secondary, six designed states incl. loading (aria-busy spinner, width
  kept) and an offset focus ring; reduced-motion safe.

## feat(pro-redesign-program): phase 1 - brand previews, component library, /design/ style guide
- Two premium brand previews (Emerald: deep emerald, ivory, champagne;
  Graphite: Astryx-like neutrals) beside Classic, light + dark, switchable on
  `/design/` and applied to the real CRM/admin for preview. Classic stays
  default until the owner picks. Manrope display face for landmarks.
- Astryx components Wasi lacked: icon button, field + errors, input group,
  choices, segmented control, tag, avatar sizes, card header/footer, stat
  delta, description list, sortable/sticky/compact tables, breadcrumb,
  tooltip, banner, progress, stepper, kbd.
- `/design/` style guide (static, noindex) with live-measured contrast;
  THIRD_PARTY_NOTICES.md keeps the Astryx MIT notice.

## fix(astryx-inspired-redesign): theme switch moved to an icon in the sidebar header corner
- One sun / moon / monitor icon next to the logo (CRM and admin) instead of a
  "Theme: Light" row in the sidebar footer, at the owner request.

## feat(astryx-inspired-redesign): cleaner visual system + dark mode (CRM, admin, flow editor)
- Token layer re-based on Astryx's semantic model (surface / text / border /
  status, each with a light and dark value); Wasi's own green and fonts kept.
- Primary fills use a deeper brand step `#1D7F34` (white text 5.1:1; bright
  `#4AC959` with white was 2.15:1). One control height (36px) for buttons and
  inputs, sentence-case table headers, hairline cards, quieter badges/nav.
- Dark mode: Light / Dark / System switch in both sidebars, no-flash head
  script, shared `wasi-theme` key; flow editor and admin charts follow it.
- ~120 hardcoded colours in index.css / admin.css / index.html / app.js
  replaced with tokens. No API, DB or auth change. Marketing site untouched.

## fix(remove-admin-template-approve): admin can no longer approve or reject templates
- Templates Review is view-only. `PATCH /api/admin/templates/:id` and its
  Approve/Reject buttons removed: they changed Wasi's status without telling
  Meta, and a misclick approved `auratel_reminder_24h` (undone on production).
  Status now comes from Meta only (webhook, sync, pre-send check).

## feat(hub-api-automation-toggle): switch automation rules and flows on/off from the Hub API
- `GET /api/v1/automation/rules|flows`, `PATCH /api/v1/automation/rules/:id`
  (Enabled/Disabled), `PATCH /api/v1/automation/flows/:id`
  (active/draft/archived, activation runs `validateFlow`). `will_run` and a
  warning when a rule's flow is not active. Audit row per switch. No migration.
  For Sirah Digital's own CRM to switch the NUSI rules.

## feat(mm-activity-sharing): client chooses whether Meta gets marketing message activity
- Settings > WhatsApp: "Share marketing message activity with Meta" switch.
  Owner/Admin only, default Off, sent as `message_activity_sharing` on every
  Marketing Messages API send. Changes recorded in audit_log; admin card shows
  it. Migration 115.

## feat(marketing-messages-api): admin switch to send Marketing templates via Meta's MM API
- Per-client admin switch (off by default, admin Client Detail > WhatsApp).
  When on, Marketing templates go to `/marketing_messages` with
  `product_policy: CLOUD_API_FALLBACK`; everything else stays on `/messages`.
  Status check, `MM_LITE_TERMS_SIGNED` webhook, real route recorded from the
  status webhook's pricing category, delivery and 131049 rates by route.
  Migration 114.

## feat(admin-failed-sends-summary): see why a client's sends failed, grouped
- Admin Client Detail > Activity: "Failed sends (last 7 days)" grouped by
  template, sender (Campaign / API app / Inbox) and Meta error, with attempts,
  contacts and a plain-language reason. Error map adds 131042 (payment) and
  130472; 130429 no longer claims it was retried. No migration.

## feat(ctwa-coming-soon): Ad Leads shows Coming soon
- Nav item marked Soon, page shows a Coming soon state. The working page is kept
  hidden behind `CTWA_COMING_SOON` in app.js. No server change.

## feat(contacts-bulk-tags): tag many contacts at once
- Contacts selection bar has a Tags button: add or remove a tag (or create one)
  on every selected contact. `POST /api/contacts/bulk-tags`. The Tags column
  shows all of a contact's tags. No migration.

## feat(send-retry-queue): no message lost to a network or temporary Meta error
- A send that can't reach Meta (network, timeout, 5xx, Meta temporary codes)
  is retried inline, then queued (stays pending, exact Meta call stored without
  the token) and replayed by messageRetryRunner for about 70 minutes. Hub API
  answers 202 queued. Network errors now record their cause.
  Migration 113. One transient-error rule shared with broadcasts.

## fix(hub-api-conversations): page past 100 conversations; client_id optional on sends
- `GET /api/v1/conversations` takes `offset` and `updated_after` (alias
  `since`); unknown params are a 400 instead of silently ignored.
- `POST /api/v1/messages` no longer requires `client_id`; a wrong one is
  still refused (403 `client_id_mismatch`).

## feat(meta-send-pacing): pace sends per number and retry Meta rate limits
- Sends to Meta are spaced per WhatsApp number (META_SENDS_PER_SECOND, default
  15), so an n8n burst queues instead of failing with 130429; a 130429 that
  still happens is retried after 1s/2s/4s. Broadcasts are paced but keep
  their own rescheduling for 130429.

## feat(hub-api-guards): template parameter check + refused-request log
- `POST /api/v1/messages` refuses template params that don't match the
  template's variables with 400 `params_mismatch` (was Meta's #132000).
- Every Hub API request Wasi refuses is stored (migration 112, 30 days) and
  shown in admin Client Detail > Activity > "Refused Hub API Requests".

## fix(hub-api-phone-validation): refuse non-phone `to` values, clean formatted numbers
- `POST /api/v1/messages` and `/api/v1/contacts/consent` return 400
  `invalid_phone` for values like `undefined` instead of creating a junk
  contact. Formatted numbers and invisible characters are cleaned (shared
  `normalizePhone`, now also used by the CSV import). Lookup by phone normalizes.

## feat(sirahos-payments): bring the VPS-only SirahOS payment report into the repo
- A paid subscription (Razorpay webhook `payment.captured` / `order.paid`) is
  reported to SirahOS so its invoice is marked paid. This existed only as an
  uncommitted edit plus an untracked `utils/sirahosPayments.js` on the VPS, and
  blocked `git pull` there. Now committed, ported onto the shared
  `confirmSubscriptionPayment` code. Webhook only, never awaited, never throws.
- `SIRAHOS_URL` / `SIRAHOS_SECRET` added to `.env.example` (empty secret = off).

## feat(marketing-consent): account attestation + opt-in through the Hub API
- Settings > Marketing consent: an Owner/Admin confirms the business collects
  opt-in; Marketing templates can then go to contacts with no recorded opt-in.
  Opted-out contacts are never sent Marketing (new code `contact_opted_out`).
- Hub API: `POST /api/v1/contacts/consent` and an `optIn` field on
  `POST /api/v1/messages`; opt-out stays sticky.
- Broadcast warning counts only who will really be skipped; runner skips
  opted-out recipients. Migration 111.

## fix(template-approval-guard): only approved templates can be sent
- Every template send (Hub API / n8n / Zapier, chat inbox, flows, WooCommerce)
  is refused with `template_not_approved` unless Meta approved it; broadcasts
  can't be created with one. Re-checks Meta once first in case the local
  status is stale. Edited approved templates stay sendable during re-review.
- Create stores Meta's own status from the create response (was always pending).
- A pending new-language variant no longer shadows the approved template.
- Migration 110 (`approved_at` + trigger, backfilled).

## fix(template-category-change): flag templates Meta moved to another category
- A template submitted as Utility but approved as Marketing (or recategorised
  later) now shows "Meta changed the category from Utility to Marketing" on its
  card, "(was Utility)" in the footer, and a "Changed by Meta" filter.
- Recorded at creation (Meta's create response), on every sync, and from the
  template_category_update webhook (advance notice shown as "will change").
- Hub API create returns a `warnings` entry; template rows carry
  `previous_category`, `category_changed_at`, `upcoming_category`.
- Migration 109.

## feat(custom-forms): build forms question by question
- Forms > New form starts blank: add questions, pick each one's type (short
  or long answer, email, phone, number, date, dropdown, single or multiple
  choice), reorder, delete; preview beside the editor.
- Lead, booking, feedback and onboarding are templates that fill in the
  questions; everything stays editable. Older forms keep working.
- Migration 108.

## feat(flow-send-form): Send form step in Bot Flows + Business onboarding form
- Bot Flows have a "Send form" step: it sends a WhatsApp Form, waits until
  it is submitted, then continues (optional "not submitted in time" branch).
  Same 24 h / "Send anytime" template rules as the chat button (shared code).
- New form type "Business onboarding" for collecting new-client details.
- Migration 107.

## feat(ctwa-ad-metrics): ad spend, clicks and cost per lead on Ad Leads
- Ad Leads can connect a Meta ad account (Facebook Login for Business,
  ads_read).
- Per-ad spend and clicks come from Ads Insights, matched to Wasi's leads by
  ad id; cost per lead = spend / leads.
- Works for the owner's own ad account now. Clients need Meta App Review
  for ads_read and the Marketing API Full access tier; owner steps are in
  the feature doc.
- Migration 106.

## feat(whatsapp-flows-phase3): contact fields, send anytime, CSV, bookings
- Forms can save answers to contact fields.
- Forms get a "Send anytime" template (an Open form button, reviewed by
  Meta), used automatically when the customer is outside the 24 h window.
- Responses download as CSV.
- Live booking forms list upcoming bookings with Cancel.
- Green tick: numbers on the WhatsApp Business app now get step-by-step
  Meta Verified guidance (paid, bought in the app) instead of a dead end.
- Fixed: booking dates were shown a day early in India.
- Migration 105 (renumbered from 104 at merge: master took 104 for Google login).

## fix(hub-api-template-media, messaging-limit, template-preview): 2026-11-24
- Hub API `POST /api/v1/templates` accepts image/video/document headers
  (multipart `file` + `data`, or `headerMediaUrl`); stores Meta's id,
  caches the send-time media, rejects duplicate name+language.
- Daily sending limit card on Campaigns and Settings > WhatsApp;
  `GET /api/v1/account` returns `messaging_limit`; "used today" no longer
  counts replies inside an open 24h window or failed sends.
- Create Template preview shows the whole image instead of a cropped strip.

## feat(google-login): Continue with Google for signup and login
New customers can create their account with Google on signup step 1 (business
name still required) and continue the usual plan and WhatsApp steps; existing
customers can log in with Google (linked by email the first time). ID token
verified against Google's keys; no client secret. Hidden until GOOGLE_CLIENT_ID
is set. Migration 104 (clients.google_sub). Fixed: login screen Signup link
went nowhere.

## feat(android-no-checkout): no subscription checkout inside the Android app
Google Play requires Play Billing (15% on subscriptions) for anything sold in
the app and does not allow linking out to pay in India. The Android app now
tags its user agent `WasiAndroidApp` (capacitor.config.json, native build
1.0.1 / versionCode 2) and the CRM hides Settings > Subscription, the plan
picker and the suspended screen's Pay button when it sees the tag; a suspended
owner sees "This account's subscription is not active." with no link. The
website is unchanged. Also fixes a stray control character in the detection
regex. Test: `server/test/androidNoInAppCheckout.test.js` + browser check.

## feat(whatsapp-flows-live): booking forms that show only free slots
New form type "Booking with live slots".
- The client sets days, hours, slot length, people per slot and days ahead.
- In WhatsApp the customer picks a date and sees only the free times,
  served by Wasi's new Flows endpoint (encrypted and signed per Meta).
- The booking is saved under a lock, so a slot can't be overbooked.
- The first live form creates the number's key pair: public half uploaded
  to Meta, private half stored encrypted. Migration 101.

## feat(catalog-product-messages): send products from the Meta catalog in chat
- Ecommerce page: set the Meta catalog ID (typed, or found via Meta when
  allowed).
- Chat > Send products: one product, up to 30, or the whole catalog.
- Customers' carts show in the chat as readable items and a total.
- Failed product sends can't be retried as plain text.
- Migration 100.

## feat(ai-agent): AI assistant - Settings screen and inbox markers
Settings > AI Assistant: consent statement, bring-your-own Anthropic key
(encrypted, last 4 shown), business profile, staff hours, handover and
fallback wording, monthly cap, model, knowledge (Q&A, pasted or .txt text,
2,500-token meter, suggestions from your own past chats), try-it box, and
activity (answered, handed over, AI cost, practice replies, why it stayed
silent). Inbox: "Needs a person" queue and pill, header note, assistant
badge on AI messages, pause/resume AI per chat. Backend in the previous
commit. Live only for AI_LIVE_ALLOWLIST (demo account + 9092766740).

## fix(automation-rules): remove the temporary test lock
Reverts 63572a3 after the live test passed on production (catch-all replied
once to 9092766740, then stayed silent within 24h). Once deployed, "*" rules
work for every client - including NUSI's "New contact auto-reply", which has
never fired before.

## feat(ctwa-conversions): report ad leads and sales back to Meta
Ad Leads > an ad: each chat gets "Mark as lead" and "Mark sale" (with an
amount). Wasi sends the event to Meta's Conversions API for Business
Messaging with the chat's ad click id, once per chat and event (Meta doesn't
deduplicate). Chats without a click id show "Can't report to Meta".
Migration 099.

## feat(meta-analytics): real WhatsApp cost and template performance
Analytics has two new tabs:
- **WhatsApp cost:** what Meta charged, per category and per day, from
  `pricing_analytics`.
- **Template performance:** sent, delivered, read, clicks and cost per
  template, from `template_analytics`. It needs a one-way switch (Meta: it
  can't be undone), which sits behind an explicit confirmation and is
  recorded in `wabas.template_insights_enabled_at` (migration 098).

Fixed while testing: money totals are summed in integer micro-units, since
7.85 + 3.925 rounded down to 11.77 in floating point.

## feat(whatsapp-quick-wins): read ticks, typing, block, QR codes, starters, green tick
- Opening a chat marks the customer's newest message read (blue ticks).
- Typing a reply shows "typing..." to the customer (at most every 20 s).
- Chat menu: Block / Unblock contact (Admin/Manager). Meta's 24-hour rule
  is explained in plain words.
- Settings > WhatsApp > Message Link: create, edit, copy, download and
  delete QR codes.
- Settings > WhatsApp > Settings: ice breakers (4), /commands (30), the
  welcome-message switch, and the green-tick application (blocked, with an
  explanation, for numbers also on the WhatsApp Business app).
- `request_welcome` is stored as "Opened the chat".
- Migration 097 (`contacts.whatsapp_blocked_at`, `whatsapp_qr_codes`).

## feat(woocommerce): order messages from WooCommerce stores
Ecommerce page (no longer Soon). Clients connect a WooCommerce store, either
by one-click approval in the store or with REST keys. Wasi creates signed
order webhooks on the store and sends the client's chosen approved Utility
template for "order placed" and each status change, with template
variables mapped to order fields.
- Each order and status sends at most once.
- Customers who sent STOP are skipped.
- Every event is listed with its result and reason.
- Store URLs must be public https (SSRF guard, no redirects followed).
- Keys and secrets are stored encrypted and never returned.
- Migration 096. A WooCommerce card was added to Integrations.

Also fixed: `res.status(204).end()` in a tenant route skips
tenantContext's commit, so the work is rolled back. The Forms delete route
had this; it now uses `.send()`, and its test checks the row is gone.

## feat(whatsapp-flows): Forms - native WhatsApp lead, booking and survey forms
"Forms" in the nav (no longer Soon). Clients create a form from three
types, change the wording and choices with a live preview, publish it,
send it from a chat (More actions > Send form) and see the answers in the
chat and under Responses. Migration 095 (`whatsapp_flows`,
`whatsapp_flow_responses`, RLS + wasi_app grants). Webhook `nfm_reply`
support; forwards carry `interactive.type = "nfm_reply"`. A failed form
send can't be retried as plain text. Tested against a faked Meta; live
check pending (see the feature doc).

## fix(automation-rules): audit fixes - "*" catch-all, whole-word match, flow delete
Deleting a flow that any rule started always failed (constraint error);
those rules are now deleted with it, named in the confirm. Trigger "*" was a
literal asterisk, so catch-all rules never fired: it now replies to any
message no keyword rule matched, at most once per chat per 24h, never inside
an active flow (migration 094 `chats.auto_reply_at`). Keywords match whole
words ("hi" no longer fires on "this"). Rules pointing at a draft/archived
flow show a warning; duplicate keywords warn in the drawer; rules can be
deleted; blank triggers and bad ids are 400 instead of saved/500.

## feat(integrations-page): live status of existing integrations
Integrations (no longer Soon): Webhooks, Zapier, API & AI assistants and
Razorpay payment links as cards with their real state (configured, last
delivery incl. failures, active Zaps/keys, links created), each linking to
where it is set up. Shopify card is "Coming soon" with no action. New
read-only `GET /api/integrations/status` (Admin/Manager), selects no
secret, hash or URL. Fixed while testing: `.alert`'s display overrode the
`hidden` attribute, so the connect-WhatsApp notice showed for everyone.

## feat(wallet-removal): remove wallet top-ups from the client app
Message costs can't be metered per client, so a prepaid balance had nothing
to pay for. Removed Settings > Wallet (nav item, page, quick recharge, the
Recharge modal and their handlers and CSS) and the server's
`POST /api/wallet/recharge` (plus its schema and `walletRepo.createPending`).
`GET /api/wallet` and the Razorpay webhook's wallet branch stay, so any
already-pending top-up still settles. This also removes one of the two
in-app Razorpay payment flows the Play Store payments policy could object to;
Subscription checkout remains. Test: `server/test/walletTopUpRemoved.test.js`.

## feat(ctwa-ads-page): Click-to-WhatsApp Ads page
"Ad Leads" in the nav (no longer Soon). Summary tiles (leads, ads, ad
messages), a per-ad table (leads = distinct chats, messages, first/latest
lead, "View ad" only for http(s) links), 7/30/90/all-time range, drill into
an ad's chats and open any chat. Server: `/api/analytics/ctwa` gains
totals + leadCount/firstAt/lastAt/sourceUrl/sourceType (additive) and a
400 for an invalid `since` (was a 500); new `/api/analytics/ctwa/chats`.
Both stay Admin/Manager only. No clicks/spend/CPL: no Marketing API access.

## feat(automation-rules): view, edit and enable/disable rules
The Rules table was read-only: no way to open a rule, read its full reply,
edit it or turn it off. Rows now open the Create Rule drawer in edit mode,
with a WhatsApp bubble preview of the reply and an Open flow link for flow
rules. Each row and the drawer have an Enabled/Disabled switch. PATCH
`/api/automation-rules/:id` now also takes action, flow_id (switching kind
clears the other, so the XOR constraint holds; a foreign flow_id is 400)
and status (Enabled|Disabled). Fixed: the status badge compared to 'active',
so every real 'Enabled' rule showed grey. Delete not built (no route).

## feat(coming-soon-pages): planned pages listed in the nav as "Coming soon"
Instagram, WhatsApp Flows ("Forms"), Click-to-WhatsApp Ads ("Ad Leads"),
Ecommerce and Integrations are back in the sidebar with a "Soon" badge and
an honest Coming soon page each. Removed every fake figure the hidden
placeholders carried (1,420 ad clicks, ₹14.20 CPL, sample products, fake
flow submissions and cart rules) and the "Catalog synced" toast that did
nothing. Management pages are hidden from Agents. First step of the
placeholder-pages plan (PLAN.md 2026-11-23).

## feat(settings-redesign): admin summary tiles, invite drawer, client strip
Step 6 (last). Clients: five summary tiles (all / active / pending setup /
suspended / unpaid) that filter the table; "Unpaid" filters on
payment_status, which the status dropdown can't. Onboarding: one tile per
"stuck at" stage that filters the queue. Team: initials avatars and a
warning that admin roles aren't enforced (no route checks them). Invite
Admin is a drawer with role cards that say so. Client Detail: summary strip
(status, plan, WhatsApp, templates, last login) above the tabs.

## feat(settings-redesign): remaining pop-ups as drawers
Step 5. Add Contact, New Support Ticket, Create Payment Link and Create
Automation Rule open as right-hand drawers with helper text and a "good to
know" note; Create Rule keeps its trigger/action form unchanged. Create
Payment Link's Gateway dropdown (offering "WhatsApp Pay") was removed: its
value was never sent and every link is created through Razorpay; the amount
is whole rupees to match the rounding the handler already did.
**Bug fixed:** the inner-tab handler toggled every `.inner-tab-panel` on the
page, so picking a tab in Developer blanked WhatsApp's active panel and vice
versa; now scoped to the clicked tab's own section.

## feat(settings-redesign): Team, WhatsApp, Webhook
Step 4. Team: member/active/pending tiles, member rows with initials, a
roles side note; Invite is a drawer with role cards whose descriptions match
the real route gating (Admin and Manager have identical access today - no
route is Admin-only - so the copy says so). WhatsApp, not connected: one
"how connecting works" guide + "before you start" checklist instead of three
tabs that all said "connect first". Message Link: pre-filled message
builder, Copy and Test. Webhook: read-only summary (URL, event chips, Edit)
once configured; Cancel restores the saved values; after a save that
reveals a new one-time secret the form stays open so it can be copied.

## feat(settings-redesign): Wallet, Subscription, Billing
Step 3. Wallet: summary tiles (added this month, pending top-ups, last
recharge) and the recent top-up list from the ledger GET /api/wallet always
returned but never showed; Quick recharge with preset amounts submits
through the existing recharge form (same API + Razorpay). No "spent" figure:
nothing records wallet spending. Subscription: current-plan summary + every
plan side by side; Choose opens the existing checkout modal pre-selected
(coupons unchanged). Billing: total paid / invoices / last payment tiles;
dates formatted like the tiles. Zero server diffs.

## feat(settings-redesign): shared components + Tags, Canned Responses, Attributes
Step 1+2 of [settings-forms-admin-redesign](features/settings-forms-admin-redesign.md).
Shared (design-system.css): drawer mode for any existing .modal-overlay
(`.as-drawer`, same ids/focus trap/Escape), stat tiles, list rows, inline
add row, colour swatches, option (radio) cards, chip buttons, plan cards,
WhatsApp bubble preview, side notes. Drawers ask before discarding typed
input. Tags: added inline with a colour picker, rows show contact counts
(existing /api/analytics/tags). Canned Responses: bubble-style rows, drawer
with live WhatsApp preview + character count. Attributes: rows with type
icons, drawer with type cards. **Bug fixed:** Add Attribute sent
"Text"/"Number"/"Date" but the server only accepts lowercase, so every save
from Settings returned 400; the never-saved Key/Description fields were
removed. `withSubmitLoading` now restores button icons. Zero server diffs.

## design(v1-flow-editor): use the shared design tokens, not a private copy
The visual flow editor runs in an iframe, so it never inherited the CRM's
tokens; it hard-coded its own `--wf-*` palette plus ~13 loose colours in CSS
and JSX. It now links `/breakpoints.css` at runtime (`vite-ignore`, not
bundled) and every `--wf-*` colour is `var(--shared-token, fallback)`; branch
colours moved into `--wf-edge-*` variables. Kept editor-specific on purpose:
the canvas tint `#F6F9F6` (`--bg-app` is now white per V1 decision 2, and
white node cards need contrast), text-on-accent white, and two branch colours
with no shared token. No visual change today; a token change now reaches the
editor without editing it. Local `dist/` rebuilt.

## feat(play-store): signed release build, real privacy policy, deletion page
Closed the repo-side blockers for the Play Store submission. Upload key generated
outside the repo (Play App Signing makes it resettable, so the old "unrecoverable"
warning was wrong and is corrected); first signed .aab built and jarsigner-verified
locally. marketing/privacy.html replaced (was placeholder) with a policy matching the
real processors (Meta, Supabase, Render, Resend, Razorpay), the Android app's single
permission, DPDP rights and retention. New marketing/delete-account.html for Play's
account-deletion URL requirement. Listing graphics in mobile/store-listing/. Still
manual: screenshots, Play Console steps, legal review.

## fix(templates): verify button/shop-link URLs before submission
Reported directly: discovering a dead/malformed button URL only after the
full Meta submission round trip (create, wait, 502) was too slow to
iterate on. New `GET /api/templates/verify-url` - format check (reused
SSRF guard, same risk class as the existing `resolveMediaIdFromUrl`) +
a real HEAD request (falls back to GET if HEAD is rejected), 6s timeout.
Wired to blur on the LTO shop-link field and every carousel card's button
URL: shows "✓ Link reachable" or a warning inline, in seconds. Deliberately
non-blocking (never disables Submit) - a real site can legitimately reject
a bot's check (anti-scraping, auth walls) while still working fine for a
human tapping the button in WhatsApp.

Files: `server/src/routes/templates.js`, `app.js`, `index.html`.
Tests: `server/test/verifyTemplateUrl.test.js` (6/6 pass); 37/37 on the
carousel/LTO/templateEdit/templateMediaAssets regression.

## carousel-templates
Added Meta's multi-card swipeable Carousel template (the exact format from
the user's original competitor screenshot) - zero `CAROUSEL` support
existed anywhere in this app before. Marketing-only, 2-10 cards, mutually
exclusive with header/footer/limited-time-offer. Create: multipart upload
of one image/video per card (same Resumable-Upload-handle + Media-API-id
dance as a single media header, just looped), `cards` stored per template,
one default media asset cached per `card_index` (required a new partial
unique index - the old one only allowed one default row per *template*,
not per *card*). Send: resolves one media id per card into a `carousel`
component with per-card `card_index`.

Real correction found only by reading Meta's actual docs before building
(not live trial-and-error this time): carousel's component type strings
are lowercase (`body`/`carousel`/`header`/`buttons`) at BOTH create and
send time, unlike this app's existing uppercase convention for every
other template type - a genuinely separate payload builder
(`buildCarouselPayload`), not a branch of the existing one.

Edit is intentionally impossible for a carousel row (Meta doesn't support
it at all) - the Edit button shows but stays disabled with a tooltip,
per the user's explicit choice over hiding it outright.

Files: `server/src/db/migrations/093_carousel_templates.js` (new),
`validate.js`, `metaClient.js`, `messagingService.js`,
`mediaHeaderService.js`, `templateMediaCacheRepo.js`,
`messageTemplatesRepo.js`, `routes/templates.js`, `app.js`, `index.html`,
`index.css`.
Tests: `server/test/carouselTemplates.test.js` (7/7 pass); 111/111 on the
full template/broadcast/consent impact-map regression (see TESTING.md).

## fix(cross-tab-tenant-isolation)
Reported bug: a client account's chat list sometimes showed another
client's conversations (specifically: a "Wasi Demo Client" login showing a
"TNPSC mentors" chat). Root cause: `localStorage['client_token']` is
shared across every tab on the origin. A tab left open on account A never
reloads when a SECOND tab (same shared storage) logs out and into account
B - A's own 4s poll loop then authenticates as B and renders B's chats
under A's still-stale UI chrome. Not a backend/DB isolation bug (every
query is correctly `client_id`-scoped) - purely a frontend shared-storage
race. Fixed by snapshotting the logged-in tenant id (decoded from the
JWT payload, not the raw token string) per tab and reacting to the
`storage` event, which only fires in tabs that did NOT make the write: if
the new token's tenant differs from this tab's own, force it back to the
login screen instead of silently rendering the other tenant's data. A
same-account re-login/token-refresh in another tab does NOT trigger this
(decoded tenant id matches), so normal multi-tab use of one account is
unaffected.

Files: `app.js` (`tokenTenantId`, `enterApp`, new `storage` listener).
Tests: `server/test/crossTabTenantIsolation.test.js` (2/2 pass).

## limited-time-offer-templates
Added Meta's Limited-Time-Offer template component (coupon/countdown
strip) - a competitor-confirmed gap (AiSensy/Interakt both support it,
this app had zero `LIMITED_TIME_OFFER` references anywhere). Marketing-
category only, mutually exclusive with a header (Meta's own constraint).
Create: `limitedTimeOffer: {text, hasExpiration}` on template creation,
validated and submitted as a `LIMITED_TIME_OFFER` component. Send: a
fresh `expiration_time_ms` is required on every send/broadcast when
`hasExpiration` is true (the same approved template is reused across many
sale windows, so it can't be baked in once) - chat send, Hub API send, and
broadcast creation all gained an expiry field/param for this.

UI: the create-template form gets a dedicated, Marketing-only LTO section
(checkbox + offer text + expiration toggle) that disables the header
field while active, plus a live preview strip; chat send and campaign
creation both show a conditional "offer expires in" dropdown only when
the selected template needs it.

Also stood up a local Postgres 17 test database (`docker run ...
postgres:17-alpine` on port 5433, per `.env.example`'s already-documented
recipe) and ran this project's full `createApp()`-based test suite
against it for the first time - previously blocked entirely by a missing
`TEST_DATABASE_URL` (see TESTING.md).

Files: `server/src/db/migrations/091_message_templates_limited_time_offer.js`,
`092_broadcasts_limited_time_offer_expiration.js` (new), `validate.js`,
`metaClient.js`, `messagingService.js`, `messageTemplatesRepo.js`,
`broadcastsRepo.js`, `routes/broadcasts.js`, `routes/apiV1Messages.js`,
`broadcastRunner.js`, `app.js`, `index.html`, `index.css`.
Tests: `server/test/limitedTimeOfferTemplates.test.js` (5/5 pass);
74/74 impact-map regression tests pass; 753/767 on a full-suite run (13
pre-existing, unrelated failures - see TESTING.md).

## client-suspension-paywall
Admin's "Service Off" / the payment-reminder auto-suspend runner set
`clients.status = 'suspended'`, but nothing actually enforced it - a
suspended client could log in and use the full app. Added a real
server-side gate (`requireActiveSubscription` middleware, mounted on every
client-authenticated router except billing) plus a client-side hard block
screen ("Your subscription has ended") with a reused checkout flow for the
owner to pay. `pending_setup` is deliberately untouched - separate known
bug, would otherwise falsely paywall 5 working clients.

Files: `server/src/middleware/requireActiveSubscription.js` (new),
`requireClientAuth.js`, `requireClientOrTeamAuth.js`, `app.js` (server),
`routes/authTeam.js`, `app.js` (client), `index.html`.
Tests: `server/test/clientSuspensionPaywall.test.js` (7/7 pass).

## 2026-12-08 - feat(display-name-change): show the real WhatsApp name, change it from Wasi
Settings > WhatsApp showed "WhatsApp Business" for numbers with no saved
name (a placeholder; Sirah Digital's +91 73395 61631). The name is now read
live from Meta and saved. Owner/Admin can send a new display name to Meta
for review (Cloud API numbers only; WhatsApp Business app numbers get app
steps). The `phone_number_name_update` webhook is handled: an approval of a
name requested from Wasi re-registers the number automatically (fresh
random two-step PIN, as at connect), anything else gets a Finish button
with the 14-day deadline. Migration 122.

Files: `server/src/services/displayNameService.js` (new),
`routes/whatsappTools.js` (`/display-name`, `/display-name/finish`),
`routes/metaWebhook.js`, `utils/metaClient.js`,
`db/migrations/122_wabas_display_name_change.js`, `app.js`, `index.css`.
Tests: `server/test/displayNameChange.test.js` (10/10),
`server/test/displayNameChangeUI.test.js` (3/3).

## 2026-12-08 - feat(openai-provider): OpenAI keys work for every AI feature
An OpenAI API key can now be saved in Settings > AI Assistant instead of an
Anthropic one. The key decides the provider: AI assistant replies run on
gpt-6-luna (or 6.1 Terra / 6.2 Sol), Describe a flow, Change with AI and
the setup assistant on gpt-6.2-sol. The model actually used is recorded in
`ai_replies` and `ai_builder_calls`. Consent statement, privacy policy and
disclosures name OpenAI. No migration.

Files: `server/src/services/aiAgent/openai.js` (new),
`services/aiAgent/model.js`, `services/aiAgent/agentService.js`,
`services/aiFlowBuilder.js`, `services/setupAgent.js`, `routes/aiAgent.js`,
`index.html`, `app.js`, `marketing/privacy.html`.
Tests: `server/test/openaiProvider.test.js` (9/9).
