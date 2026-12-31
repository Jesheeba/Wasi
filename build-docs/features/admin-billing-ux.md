# Admin Billing: screens and wording
Status: DESIGN 2026-12-31. Goes with `admin-coupons.md` and `payment-followup-settings.md`. No code yet.
Reader of these screens: the owner, not technical. Short words, real dates, no template names or ids.

**Rule: today's behaviour is the default for every setting.** On the day this ships nobody gets a message, or loses one, because of the new page. Better values are offered as "Recommended" text, never switched on for the owner.
One proposed exception, for the owner to approve: service is not switched off when the warning could not be sent (today it is).

## 1. Menu, tabs, links
- Side menu, Operations: **one** item `data-view="billing"`, label **Billing**. Remove the "Payment Reminders" item.
- Page `#view-billing`, h1 **Billing**, subtitle **Who has paid, what Wasi sends, and your coupons.**
- Page-level "Refresh" `#refresh-billing-btn` reloads the open tab only.
- Tabs reuse the Health markup (`.tabs`, `data-tabs="billing"`, `initTablist`, `showTab`, `TAB_VIEWS.billing`):

| Tab | data-tab | Tab / panel id | Link |
|---|---|---|---|
| This month (default) | `month` | `tab-billing-month` / `panel-billing-month` | `#billing` |
| Reminders | `reminders` | `tab-billing-reminders` / `panel-billing-reminders` | `#billing/reminders` |
| Follow-ups | `followups` | `tab-billing-followups` / `panel-billing-followups` | `#billing/followups` |
| Coupons | `coupons` | `tab-billing-coupons` / `panel-billing-coupons` | `#billing/coupons` |
| Subscriptions | `subscriptions` | `tab-billing-subscriptions` / `panel-billing-subscriptions` | `#billing/subscriptions` |

- Old `#payment-reminders`: `VIEW_ALIASES['payment-reminders'] = { view: 'billing', tab: 'reminders' }`. Old `#billing` opens This month.
- The 15-second refresh runs only while the Reminders tab is open, and refreshes only the message log (never a form).
- Support admins get 403 here. Page shows, instead of tabs, `#billing-no-access`: **Billing is for billing and full admins. Ask a Super Admin for access.**
- Update `adminUiRedesign.test.js`: menu list, and `#payment-reminders` now lands on `view-billing`. Keep all `pr-*` ids: tests use them.
- All dates and times shown are India time, written "2 Jan 2027, 10:00 am". Month name follows India time.

## 2. Shared rules
- Loading: `showTableLoading` / skeleton tiles. Error: `showTableError` or `setInlineError` with **Try again**. Empty: `emptyRow`.
- Buttons that wait: disabled, text **Saving…**. Failure in a dialog or drawer stays inside it and keeps what was typed. Success: toast.
- Confirm dialogs use `showConfirm`; focus starts on Cancel. Red button only when service goes off or something is deleted.
- Drawers use `.modal-overlay.as-drawer`, placed in the HTML **before** `#confirm-modal`, added to the close list in `switchView`. Closing with changes asks: **Leave without saving?** / "Your changes will be lost." / **Leave** (red) / Cancel.
- Someone else changed it (409): **Someone else changed this just now. Reload to see their change.** button **Reload**.
- Row menu ("...") reuses `.row-actions-menu`. Its label: `Actions for <client>`.
- New CSS classes go in `admin.css` with tokens only. No inline style except `display:none`. Status is always a word, never only a colour.

## 3. This month
Layout: warning banner (if any), tiles, toolbar, table. One row per client whose status is active, on trial, or switched off for not paying.

**Banner** `#bm-alert` (`.alert-warning`), first match only:
- Sender not set up: **Payment messages cannot be sent right now, so nobody will be reminded or warned.** link **See why** (Reminders tab).
- A run was missed: **The reminder for 1 Jan did not go out.** button **Send it now** (opens the send-now dialog in section 4).
- Warnings failed: **2 clients could not be warned, so their service stays on. Call them, or check their phone number.** button **Show them**.

**Tiles** `#bm-tiles`, `.stat-tile` buttons with `aria-pressed`, `data-bm-tile`. They filter the table:
`all` **All clients** · `check` **Not checked yet** · `paid` **Paid** · `unpaid` **Unpaid** · `hold` **Extra time given** · `off` **Switched off**

