// Every minute: flags login codes Meta never reported as delivered and tells
// the account's webhook (build-docs/features/undelivered-login-codes.md).
// Privileged pool and start/stop, like messageRetryRunner.
const { pool } = require('../db/pool');
const wabasRepo = require('../repositories/wabasRepo');
const undeliveredCodesRepo = require('../repositories/undeliveredCodesRepo');

const TICK_MS = 60_000;

async function notify(row) {
  const waba = await wabasRepo.findByClientId(row.client_id);
  if (!waba) return;
  // Required lazily: metaWebhook.js pulls in the whole WhatsApp pipeline.
  const { enqueueForwards } = require('../routes/metaWebhook');
  await enqueueForwards(waba, 'message.undelivered', {
    message_id: row.meta_message_id,
    wasi_message_id: row.id,
    to: row.phone,
    template: row.template,
    sent_at: row.sent_at,
    reason: 'delivery_not_confirmed',
  });
}

async function tick() {
  let rows = [];
  try {
    rows = await undeliveredCodesRepo.claimOverdue(pool);
  } catch (err) {
    console.error('[undeliveredCodesRunner] check failed:', err.message);
    return;
  }
  for (const row of rows) {
    try {
      await notify(row);
    } catch (err) {
      console.error(`[undeliveredCodesRunner] could not forward message ${row.id}:`, err.message);
    }
  }
}

let timer = null;
function start() {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
}
function stop() {
  clearInterval(timer);
  timer = null;
}

module.exports = { start, stop, tick };
