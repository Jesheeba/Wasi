// The numbers on Admin > Leads > Report (build-docs/features/sales-leads.md).
// Counted from the cards' history, so a card that moved on still counts.
const { pool } = require('../db/pool');

async function report(days) {
  const [{ rows: [r] }, { rows: sources }, { rows: messages }] = await Promise.all([
    pool.query(
      `with moves as (
         select lead_id, type, created_at, coalesce(detail ->> 'to', detail ->> 'stage') as stage
           from sales_lead_events where type in ('created', 'stage', 'call_requested', 'call_booked', 'account_paid')
       ), entered as (
         select lead_id, stage, min(created_at) as at from moves
          where type in ('created', 'stage') and created_at > now() - make_interval(days => $1) group by 1, 2
       )
       select
         (select count(*) from sales_leads where created_at > now() - make_interval(days => $1))::int as new_leads,
         count(*) filter (where e.stage = 'didnt_book')::int as a_total,
         count(*) filter (where e.stage = 'didnt_book' and exists (select 1 from moves m where m.lead_id = e.lead_id and m.type in ('call_requested', 'call_booked') and m.created_at >= e.at))::int as a_ok,
         count(*) filter (where e.stage = 'signed_up')::int as s_total,
         count(*) filter (where e.stage = 'signed_up' and exists (select 1 from moves m where m.lead_id = e.lead_id and (m.type = 'account_paid' or m.stage = 'won') and m.created_at >= e.at))::int as s_ok,
         count(*) filter (where e.stage = 'not_attended')::int as c_total,
         count(*) filter (where e.stage = 'not_attended' and exists (select 1 from moves m where m.lead_id = e.lead_id and (m.type in ('call_requested', 'call_booked') or m.stage = 'demo_done') and m.created_at >= e.at))::int as c_ok,
         count(*) filter (where e.stage = 'demo_done')::int as d_total,
         count(*) filter (where e.stage = 'demo_done' and exists (select 1 from moves m where m.lead_id = e.lead_id and m.stage = 'won' and m.created_at >= e.at))::int as d_ok,
         (select count(distinct lead_id) from entered where stage in ('demo_done', 'not_attended'))::int as demos_total
       from entered e`, [days]),
    pool.query(
      `select source, count(*)::int as leads, count(*) filter (where stage = 'won')::int as won
         from sales_leads where created_at > now() - make_interval(days => $1) group by source order by leads desc, source`, [days]),
    pool.query(
      `select split_part(key, '#', 1) as key, channel, count(*) filter (where status in ('sent', 'delivered', 'read'))::int as sent,
              count(*) filter (where status = 'read')::int as read,
              count(*) filter (where status in ('failed', 'skipped'))::int as not_sent
         from sales_lead_messages where created_at > now() - make_interval(days => $1) group by 1, 2 order by 1, 2`, [days]),
  ]);
  return {
    days,
    new_leads: r.new_leads,
    rates: [
      { id: 'A', label: 'Started the demo form, then picked a time', total: r.a_total, ok: r.a_ok },
      { id: 'S', label: 'Signed up, then paid', total: r.s_total, ok: r.s_ok },
      { id: 'attended', label: 'Demo took place', total: r.demos_total, ok: r.d_total },
      { id: 'C', label: 'Missed the demo, then came back', total: r.c_total, ok: r.c_ok },
      { id: 'D', label: 'Had the demo, then became a customer', total: r.d_total, ok: r.d_ok },
    ],
    sources,
    messages,
  };
}

module.exports = { report };