"Not checked yet" matters: every account is stored as "paid" unless someone pressed Unpaid, so today's "Paid" only means "nobody said otherwise". Paid here means: Paid was pressed this month, or an online payment still covers today. It returns to "Not checked yet" on the 1st. **This never starts a follow-up by itself.**

**Toolbar**: search `#bm-search` (placeholder **Search client**), select `#bm-paytype` (**All / Pays online / Pays you directly**), count `#bm-count` "14 clients".

**Table** `#bm-table-body`, pager `#bm-pager`, `stack-mobile`. Sorted by next step date, soonest first; no date last.

| Column | Content |
|---|---|
| Client | Name (button, opens Client Detail > Billing & Service). Second line: plan, or "No plan" |
| Payment | Badge + line, see below |
| Last reminder | "1 Jan, read" / "1 Jan, delivered" / "1 Jan, sent, not delivered yet" / "1 Jan, failed: <plain reason>" / "None yet" |
| Next step | "Reminder, 1 Feb 10:00 am" / "Warning, 3 Jan" / "**Service off, 5 Jan**" / "Nothing planned" + reason, e.g. "reminders are off for this client" |
| Actions | See below |

Payment badge: **Not checked yet** neutral · **Paid** success, "marked 2 Jan" or "online, until 20 Jan" · **Unpaid** danger, "since 1 Jan" ·
**Extra time** warning, "until 10 Jan" · **Could not warn** danger · **Switched off** danger, "since 5 Jan" · **Trial** info, "until 6 Jan".

Actions: two visible `btn-sm` buttons, **Paid** (`data-bm-paid`) and **Unpaid** (`data-bm-unpaid`), plus the row menu:
**Give more days** · **Stop reminders** / **Start reminders** · **Open client**.
- Hide Unpaid when already Unpaid: a second press would restart the countdown. Hide Paid when already paid this month. Row menu always has **Undo Paid** (back to Not checked yet) for one marked by hand. Hide both on a trial.
- After an action the row stays where it is until the next load, and focus stays on it.

**Paid**: no question. Toast: **Kovai Bricks marked paid for January.** If it was switched off: **... marked paid. Service is back on.**
Exception, client who pays online: title **Mark as paid outside Wasi?** body **Kovai Bricks pays online. If you mark it paid here, Wasi stops checking its online payments until it next pays online, and will not switch it off by itself.** button **Mark as paid**.

**Unpaid** always asks. Title **Mark Kovai Bricks as unpaid?** Body is built from the saved steps, with real dates:
> This starts the follow-up:
> - 4 Jan: WhatsApp warning
> - 6 Jan: service is switched off, with a WhatsApp notice
>
> Press Paid at any time to stop it. Nothing is sent right now.

Button **Mark as unpaid** (red). If switching off is turned off, last line: "Service stays on, because automatic switch-off is turned off."
**Give more days**: dialog with a date field `#bm-extra-until`. Title **Give Kovai Bricks more days**. Label **Until (this day included)**. Quick chips **3 days / 7 days / 15 days**. Hint **No reminders, warnings or switch-off until this day is over. The follow-up then carries on from where it stopped.**
If switched off, add: **Service comes back on now. It goes off again on 11 Jan unless you mark it paid.** Button **Give more days**. The client is not messaged. While running, the menu shows **Change extra time** and **End extra time**. End asks: **End extra time now?** + the next step and its date. Errors: **Pick a date.** / **Pick a date after today.** / **Pick a date within 60 days.**

**Stop reminders** asks: title **Stop monthly reminders for Kovai Bricks?** body **It gets no payment reminders until you start them again. If you mark it unpaid, the warning and switch-off still happen.** button **Stop reminders** (not red). Start: no question.
- Empty: **No active clients yet** / "Clients appear here once their account is on." Filter empty: **No clients here** / "Choose another tile or clear the search." button **Show all**.

## 4. Reminders
Order: sender banner `#pr-sender-banner`, next reminder, schedules, message log.

