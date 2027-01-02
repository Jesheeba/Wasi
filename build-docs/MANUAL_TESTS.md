# Manual tests waiting on the owner

These need the real WhatsApp/Meta, a real store, or the live server, so
automated tests (which fake them) can't close them. Status changes to
PASSED only when the owner confirms. Test sends: **demo account only, to
9092766740 only.**

## 115. Phone replies in the inbox
Status: PASSED (owner, 2026-12-31). Open question on step 3: does the away message show as "Sent from phone"? Send only to the test numbers.
1. From the WhatsApp Business app on the client's phone, write to the test number. It appears in the Wasi chat as "Sent from phone".
2. Open a chat older than 24 hours: no "Send from WhatsApp" button.
3. Set an away message in that app, then write from the test number: does it appear as "Sent from phone"? If yes, tell Claude (it would quiet the AI).
4. React to a message from Wasi, from the phone, and from the test number. Hovering over the badge says "You" or "Customer", and a phone reaction is on the message, not a new "[reaction]" line.

## 118. Adding a channel charges only that channel (migration 178, then deploy)
Status: price window PASSED (owner, 2026-12-31). Steps 3 and 4 PENDING.
1. Zeedra Digital (Instagram on, no payment in Wasi): press Add beside WhatsApp. One plan, Growth, "Pay ₹2,999", and "Instagram stays on and is not charged here". Close without paying.
2. Sirah Digital main account: open Instagram, Add Instagram. "Pay ₹944", "WhatsApp stays on and is not charged here". Close.
3. Press Pay once and look at the Razorpay window: Wasi logo, green, name and email filled in. Close without paying.
4. First real client who adds a channel: both channels work at once, and Settings > Billing shows the amount from the window.

## 112. WhatsApp switch per account (migration 175 first, then deploy)
Status: PENDING.
1. Admin > Clients > Zeedra Digital > Billing & Service: switch WhatsApp off. One click, no question. The tile says "Off".
2. Log in as that client (or reload): Chat, Campaigns, Templates and the others sit under "WhatsApp" with an Add button, and open. Press New Campaign: "Add WhatsApp" opens with one plan, Growth + Instagram. Close without paying. Instagram works.
3. Clients list: the account shows "WhatsApp off".
4. Demo account (number connected): switching off asks first. Then a message from the inbox or API is refused, and a message from 9092766740 is still stored.
5. Switch it on again: sending works, and the message from step 4 is in the inbox.

## Step 0 - put the code on the live server (needed for everything below)

1. Merge `design/v1-stage1-tokens` into `master` (it also contains the UI
   redesign, so review it first) and push.
2. On the server: `git pull`, then `./deploy.sh`. The script runs the
   pending database migrations (094, 095, 096, plus any added later) before
   restarting, and stops without restarting if one fails.
3. Open https://wasi.sirahagents.com/app, log in as the demo account, and
   check the left menu shows Forms, Ad Leads, Ecommerce and Integrations
   without a "Soon" badge, and Instagram with one.

Status: PASSED (2026-11-24) - deployed by the owner; live app.js has the form builder, prod pgmigrations has 105-109 applied. The menu check (step 3) is still the owner's to eyeball.

## 105. Google calendar and mail (migration 171, `GOOGLE_CLIENT_SECRET`, then deploy)
1. Google Cloud, project Wasi: enable Google Calendar API and Gmail API; in the "Wasi Web" client add the redirect `https://wasi.sirahagents.com/api/admin-calendar/callback`.
2. Admin > Leads > Follow-ups and forms > Connect Google. Choose support@sirahdigital.in and tick every box. It says Connected, and "Wasi is connected to this mailbox" is in the inbox.
3. Add a lead with your own email and 9092766740. Book a demo for tomorrow: the event with a Meet link is in the support calendar, the invite and our confirmation arrive.
4. Move it by an hour: one event, new time. Cancel it: the event is gone and Google emails you.
5. Block tomorrow 11 am in the calendar: the demo form does not offer it (needs the code message approved).
6. Raise a test ticket: the alert comes from support@sirahdigital.in and is in its Sent folder.
7. "Send to Meta for approval" again: the 4 call messages go too.

## 104. Demo form and follow-ups (live; email needs test 105 first)
Use your own number and email only.
1. Admin > Leads > Follow-ups and forms. Read the texts, press "Send to Meta for approval", wait until the code message shows Approved.
2. On a phone open /marketing/book-demo.html. Fill it in, enter the WhatsApp code, pick a time. The page says the team will confirm. The card is in "New" with "Asked for ...", and the team gets an alert.
3. Move the card to Contacted and send both. Both arrive; the card's history shows them.
4. Reply on WhatsApp: the card shows "Replied" and "Waiting for you" goes up. Reply STOP: the card says they opted out.
5. Open the unsubscribe link in an email: it asks first, then confirms.
6. Switch on "Didn't pick a demo time". Fill in the form with another number of yours and stop after the code. About an hour later (9 am to 8 pm) the first message arrives.
7. Open the webinar form with a title, time and link, register once, then close it: the page says registration is closed.
8. Leads > Report shows the numbers. Delete the test cards.

## 103. Leads page in Admin (migration 169 first, then deploy)
1. Admin > Leads. Accounts that signed up over an hour ago and never paid are in "Signed up". No Zeedra account is there.
2. Add lead with your own name and number. Add the same number again: it is refused and offers the existing card.
3. Drag the card to Contacted, then use its stage list to choose Lost: it asks for a reason.
4. Open the card, add a note, set a follow-up date of yesterday, save: the "Follow-up due" number goes up.
5. Export CSV and open it. Then delete the test card.
6. Log in as a billing admin: Leads is not usable.

## 102. Google Sheets (migration 168, `GOOGLE_CLIENT_SECRET` on the server, then deploy)
1. Integrations > Google Sheets > Set up > Connect Google. Allow the Drive box. The sheet opens from "Open sheet" with three tabs.
2. From a number that has never written to this account, send a message. Within a minute one row appears with the right India time. A second message adds no row.
3. Rename the tab and sort it; send from another new number: the row still arrives.
4. Move the sheet to the bin, then delete it forever. After the next new enquiry the card says "Stopped" and Home shows a notice. Connect again: a new sheet with the missed row.
5. Disconnect, then sign in to Wasi with "Continue with Google": it still works (Google may ask for permission again).

## 116. Instagram Comments page (live since 2026-12-31)
Status: PENDING. Use our own Instagram account and a second phone.
1. From the second phone, comment on a post. Instagram > Comments > To answer: it is there. Press Reply, write, Send: it appears on Instagram once, and the next comment opens.
2. From the second phone, mention our account in the caption of a post, and in a comment on another post. Both are under Mentions. Answer both: each answer appears under the right post.
3. Posts: switch comments off for an old post. Instagram shows comments off. Switch it on again.
4. Answer a comment in the Instagram app: it leaves "To answer" within a minute.
5. On a phone: answer three comments in a row.
6. In the Instagram app turn off "Allow access to messages" and send a private message from Wasi: the warning with the steps shows. Turn it on, send again: the warning goes away.

## 114. Instagram "What happened" (migration 176 first, then deploy)
Status: PENDING. Use our own Instagram account and a second phone, with one live automation for the word "price".
1. Comment "price". Instagram > Conversations: under the comment it says which automation answered.
2. Comment "hello": it says no automation listens for these words.
3. Comment "price" again: it says this person already got it.
4. Instagram > Automations > What happened: all three are there. "Not answered" shows only the second. Press a row: the chat opens.
5. Open the automation: "People reached" is 1. The list says "Reached 1 person in 30 days".

## 111. Instagram live comments (migration 174 first, then deploy)
Status: PENDING. Before: in the Meta App Dashboard > Webhooks > Instagram, tick `live_comments`. Use our own Instagram account and a second phone.
1. Instagram > Automations > New automation > "Comments on my live video". Press "Turn it on" if it is shown. Word "price", write the message, Go live.
2. Start a live on Instagram. From the second phone comment "price": the message arrives in its DMs within seconds. The automation page says "Live now: 1 sent".
3. Comment "price" again: nothing more arrives. Comment "hello": nothing.
4. Answer the message from the second phone: the automation goes on.
5. End the live. Comment on the replay, if Instagram allows it: note what Wasi shows as the reason.
6. The page now says "Your last live": 1 person, and who was missed.

## 109. Instagram link, QR code and ad (migration 173 first, then deploy)
Use a second Instagram account on a phone, in the Instagram app.
1. Instagram > Automations > New automation > "My link or QR code". Name it `test-link`, write a message, Go live.
2. If the page says "New people do not get this yet", press "Add one". If it says "People who already chatted with you do not get this yet", press "Turn it on".
3. Copy the link and open it on the phone from an account that already chatted with you. The message arrives without typing anything.
4. Open it from an account that never chatted with you. Tap the starter question. The same message arrives.
5. Download the QR code, print it or show it on a screen, and scan it. It opens the same chat.
6. Open the link again the same day: nothing new arrives. Conversations shows the visit.
7. If you run an ad that opens an Instagram chat: make an automation "My Instagram ad" > "Any ad", tap your ad and write "hi". The ad's message arrives.

Status: waiting for the owner

## 108. Instagram automations, new screens (after deploy, no migration)
1. Instagram > Automations > New automation: choose a post, type a word, write the first message, choose "A file" and add a PDF. The phone on the right shows what they will see.
2. Test: write the word as a comment, then answer YES. The file shows. Nothing is sent.
3. Go live. From another Instagram account comment the word, then answer the message: the PDF arrives.
4. On a post that already has comments: Go live, tick "Also send it to ... people who already commented", choose only your own second account. The page shows how many were sent.
5. Open one of your old rules there and go back without changing anything: it still answers as before.

Status: waiting for the owner

## 101. Small fixes (after deploy, no migration)
1. Phone, logged out: open /app. The login card has the same space left and right.
2. Dark mode: open a chat with a video. The play button is a soft grey circle, not white.
3. Admin > Health > Monitor: press Tab until the table is outlined, then use the arrow keys to scroll.

## 99. Number quality alerts (after deploy, no migration)
1. About 4 hours after the deploy, open admin > Clients > a connected client: the quality rating should match WhatsApp Manager for that number.
2. Any client whose number is Medium or Low in WhatsApp Manager sees the notice at the top of the CRM.

## 98. Campaign follow-up (after deploy, no migration)
1. Demo account, Campaigns > View on an old campaign: "Follow up with people who" lists groups with numbers.
2. Choose one, Create follow-up campaign: New Campaign opens with the list chosen. In Review, check the names. Close without launching, or launch only if the list is 9092766740 alone.

## 97. Excel upload (after deploy, no migration)
1. Demo account, Contacts > Import contacts: choose an Excel file (.xlsx) with Name and Phone columns. The window lists the columns with examples. Import, and check the names and numbers.
2. Campaigns > New Campaign > contact list: upload the same file. Close without launching.

