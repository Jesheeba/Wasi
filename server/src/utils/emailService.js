// Sends from Wasi's connected Google account (services/wasiGoogle.js), or
// through Resend when Google is not connected. Same degrade-gracefully pattern as
// metaClient.js/razorpayClient.js: with neither set up, this
// logs the email to the console instead of throwing, so password
// reset/verification/admin-invite flows are still testable end-to-end in
// dev/CI without a real email account - the link just shows up in server logs.
// headers: extra mail headers (List-Unsubscribe). idempotencyKey: Resend sends
// one mail for repeated calls with the same key, so a retry cannot double it.
// Gmail has no such key: after an error with `unsure` the mail may have gone,
// so do not send it again.
const wasiGoogle = require('../services/wasiGoogle');

const isReady = async () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM) || wasiGoogle.ready();

async function sendEmail({ to, subject, html, replyTo, headers, idempotencyKey }) {
  if (await wasiGoogle.ready()) {
    await wasiGoogle.sendMail({ to, subject, html, replyTo, headers });
    return { sent: true };
  }
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.log(`[emailService] email is not set up - would have sent to ${to}: "${subject}"\n${html}`);
    return { sent: false, reason: 'not_configured' };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: JSON.stringify({
      // Matches .env.example's own placeholder exactly - previously drifted
      // ('noreply@example.com' here vs 'noreply@yourdomain.com' there),
      // harmless while EMAIL_FROM is always meant to be overridden, but
      // worth keeping the two in sync rather than two different-looking
      // placeholders for the same unset case.
      from: process.env.EMAIL_FROM || 'Wasi CRM <noreply@yourdomain.com>',
      to,
      subject,
      html,
      reply_to: replyTo, // left out of the JSON when undefined
      headers,
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data?.message || `Resend API error (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return { sent: true };
}

module.exports = { sendEmail, isReady };
