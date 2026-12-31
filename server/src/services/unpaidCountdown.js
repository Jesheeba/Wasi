// Everything that makes up the Unpaid countdown, cleared by any confirmed
// payment and by an admin turning Service on (admin-billing-spec.md B1, B2).
// paid_undo too: after any of these, an earlier Paid can no longer be put back.
const UNPAID_CLEARED = Object.freeze({
  payment_status: 'paid', payment_marked_unpaid_at: null, payment_warning_sent_at: null,
  payment_last_step_day: 0, payment_told_at: null, payment_hold_until: null, paid_undo: null,
});

module.exports = { UNPAID_CLEARED };