## 96. Instagram engine under the new automations (migration 166 first, then deploy)
1. An Instagram rule and an older Instagram flow you already use: comment the word from another account. The answer is the same as before.
2. Instagram > Settings: your hourly and daily limits are the ones you had (30 and 200 if you never changed them).
3. The new screens are not there yet; they get their own test.

Status: waiting for the owner

## 95. Paragraphs (after deploy, no migration)
1. Flow > Send Media: paste a text with blank lines in Caption. The box shows them. Send the keyword from 9092766740: the caption arrives with the same spacing.
2. Chat: type a line, Shift + Enter twice, another line, Enter. The phone and Wasi both show the blank line.

## 94. Upload a file in a flow (after deploy, no migration)
1. Automation > Flows > a flow > Visual Editor > Send Media > Upload file: pick a PDF. Its name shows and the red message goes away.
2. Connect it after a Send Text step, set a keyword, activate.
3. From 9092766740 send the keyword: the text and then the PDF arrive, with the right name, and the PDF opens.

## 93. Instagram safety (migration 164 first, then deploy)
Use a second Instagram account and a rule on a test keyword.
1. DM the keyword: the answer comes. DM STOP: one confirmation. DM the keyword again: nothing. DM START, then the keyword: the answer comes.
2. DM "talk to a person": no automatic answer, and the chat shows "needs a person" in Wasi.
3. Start a flow with two button questions; answer the first, then scroll up and tap the first question's button again: the flow does not move.
4. Automation > Flows, open an Instagram flow and type a long button name: every letter stays, and "All changes saved" shows.

## 92. Inbox cards (after deploy, no migration)
1. Open the chat used for #91: the photo shows by itself, click it for full size, Save works.
2. Play the voice note and send another message from the phone while it plays: it keeps playing.
3. Location, contact and PDF are cards; Copy on the contact copies the number.
4. Settings > WhatsApp shows +91 73395 61631.

## 91. Shared location and contact in the inbox (migration 163 first, then deploy)
Status: PASSED (2026-12-25, owner).
1. From your phone, send a location to the demo number: the chat shows the place and "Open in Google Maps", and the link opens the right spot.
2. Send a contact card: the chat shows the name and number.

## 90. Send to past comments (migration 161 first, then deploy)
1. From another Instagram account, comment a test word (e.g. TEST161) on one of your posts, with no rule for that word.
2. Six minutes later, Instagram > Rules > New rule: Comment, keyword TEST161, one post, "DM". Save.
3. On that rule press "Send to past comments": your comment is listed, nobody else.
4. Send, confirm. Within about a minute the DM arrives and the rule shows "1 of 1 sent".
5. Press the button again: the person is under "Left out", already got the rule.
6. Repeat with a "Start a flow" rule and a second comment word: the first message arrives, answer it, the flow goes on.

## 89. Reminder and ready-made flows (migration 160 first, then deploy)
1. In a rule with a PDF tick "Send one reminder if they go quiet", 1 hour. Comment, tap the button, then write nothing: the reminder arrives after about an hour. Repeat and reply "thanks": no reminder.
2. Instagram > Rules > Fees enquiry: fill in two courses, choose a post, save. Comment the word, reply, choose a course, send a number: the fees, the thanks and a Needs a person alert follow.

## 88. Number, buttons and invitation around the file (migrations 159 and 160 first, then deploy)
1. In a rule with a PDF tick "Ask for their WhatsApp number" and "invite them to follow you", add a card with a button, save.
2. Comment from an account that does not follow: tap "Send me the PDF", send a number when asked; the PDF, the card and the follow invitation arrive.
3. The number is in Contacts with opt-in "unknown".

## 87. Attach file no longer blanks the page (after deploy, no migration)
1. Refresh Wasi once. Instagram > Rules > New rule, scroll down, "Attach file", choose a PDF: the page stays where it was.
2. While it uploads the button reads "Uploading file..."; then the file name shows and "Save rule" works.
3. Edit the saved rule: the PDF is still attached.

## 86. PDF from an Instagram comment rule (after deploy)
1. Instagram > Rules > New rule: comments on a post, a keyword, reply "By DM only", a DM text, attach a PDF, save.
2. Comment the keyword from another Instagram account: a DM arrives (check Message requests). Note whether the "Send me the PDF" button shows (Meta does not document it).
3. Tap the button: a card with "Open PDF" arrives; it opens the Wasi page inside Instagram, without Facebook's warning page. Download saves it under its own name.
4. Add a second and third reply to the rule; comments from three people get replies 1, 2 and 3.

## 84. Account switch and refresh (after deploy)
1. Log in as Auratel, open Instagram, log out, log in as Fortune Innovatives in the same tab: a loading screen, then Fortune's own pages. Instagram shows "Connect Instagram", not @auratel.official.
2. On any page press Ctrl+Shift+R: loading screen, then the same page. The login page never shows.
3. Two tabs open on one account, switch account in one: the other goes to the login page and says why.

## 85. Ticket alerts by email and WhatsApp (migration 157 first, then deploy)
1. Set `RESEND_API_KEY` and `EMAIL_FROM` on the server, and wait until Meta approves `wasi_support_ticket` on the support account.
2. Log in as a client, open the help button, and send a ticket.
3. support@sirahdigital.in gets the email. Replying goes to the client.
4. 97899 61631 gets the WhatsApp message from 73395 61631.
5. Admin > Tickets shows "Email sent" and "WhatsApp sent" on that ticket.

## 83. Instagram switch in admin (migrations 154 and 156 first, then deploy)
1. Apply migration 154 on production, then deploy.
2. Admin > Clients > open the demo account > Service & Payment: the Instagram switch is off (off is the default). A connected account such as Auratel still shows On.
3. Log in as that client and open Instagram: the menu shows "Add" and the page says Instagram is not in your plan, with the price, "Add Instagram" and "Message the Wasi team". No Connect button. The admin Clients list shows "Instagram" only for accounts that have it.
4. In admin, switch Instagram on: one click, no question asked.
5. Reload the client's Instagram page: Connect works, or the account connected before is still there with its rules.

## 82. Login codes that never arrived (migration 153 first, then deploy)
1. Apply migration 153 on production, then deploy.
2. Admin > demo account > forwarding: tick `message.undelivered` for LexDraft (it is off for every existing account).
3. Turn off internet on the phone with 9092766740 and send it a login code from LexDraft. After 11-12 minutes Home shows "Login code to 919092766740 from LEXDRAFT ... was not delivered" and the chat shows "Not delivered".
4. LexDraft's webhook got one `message.undelivered` for that code.
5. Turn the phone back on and send a new code: it arrives and shows delivered.

## 81. Instagram plans (migrations 151 and 152 first, then deploy)
1. Open the pricing page: three plans; Instagram shows ₹800 + ₹144 GST = ₹944, Growth + Instagram ₹3,943.
2. Sign up with a new email, choose Instagram: Razorpay asks for exactly ₹944. After paying, step 3 is "Connect Instagram".
3. Connect a Creator or Business Instagram account that is in a Meta business portfolio, with no Facebook Page.
4. The app shows Home, Instagram, Contacts, Automation, Support and Settings only. Add a rule, comment its keyword from another account: the reply arrives.
5. Settings > Billing: the invoice says it includes ₹144 GST.
6. Demo account (Growth): every screen is as before.

## 80. Customers who hide their phone number (migration 151 first, then deploy)
Status: replies PASSED (2026-12-25, owner); steps 3-5 (a phone that hides its number) still open, WhatsApp decides who has it.
1. Apply migration 151 on production, then deploy (the code writes `contacts.wa_user_id`).
2. From 9092766740 send a text to the demo number: it lands in the usual chat with the number shown.
3. Needs a WhatsApp account with a username and a hidden number that has not chatted with the demo number for 30 days: send a text. A chat appears with their name and "Phone number hidden".
4. Reply from the inbox: it arrives on that phone.
5. Send again from that phone: it stays in the same chat. The number may now appear, because WhatsApp shares it after a recent conversation.

## 79. Customer files and unsupported messages in the inbox (after deploy, no migration)
Status: steps 1-2 PASSED (2026-12-25, owner); step 4 open.
1. From 9092766740 send the demo number a photo with a caption, a voice note and a PDF. In Chat: View shows the photo, Play plays the voice note, Download saves the PDF under its own name.
2. Send a text, then edit it on the phone. The chat says "The customer edited a message", not `[unsupported]`.
3. Open the old +44 chat: it explains the message instead of `[unsupported]`.
4. When a client with the WhatsApp Business app next gets one, tell Claude so the saved kind and code can be checked against Meta's docs.

## 78. Marketing consent from Zeedra (migration 150 first, then deploy)
1. Apply migration 150 on production, then deploy.
2. With a Zeedra test tenant's key, `GET /api/v1/account`: `marketing_consent.confirmed` is false and `statement.text` is the full wording.
3. In Zeedra, confirm as the owner: the same call now says true with a time.
4. With the demo account's own API key, the PUT answers 403 `partner_key_required`.
5. Withdraw in Zeedra: `confirmed` is false again.

## 76. Zeedra tenants sent back to Zeedra (after deploy, no migration)
1. Log in to https://wasi.sirahagents.com/app as a Zeedra tenant (e.g. the Sirah Digital Zeedra test account).
2. Expect only "Your account is managed in Zeedra", a "Go to Zeedra" button that opens https://zeedra.sirahdigital.in, and Log out; no CRM, no billing or Facebook buttons.

## 75. Renewal check (migration 149 first, then deploy)
1. Apply migration 149 on production, then deploy.
2. Admin > Clients: TNPSC mentors NEW is still active and sending (left out on purpose).
3. Sirah Digital (Zeedra test, paid until 2027-01-20): `GET /api/v1/account` shows `paid_until` 2027-01-20.
4. From 17 Jan 2027 log in to a CRM account that paid online: a banner "Your plan ends on ..." with Pay now.
5. (When one lapses) 3 days after the end the account shows as suspended in admin and the Hub API answers 402 `subscription_suspended`; paying lifts it at once.

## 74. Zeedra 7-day free trial (migration 148 first, then deploy)
1. From Zeedra, Connect with a new test tenant (new email, a WhatsApp number never trialled).
   On the plan step click "Start 7-day free trial".
   - Expect: "Your free trial runs until <date 7 days ahead>. Next, connect WhatsApp."; no Razorpay.
2. Connect the number, click Allow. Expect Zeedra connected and sends working.
3. Admin > Clients: the tenant shows "trial until <date>".
4. Another new tenant with the SAME number: start the trial, connect the number.
   - Expect: the trial ends at once; Zeedra shows "payment required".
5. First tenant: "Pay now" from Zeedra (SIRAH1YEAR works). Expect status paid, renewal date = trial end + 30 days.
6. (Optional) A trial left unpaid is blocked within an hour after its 7 days.

