// Coupons in admin (build-docs/features/admin-billing-spec.md). Mounted inside
// /api/admin/billing, which already checks the admin login and role.
const { Router } = require('express');
const { z } = require('zod');
const { pool } = require('../db/pool');
const couponsRepo = require('../repositories/couponsRepo');
const plansRepo = require('../repositories/plansRepo');
const auditLogRepo = require('../repositories/auditLogRepo');
const coupons = require('../services/coupons');
const { inTransaction } = require('../utils/transaction');
const { asyncHandler } = require('../utils/asyncHandler');
const { uuid } = require('../utils/validate');
const { istDate, istInstant, addDays, isDate } = require('../utils/istDate');

const router = Router();
const MAX = 1_000_000;

const flag = z.boolean({ message: 'Choose on or off.' });
const day = z.string().refine((v) => isDate(v) && v.startsWith('20'), 'Enter a real date.');
const VALUE_ERROR = { percent_off: 'Enter a percent from 1 to 100.' };
const AMOUNT_ERROR = 'Enter an amount above 0, in whole rupees.';
const offerShape = {
  offer_type: z.enum(['fixed_price', 'amount_off', 'percent_off'], { message: 'Choose what the coupon gives.' }),
  offer_value: z.any(),
  plans: z.array(z.string(), { message: 'Tick at least one plan.' }).min(1, 'Tick at least one plan.').max(50).transform((p) => [...new Set(p)]),
};
const checkOffer = (o, ctx) => {
  if (!Number.isInteger(o.offer_value) || o.offer_value < 1 || o.offer_value > (o.offer_type === 'percent_off' ? 100 : MAX)) {
    ctx.addIssue({ code: 'custom', path: ['offer_value'], message: VALUE_ERROR[o.offer_type] || AMOUNT_ERROR });
  }
};
const offerSchema = z.object(offerShape).superRefine(checkOffer);
const DAYS_ERROR = 'Enter 1 to 365 days.';
const USES_ERROR = 'Enter a whole number above 0, or leave it empty for no limit.';
const CODE_ERROR = 'Enter a code with 3 to 20 letters and numbers.';
const couponSchema = z.object({
  code: z.string({ message: CODE_ERROR }).transform(couponsRepo.normalize).refine((c) => /^[A-Z0-9]{3,20}$/.test(c), CODE_ERROR),
  note: z.string().trim().max(200, 'Keep the note under 200 letters.').nullish().transform((v) => v || null),
  ...offerShape,
  extra_instagram_days: z.number({ message: DAYS_ERROR }).int(DAYS_ERROR).min(1, DAYS_ERROR).max(365, DAYS_ERROR).nullish().transform((v) => v ?? null),
  starts_on: day,
  ends_on: day.nullish().transform((v) => v ?? null),
  once_per_client: flag.default(true),
  max_uses: z.number({ message: USES_ERROR }).int(USES_ERROR).min(1, USES_ERROR).max(MAX, USES_ERROR).nullish().transform((v) => v ?? null),
  enabled: flag.default(true),
}).superRefine((c, ctx) => {
  checkOffer(c, ctx);
  if (c.ends_on && c.ends_on < c.starts_on) ctx.addIssue({ code: 'custom', path: ['ends_on'], message: 'The last day must be on or after the first day.' });
});

class FieldError extends Error {
  constructor(message, field) { super(message); this.field = field; }
}

function parse(schema, body) {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new FieldError(issue.message, issue.path[0]);
}

// The plan rows a coupon names; refuses unknown ones and an extra they cannot use.
function plansOf({ plans, extra_instagram_days: extra }, all) {
  return plans.map((id) => {
    const plan = all.find((p) => p.id === id);
    if (!plan) throw new FieldError(`There is no plan called ${id}.`, 'plans');
    if (extra && plan.instagram) throw new FieldError(`${id} already includes Instagram. Remove the free extra or untick this plan.`, 'extra_instagram_days');
    if (extra && plan.api_only) throw new FieldError(`${id} accounts cannot use Instagram. Remove the free extra or untick this plan.`, 'extra_instagram_days');
    return plan;
  });
}

// Dates on the wire are India days, both included; ends_at is the start of
// the day after the last one.
const toRow = ({ starts_on: from, ends_on: to, ...c }) => ({
  ...c, starts_at: istInstant(from), ends_at: to ? istInstant(addDays(to, 1)) : null,
});

function status(c) {
  if (!c.enabled) return 'off';
  if (c.ended) return 'ended';
  if (c.max_uses && c.uses >= c.max_uses) return 'used_up';
  return c.not_started ? 'scheduled' : 'live';
}

// locked: on an invoice, paid or not, so what it gives can no longer change
// and it cannot be deleted.
function toWire({ starts_at: from, ends_at: to, not_started, ended, on_invoice: locked, ...c }) {
  return {
    ...c, starts_on: istDate(from), ends_on: to ? istDate(new Date(to.getTime() - 1)) : null, locked,
    status: status({ ...c, not_started, ended }),
  };
}

