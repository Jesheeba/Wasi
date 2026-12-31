# Admin billing: build contract

Status: approved for build by the owner 2026-12-31 ("change them from the admin
side", full team build). Overrides `admin-coupons.md` and
`payment-followup-settings.md` where they differ. Screens: `admin-billing-ux.md`.
Rule: every setting starts as today's behaviour; only bugs B1-B6 change it.

## Bugs fixed
- B1 Any confirmed online payment clears the Unpaid countdown (client was still suspended).
- B2 Admin turning Service on clears the countdown (was suspended again in an hour).
- B3 `payment.failed` never overwrites a paid row; a success after a failure still
  gives the plan's switches and the coupon extra. "First confirmation" = atomic
  change from pending_payment/payment_failed to active.
- B4 Suspension for Unpaid needs a warning that was not `failed`, created after
  max(unpaid date, end of hold) and at least 24 h old, or "I told them". Missing:
  send it (1 day remaining) and wait. A failed one: no suspension, `cannot_warn`
  shown; retried at most once a day.
- B5 Pressing Unpaid twice keeps the first date.
- B6 Refund: store the amount; invoice is `refunded` only when fully refunded,
  else stays `paid`. A coupon on it stays used. Service is not changed; shown to admin.

## Data (migration `179_admin_billing.js`)
- `coupons`: id uuid, code unique upper, note, offer_type
  ('fixed_price','amount_off','percent_off'), offer_value int > 0, plans text[]
  (non-empty), extra_instagram_days smallint null, starts_at, ends_at null,
  once_per_client, max_uses null, enabled, created_by, created_at, updated_at.
  Seed: WASIMR10 fixed 1, all six plans, no end, not once; SIRAH1YEAR fixed 1,
  {Zeedra}, ends 2026-12-31T18:30:00Z, once.
- `feature_grants`: client_id, coupon_id, ends_at, turned_on bool, closed_at. Instagram only.
- `invoices`: list_price_inr, refunded_inr default 0.
- `offline_payments`: client_id, plan null, amount_inr, gst_inr, paid_on date,
  method ('upi','bank','cash','card','other'), reference, covers_until date, note,
  recorded_by, voided_at, void_reason, created_at.
- `payment_reminder_schedules`: moved_from date, moved_to date (null = skipped), missed_move date.
- `billing_settings` (one row): joining_day_reminder true, skip_new_days 0,
  skip_paid_ahead false, steps jsonb [{"days":3,"kind":"warning"}],
  suspend_enabled true, suspend_after_days 5, online_grace_days 3, online_warning false.
- `clients`: payment_hold_until date, billing_reminders bool default true,
  payment_last_step_day smallint default 0, payment_told_at timestamptz,
  paid_confirmed_on date, paid_undo jsonb (admin only: no grant, never in an answer).
  Except paid_undo, add to SAFE_COLUMNS AND grant select to wasi_app.
- New tables are admin only: no wasi_app grant.

## Rules
- Coupon price = one function for preview, coupon check and order. Total (with GST)
  after discount, never below Rs 1; GST share in proportion, whole rupees.
- Coupon refused with its own message: unknown, off, not started, ended, wrong plan,
  used on this account, all uses taken, already paid more than 35 days ahead.
- max_uses: lock the coupon row; count paid + orders opened in the last 30 min.
  Money already paid is always honoured. Same client + plan + coupon + amount with
  an open order under 30 min old: reuse that order.
- Used coupon: code, offer, plans, extra locked; dates, limits, note, on/off
  editable. Delete only if never on any invoice.
- Coupon extra: starts at first confirmation. turned_on = Instagram was off before
  and the plan lacks it. At the end switch off only if turned_on, still on, and the
  current plan lacks it. An admin using the Instagram switch closes the grant. Leaving a
  plan (or separately paid channel) with Instagram while the days run keeps it on, and
  the grant then switches it off at its end.
  Refused when the plan already includes Instagram, and for API-only plans.
- Schedule: due on moved_to instead of moved_from; other months normal. Move
  refused if in the past, after that run was done, or on/after the following normal
  run. Editing day/time clears a move. One run per cycle. A moved date that passed
  without its run is shown as missed, also after the next one is changed; its old date
  never comes back.
- Who gets a reminder: ONE function used by schedule, joining day, send now and
  preview. Left out, with reason: on_hold, reminders_off, marked `no_phone`,
  already_today, and if set: paid_ahead (online or offline cover), new_account
  (first payment, else activated_at, else created_at).
- Steps: 1-4 messages, days 1-60 ascending and unique, kind reminder/warning; with
  suspension on, at least one warning before suspend_after_days. A step never
  repeats in one countdown; if several are overdue send only the latest. A client warned
  before this release (payment_warning_sent_at set, no step stored) counts as done for day 3.
- One reminder a day per client: a reminder step on a day the monthly one went out is done
  without a second message. A failed one is not tried again by itself that day (the
  joining-day step included); Send now may. An admin date on the joining day takes its place.
- Hold (`payment_hold_until`, last day included, IST, max 60 days ahead): no
  reminders, steps or suspension, online renewal check included.
- Online grace: `online_grace_days` everywhere (banner, Hub API paid_until).
  online_warning on: one warning when the grace starts, not to API-only accounts.
- Offline payment: saving marks Paid (same effects as today's Paid button) and
  clears a hold; covers_until counts in paid_ahead and `nextPeriodStart`; when it
  passes, "Due" is shown, nothing automatic. Never deleted.
- Void (needs a reason) and Undo Paid put back what that Paid had changed: the Unpaid
  countdown, extra time and the online renewal check (`clients.paid_undo`). Service is
  not switched off at that moment; the next hourly check follows the normal dates. Undone
  on a later day, an unpaid client is warned again before switch-off. Not put back when
  something newer was decided (Unpaid, extra time, Service switched, paid online) or a
  later Paid still counts. Paid pressed twice in a month is one Paid.
- Every change to a client's billing locks the client row and reads it again first (lock
  order: client, coupon, invoice), the hourly renewal check included.
- Service switched on by an admin during a countdown also writes `unpaid_countdown_cleared`.
- Unpaid stays a person's click. Plan prices are shown read-only.

## API (all /api/admin/billing, full + billing roles; every write in audit_log)
- GET /overview -> { counts:{all,check,paid,unpaid,hold,off,cannot_warn}, sender_ok, missed:[{schedule_id,on}], rows:[{
  id,name,status,plan,payment_status,state('check'|'paid'|'unpaid'|'hold'|'cannot_warn'|'off'|'trial'),cover_ended bool,
  source('online'|'offline'|null),paid_until,unpaid_since,hold_until,billing_reminders,
  last_message:{kind,status,at,error}|null,next_action:{kind,on}|null,refund_note|null}] }
- POST /clients/:id/{hold {until|null}, reminders {enabled}, told {}, undo-paid {}}
  Paid/Unpaid: existing POST /api/clients/:id/payment-status {paid}.
- GET|POST /offline-payments[?clientId], POST /offline-payments/:id/void {reason}
  undo-paid answers {ok, restored, note}; void answers the payment + {restored, note}.
  note: one or two finished sentences for the admin (what happens to this client now), or null.
- GET /schedules -> rows + {next_run_at, moved_from, moved_to}; POST; PATCH /:id
  {enabled?,day_of_month?,send_hour?}; DELETE /:id; POST /:id/move {date|null};
  DELETE /:id/move
- GET /audience?at=YYYY-MM-DD -> { included:[{id,name,phone}], left_out:[{id,name,reason}] }
- GET|PUT /settings (whole object, validated); PUT ?check=1 saves nothing and returns {changes:[{id,name,what('service_off'|'warning'),was,now}]}
- GET /coupons -> [{...coupon,status('scheduled'|'live'|'ended'|'used_up'|'off'),uses,revenue_inr,discount_inr}];
  POST; PATCH /:id; DELETE /:id; GET /:id/uses
- POST /coupons/preview {offer_type,offer_value,plans} -> [{plan,price_inr,you_pay_inr}]
- GET /plans -> [{id,price_inr,gst_inr,whatsapp,instagram,partner_app_id}]
- Old /payment-notifications routes keep working (log, send now uses the audience).
Dates on the wire: YYYY-MM-DD in IST for date-only (coupon starts_on/ends_on, both
included). Errors: 400 { error, field? } in plain words.

## Not in this release
Rs 0 coupons (Rs 1 is the minimum), WhatsApp as an extra, editable plan prices
(public price is in four other places), automatic Unpaid, refunds from admin,
changing message wording (Meta approval).

## Agreed after the screen design (wins over admin-billing-ux.md)
- "Paid" state = `paid_confirmed_on` in this IST month, or an online/offline payment
  covering today. Otherwise `check` ("Not checked yet"). Never starts anything.
- Paid pressed, offline payment saved, or online payment confirmed sets paid_confirmed_on.
- Give more days on an account auto-switched off for non-payment turns service back on
  (flag cleared, countdown kept); after the hold, B4 applies before it goes off again.
- No reminders stops monthly and joining-day reminders only, not the Unpaid follow-up.
- Warning steps are refused while suspension is off.
- A missed run: `missed_on` on the schedule (a due day that passed without a run, last 7
  days only). POST /payment-notifications/send-reminders {confirm, schedule_id?} marks it done.
- Record payment: row menu + Client Detail (list, add, void). Paid stays one click.
- Follow-ups form adds the switch "Send a WhatsApp warning when the wait starts" (online_warning, off).
- Coupon extra: None / Instagram only. No Rs 0: a coupon that brings a plan under Rs 1 charges Rs 1.
- Up to 4 steps. No 409 screens: last save wins, both in the audit log.

## API clarifications (final)
- The new list is GET /api/admin/billing/month (GET /billing/overview already exists and
  keeps feeding Subscriptions, unchanged). Rows also carry paid_confirmed_on, trial_ends_at
  and off_since (null when not known).
- /audience left_out[].reason is finished text as in the screen design.
- /coupons/:id/uses -> [{client_id,client_name,plan,paid_inr,paid_at,extra_ends_at|null,extra_open}].
- /schedules rows also carry missed_on, last_run_on, last_run_summary. Skipped = moved_from set, moved_to null.
- Coupon wire fields: starts_on, ends_on (YYYY-MM-DD IST, both included), otherwise the column
  names. 400 {error, field} uses the same names. Offline payments: column names.

## With fair plan changes (merged 2026-12-31)
- `planQuote.js` decides the price for the CRM and signup, read again under the client row when the order is opened. Partner pay links keep the full plan price (`planQuote.fullMonth`).
- A coupon is for a full month (new, renew, one channel alone), never for an upgrade. No free extra on a channel paid alone.
- An open order is given back only for the same purchase: also the same `addon_channel` and upgrade end date.
- A channel paid on its own is not the account's plan: it is left out of `/month`, `online_until`, "joined" and the Unpaid follow-up. Paying it does not mark the account Paid. It ends by `online_grace_days` and extra time, alone.
- Coupon limits are checked again when an order is paid. Over the limit (used on this account, all uses paid, more than 35 days ahead): days in proportion to the money, at least 1, no free extra, audit `coupon_over_limit`. The money is never refused. Within the limits: the full month, also when the coupon has ended since.
- Coupon tries: 20 per account in 15 minutes, for the check and a checkout with a code together.