## 71. Coupon SIRAH1YEAR on the Zeedra plan (migration 147 first, then deploy)
1. From Zeedra, Connect with a new test tenant; on the plan step enter `Sirah1year` > Apply.
   - Expect: "SIRAH1YEAR applied: ₹1/month instead of ₹2500."; Razorpay asks for ₹1.
2. Pay ₹1. Expect the account active for 30 days and the invoice ₹1.
3. Same account, renewal: enter the code again. Expect "already been used on your account".
4. A Growth signup with the code. Expect "This coupon is only for the Zeedra plan."
5. After 31 Dec 2026 (IST) the code says "This coupon has expired."
6. From Zeedra, create a pay link for a tenant that has not used the code; on the page enter `Sirah1year` > Apply.
   - Expect: "Coupon SIRAH1YEAR applied: ₹1 instead of ₹2,500." and the button "Pay ₹1".

## 1. Forms (WhatsApp Flows)

1. Forms > New form > Lead form. Name it "Wasi Demo Lead". Change one
   choice. Check the preview updates. Click Create draft.
   - Expect a row with status Draft and no "WhatsApp reported" line under it.
2. From the phone 9092766740, send any message to the demo number. This
   opens the 24-hour window.
3. Chat > open that chat > More actions (...) > Send form > pick the draft >
   Send.
   - Expect the phone to receive a message with an "Open form" button and a
     small "draft" banner.
4. On the phone, fill in the form and submit.
   - Expect a "Form submitted: Wasi Demo Lead" message with the answers in
     the chat, and Forms > the Responses count to be 1 (click it to see the
     answers).
5. Forms > Publish. Expect Published, or a clear Meta error if the demo
   business is not verified.

Report back: did the form open on the phone, and did the answers come back?

Status: PENDING

## 2. Ecommerce (WooCommerce)

Needs a WooCommerce test store on https (a free trial or test site is fine).

1. In the demo account, create and get Meta approval for a Utility template,
   e.g. `order_update`: "Hi {{first_name}}, your order {{order_no}} is now
   {{order_status}}."
2. Ecommerce > enter the store address > Connect store > approve in
   WordPress.
   - Expect to come back to Wasi with the store shown as Connected.
   - In WordPress, WooCommerce > Settings > Advanced > Webhooks should
     list two "Wasi ..." webhooks.
3. Ecommerce > "Status: completed" > Set up > choose `order_update` > map
   the variables > Save.
4. In the store, place a test order with billing phone 9092766740, then
   mark it Completed.
   - Expect the WhatsApp message on the phone, and the event to show as
     Sent under Recent order events.
5. Disconnect. Expect the two webhooks gone from WordPress.

Status: PENDING

## 3. Ad Leads (Click-to-WhatsApp)

Needs one real chat started from a Click-to-WhatsApp ad on the demo number
(even a ₹100 test ad).

1. Tap the ad from a phone and send a message.
2. Ad Leads: expect the ad listed with 1 lead; click it and open the chat.

Status: PENDING

## 4. Integrations

1. Open Integrations. Check each card matches reality: webhook configured or
   not, Zapier, API keys, payment links, WooCommerce.
2. Click each button and check it lands on the right settings page.

Status: PENDING

## 5. Read ticks and typing
Deploy first (migration 097).
1. From 9092766740, send "hi" to +91 73395 61631.
2. In Wasi (demo account), open that chat.
   - Expect: on the phone, your "hi" turns to blue ticks.
3. Start typing a reply in Wasi (don't send yet).
   - Expect: the phone shows "typing..." under the business name for up to
     25 seconds.

Status: PENDING

## 6. Block a contact
1. Within 24 hours of a message from 9092766740: open that chat, then More
   actions (...) > Block contact > Block.
   - Expect: "Contact blocked". Messages from the phone no longer arrive.
2. More actions > Unblock contact > Unblock.
   - Expect: messages arrive again.

Status: PENDING

## 7. QR codes
1. Settings > WhatsApp > Message Link > QR codes: type "Hi, I saw your
   poster" > Create QR code.
   - Expect: a QR image and a wa.me/message/... link.
2. Scan the QR with your phone's camera.
   - Expect: WhatsApp opens a chat with the demo number, with the message
     already typed.
3. Edit the message, then scan again: the new text appears. Delete it: the
   code stops working.

Status: PENDING

## 8. Conversation starters (ice breakers, commands, welcome)
1. Settings > WhatsApp > Settings > Conversation starters: add two ice
   breakers and a command "/hours - Our opening hours". Tick "Tell Wasi when
   someone opens a new chat". Click Save starters.
2. On a phone that has never chatted with the demo number (or after
   deleting the chat), open a chat with +91 73395 61631.
   - Expect: the ice breakers appear as buttons.
   - Expect: Wasi shows "Opened the chat" for that contact (it may not
     appear: Meta says this webhook can be unreliable).
3. Type "/" in the chat. Expect "/hours" to be suggested.

Status: PENDING

## 9. Green tick application
1. Settings > WhatsApp > Settings > Green tick.
   - Expect: a status (e.g. "not started").
2. Only if you really want to apply for the demo business: fill in the
   website, 5-10 links, then Apply.
   - Expect: "Application sent to Meta" and the status changes to pending.
     Meta replies by email in a few days.

Status: PENDING

## 10. WhatsApp cost and template performance
Deploy first (migration 098).
1. Analytics > WhatsApp cost.
   - Expect: totals for the last 30 days that match WhatsApp Manager >
     Insights for the demo account, give or take a day of delay.
2. Analytics > Template performance: tick "I understand this cannot be
   turned off" > Turn on.
   - This is permanent for the demo account's WhatsApp account.
   - Expect: a table of templates. Sent, delivered and read appear for
     templates used in the last 30 days.
3. Tell me whether the Cost column shows numbers. Its field name is
   unconfirmed, so if it is always 0.00 while Meta shows costs, I need to
   fix the mapping.

Status: PENDING

## 11. Report ad leads and sales to Meta
Deploy first (migration 099). Needs a chat that started from a real
Click-to-WhatsApp ad on the demo number (same as test 3).
1. Ad Leads > open the ad > on the chat, click "Mark as lead" > Report lead.
   - Expect: "Lead reported to Meta", or a red message from Meta.
   - **Send me Meta's message if it fails**: it tells us whether Meta needs
     extra access (the Marketing API tier) before this works.
2. Click "Mark sale" > enter 100 > Report sale.
   - Expect: "Sale reported to Meta".
3. In Meta Events Manager for the demo business, a WhatsApp dataset should
   show the Lead and Purchase events within about an hour.

Status: PENDING

## 12. Product messages
Deploy first (migration 100). Needs a catalog in Meta Commerce Manager
connected to the demo WhatsApp account (WhatsApp Manager > Catalog), with at
least 2 products and their SKUs (content IDs).
1. Ecommerce > Product messages > Find my catalog.
   - If it fails, copy the catalog ID from Commerce Manager, paste it and
     Save.
2. From 9092766740, send "hi" to the demo number.
3. Open the chat > More actions > Send products > One product > enter a
   SKU > Send.
   - Expect: the phone shows the product card with photo and price.
4. Repeat with "A list of products" and 2 SKUs, then "My whole catalog".
5. On the phone, add a product to the cart and send the cart.
   - Expect: the chat in Wasi shows "Cart sent" with the item and total.

Status: PENDING

## 13. Booking forms with live free slots
Deploy first (migration 101). Do test 1 (basic Forms) first: this builds
on it.
1. Forms > New form > "Booking with live slots". Name it "Wasi Demo
   Booking". Pick days, 10:00-12:00, 30 minutes, 1 person per slot. Click
   Create draft.
   - Expect: a Draft row with no "WhatsApp reported" line. If there is one,
     send me the text: it is Meta checking the form.
2. From 9092766740, send "hi" to the demo number. In Wasi, open the chat >
   More actions > Send form > pick it > Send.
3. On the phone, open the form and pick tomorrow.
   - Expect: only 10:00, 10:30, 11:00 and 11:30 appear.
4. Pick 10:00, enter a name, and book.
   - Expect: a confirmation in WhatsApp, and "Form submitted" with name,
     date and time in the Wasi chat.
5. Send the form again, pick the same day.
   - Expect: 10:00 is gone.

If step 3 shows an error inside WhatsApp, tell me what it says: it usually
means Meta could not reach or decrypt the endpoint.

Status: PENDING

## 14. Forms: contact fields, send anytime, CSV, bookings
Deploy first (migration 105).
1. Settings > Attributes: add a text field "Course". Forms > your Lead form
   > Contact fields > "Interested in" -> Course > Save.
2. Send the form to 9092766740 and submit it.
   - Expect: the contact's Course field shows your choice (Contacts > open
     the contact).
3. Forms > the form > Send anytime > Marketing > Send for approval.
   - Expect: "Template: pending" under the form; "approved" after Meta
     reviews it (minutes to a day).
4. After approval, open a chat whose last customer message is older than 24
   hours > Send form.
   - Expect: the phone receives the template with an Open form button.
5. Forms > click the Responses number > Download CSV. Expect a spreadsheet
   with one row per answer.
6. For a live booking form: Responses shows "Upcoming bookings". Cancel one.
   Expect that time to become bookable again.

Status: PENDING

## 15. Ad spend and cost per lead (your own ad account first)
Needs the owner setup in build-docs/features/ctwa-ad-metrics.md (steps 1-3)
and a deploy (migration 106).
1. Ad Leads > Connect ad account > sign in with your Facebook account (an
   admin of the Wasi Meta app) > choose your ad account.
   - Expect: back on Ad Leads with "Meta ad account connected".
2. Expect "Ad spend" and "Cost per lead" tiles, and Spend / Clicks / Cost
   per lead for ads that brought chats.
3. Compare the spend for one ad with Meta Ads Manager for the same dates.
4. A client account will see Meta's refusal until App Review approves
   ads_read: expected for now.

Status: PENDING

## 16. Onboarding form + "Send form" step in a Bot Flow
Deploy first (migration 107). Demo account, phone 9092766740 only.
1. Forms > New form > "Business onboarding". Name it "Wasi Onboarding". Check
   the preview shows business name, your name, email, industry, plan,
   current WhatsApp tool and website. Click Create draft.
   - Expect: a Draft row with no "WhatsApp reported" line. If there is one,
     send me the text.
2. Automation > Flows > New Flow "Onboarding". Add Node > Send Form > pick
   "Wasi Onboarding (draft)" > Add Node. Add a second node: Send Text
   "Thanks! Our team will call you within a day." On the Send Form node,
   Add Branch > "The form is submitted" > the Send Text node. Set the Send
   Form node as entry. Activate.
3. Automation > Rules > New Rule: keyword "join", start the "Onboarding"
   flow. Save.
