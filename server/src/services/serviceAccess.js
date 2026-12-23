// Which client statuses may use Wasi. A blocked client keeps login and
// billing (so they can pay) and nothing else - app routes, the Hub API and
// the AI assistant all check this one function.
//   pending_setup - signed up, never paid
//   suspended     - service turned off (admin, or non-payment)
// payment_confirmed, active and trial (a partner tenant's 7 free days,
// partner-trial.md; ended by paymentReminderRunner) are allowed. Admin's Service toggle sets
// 'active', which is how an offline-paying or trial client is let in.
const BLOCKED = {
  pending_setup: 'payment_required',
  suspended: 'subscription_suspended',
};

function serviceBlockReason(status) {
  return BLOCKED[status] || null;
}

// For SQL filters: the background runners hold a blocked client's work
// (automation-fix-plan.md A2) by leaving it out of their claims.
const BLOCKED_STATUSES = Object.keys(BLOCKED);

// The send-time check (messagingService.sendChatMessage). db is the caller's
// connection; wasi_app may read clients.status.
async function accountBlockReason(db, clientId) {
  const { rows } = await db.query('select status from clients where id = $1', [clientId]);
  return rows[0] ? serviceBlockReason(rows[0].status) : 'payment_required';
}

module.exports = { serviceBlockReason, accountBlockReason, BLOCKED_STATUSES };