**Next reminder** card `#pr-next`: **Next reminder: 1 Jan 2027, 10:00 am** / "12 clients will get it. 3 will not." Buttons **See who gets it** `#pr-preview-btn`, **Send now** `#pr-send-all-btn`. None planned: **No reminder is planned.** / "Add a date below." This month's run missed: **Missed: 1 Jan** + **Send now**. If joining-day reminders are on, always add the line: "Each client also gets one on its own joining day. **Change this**" (link to Follow-ups).

**Who gets it** drawer `#pr-preview-drawer`, title **Who gets the reminder**, subtitle is the run date. Two lists with counts: **Will get it (12)** name + phone; **Will not get it (3)** name + reason. Reasons, exact: "Paid online until 20 Jan" · "On trial" · "Joined 22 Dec" · "Extra time until 10 Jan" · "Reminders are stopped for this client" · "Already reminded today" · "Switched off" · "No phone number". Note: **Worked out now. It is checked again just before sending.**

**Schedules** card `#pr-sched-list`, title **Monthly dates**, sub **Sent to active clients on this day every month. If the month is shorter, it goes on the last day.**
Row: **1st of every month, 10:00 am** · "Next: 1 Jan 2027" · "Last: 1 Dec, 6 sent, 3 failed, 1 skipped" · switch `.wasi-toggle` labelled **On/Off** · **Change next date** · row menu **Skip next / Edit / Delete**.
- Moved: "Next: **2 Jan** (moved from 1 Jan)" + **Undo**. Skipped: "Skipping 1 Jan. Next: 1 Feb" + **Undo**. Off: "Off. Nothing will be sent."
- **Change next date** dialog, date `#pr-move-date`. Title **Change the next date**. Body **Only this time. After that it goes back to the 1st of every month, 10:00 am.** Live line: "2 Jan this time, then 1 Feb." Button **Change date**. Errors: **Pick a date.** / **That time has already passed.** / **Pick a day before the next one, 1 Feb.**
- **Skip next**: title **Skip the reminder on 1 Jan?** body **Nobody gets this reminder. The next one goes on 1 Feb.** button **Skip it**.
- **Add date** `#pr-sched-add-btn` and **Edit** share drawer `#pr-sched-drawer`: Day `#pr-sched-day`, Time (India) `#pr-sched-hour`. Hint for 29-31: "Shorter months use the last day." Saving for a time already passed today: "First one: 1 Feb." Same day already used: **There is already a reminder on the 1st.** A second schedule warns: **Clients will get more than one reminder a month.**
- **Delete**: title **Delete this date?** body **No reminder will go on the 1st any more. Old messages stay in the list below.** button **Delete** (red).
- Empty: **No monthly date** / "Clients are not reminded on a fixed day." button **Add date**.

**Send now**: title **Send payment reminder to 12 active clients?** (test-pinned wording). Body: **This sends a WhatsApp message to these clients now. It cannot be taken back.** + names and emails in `.recipient-list` + "3 will not get it. **See why**". Button **Send to 12 clients** (not red). While sending: **Sending… do not close this page.** Toast: **11 sent, 1 failed.** Nobody: title **Nobody to remind**, no send button. If one went out today: "12 of these were already reminded today and are left out." If it replaces a missed run, that run is marked done.

**Message log**: today's tiles, filters, table, CSV, all ids kept (`pr-summary`, `pr-filter-*`, `pr-table-body`, `pr-pager`, `pr-export-btn`). Title **Messages sent**. Wording only: "Trigger" becomes **Why**: Monthly date / Joining day / Unpaid follow-up / Sent by you. "Error" becomes **Problem**.

## 5. Follow-ups
One form `#billing-settings-form` with one **Save** `#bs-save-btn` + **Undo changes** `#bs-reset-btn` at the end, both disabled until something changes. Leaving the tab with changes asks (section 2). Line under the title: **These rules run by themselves. Changes start within an hour of saving.**