4. From 9092766740, send "join" to +91 73395 61631.
   - Expect: the phone gets the "Please fill in this short form." message
     with an "Open form" button (and a small draft banner).
5. Before opening the form, send "hello".
   - Expect: nothing else arrives; the flow is still waiting for the form.
6. Open the form, fill it in, submit.
   - Expect: the chat shows "Form submitted: Wasi Onboarding" with the
     answers, then the phone gets "Thanks! Our team will call you within a
     day."
   - Forms > Responses for Wasi Onboarding shows 1.

Status: PENDING

## 17. Hub API image template + sending limit (after deploy)

1. Demo account > Settings > Developer: create a key. Run:
   `curl -X POST https://wasi.sirahagents.com/api/v1/templates -H "Authorization: Bearer <key>" -F 'data={"name":"api_image_test","category":"Utility","language":"en_US","header":{"type":"IMAGE"},"body":"This is a test of image templates from the API."}' -F "file=@poster.jpg;type=image/jpeg"`
   - Expect 201 with a `meta_template_id`; the template shows in Templates
     as pending with the image.
2. `curl https://wasi.sirahagents.com/api/v1/account -H "Authorization: Bearer <key>"`
   - Expect `messaging_limit` with the demo number's tier.
3. Campaigns and Settings > WhatsApp: the "Daily sending limit" card shows.
4. Templates > Create Template > Image header > pick a tall poster: the
   preview shows the whole picture.
5. Delete `api_image_test` afterwards.

Status: PENDING

## 18. Custom form builder
Deploy first (migration 108). Demo account, phone 9092766740 only.
1. Forms > New form. Expect "Blank form" selected, one question, and the
   preview on the right.
2. Name it "Wasi Custom". Change question 1 to "Student name". Add question
   > type "Multiple choice" > "Courses" > choices NEET, JEE, TNPSC. Add a
   "Phone number" question and a "Long answer" question (untick Required).
   Move "Courses" to the top with the up arrow. Delete one question.
   - Expect: the preview follows every change.
3. Create draft. Expect a Draft row and no "WhatsApp reported" line. If there
   is one, send me the text.
4. From 9092766740 send "hi", then in the chat: More actions > Send form >
   "Wasi Custom" > Send. Fill it in on the phone (tick two courses) and
   submit.
   - Expect: "Form submitted: Wasi Custom" in the chat, with the two courses
     as words (e.g. "NEET, JEE"), not codes. If you see codes like opt_1,
     tell me: Meta's format for multiple choice isn't documented.
5. Forms > New form > "Lead form": the lead questions appear and can be
   changed, moved or deleted like any other.

Status: PENDING

## 19. Template category changed by Meta (after deploy)
Deploy first (migration 109).
1. App Dashboard > WhatsApp > Configuration > Webhook fields: subscribe
   `template_category_update`.
2. Demo account > Templates > Sync. Any template Meta moved shows an amber
   "Meta changed the category from Utility to Marketing" note and
   "(was Utility)" in its footer. Category filter > "Changed by Meta" lists them.
3. The client whose templates were moved: Sync once on their account (or
   ask them to) so the notes appear.
4. If Meta later recategorises one, the card first says "Meta will change
   the category to Marketing on <date>", then the changed note.
5. 2026-12-31: step 1 done. Admin > Dashboard: "Template Category Changes (7 days)" opens the list. A client changed in the last 7 days has a line under Home > Needs you now.

Status: PENDING

## 20. Unapproved template is refused (after deploy)
Deploy first (migration 110).
1. In n8n (or any Hub API client), send a template that is still pending
   on the Templates page. Expect HTTP 409, code `template_not_approved`,
   message "... is still waiting for Meta's review". No message appears in
   the chat.
2. Send an approved template the same way - it still sends.
3. Campaigns > New campaign with the pending template - refused at create.

Status: PENDING

## 21. Marketing consent: account confirmation + n8n opt-in (after deploy)
Deploy first (migration 111). Demo account, test number 9092766740 only.
1. Settings > Compliance > Marketing consent: tiles show opted in / not
   recorded / opted out counts. Tick the box as the owner: "Confirmed by the
   account owner on <date>".
2. Send an approved Marketing template to 9092766740 (status not recorded):
   it sends. Untick the box and send again: refused with "has not opted in".
3. In n8n, send a Marketing template with
   `"optIn": {"method": "website_form"}` to 9092766740: it sends, and
   Contacts shows the number opted in.
4. Reply STOP from 9092766740, then send a Marketing template from n8n
   (with or without optIn): HTTP 409, code `contact_opted_out`, nothing in
   the chat. Reply START afterwards to undo it.
5. Log in as an Agent or Manager team member: the box is greyed out.
6. In n8n, send with `to` set to a field that doesn't exist: HTTP 400,
   code `invalid_phone`, message quotes "undefined". No new contact appears.
7. Send a template that has no variables with `params: {"hi": "x"}`: HTTP 400
   `params_mismatch`, "has no parameters - remove params".
8. Admin > Clients > that client > Activity: "Refused Hub API Requests" lists
   the refusals from steps 6 and 7.

Status: PENDING

## 23. Contacts: bulk tagging (after deploy)

1. Demo account > Contacts: tick 3 contacts (or the header box, then
   "Select all N contacts").
2. Click **Tags**, type a new tag name, click **Add tag**: toast says it was
   added to 3 contacts; the Tags column shows the tag on all 3.
3. With the same selection, pick an existing tag and **Add tag**: both tags
   show. Filter "All tags" by the new tag: only those 3 remain.
4. **Tags** > pick the new tag > **Remove tag**: it disappears from all 3.

Status: PENDING

## 24. Marketing Messages API on the demo client (after deploy)

1. Admin > Clients > Wasi Demo Client > WhatsApp tab > Marketing Messages API:
   click **Check status with Meta**. Note the status (ELIGIBLE / ONBOARDED /
   an error). If it errors, send me the text.
2. Turn the switch **On**.
3. From the demo account, send an approved **Marketing** template to
   9092766740 only.
4. It arrives on the phone. After it is delivered, the card's table shows a
   "Marketing Messages API" row (billed as marketing_lite) or "MM API, Meta fell
   back to Cloud API" (demo business not onboarded yet).
5. Send a **Utility** template: it arrives and is not counted in the table.

Status: PENDING

## 25. Marketing message activity sharing switch (after deploy)

1. Demo account (as owner) > Settings > WhatsApp: the card "Share marketing
   message activity with Meta" shows **Off**.
2. Turn it **On**: toast, and "Last changed by the account owner on ...".
3. Admin > Wasi Demo Client > WhatsApp: "Share activity with Meta (set by
   client)" shows **On**.
