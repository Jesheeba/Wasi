// Billing run from admin: coupons, offline payments, reminder dates, follow-up
// settings (build-docs/features/admin-billing-spec.md). Every setting starts as
// today's behaviour. New tables are admin only: privileged pool, no wasi_app grant.
exports.up = (pgm) => {
  pgm.sql(`
    create table coupons (
      id uuid primary key default gen_random_uuid(),
      code text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
      note text,
      offer_type text not null check (offer_type in ('fixed_price', 'amount_off', 'percent_off')),
      offer_value integer not null check (offer_value > 0 and (offer_type <> 'percent_off' or offer_value <= 100)),
      plans text[] not null check (cardinality(plans) > 0),
      extra_instagram_days smallint check (extra_instagram_days between 1 and 365),
      starts_at timestamptz not null default now(),
      ends_at timestamptz,
      once_per_client boolean not null default true,
      max_uses integer check (max_uses > 0),
      enabled boolean not null default true,
      created_by text,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now(),
      check (ends_at is null or ends_at > starts_at)
    );
    -- The two codes that lived in services/coupons.js, unchanged.
    insert into coupons (code, note, offer_type, offer_value, plans, starts_at, ends_at, once_per_client)
      select 'WASIMR10', 'Moved from code', 'fixed_price', 1, array_agg(id), '2026-01-01T00:00:00+05:30'::timestamptz, null::timestamptz, false
        from plans having count(*) > 0
      union all
      select 'SIRAH1YEAR', 'Zeedra, first month Rs 1', 'fixed_price', 1, array['Zeedra'], '2026-12-21T00:00:00+05:30', '2026-12-31T18:30:00Z', true;

    create table feature_grants (
      id uuid primary key default gen_random_uuid(),
      client_id uuid not null references clients(id) on delete cascade,
      coupon_id uuid references coupons(id) on delete set null,
      ends_at timestamptz not null,
      turned_on boolean not null,
      closed_at timestamptz,
      created_at timestamptz not null default now()
    );
    create index feature_grants_open_idx on feature_grants (ends_at) where closed_at is null;

    create table offline_payments (
      id uuid primary key default gen_random_uuid(),
      client_id uuid references clients(id) on delete set null, -- money records outlive the account
      client_name text not null,
      plan text,
      amount_inr integer not null check (amount_inr > 0),
      gst_inr integer not null default 0 check (gst_inr >= 0 and gst_inr <= amount_inr),
      paid_on date not null,
      method text not null check (method in ('upi', 'bank', 'cash', 'card', 'other')),
      reference text,
      covers_until date not null check (covers_until >= paid_on),
      note text,
      recorded_by text,
      voided_at timestamptz,
      void_reason text,
      created_at timestamptz not null default now()
    );
    create index offline_payments_client_idx on offline_payments (client_id, covers_until desc);

    create table billing_settings (
      id boolean primary key default true check (id),
      joining_day_reminder boolean not null default true,
      skip_new_days smallint not null default 0 check (skip_new_days between 0 and 60),
      skip_paid_ahead boolean not null default false,
      steps jsonb not null default '[{"days":3,"kind":"warning"}]',
      suspend_enabled boolean not null default true,
      suspend_after_days smallint not null default 5 check (suspend_after_days between 2 and 90),
      online_grace_days smallint not null default 3 check (online_grace_days between 0 and 30),
      online_warning boolean not null default false,
      updated_at timestamptz not null default now()
    );
    insert into billing_settings default values;

    alter table invoices
      add column list_price_inr integer,
      add column refunded_inr integer not null default 0;
    create index invoices_coupon_idx on invoices (coupon_code) where coupon_code is not null;

    alter table payment_reminder_schedules add column moved_from date, add column moved_to date,
      add column missed_move date; -- a moved date that passed without its run, kept when the move is replaced

    alter table clients
      add column payment_hold_until date,
      add column billing_reminders boolean not null default true,
      add column payment_last_step_day smallint not null default 0,
      add column payment_told_at timestamptz,
      add column paid_confirmed_on date,
      add column paid_undo jsonb; -- what Paid changed, to put back (renewalCheck.js). Admin only: no grant.
    -- Accounts already warned must not be warned again for the same step.
    update clients set payment_last_step_day = 3 where payment_warning_sent_at is not null;
    grant select (payment_hold_until, billing_reminders, payment_last_step_day, payment_told_at, paid_confirmed_on) on clients to wasi_app;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    do $$ begin
      if exists (select 1 from offline_payments) then raise exception 'offline_payments has rows: export them before rolling back'; end if;
    end $$;
    alter table clients drop column payment_hold_until, drop column billing_reminders, drop column payment_last_step_day,
      drop column payment_told_at, drop column paid_confirmed_on, drop column paid_undo;
    alter table payment_reminder_schedules drop column moved_from, drop column moved_to, drop column missed_move;
    drop index invoices_coupon_idx;
    alter table invoices drop column list_price_inr, drop column refunded_inr;
    drop table billing_settings, offline_payments, feature_grants, coupons;
  `);
};
