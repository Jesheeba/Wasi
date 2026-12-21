#!/usr/bin/env node
// Switches "Connect with Wasi" on for a partner app (build-docs/features/partner-connect.md)
// and sets where it may send tenants back to and receive webhooks.
//
//   node scripts/create-partner-app.js --id=zeedra --name=Zeedra \
//     --redirect=https://app.zeedra.in/api/wasi/callback --webhook-host=app.zeedra.in
//
//   --redirect and --webhook-host may be repeated. Re-running replaces both
//   lists and issues a NEW secret: the partner's old secret stops working.
//   --keep-secret updates only the lists.
//
// The secret is printed once, here, and never stored (only its sha256 is).
// Give it to the partner over a private channel; never paste it into chat
// tools, tickets or logs. Runs through src/db/pool.js's production guard.
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const crypto = require('crypto');
const { pool } = require('../src/db/pool');

function parseArgs(argv) {
  const out = { redirects: [], hosts: [], keepSecret: false };
  for (const arg of argv) {
    const [key, ...rest] = arg.replace(/^--/, '').split('=');
    const value = rest.join('=');
    if (key === 'id') out.id = value;
    else if (key === 'name') out.name = value;
    else if (key === 'redirect') out.redirects.push(value);
    else if (key === 'webhook-host') out.hosts.push(value);
    else if (key === 'keep-secret') out.keepSecret = true;
    else throw new Error(`Unknown option --${key}`);
  }
  if (!/^[a-z0-9_-]{2,40}$/.test(out.id || '')) throw new Error('--id must be 2-40 lowercase letters, digits, - or _');
  if (!out.name) throw new Error('--name is required');
  if (!out.redirects.length) throw new Error('at least one --redirect is required');
  for (const r of out.redirects) {
    const url = new URL(r);
    if (url.protocol !== 'https:' || url.hash) throw new Error(`--redirect must be https with no #fragment: ${r}`);
  }
  for (const h of out.hosts) if (!/^[a-z0-9.-]+$/i.test(h)) throw new Error(`--webhook-host is a host name only: ${h}`);
  return out;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const secret = opts.keepSecret ? null : `wps_${crypto.randomBytes(32).toString('hex')}`;
  const secretHash = secret && crypto.createHash('sha256').update(secret).digest('hex');
  const { rows: [row] } = await pool.query(
    `insert into partner_apps (id, name, secret_hash, redirect_uris, webhook_hosts)
     values ($1, $2, $3, $4, $5)
     on conflict (id) do update set name = $2, redirect_uris = $4, webhook_hosts = $5,
       secret_hash = coalesce($3, partner_apps.secret_hash)
     returning id, secret_hash is not null as enabled`,
    [opts.id, opts.name, secretHash, opts.redirects, opts.hosts]);
  console.log(`Partner app "${row.id}" saved. Connect is ${row.enabled ? 'ON' : 'OFF (no secret yet: run without --keep-secret)'}.`);
  if (secret) console.log(`\nSecret (shown once, store it now):\n${secret}\n`);
}

main()
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(() => pool.end());
