// Every minute: brings accounts and cards into step, then sends the follow-ups
// that are due (build-docs/features/sales-leads.md). Each send is claimed
// first, so a restart or two passes at once cannot send anything twice.
const salesLeadsRepo = require('../repositories/salesLeadsRepo');
const messagesRepo = require('../repositories/salesLeadMessagesRepo');
const sender = require('./salesLeadSender');
const { SEQUENCES, fill } = require('./salesLeadTexts');

const TICK_MS = 60_000;
const HOUR = 3600_000;
const LATE_MS = 48 * HOUR; // a step this late is left out, not sent out of place
const indiaHour = (now) => new Date(now.getTime() + 5.5 * HOUR).getUTCHours();

const STAGE_OF = Object.fromEntries(Object.values(SEQUENCES).flatMap((s) => s.steps.map((step) => [step.key, s.stage])));

// The one step to send now: the latest that is due. Earlier ones that were
// missed are not sent after it.
function dueStep(steps, lead, now) {
  const lastDone = steps.reduce((n, s, i) => (lead.done.includes(s.key) ? i : n), -1);
  const age = now - new Date(lead.stage_since);
  return steps.filter((s, i) => i > lastDone && age >= s.afterHours * HOUR && age < s.afterHours * HOUR + LATE_MS).pop() || null;
}

async function sendStep(step, stage, lead) {
  const body = fill(step.text, sender.shortName(lead.name));
  const message = { key: step.key, subject: step.subject, body };
  const noEmail = sender.emailBlock(lead);
  const noWhatsapp = step.channel === 'whatsapp' ? await sender.whatsappBlock(lead, step.template) : 'email step';
  const channel = !noWhatsapp ? 'whatsapp' : !noEmail ? 'email' : null;
  if (!channel) {
    const reason = step.channel === 'whatsapp' ? `${noWhatsapp}. Email: ${noEmail}` : noEmail;
    await messagesRepo.skip(lead.id, { ...message, channel: step.channel }, reason);
    return;
  }
  const row = await messagesRepo.claim(lead.id, { ...message, channel }, { stage });
  if (row) await sender.deliver(row, lead);
}

async function tick(now = new Date()) {
  const guarded = async (what, fn) => { try { await fn(); } catch (err) { console.error(`[salesLeadRunner] ${what} failed:`, err.message); } };
  let synced = false;
  await guarded('account check', async () => { await salesLeadsRepo.syncAccounts(); synced = true; });
  await guarded('code clean-up', salesLeadsRepo.purgeCodes);
  const hour = indiaHour(now);
  // Without a fresh account check someone who just paid could be asked to pay.
  if (!synced || hour < 9 || hour >= 20) return;

  await guarded('retries', async () => {
    for (const row of await messagesRepo.claimRetries(STAGE_OF, now)) {
      await sender.deliver(row, await salesLeadsRepo.findById(row.lead_id));
    }
  });
  await guarded('follow-ups', async () => {
    const { sequences } = await messagesRepo.getSettings();
    for (const [id, { stage, steps }] of Object.entries(SEQUENCES)) {
      if (!sequences[id]) continue;
      for (const lead of await messagesRepo.followUpCandidates(stage, sequences[id], now)) {
        const step = dueStep(steps, lead, now);
        if (step) await guarded(`${step.key} for lead ${lead.id}`, () => sendStep(step, stage, lead));
      }
    }
  });
}

let timer = null;
function start() {
  if (!timer) timer = setInterval(() => tick(), TICK_MS);
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, tick, dueStep };
