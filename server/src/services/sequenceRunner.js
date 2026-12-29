// MC-5 sequence poller (build-docs/features/mc-5-sequences.md). Same shape as
// flowRunner / forwardRunner: setInterval tick, atomic claim (CTE, SKIP
// LOCKED, leased), one try/catch per row, privileged pool scoped by client_id.
// Tests call processEnrolment(row) directly with rows this tick never claims
// (CLAUDE.md: live background workers poll the shared database).
const { pool } = require('../db/pool');
const sequencesRepo = require('../repositories/sequencesRepo');
const contactsRepo = require('../repositories/contactsRepo');
const chatsRepo = require('../repositories/chatsRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const contactAttributeValuesRepo = require('../repositories/contactAttributeValuesRepo');
const messagingService = require('./messagingService');
const igAutomation = require('./igAutomation');
const { resolveParamValues, buildTemplateComponents } = require('../utils/templateParamMapping');

const { MessagingError } = messagingService;
const TICK_MS = 30000;
const BATCH_SIZE = 25;
const HOUR = 3600000;
const OVERDUE_MS = 24 * HOUR;
const MAX_TRIES = 3;
const IST_OFFSET = 5.5 * HOUR;

// Send windows are hours in India time (same clock as the flow condition step).
// Returns null when `now` is inside the window (or there is none), else the
// next window start.
function nextWindowStart(step, now) {
  const start = step.window_start_hour;
  const end = step.window_end_hour;
  if (start == null || end == null) return null;
  const ist = new Date(now.getTime() + IST_OFFSET);
  const hour = ist.getUTCHours();
  if (hour >= start && hour < end) return null;
  const startToday = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), start) - IST_OFFSET;
  return new Date(hour < start ? startToday : startToday + 24 * HOUR);
}

const at = (now, ms) => new Date(now.getTime() + ms);

// Moves past `step`: the next step is due its delay from now; none left = completed.
async function advance(row, step, now) {
  const next = await sequencesRepo.findStep(pool, row.client_id, row.sequence_id, step.position + 1);
  await sequencesRepo.setEnrolment(pool, row.client_id, row.id, next
    ? { next_position: next.position, next_due_at: at(now, next.delay_minutes * 60000), attempts: 0, reason: null }
    : { status: 'completed', next_due_at: null, attempts: 0, reason: null });
}

const stop = (row, reason) => sequencesRepo.setEnrolment(pool, row.client_id, row.id, { status: 'stopped', next_due_at: null, reason });
const pause = (row, reason) => sequencesRepo.setEnrolment(pool, row.client_id, row.id, { status: 'paused', next_due_at: null, reason });
const later = (row, when, fields = {}) => sequencesRepo.setEnrolment(pool, row.client_id, row.id, { next_due_at: when, ...fields });

async function sendStep(row, step, contact) {
  const template = await messageTemplatesRepo.findByNameAndClient(pool, row.client_id, step.template_name);
  if (!template) throw new MessagingError(`Template "${step.template_name}" no longer exists.`, 'template_not_approved');
  const chat = await chatsRepo.findOrCreateByContact(pool, row.client_id, contact);
  let attributes = {};
  if (Object.values(step.param_mappings || {}).some((m) => m.source === 'contact_attribute')) {
    const values = await contactAttributeValuesRepo.listForContact(pool, row.client_id, contact.id);
    attributes = Object.fromEntries(values.map((v) => [v.attributeId, v.value]));
  }
  return messagingService.sendChatMessage(pool, row.client_id, chat, {
    type: 'template',
    templateName: step.template_name,
    templateLanguage: template.language,
    templateComponents: buildTemplateComponents(template, resolveParamValues(step.param_mappings, contact, attributes)),
    retryTransient: false, // this runner retries on its own schedule
  });
}

// One claimed enrolment. `row.due_at` is when the step was due (before the lease).
async function processEnrolment(row, now = new Date()) {
  const sequence = await sequencesRepo.findById(pool, row.client_id, row.sequence_id);
  if (!sequence || sequence.status === 'archived') return stop(row, 'Sequence archived');
  if (sequence.status !== 'active') return later(row, at(now, HOUR)); // paused or draft: hold

  const step = await sequencesRepo.findStep(pool, row.client_id, row.sequence_id, row.next_position);
  if (!step) return sequencesRepo.setEnrolment(pool, row.client_id, row.id, { status: 'completed', next_due_at: null });

  const contact = await contactsRepo.findById(pool, row.client_id, row.contact_id);
  if (!contact) return stop(row, 'Contact deleted');
  if (contact.opt_in_status === 'opted_out') return stop(row, 'Contact opted out');

  // Down for a day: skip, never send a backlog burst.
  const dueAt = new Date(row.due_at || row.next_due_at || now);
  if (now - dueAt > OVERDUE_MS) {
    await sequencesRepo.markSend(pool, row.client_id, row.id, step.id, { status: 'skipped', error: 'More than 24 hours overdue' });
    return advance(row, step, now);
  }
  const windowStart = nextWindowStart(step, now);
  if (windowStart) return later(row, windowStart);

  // Already sent, skipped or in flight elsewhere: never send it again.
  if (!(await sequencesRepo.claimSend(pool, row.client_id, row.id, step.id))) return advance(row, step, now);

  try {
    const message = await sendStep(row, step, contact);
    await sequencesRepo.markSend(pool, row.client_id, row.id, step.id, { status: 'sent', messageId: message?.id || null });
    return advance(row, step, now);
  } catch (err) {
    const code = err instanceof MessagingError ? err.code : null;
    await sequencesRepo.markSend(pool, row.client_id, row.id, step.id, { status: 'failed', error: err.message });
    if (code === 'contact_opted_out') return stop(row, 'Contact opted out');
    if (code === 'contact_blocked') return stop(row, 'Contact blocked');
    // Needs a person: approve the template, record consent or switch GIFs on, then resume.
    if (code === 'template_not_approved' || code === 'gif_not_available' || code === 'consent_required') return pause(row, err.message);
    const attempts = (row.attempts || 0) + 1;
    if (attempts >= MAX_TRIES) {
      await sequencesRepo.markSend(pool, row.client_id, row.id, step.id, { status: 'skipped', error: `Skipped after ${MAX_TRIES} tries: ${err.message}` });
      return advance(row, step, now);
    }
    return later(row, at(now, HOUR), { attempts, reason: `Retrying: ${err.message}` });
  }
}

async function tick() {
  // Instagram reminders share this 30 s tick (instagram-ready-made.md).
  await igAutomation.sendDueReminders().catch((err) => console.error('sequenceRunner: Instagram reminders failed:', err.message));
  let batch;
  try {
    batch = await sequencesRepo.claimDue(pool, BATCH_SIZE);
  } catch (err) {
    console.error('sequenceRunner: claim failed:', err.message);
    return;
  }
  for (const row of batch) {
    try {
      await processEnrolment(row);
    } catch (err) {
      // The lease expires and the row is retried; the send claim keeps a step
      // that already went out from going out again.
      console.error('sequenceRunner: enrolment', row.id, 'failed:', err.message);
    }
  }
}

let timer = null;
function start() {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
}
function stop_() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop: stop_, tick, processEnrolment, nextWindowStart };