const LOCKED = ['code', 'offer_type', 'offer_value', 'plans', 'extra_instagram_days'];
const same = (a, b) => JSON.stringify(Array.isArray(a) ? [...a].sort() : a) === JSON.stringify(Array.isArray(b) ? [...b].sort() : b);
const show = (v) => (v === null ? 'none' : Array.isArray(v) ? v.join(', ') : String(v));

// Runs a route and answers its field errors.
const route = (fn) => asyncHandler(async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof FieldError) return res.status(400).json({ error: err.message, field: err.field });
    if (err.code === '23505') return res.status(400).json({ error: `${couponsRepo.normalize(req.body.code)} already exists.`, field: 'code' });
    throw err;
  }
});
const audit = (req, action, target) => auditLogRepo.record({ actor_type: 'admin', actor_id: req.adminId, action, target });

router.get('/plans', route(async (req, res) => {
  res.json((await plansRepo.list()).map((p) => ({
    id: p.id, price_inr: p.price_inr, gst_inr: p.gst_inr, whatsapp: p.whatsapp, instagram: p.instagram, partner_app_id: p.partner_app_id, api_only: p.api_only,
  })));
}));

router.get('/coupons', route(async (req, res) => {
  res.json((await couponsRepo.list(pool)).map(toWire));
}));

router.post('/coupons/preview', route(async (req, res) => {
  const offer = parse(offerSchema, req.body);
  res.json(plansOf(offer, await plansRepo.list()).map((p) => ({
    plan: p.id, price_inr: coupons.planTotal(p), you_pay_inr: coupons.discountedPrice(p, offer).amountInr,
  })));
}));

router.post('/coupons', route(async (req, res) => {
  const coupon = parse(couponSchema, { starts_on: istDate(new Date()), ...req.body });
  plansOf(coupon, await plansRepo.list());
  const id = await couponsRepo.create(pool, toRow(coupon), req.adminId);
  await audit(req, 'coupon_created', `${id}: ${coupon.code}`);
  res.status(201).json(toWire(await couponsRepo.findWithUsage(pool, id)));
}));

router.param('id', (req, res, next, id) => (uuid.safeParse(id).success ? next() : res.status(404).json({ error: 'Not found' })));

router.patch('/coupons/:id', route(async (req, res) => {
  const { id } = req.params;
  const plans = await plansRepo.list(); // before the transaction: it takes its own connection
  const saved = await inTransaction(async (db) => {
    // The lock is the one checkout takes, so "not used yet" stays true until saved.
    if (!await couponsRepo.lockById(db, id)) return null;
    const row = await couponsRepo.findWithUsage(db, id);
    const old = toWire(row);
    const coupon = parse(couponSchema, { ...old, ...req.body });
    const changed = Object.keys(coupon).filter((k) => !same(coupon[k], old[k]));
    const locked = old.locked && changed.find((k) => LOCKED.includes(k));
    if (locked) {
      throw new FieldError('Clients have already used or opened a payment with this code, so the code, offer, plans and extra are fixed. Make a new coupon for a different offer.', locked);
    }
    if (changed.includes('plans') || changed.includes('extra_instagram_days')) plansOf(coupon, plans);
    if (changed.includes('max_uses') && coupon.max_uses && coupon.max_uses < row.uses) {
      throw new FieldError(`It was already used ${row.uses} time${row.uses === 1 ? '' : 's'}. Enter ${row.uses} or more.`, 'max_uses');
    }
    const next = toRow(coupon);
    // An unchanged day keeps its exact time.
    if (!changed.includes('starts_on')) next.starts_at = row.starts_at;
    if (!changed.includes('ends_on')) next.ends_at = row.ends_at;
    if (changed.includes('enabled') && coupon.enabled && next.ends_at && next.ends_at <= new Date()) {
      throw new FieldError('This coupon has ended. Change the last day first.', 'ends_on');
    }
    if (changed.length) await couponsRepo.update(db, id, next);
    return { code: coupon.code, changes: changed.map((k) => `${k} ${show(old[k])} -> ${show(coupon[k])}`) };
  });
  if (!saved) return res.status(404).json({ error: 'Not found' });
  if (saved.changes.length) await audit(req, 'coupon_updated', `${id}: ${saved.code}: ${saved.changes.join('; ')}`);
  res.json(toWire(await couponsRepo.findWithUsage(pool, id)));
}));

router.delete('/coupons/:id', route(async (req, res) => {
  const { id } = req.params;
  const deleted = await inTransaction(async (db) => {
    if (!await couponsRepo.lockById(db, id)) return null;
    const row = await couponsRepo.findWithUsage(db, id);
    if (row.on_invoice) throw new FieldError('This code is on a payment, so it cannot be deleted. Switch it off instead.');
    await couponsRepo.remove(db, id);
    return row;
  });
  if (!deleted) return res.status(404).json({ error: 'Not found' });
  await audit(req, 'coupon_deleted', `${id}: ${deleted.code}`);
  res.json({ ok: true });
}));

router.get('/coupons/:id/uses', route(async (req, res) => {
  if (!await couponsRepo.findWithUsage(pool, req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json(await couponsRepo.listUses(pool, req.params.id));
}));

module.exports = router;