1. **After you mark a client unpaid** `#bs-steps`. Rows: **[3] days after unpaid: [Warning]** + remove button. Select: **Reminder** ("please pay") / **Warning** ("service will be switched off"). **Add a step** `#bs-step-add` (hidden at 5, text **Up to 5 steps**). Then switch `#bs-suspend-on` **Switch service off if still unpaid**, and `#bs-suspend-days` **Days after unpaid**. Live example `#bs-example` (`aria-live="polite"`): "Marked unpaid on 1 Jan: warning on 4 Jan, service off on 6 Jan." Hint: **Service is not switched off if the warning could not be sent. You will see "Could not warn" in This month.**
2. **Clients who pay online** `#bs-online-days` **Days to wait after their paid month ends**. Hint: **After this their service is switched off. They see a notice inside Wasi, but get no WhatsApp message.**
3. **Who gets monthly reminders**
   - Switch `#bs-joining` **Also remind each client on the day of the month they joined**. Hint: **With a monthly date too, a client can get two reminders a month.** "Recommended: off".
   - Switch `#bs-skip-online` **Leave out clients whose online payment is still running**. "Recommended: on".
   - Number `#bs-skip-new` **Leave out clients who joined in the last ... days**. Hint: **0 means nobody is left out.** "Recommended: 15".
4. Info line: **The message texts are approved by WhatsApp, so they cannot be changed here.**

| Setting | Default (today) | Allowed |
|---|---|---|
| Steps | one: Warning, day 3 | 0 to 5 steps, day 1 to 60 |
| Switch off | On, day 5 | day 2 to 90 |
| Online wait | 3 | 0 to 30 |
| Joining day | On | |
| Leave out paid online | Off | |
| Leave out new | 0 | 0 to 60 |

Errors, beside the field and summed in `#bs-error`: **Enter a whole number from 1 to 60.** / **Two steps are on the same day.** / **Switch-off must come after the last step.** /
**Add a warning before switch-off, so the client is told.** / **A warning says service will be switched off. Turn switch-off on, or change it to a reminder.**

Save asks only when a client is affected now (server returns the list). Title **Save these changes?** Body lists them: "Kovai Bricks: service off on **4 Jan**, was 6 Jan" and "Auratel: online wait ends **today**". Button **Save** (red if any date for switch-off comes nearer). Toast **Saved.** Load error: hide the form, show the error with Try again; never show defaults as if they were the saved values.

## 6. Coupons
Header: **Coupons** / "Codes clients type when they pay." Button **New coupon** `#coupon-new-btn`.
Tiles `#coupon-tiles` (`data-coupon-tile`): **All / Live / Starts later / Ended / Used up / Off**. Search `#coupon-search` **Search code or note**. Table `#coupons-table-body`, pager `#coupons-pager`: **Code** (button, opens edit; note below) · **Offer** ("Rs 1,000 off", "20% off", "Pay Rs 1") · **Plans** · **Dates** ("1 Jan to 31 Jan", "No end date") ·
**Used** ("4 of 50", button, opens the list) · **Money received** · **Status** badge · switch `data-coupon-toggle`, label `<CODE> on or off`. Row menu: **Edit / Who used it / Copy code / Delete** (Delete only if never used).
- Status order: Off, Ended, Used up, Starts later, Live. Live with no end date and no limit also shows the warning badge **No limit**.
- Switch off: title **Switch off DIWALI50?** body **Nobody can use it from now. People who already paid keep their price.** button **Switch off**. On: no question. If ended: **This coupon ended on 31 Dec. Change the end date first.**
- Delete: title **Delete DIWALI50?** body **It was never used. This cannot be undone.** button **Delete** (red).
- Empty: **No coupons yet** / "Make a code to give clients a lower price." button **New coupon**. The two existing codes appear on day one, unchanged: SIRAH1YEAR (ends 31 Dec 2026) and WASIMR10 (Live, **No limit**).