4. With the Marketing Messages API switch on (test #24), a Marketing send still
   arrives on 9092766740.
5. Turn it back **Off** if you want the default.

Status: PENDING
## 26. Automation rules on/off through the Hub API (after deploy)

Demo account only (do not switch the NUSI rules on Sirah Digital until NUSI
has agreed what "NUSI - New contact auto-reply" should do - it answers every
message to that number).
0. On the VPS set `AUTOMATION_API_CLIENT_IDS` to Sirah Digital's id plus the
   demo client's id for this test, restart, and afterwards set it back to
   Sirah Digital only (`6ce697ed-ec63-48cf-9618-59f2a38f0593`). A key from any
   other account must get 403 `feature_not_enabled`.
1. Demo account > Settings > Developer: create a key (or use an existing one).
2. `GET https://wasi.sirahagents.com/api/v1/automation/rules` with
   `Authorization: Bearer <key>`: the demo account's rules are listed with
   `status` and `will_run`.
3. `PATCH .../api/v1/automation/rules/<id>` with `{"status":"Disabled"}`:
   Automation page (reload) shows the rule Disabled.
4. Same call with `{"status":"Enabled"}`: page shows Enabled again.
5. Admin > Wasi Demo Client > Activity > Audit Trail shows
   `automation_rule_disabled` and `automation_rule_enabled`.

Status: PENDING

## 27. Admin Templates Review is view-only (after deploy)

1. Admin > Templates Review: no Approve or Reject button on any row.
2. Click View on any template: the popup shows the body and only a Close
   button.
3. Sirah Digital's `auratel_reminder_24h` shows Pending until Meta decides.

Status: PENDING


## 28. Visual refresh + dark mode (after deploy)

1. Open the CRM: pages look as before but cleaner (same green, same layout);
   buttons and inputs line up at one height, table headers are not capitals.
2. Sun icon in the top corner next to the Wasi logo: click once -> whole app
   goes dark, icon becomes a moon. Click again -> monitor icon = System
   (follows your phone/PC setting). Click again -> sun = Light.
3. Set Dark, reload the page: it opens dark straight away (no white flash).
4. In Dark, check: Chat (open a conversation), Contacts, Campaigns,
   Templates > Create Template, Contacts > Add Contact, Settings. Nothing
   should show a bright white box or unreadable text. Note any that do.
5. Automation > open a bot flow > Visual Editor: it is dark too.
6. Admin (/admin/): same icon next to "Wasi Admin"; Statistics charts readable in Dark.
15. Phase 8 (after deploy): on the app, admin and website press Tab once:
   "Skip to main content" appears top left; Enter jumps into the page (the
   app stays on the same page). Use only the keyboard to open Contacts and
   Templates from the menu (Tab, then Enter or Space). Captions and hints
   are a little darker than before; nothing should look wrong. Optional:
   turn on a screen reader (Windows Narrator: Ctrl+Win+Enter) and move
   through Chat: each conversation reads its number and unread count.
14. Phase 7 (after deploy): open the website (logged out). Same emerald look
   and serif headlines as the app. Click the sun/moon icon in the header:
   the site turns dark; open the app, it is dark too. Go through signup in
   Dark: no white boxes, and "Continue with Google" (if shown) is the dark
   button. Check on a phone: nothing cut off. Reset-password and
   verify-email links from an email also open in the chosen theme.
13. Phase 6 (after deploy): click through every page in Light and Dark and
   on a phone. Nothing bright white in Dark, nothing cut off or scrolling
   sideways on the phone. Analytics title sits beside (not under) the menu
   button. Payments with no links shows an icon and "Create Payment Link".
   Admin > Team shows what each role can do (no "labels only" warning).
12. Phase 5 (after deploy; migration 117 runs in deploy.sh): the round
   life-buoy button beside the sun/moon icon opens "Help and support". Type
   "campaign" - Campaigns help is listed; open it. "Message the Wasi team"
   from the Campaigns page: send a test ticket; it shows under My tickets.
   Admin > Tickets shows it with "From the Campaigns page". "WhatsApp us on
   <number>" shows the demo account's connected number and opens WhatsApp.
   (Support hours appear only after SUPPORT_HOURS is set on the server.)
11. Phase 4 (after deploy): a NEW signup lands on Home and sees "Get set up,
   0 of 6 done" with Connect as the green button; each button opens the right
   page; "Hide for now" hides it, the ? on Home brings it back. Press the ?
   beside any page title - a short guide opens. "Show me around" runs a
   5-step tour; Escape ends it and it is not offered again. An Agent login
   sees no checklist.
10. Phase 3 (after deploy): log in - you land on Home. "Needs you now" lists
   waiting chats with an Open button. The numbers and sentences match each
   other; switch 7 / 30 / 90 days. Analytics > Message shows the same plus why
   messages failed. A campaign's View shows "x in 10 people saw it" and a bar.
   An Agent login sees only "Needs you now". The sidebar is Wasi forest green
   and chats are Wasi green, not WhatsApp beige.
9. Phase 2 (after deploy; migration 116 runs in deploy.sh): Admin >
   Statistics loads and its day labels match India dates (a message sent at
   1 am IST appears on that day, not the day before). Charts on the CRM pages
   come in phase 3, so nothing new shows there yet.
8. Premium look: the sidebar is deep emerald, page titles are a serif, buttons
   lift slightly on hover and sink when pressed; Tab to a button shows a ring
   with a small gap. /design/ lets you compare Signature, Classic, Graphite.
7. Android app (it loads the live site): the switch works there too.

Status: PENDING

## 29. Messaging limit from Meta's current field (after deploy)

1. Admin > Fortune Innovatives > WhatsApp: click "Refresh Messaging Tier".
   It should show a real tier (e.g. Tier_2k or Tier_10k), not "Unknown".
2. Same for Know Mind and A1 Sivakasi Crackers.
3. VPS log (`pm2 logs`): a line
   `whatsapp_business_manager_messaging_limit = TIER_...` for each. If it says
   "failed, trying legacy field" instead, send me that line.
4. Fortune's CRM > Campaigns: the daily limit card shows a number, not
   "limit unknown".

Status: PENDING

## 30. Public API docs (after deploy)

1. Open https://wasi.sirahagents.com/developers in a private window (no login).
   The API reference opens; the landing page footer has an "API docs" link.
2. Click a few entries in "On this page"; each jumps to its section.
3. On a phone: no sideways scrolling, code blocks scroll on their own, Copy works.
4. Share the link with one client developer and ask if anything is unclear.

Status: PENDING

## 31. Image message + MCP download (after deploy)

1. Ask before sending. With the demo account's API key, send to 9092766740 only
   (after it has messaged the demo number in the last 24h):
   `{"to":"919092766740","type":"image","mediaUrl":"<public https png>","caption":"Test"}`.
   The image arrives with the caption; the response has `id` and `meta_message_id`.
2. Send it again: arrives again (logs show no second upload).
3. https://wasi.sirahagents.com/downloads/wasi-mcp-server-0.1.0.tgz downloads;
   https://wasi.sirahagents.com/api opens the API docs.
4. In Claude Desktop, use the config from Settings > Developer (now
   `npx -y @sirahdigital/wasi-mcp-server`, from npm): the Wasi tools appear.

Status: 1-3 PASSED 2026-12-04 (two image sends to 9092766740 delivered and read,
one Meta upload for both; tarball and /api checked live). 4 PENDING (owner).

## 32. AI flow builder (after deploy + key)

Setup on the VPS: `AI_BUILDER_CLIENT_IDS=<demo client id>` and either
`ANTHROPIC_API_KEY` or the demo account's own key in Settings > AI Assistant.

1. Demo account > Automation > Flows: "Describe a flow" shows; it does not show
   for any other account.
2. Click "Welcome menu", then Draft the flow. Within a minute the editor opens
   on a new draft with the "Drafted by AI" note. Status is draft.
3. Check every step in List and Visual Editor; activate only if it is right.
   Nothing is sent to anyone by the builder itself.
4. Describe a flow that names a template that does not exist: the template part
   is listed under "Not built" or you get a clear error; no broken step saved.
5. Write the request in Tamil: the messages come out in Tamil.
6. Eval (AC8): try 20 real-style descriptions (English + Tamil); at least 17
   should give a usable draft. Note the failures.

Status: PENDING (owner) - needs the Anthropic key.

## 33. Setup assistant on Home (after deploy + key)

Same setup as #32 (`AI_BUILDER_CLIENT_IDS` + a key). Migrations 119 and 120.

1. Demo account > Home: "Set up with the assistant" shows; it does not show
   for other accounts or for an Agent login.
2. Set me up: write two lines about the business. Within a minute a reply and
   cards appear (tags, quick replies, maybe templates). Nothing has changed
   in Settings yet.
3. Apply a tag, Edit + Apply a quick reply, Skip one: check Settings > Tags
   and Quick replies.
4. Ask for a fee reminder template: its card opens Templates with the form
   filled in. Do not submit unless you want it on Meta.
5. Ask for a welcome flow: its card opens "Describe a flow" filled in.
6. Ask it to improve the WhatsApp profile: the card shows the current text
   and the suggestion. As owner, Apply, then check the profile on a phone.
   Logged in as a team Admin, the card says only the owner can apply.
7. Ask it to set up the AI assistant: apply the profile and an answer card,
   check Settings > AI Assistant. The assistant stays switched off.
8. Ask it something unrelated (a poem): it declines.
9. Close and reopen the drawer: the chat and cards are still there.

Status: PENDING (owner) - needs the Anthropic key.

## 34. Recently engaged audience (after deploy)
1. Campaigns > New campaign > Audience > By Segment.
2. Click "Replied in last 30 days": it is selected in the segment list and
   the line under the buttons shows a contact count.
3. Click it again: no second "Replied in last 30 days" in the list.
4. "+ Build a new segment" > field "Last reply", 7 days: the count matches
   the 7-day button.
5. Optional: on the demo account, build "Last reply 7 days" AND a tag that
   only 9092766740 has, launch, and check the campaign detail lists only
   that contact.

Status: PENDING (owner)

## 35. Change a flow with AI (after deploy + key)

Same setup as #32. No migration.

1. Demo account > Automation > Flows, open an existing flow: "Change with AI"
   shows in the top bar (not for other accounts).
2. Ask for one change, e.g. "Add a Location button that sends our address".
   Within a minute a new flow "<name> (AI edit)" opens, switched off, with a
   note listing what changed and which rules start the original.
3. Open the original flow: it is exactly as before and still active.
4. Ask for something flows cannot do ("take a payment"): it says nothing was
   changed, and the Flows list has no new copy.
5. Check no message was sent to anyone.

Status: PENDING (owner) - needs the Anthropic key.


## 36. Answer a WhatsApp call in the browser (after migration 121 + deploy)

Setup: done 2026-12-08 (`calls` subscribed through the Graph API at
v25.0, migrations 121 and 123 applied, deployed). Needs a number on
the Cloud API only (not also in the WhatsApp Business app) with a messaging
limit of 2,000 or more. Use Chrome on a computer with a microphone.

1. Settings > WhatsApp > Voice calls: switch on. It says On, or shows
   Meta's reason in plain words (e.g. not eligible). A Coexistence number
   is expected to be refused: note the exact text.
2. From 9092766740, call the business number on WhatsApp. Within 3 s the
   call bar shows on whatever page Wasi is open, with the caller and a ring.
3. Answer, allow the microphone: both sides hear each other. Mute works.
   Hang up: the call ends on the phone too.
4. Call again and press Decline: the phone shows the call declined.
5. Call again and let it ring out: the chat shows "Missed voice call".
6. Open the chat: answered and missed calls show in the timeline with the
   duration and who answered.
7. With two people logged in, both see the ring; the second to press Answer
   gets "Someone else is answering this call".

Status: PENDING (owner)

## 37. Campaign message variables (after deploy)
1. Campaigns > New campaign, pick a template with {{customer_name}} and
   another variable (e.g. {{appointment_time}}).
2. Content step: {{customer_name}} is preset to Contact Name, the other to
   Static Value with an empty box.
3. Set both to Contact Phone: a warning appears under each.
4. Go to Review: "Example message" shows the phone number in both places,
   and the two warnings are listed.
5. Launch: a "Check the message variables" box opens. Cancel: no campaign
   is created.
6. Fix the mapping (Contact Name + a static time): Review shows a correct
   message, no warnings, Launch goes straight through. Use only the demo
   account and 9092766740 if you actually send.

## 38. WhatsApp display name (after migration 122 + deploy)
Live check: the real Meta calls (name request, PIN reset, re-register) are
only faked in tests. Submitting a real name counts toward Meta's 10 changes
per 30 days; only on a number the owner chooses.
1. Settings > WhatsApp (Sirah Digital, +91 73395 61631): the profile card
   shows the real name, not "WhatsApp Business".
2. Settings tab > Display name: current name with its status.
3. Owner: type a new name, Send for review, confirm. A "Meta is reviewing"
   note appears. WhatsApp Manager shows the same pending name.
4. When Meta decides (1-3 days): approved -> within a minute the name shows
   without the Finish box, and audit_log has `display_name_finished`;
   rejected -> the reason shows. If the Finish box shows an error, note it.
5. A WhatsApp Business app number (e.g. +91 97899 61631): no edit box, only
   the app steps.


## 39. OpenAI key (after deploy)
Live check: OpenAI is only faked in tests. Needs a real OpenAI API key from
platform.openai.com (Settings > AI Assistant on the demo account). Replies
go only to 9092766740 (AI_LIVE_ALLOWLIST).
1. Settings > AI Assistant: paste the OpenAI key, Save. It is accepted, the
   card says "Your OpenAI key ending in ...", the model list shows GPT-6
   Luna / 6.1 Terra / 6.2 Sol.
2. A wrong key (change one character): refused with an OpenAI message.
3. Try it: ask a question from the knowledge; an answer comes back.
4. Automation > Flows > Describe a flow: a draft is made. Open it, Change
   with AI: a "(AI edit)" copy is made.
5. Home > Set up with the assistant: one message gets a reply.
6. Check `ai_builder_calls.model` = gpt-6.2-sol and (once live replies are
   on) `ai_replies.model` = gpt-6-luna.


## 40. Call a customer from the chat (after migration 123 + deploy)
Setup: #36 done (calling switched on, `calls` subscribed). Migration 122
must be applied first (it is older). Calls placed by the business are
charged by Meta; use only the demo account and 9092766740, and only with
the owner's go-ahead at the time.
1. Open the 9092766740 chat (customer wrote within 24 h). The header shows
   "Ask to call". Press it, confirm: the phone gets the call permission
   request.
2. On the phone, allow calls. The chat shows "Allowed calls from you ...",
   and the button turns into "Call" (tooltip: allowed until ...).
3. Press Call, allow the mic: the bar says "Calling on WhatsApp", the phone
   rings. Answer: both hear each other, the bar shows the timer. Hang up.
4. Timeline: "Outgoing call, m:ss by <you>", the duration matching Meta's
   within a few seconds.
5. Call again and decline on the phone: "declined the call" message, the
   timeline says declined. Call again and press hang up while it rings:
   "Outgoing call cancelled", the phone stops ringing.
6. Settings > WhatsApp > Voice calls: turn on "call back" and Agents; log in
   as an Agent: Call is available. Turn Agents off: the Agent sees why not.

Status: PENDING (owner)

## 41. Campaign recipient list (after deploy)
1. Campaigns > New campaign, audience: a tag or segment with a few contacts
   (on the demo account, one that includes 9092766740).
2. Pick a template, go to Review: "Recipients" says "Sending to X of N",
   each contact has Likely / Unsure / Unlikely with a reason, and Unlikely
   ones are unticked.
3. Untick one contact: the count drops. Click "Unlikely": only red rows.
4. Tick the box in the header twice: everyone, then nobody. Launch with
   nobody ticked: an error, nothing created.
5. On a phone, the phone number and reason show under each name.
6. If you send, tick only 9092766740, launch, then open the campaign's
   detail: only that contact is listed.

## 42. API key not saved as the login password (after deploy)
1. Chrome: delete the wrong saved password for wasi.sirahagents.com
   (Settings > Passwords, or chrome://password-manager).
2. Log in, open Settings > AI Assistant, type a key and Save. Chrome does
   not offer to save a password; the typed key shows as dots.
3. Log out: the login form fills only your real password (or nothing).
4. Ecommerce > Use API keys instead: the consumer secret shows as dots and
   Chrome does not offer to save it.

Status: PENDING (owner)

## 43. Team: remove, resend invite, invite link (after deploy)
1. Settings > Team: each invited row has Resend invite and Remove.
2. Remove jesheeba.fathima@sirahdigital.inA (typo): confirm, the row goes.
3. Invite again with the right email. Until email is set up, a dialog
   shows the invite link and organization ID; Copy link, send it on
   WhatsApp, open it in a private window, set a password: row turns Active.
4. Log in as an Agent: no Remove/Resend buttons.

Status: PENDING (owner)

## 44. SEO/AEO (after deploy)
1. Open https://wasi.sirahagents.com/robots.txt, /sitemap.xml, /llms.txt: each loads as text/XML.
2. Paste https://wasi.sirahagents.com into https://search.google.com/test/rich-results: Organization, SoftwareApplication, FAQ detected, no errors.
3. Paste the link in a WhatsApp chat to yourself: the green Wasi preview card appears.
4. Google Search Console: property verified, sitemap shows "Success".
5. In 1-4 weeks search "Wasi WhatsApp CRM" on Google and Bing.

## 45. Instagram DM files (after migration 127, storage env + deploy)
1. In Instagram > open a conversation where the person messaged in the last 24 hours.
2. Attach file > pick a PDF under 25 MB, type "Here is the syllabus", Send.
3. Expected: on the customer's phone the PDF arrives, then the message; in Wasi the
   thread shows the PDF with its size and clicking it opens the file.
4. Type a long Tamil message: the byte count turns red past 1000 and Send is refused
   with a clear message.
5. Pick a .docx: refused before sending ("Instagram DMs accept PDF, ...").

## 46. Instagram DM rule with a file (after migration 128 + deploy)
1. Instagram > Rules > New rule: DM, keyword `syllabus`, reply "Here is the syllabus",
   Attach file = a PDF, Save.
2. From another Instagram account DM the connected account: `syllabus`.
3. Expected: the reply, then the PDF arrive; both show in the Wasi thread as "Rule".

## 47. Instagram: media people send (after migration 129 + deploy)
1. From another Instagram account DM the connected account a photo, a voice note and
   share one of its posts.
2. Expected in Wasi: "Photo" and "Voice note" open the files (also after a day: Meta's
   own links expire); "Shared post" opens the post on Instagram; the list shows
   "Photo" etc. for the last message.

## 48. Instagram buttons, cards, hearts (after migration 130 + deploy)
1. App Dashboard (Sirah CRM Leads) > Instagram > Webhooks: subscribe `messaging_postbacks`
   and `message_reactions`. In Wasi press "Receive button taps and reactions" on the account.
2. From a phone DM the account, then in Wasi: Heart that message, Quote it, send a reply with
   buttons "Fees, Timings", Send heart, Share a post.
3. Expected on the phone: heart on your message, quoted reply, two buttons (phone app only),
   heart sticker, the post. Tap "Fees": a DM rule with keyword fees answers.
4. Make a DM rule with one card (picture + "Join | https://..." button); trigger it. Expected:
   the card, then the text. Heart one of Wasi's messages on the phone: the heart shows in Wasi.

## 49. Instagram starters, menu, seen/typing (after migration 131 + deploy)
1. Instagram > Settings: starters "What are the fees?", "Next batch?"; menu "Website |
   https://..." and "Fees". Save on Instagram. If Meta refuses, note its exact error.
2. On a phone open a new DM to the account: the starters show; tap one, a matching rule
   answers. The menu shows in the chat; "Fees" sends Fees.
3. Open that DM in Wasi and start typing: the phone shows Seen, then typing.

## 50. Instagram post picker shows every reel (after deploy)
1. TNPSC Mentors > Instagram > Rules > New rule > applies to Comment.
2. Expected: the search box says "Search N posts" with N = all their posts (100+), not ~20.
3. Type a word from an old reel's caption: that reel is selected. Same in the inbox Share a post.

## 51. Instagram comments reach Wasi (after deploy + callback change)
1. From another Instagram account, comment on the post the TNPSC "Test" rule watches.
2. Expected: within a minute the comment is in Wasi's Instagram inbox and the rule's reply is sent.
3. Sirah CRM still gets the same comment (its Instagram webhook keeps working).

## 54. Flow media, list, randomizer, go to flow, notify team (after migrations 133 + 134 + deploy)
1. Demo account > Automation > Flows > new flow "mc3test": Send List (options Morning,
   Evening) -> Morning: Send Media (document, an https PDF link) ; Evening: Notify Team
   "{{customer_name}} chose evening" -> Hand off to a human (reason "Evening batch").
   Activate; keyword rule "mc3test" starts it.
2. From 9092766740 send "mc3test": the list arrives; tap Morning: the PDF arrives.
3. Send "mc3test" again, tap Evening: the chat shows "Needs a person: Evening batch", a
   "Bot flow: ..." note is in the chat, and the owner email gets the message (if email
   is configured). Reply from the inbox: "needs a person" clears.
4. Randomizer 50/50 to two Send Texts: send the keyword a few times, both texts appear.
5. Go to Flow into a draft flow: the contact stops and the flow's events say why.

## 53. Flow condition step (after migration 133 + deploy)
1. Demo account > Automation > Flows > new flow: Condition "Tag has VIP" -> Yes: Send Text
   "VIP hi", No: Send Text "Hi". Activate; keyword rule "mc2test" starts it.
2. From 9092766740 send "mc2test" (contact without VIP): "Hi" arrives.
3. Give the contact the VIP tag, send "mc2test" again: "VIP hi" arrives.
4. Delete the No branch and try to activate: refused with "no \"No\" branch".

## 58. Instagram bot flows (after migrations 133-137 + deploy)
Use an account with Instagram connected (e.g. TNPSC Mentors, with their OK) and your
own second Instagram account as the customer. Nothing goes to real customers: keep the
rules limited to one test post / a test keyword, and delete them afterwards.
1. Automation > Flows > New Flow "mc6test", Channel Instagram. Add Step lists no Send
   Template / Form / List; the Visual Editor palette neither. Steps: Send Text "Thanks!
   Reply here for the price" -> Send Buttons "Which batch?" (Morning, Evening) ->
   Morning: Send Text "6 am batch"; Evening: Send Text "6 pm batch". Activate.
2. Instagram > Rules > New rule: comments on a post, choose the test post, keyword
   "mc6test", Then: Start a bot flow, mc6test. Save: the list says "Starts a bot flow".
3. From your second account comment "mc6test" on that post: the first text arrives as
   a private reply (DM). Reply "ok" in that DM: the buttons arrive (also written out as
   text). Tap Evening: "6 pm batch" arrives. On Instagram on a computer, typing
   "Morning" instead also works.
4. Rule "Story mention" (Then: Send a reply, "Thanks for the mention!"); mention the
   account in a story from your second account: the DM arrives.
5. DM rule keyword "*", reply "We'll get back to you": DM "hello" twice: only one reply.
6. Instagram > Settings > pause automatic replies, then start the flow again: nothing is
   sent and the conversation shows Needs a person. Unpause afterwards.

## 57. Sequences (after migrations 133-136 + deploy)
1. Demo account > Automation > Sequences > New Sequence "mc5test": step 1 wait 0, an
   approved Utility template; step 2 wait 0 days 1 hour, another approved template.
   Status On, Save. (A pending template or an unfilled {{param}} must be refused.)
2. Contacts: tick only the 9092766740 contact > Sequence > mc5test > Add. Within a
   minute step 1 arrives on 9092766740; reopen the sequence: the contact shows step 1 sent.
3. About an hour later step 2 arrives; the contact shows Completed.
4. Add the contact again, then send STOP from 9092766740 before step 2: the drawer shows
   Stopped (opted out) and step 2 never arrives. Send START afterwards to opt back in.
5. Flow List view: Add Node > Action > Add to Sequence lists mc5test.

## 56. Rule triggers: new chat, ad, QR code, match modes (after migrations 133-135 + deploy)
1. Demo account > Settings > WhatsApp: create a QR code with message "mc4 poster".
2. Automation > Rules > Create rule > When: "A customer scans a QR code" > that QR code,
   reply "poster ok". From 9092766740 scan it (or open its link) and send unchanged:
   "poster ok" arrives. Change one word before sending: no reply from that rule.
3. Rule "When: A customer opens a new chat", reply "welcome". From a number that has
   never messaged the demo account (only 9092766740 is approved for test sends, so
   delete that chat's history or skip this step): "welcome" arrives once only.
4. Keyword rule "fee", Match "The keyword appears anywhere": "fees?" gets the reply;
   change to "exact message": only "fee" alone gets it.
5. If an ad click exists: rule "When: arrives from an ad" > pick the ad; the list shows
   "Ad <id>". Try a second rule for the same ad: saving is refused.
6. Delete the QR code from step 1: the rule shows "QR code deleted" and is Disabled.

## 55. Flow webhook step (after migrations 133 + 134 + deploy)
1. Demo account > Automation > Flows > new flow "mc3btest": Webhook GET
   https://httpbin.org/json, save `slideshow.author` into a Text contact field,
   Succeeded -> Send Text "ok", Failed -> Send Text "failed". Activate; rule "mc3btest".
2. From 9092766740 send "mc3btest": "ok" arrives and the contact's field holds the author.
3. Add a header "X-Key" with a value, save, reopen: the value box is empty and says
   saved; the flow still runs.
4. Change the URL to https://httpbin.org/status/500: "failed" arrives.
5. Try http://169.254.169.254/ : the step shows an error and the flow will not activate.

## 59. Delete contacts (after deploy, no migration)
1. Demo account > Contacts > Add Contact "Delete test 1" and "Delete test 2" with made-up
   numbers (nothing is sent).
2. Open "Delete test 1" > Delete contact > confirm: it disappears from the list.
3. Tick "Delete test 2" > Delete in the selection bar > confirm: "Deleted 1 contact."
4. Open an opted-out contact (if one exists) > Delete contact > confirm: an error explains
   opted-out contacts are kept, and it stays.
5. Log in as an Agent team member: neither Delete button is shown.

## 60. One contact per WhatsApp number (after deploy, no migration)
1. Demo account > Contacts > Import CSV with `name,phone` rows `Test Typed,9092766740`:
   the report says "1 number had 91 added" and the contact shows 919092766740.
2. Add Contact with `+65 9123 4567`: saved as 6591234567 (no 91 added).
3. Merge script on production (owner OK first): see the dry-run output in the reply, then
   `--apply`; open a merged contact and check its chat shows the old campaign messages.

## 61. CSV with a multi-line message column, phone search (after deploy)
1. Fortune Innovatives > Contacts > Import CSV with `00_Test_List.csv`: "Imported 4 contacts."
   with no rejected rows; "See 4 notes" lists only the ignored columns.
2. Search `73054 26819` (with the space): Aakash kummar is found.

## 62. Instagram chat linked to a WhatsApp contact (after migration 138 + deploy)
Same setup as #58 (Instagram-connected account with the owner's OK, your second
Instagram account as the customer, a test keyword only).
1. Instagram flow "mc6btest": Ask for WhatsApp number -> Add Tag "ig-lead" -> Send Text
   "Thanks!". Activate; Instagram rule: DM keyword "mc6btest" -> Start a bot flow.
2. DM "mc6btest": the question arrives. Reply "hello": asked again once. Reply with a
   number that is not a contact yet (with the owner's OK, e.g. a spare test number):
   "Thanks!" arrives; Contacts has a new contact named after the Instagram handle with
   that number (91 added) and tag ig-lead; the Instagram inbox shows "WhatsApp contact:".
3. Unlink in the inbox, run the flow again and give the same number: not relinked; the
   inbox says it belongs to that contact with "Link to <name>". Click it: linked again.
4. While the flow waits, the thread header shows "In bot flow: mc6btest".
5. A Delay of 24 hours in an Instagram flow: Activate is refused.

## 62. Import fills names (after deploy)
1. Fortune Innovatives > Contacts > Import CSV > `03_Video_Editing_Leads_Nov1_to_Dec12.csv`,
   leave "Replace existing names" unticked: summary says about 188 names updated; search
   919840989227 shows "Indu", not the number.
2. Optional: import again with the box ticked: WhatsApp names (e.g. "Harini💖") become the
   file's names.

## 63. Bot flow AI step (after migration 139 + deploy)
Demo account, to 9092766740 only (owner-approved test number). The demo client must be in
AI_LIVE_ALLOWLIST for 9092766740, with AI consent and an API key in Settings > AI
Assistant. Sends one WhatsApp reply per run: ask the owner before running.
1. WhatsApp flow "mc7atest": AI step "Sort the message", outcomes Fees / Timings, then a
   Send Text per outcome ("FEES" / "TIMINGS"), "No outcome fits" -> Send Text "NONE",
   Failed -> Send Text "FAILED". Activate; rule: keyword "mc7atest" -> Start this flow.
2. From 9092766740 send "mc7atest how much is the fee": within ~10 seconds "FEES"
   arrives. Run log shows "ai_step_ran" with the outcome; Settings > AI Assistant >
   Activity lists a "Bot flow AI step" row with its cost.
3. Change the step to "Answer from the AI Assistant's knowledge" (Worked -> Send Text
   "Anything else?"): send "mc7atest fees?" -> the assistant's answer, then "Anything else?".
4. Remove 9092766740 from AI_LIVE_ALLOWLIST (restart) and send again: "FAILED" arrives,
   no AI cost row is added.

## 64. Import window (after deploy)
1. Fortune Innovatives > Contacts > Import CSV > `03_Video_Editing_Leads_Nov1_to_Dec12.csv`.
   The window lists the 16 columns: Name -> Name, Phone -> Phone number, Tags -> Tags,
   Email / City / Course -> New contact field, S.No / WhatsApp / Message / Notes -> Don't
   import. Change anything you want (e.g. Campaign -> New contact field).
2. Type a tag in "Add a tag to everyone in this file" (e.g. "Video Editing Dec"), leave
   "Update contacts already in Wasi" ticked, Import.
3. Summary shows "Imported N contacts (X new, ...)", the tag and the new fields; open a
   contact: name from the file, the tag, and the fields (city, course...) filled.
4. Pick the same file again: the window opens with your choices from step 1.

## 65. Intent (meaning) rules (after migration 140 + deploy)
Demo account, to 9092766740 only (owner-approved test number). Same AI setup as #63
(AI_LIVE_ALLOWLIST for 9092766740, AI consent, an API key). Each step sends one WhatsApp
reply: ask the owner before running.
1. Automation > Rules > Create: When "A message means something (AI)", meaning "asking
   about fees or price", examples "How much is the fee?", "fees evlo?", "price pls",
   reply text "FEES RULE". Save (enabled).
2. From 9092766740 send "course cost solunga": "FEES RULE" arrives within ~10 seconds.
   Settings > AI Assistant > Activity shows "Rule matched by meaning" with its cost.
3. Send the same text again: "FEES RULE" arrives at once and no new activity row is added
   (cached).
4. Send "Do you sell laptops?": no FEES RULE; a "*" rule (if any) or the AI assistant
   answers as before. Activity shows "Meaning check: no rule fits".
5. Live eval: send the 20 messages in server/test/mc7bIntentTriggers.test.js (EVAL) with
   the three rules from that test; note how many route correctly (target: 18 of 20).

## 66. "Needs a person" alert (after deploy)
Account support@sirahdigital.in, your phone 9092766740.
1. Log in on a computer browser. On the first click, allow notifications if asked.
2. Open any page other than Chat (e.g. Contacts) and leave it.
3. From 9092766740 ask the assistant something not in its knowledge (or wait for the
   2-hour pause to end first). Within about 15 s: a pop-up "<name> needs a person" with
   the reason, a short sound, a desktop notification (also when the tab is in the
   background), and a count on the Chat menu item.
4. Click Open: the chat opens. Reply from the inbox: the count drops on the next poll.
5. Reload the page while a chat is still waiting: no pop-up again, the count stays.

## 67. Blog and template pages (after deploy, no migration)
1. Open https://wasi.sirahagents.com/blog: 10 posts, topic chips only for topics with posts.
2. Open two posts on a phone: no sideways scrolling, contents box above the article, FAQ opens.
3. Open https://wasi.sirahagents.com/whatsapp-templates and one template page.
4. https://wasi.sirahagents.com/sitemap.xml lists /blog, the 10 posts and the template pages.
5. Landing page nav and footer show Blog; Template library is in the footer.
6. Read the cost and coexistence posts yourself: say if anything about Wasi is wrong.

## 73. Partner one-time links (migration 146 first, then deploy)
1. Apply migration 146 on production (after 145), then deploy.
2. With a Zeedra tenant's API key: `POST /api/v1/account/links` `{"purpose":"pay"}` gives a URL; open it: the business name and ₹2,500 show, Pay opens Razorpay (stop before paying unless a real renewal is due).
3. Open the same link after 30 minutes: "Link not valid".
4. `{"purpose":"facebook_pages"}`, open the link, Continue with Facebook, pick a Page: the page says "Facebook Pages connected"; the Page shows under that account's Lead forms in Wasi.

## 72. Hub API Idempotency-Key (migration 145 first, then deploy)
1. Apply migration 145 on production, then deploy.
2. With the demo account's API key, send a text to 9092766740 (within 24 h of its last message) with header `Idempotency-Key: test-<today>`: 201, one message on the phone.
3. Send the exact same request again: 201 with `Idempotent-Replayed: true`, the same `id`, and no second message on the phone.
4. Same key with a different body: 422 `idempotency_key_reused`.

## 71. Partner API fixes (migration 144 first, then deploy)
1. Apply migration 144 on production, then deploy (the code writes `messages.media`; without 144 every inbound message fails).
2. From 9092766740 send a text to the demo number: it arrives in the inbox as before.
3. From 9092766740 send a PDF: with the demo account's API key, `GET /api/v1/messages/<wamid from the webhook or the message row>/media` downloads that PDF.
4. Send a template from the Hub API, note `id`: the `message.status` webhook (any test endpoint) has `wasi_message_id` equal to it.
5. Revoke: after Zeedra is registered, connect a test tenant, then call `POST /api/partner/revoke` from Zeedra's server: the tenant's key answers 401 and Zeedra disappears from its Connected apps.

## 70. Connect with Wasi for Zeedra (migrations 142 + 143, then deploy)
1. On the VPS: `node scripts/create-partner-app.js --id=zeedra --name=Zeedra --redirect=<Zeedra callback URL> --webhook-host=<Zeedra webhook host>`. Copy the printed secret straight to the Zeedra server's environment (never into chat or a ticket).
2. Open `https://wasi.sirahagents.com/marketing/signup.html?partner=zeedra&redirect_uri=https://evil.example/cb`: "This connect link does not work", no redirect.
3. From Zeedra, Connect with a test tenant: sign up, pay ₹2,500 (a coupon box is not shown), connect a test WhatsApp number, Allow: you land back in Zeedra.
4. Zeedra shows the number as connected; a template created in Zeedra appears in WhatsApp Manager; a test send reaches 9092766740 only.
5. Log in to Wasi as that tenant: the "Your WhatsApp runs through Zeedra" page lists Zeedra under connected apps. Disconnect: Zeedra's next call gets 401.

## 69. Zeedra partner plan (migration 142 first, then deploy)
1. Apply migration 142 on production, deploy.
2. `GET /api/billing/plans` for the demo account: no Zeedra plan. The CRM Billing plan picker: Growth only.
3. A test client on the Zeedra plan (set by SQL on a disposable client, not a real one): logging in shows "Your WhatsApp runs through Zeedra", not the inbox; Billing opens with the Zeedra plan.
4. Same client: `GET /api/v1/leads` with its API key answers 200, not 403.
5. Demo account: the CRM works as before.

## 68. Hub API template edit and delete (after deploy, no migration)
1. With a demo account API key, `GET /api/v1/templates` and pick a test template (not one a client uses).
2. `PUT /api/v1/templates/{id}` with a changed body and its sample values: 200, status `pending`; in WhatsApp Manager the template shows "In review".
3. Until Meta approves, a send of that template still delivers the old text.
4. `DELETE /api/v1/templates/{id}`: 204; it is gone from WhatsApp Manager and from Wasi's Templates page.

## 100. Website redesign (live since 2026-12-25)
1. Laptop: messages fly around the headline. Scroll slowly: they form the Wasi mark, then you fly through into the product. Scroll back: it reverses.
2. "Pause motion" stops it; press again and it continues.
3. Each message has its own Send button and the first one pulses. Tap "What are the fees?", "Can I talk to someone?" and "STOP": phone and inbox react.
   Tap Instagram: comment, open the DM, answer, tap a button. Then change the business in the menu.
4. Keep scrolling: the flow, the Instagram story, and the 600 ticks (tap 408, 156, 36).
5. Repeat in dark mode and on a real phone. Note any stutter or heat.
6. Signup: type a business name (the sample chat shows it), continue, pick each plan (the bill changes). Stop before paying.
7. Developers: press Send in the sample, type "webhook" in the find box, copy a code block.
8. Blog, one post, Templates, Privacy, Terms: read on a phone; the contents row follows you.

## 107. Instagram comment clean-up (migration 172 first, then deploy)
Use our own Instagram account and a second phone.
1. From the second phone, comment "nice bit.ly/test" on a post. In Wasi, Instagram > Conversations, press Hide. Log out of Instagram on another device or use a third account: the comment is gone. Press Show again: it is back.
2. Instagram > Clean-up: the preview says how many of your last comments it would hide. Turn it on.
3. Comment another link: it disappears within seconds, gets no automatic reply, and is under "Hidden comments".
4. Turn on Phone numbers. Comment a mobile number on a post with a comment-to-DM rule: the DM arrives, then the comment is hidden.
5. Reply in DM to a comment that is hidden: note if Instagram accepts it.
6. Delete a test comment: it asks first, then it is gone on Instagram.

## 106. GIF header templates (after deploy, no migration)
Status: PENDING. The sending format was already confirmed live on 2026-12-29; this checks the finished feature.
1. Demo account (Marketing Messages is on): Templates > Create Template > Marketing > Header "GIF", choose an MP4 under 3.5 MB. The preview plays by itself. Submit; Meta approves it.
2. Send it from the chat to 9092766740: the GIF plays by itself.
3. Choose category Utility: "GIF" cannot be chosen and the reason is shown.
4. With a client whose Marketing Messages switch is off: "GIF" cannot be chosen and the reason is shown.

## 110. Calm theme (after deploy, no migration)
Status: PENDING.
1. Open the app on your phone and computer, logged out: the plants sway slowly. Touch one: it leans away. Tap: a ripple. The pause button stops it.
2. Log in with email, with Google and as a team member.
3. Home: the two leaves match your chats; each opens its list. "Get it on Google Play" opens the Wasi listing.
4. In the Android app: Home has no Google Play card.
5. Open every other page once in light and dark: they and the menu look as before the redesign.

## 113. Doodle background (after deploy, no migration)
Status: PENDING.
1. Login page and Chat on your phone and computer, light and dark: the doodles show behind, all words are easy to read.
2. Scroll a long chat on your phone: it stays smooth and the doodles do not move.
3. Home and the other pages have no doodles.

## 117. One login page (after deploy, no migration)
Status: PENDING. Replaces step 1 of 110 (the plants are gone).
1. Open wasi.sirahagents.com/app logged out, on your phone and computer: the card shows, doodles around it.
2. Press Team login, then Owner login. Log in as owner, with Google, and as a team member.
3. Type a wrong password: red text on the card, no pop-up.
4. Press Forgot password, send the link, open it from the email and set a new password.
5. Log in to Wasi admin.
6. Invite a team member and open the invite link.

## 118. Mark done on a WhatsApp chat (after deploy, no migration)
Status: PASSED 2026-12-31 (owner: "they are worked").
1. Open a chat with the "Needs a person" tag you have already handled. Press Mark done.
2. The tag goes, the number on the Chat menu drops by one, the chat stays open.

## 119. Admin > Billing (live 2026-12-31)
Status: PENDING (owner).
1. Open Admin > Billing on your computer and phone. This month: every client is there, and "Next step" makes sense for two or three you know.
2. Reminders: open "Change next date", choose another day, save. The line shows the new date and the month after goes back to the normal day.
3. Press "See who gets it". Do not press "Send now" unless you want to message clients.
4. Follow-ups: the numbers are 3 days (warning), 5 days (switch off), 3 days (online). Change one, save, reload, put it back.
5. Coupons: create TEST1 (fixed price Rs 1, Growth, today only, 1 use). Pay with it from a test account. It shows "Used up" and your account in "Used".
6. Try TEST1 again from another account: it is refused with a clear reason.
7. On the demo client: "Give more days", then end it. Record a payment, then "Entered by mistake".
8. Log in as a Support admin: Billing says it is not open for them.

## 120. Help bot (after deploy, no migration)
Status: PENDING.
1. Open the Help and support icon at the top of the menu. Four common questions show. Press one: steps and an "Open" button.
2. Type "how to send msg to all customers" and press Ask. Press Open Campaigns: the page opens.
3. Type a question in Tanglish, and one with a spelling mistake.
4. Type "who won the match": it says it does not know. Press Message the Wasi team: your question is already in the form.
5. Log in as an Agent and ask about campaigns: it says who can do it, with no button.
6. Try it on your phone, in light and dark.

## 121. Answer a comment by DM, with a file (after deploy, no migration)
Status: PENDING (owner). Use your own second Instagram account, not a customer.
1. From the second account, comment "Link" on one of your posts. In Wasi: Instagram > Comments > the three dots on that comment > Reply in DM. The chat opens with the box ready.
2. Press Attach file, choose a PDF, write a line, Send. The chat shows "PDF offered".
3. On the phone of the second account: the message is there with the button "Send me the PDF". Tap it: the PDF card arrives. The chat in Wasi shows "PDF sent".
4. Comment again, do the same, and this time reply "PDF" by typing: a link to the PDF arrives.
5. Open a chat with somebody who last wrote more than 24 hours ago: no grey box. It shows their comment and "Reply in DM", or when you can write again.

## 122. Instagram: only after they follow you
Status: PENDING (owner). Needs a deploy first.
1. Instagram > Automations: new automation on one post, word "test", a file. Switch on "Only after they follow you". A warning about Instagram's rules shows.
2. Go live. From an account that does not follow you, comment "test" and answer the message.
3. You are asked to follow, with a link to the profile and a button. Tap the button without following: after a few seconds you are asked again.
4. Follow, tap again: the file comes.
5. From an account that already follows, do step 2: the file comes without the question.
6. Switch the automation off afterwards if you do not want it.
Speed (2026-12-31): tap "I've followed" without following: the "not yet" answer comes in about 6 seconds.

## 123. Instagram: button on the first message
Status: PENDING (owner). On for every client since 2026-12-31.
1. Instagram > Automations: new automation on one post, word "test", a file. Under the first message, "Add a button to it" is on with "Yes, send it". Go live.
2. From a second account on a phone, comment "test": the message has the button. Tap it: the file comes.
3. From another account on a computer (instagram.com), comment "test": the message comes without a button. Type yes: the file comes.
4. If the button does not show on the phone, tell us: the text alone was sent.

## 124. Instagram links as buttons (after deploy, no migration)
Use the Instagram app on a phone, with your own accounts.
1. Automation on a comment word, first message "Shall I send the link? Reply YES", then a message with your https:// link. Comment, reply YES: "Open link" is under the message and opens the site.
2. Put the link in the first message instead. Comment from an account that does not follow you: open "Message requests", note whether the button opens before you accept, and after.
3. The follow step: "Open our profile" opens your page, "I've followed" goes on.
4. From the inbox, send a customer a link: the button shows.

## 125. Instagram guide page
Status: PENDING (owner).
1. Open https://wasi.sirahagents.com/guides/instagram on a laptop and a phone. Read it once: wording and rules are right.
2. Press "Open Instagram in Wasi": the Instagram page opens after login.

## 126. Schedule a campaign (after deploy, migration 180 first)
Status: PENDING (owner). Use a tag with only your own test number.
1. Campaigns > New Campaign, step 4: Send later, about 10 minutes ahead. Review shows that India time; press Schedule campaign.
2. Change time to 6 minutes ahead. The message arrives within a minute of that time, not before.
3. Schedule another, press Cancel: it shows Cancelled and nothing arrives.

## 128. Payment problem notice (after deploy, no migration)
1. Admin > Dashboard: "Payment problems at Meta" lists the accounts failing now (Fortune Innovatives until they fix it).
2. Press Copy message for client and paste it somewhere: name, count and steps are right. Send it yourself.
3. Open that client in Admin > WhatsApp tab: the same notice shows there.
4. In your own account: Settings > WhatsApp > How to pay Meta opens the help answer, and its button opens Billing Hub at Meta.
5. After the client pays and about 20 templates are delivered (or 48 hours pass without a failure), they leave the list.

## 127. Wrong picture is refused (after deploy, no migration)
Status: PENDING (owner). Nothing is sent in this test.
1. New Campaign, choose `new_year`, step 3: upload the old WebP picture. It says it is really a WebP file, and Next does not go on.
2. Upload a real JPG or PNG: it says Ready and Next works. Cancel the campaign.

## 129. Instagram link clicks (after deploy, migration 181 first)
Status: PENDING (owner). Use a phone with the Instagram app and your own test account.
1. Start an automation that sends a https:// link to a website. Tap "Open link": the website opens, with no extra page in between.
2. In Wasi open the automation: "Opened your link" shows 1 of 1. The inbox shows "Opened the link" under the message.
3. Tap it again: still 1 of 1.
4. Before you tap, look at a new message: it must not say "Opened the link" yet.

## 130. Instagram: ask for an email (after deploy, migration 182 first)
Status: PENDING (owner). Use your own test account.
1. Automations: open one that sends a file or message, switch on "Ask for their email first", Go live.
2. Comment the word from another account and answer the first message. Wasi asks for the email.
3. Write "my mail is Test@Example.com": the file or message arrives. The inbox shows test@example.com.
4. Open the automation: "Gave their email" shows 1. Download all emails opens in Excel.
5. From a second account, answer "skip": the file arrives without an email.

## 131. Instagram: my next post (after deploy, no migration)
Status: PENDING (owner). Use your own account and a second test account.
1. Automations > New automation > My next post. Type a word, write a message, Go live. It says "Waiting for your next post".
2. From the second account, comment the word on an older post: no answer.
3. Publish a post or reel. Comment the word on it from the second account: the answer arrives.
4. Open Automations again: the automation shows the picture and name of the new post.
5. If you can: publish one together with another account (collab), started by them. Tell Claude whether it was answered.