**Drawer** `#coupon-drawer`, form `#coupon-form`, title **New coupon** / **Edit DIWALI50**. Order:
1. *Code*: **Code** `#coupon-code` (shown in capitals), hint **3 to 20 letters and numbers, no spaces.** **Note for you** `#coupon-note`, hint **Clients never see this.**
2. *Offer*: option cards `name="coupon-offer"`: **Rupees off / Percent off / Fixed price**; amount `#coupon-value` labelled **Rupees off / Percent off / They pay**. Hint: **For one payment only. The next month is full price.**
3. *Plans*: checkboxes `#coupon-plans`, each with a tag **WhatsApp**, **Instagram** or **WhatsApp + Instagram**, partner plans tagged **Zeedra only**. **Select all** leaves partner plans out.
4. *What they pay* `#coupon-preview` (`aria-live="polite"`): one line per ticked plan: "Growth: ~~Rs 2,999~~ **Rs 1,999**". "with GST" where the plan has it. Rs 0 shows **Free**. Prices come from the server, never worked out in the page. Failed: **Could not work out the price. Try again.** and Save stays off.
5. *Free extra*: select `#coupon-extra` **None / Instagram / WhatsApp**, `#coupon-extra-days` **For how many days**. Hint: **Starts when they pay. Afterwards it is switched off, unless their plan includes it.**
6. *Dates*: **First day** `#coupon-start` (today), **Last day** `#coupon-end` (empty = no end). Hint: **Both days included, India time.**
7. *Limits*: checkbox `#coupon-once` **Each account can use it once** (ticked). `#coupon-max` **Most times it can be used in total**, hint **Leave empty for no limit.**
8. Checkbox `#coupon-enabled` **Ready to use** (ticked). Footer: **Cancel**, **Create coupon** / **Save changes** `#coupon-save-btn`.

Used already: code, offer, plans and extra are read-only with the note **Used 4 times, so the code, offer and plans are fixed. Make a new coupon for a different offer.**
Errors: **Enter a code with 3 to 20 letters and numbers.** / **DIWALI50 already exists.** / **Enter an amount above 0.** / **Enter a percent from 1 to 100.** / **Enter 0 or more.** (fixed price) / **Tick at least one plan.** /
**The last day must be on or after the first day.** / **Enter 1 to 365 days.** / **This makes Growth free. Set the most times it can be used.** / **It was already used 4 times. Enter 4 or more.**
Create asks only if some plan becomes free, or there is no last day and no total limit: title **Create this coupon?** body **Growth will cost Rs 0.** or **It has no end date and no limit.** button **Create coupon**.

**Who used it** drawer `#coupon-usage-drawer`, table `#coupon-usage-body`: Client (opens it) · Plan · Paid · Date · Free extra ("Instagram until 30 Jan" / "Ended"). Empty: **Nobody has used it yet.**

## 7. Subscriptions
Today's Billing content unchanged: `billing-error`, `billing-stats`, `billing-table-body`, `billing-pager`, same columns. Subtitle: **Plans and online payments.** Relabel "Estimated MRR" as **Expected each month**, "Failed / Pending" as **Not paid or failed**.

## 8. Client Detail > Service & Payment
Keep the switches. The Payment switch uses the same Unpaid and online-Paid questions as section 3. Banner dates and list badges come from the server, not the fixed 3 and 5 in `app.js`. Add **Extra time** and **Monthly reminders** rows and a link **See this month**.

## 9. Phone (375px)
- Tabs scroll sideways (existing `.tabs`); the open tab is scrolled into view. Tiles two per row.
- Tables become cards (`stack-mobile`, every cell has `data-label`). Order: client, payment, next step, last reminder, actions. Buttons at least 44px high, Paid and Unpaid side by side.
- Schedule rows and follow-up steps wrap to two lines. Drawers are full width; the footer stays visible. No sideways page scroll.

## 10. Keyboard and screen reader
- Tabs: arrows, Home, End. A tab change does not move focus; a menu click focuses the h1 (existing).
- Drawer opens on its first field (Edit: first field that can change), Escape and Close behave the same, focus returns to the button that opened it. If that row is gone: focus the tab's search box.
- Date dialogs: focus the date field after opening. Enter in it presses the main button.
- Bad save: focus the first wrong field; each field has `aria-invalid` and `aria-describedby`. Counts and tiles in `aria-live="polite"`; the 15-second refresh is not announced.
- Remove a step: focus moves to the next step, else **Add a step**. Struck-through price has hidden text "was", "now".

## 11. What the screens need from the server
- `clients`: the date Paid was last confirmed (for "Not checked yet"); `billing_settings`: leave out paid-online. Both are missing from the draft plan.
- This month returns, per client: state, last reminder, next step + date + reason. One preview call returns who gets a run and why not. Send now and the hourly run use the same function.
- Saving Follow-ups: a check-only call that lists clients whose dates change. A coupon price preview call.
