// Webhook step (http_request, build-docs/features/mc-3-flow-steps.md, MC-3b).
// The client types a URL; the server calls it during a flow. Guards:
// - https only, no credentials in the URL, no localhost/.local/.internal names;
// - every address the host resolves to must be public, checked INSIDE the
//   request's own DNS lookup (so a host can't resolve public at check time and
//   private at connect time), and IP-literal hosts are checked directly;
// - redirects are never followed (a public URL can't bounce to an internal one);
// - 10 s timeout, 64 KB response cap;
// - header values are stored encrypted (utils/encryption.js) and never sent
//   back to the browser; request/response bodies and header values are never
//   logged - the run log keeps method, host, status and what was saved.
const https = require('https');
const dns = require('dns');
const net = require('net');
const { isPrivateIP } = require('./publicUrl');
const { encrypt, decrypt } = require('./encryption');
const { phoneOnly } = require('./waAddress');

const METHODS = ['GET', 'POST'];
const MAX_HEADERS = 10;
const MAX_SAVES = 10;
const MAX_BYTES = 64 * 1024;
const TIMEOUT_MS = 10_000;
const BLOCKED_HEADERS = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'upgrade', 'expect']);
const UNREACHABLE = 'That address is not reachable from the internet.';

// Replaceable in tests (a local http server stands in for the real target).
const transport = { request: https.request, lookup: dns.lookup, isBlocked: isPrivateIP };

const isBadHostname = (host) => host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal');

// {{customer_name}} and {{customer_phone}}, escaped for where they land.
function render(text, contact, escape) {
  return String(text || '')
    .replace(/\{\{\s*customer_name\s*\}\}/g, () => escape(contact?.name || ''))
    .replace(/\{\{\s*customer_phone\s*\}\}/g, () => escape(phoneOnly(contact?.phone)));
}
const jsonEscape = (v) => JSON.stringify(String(v)).slice(1, -1);

// Dotted path into a JSON answer: "order.status", "items.0.name".
function getPath(obj, path) {
  return String(path).split('.').reduce((v, key) => (v !== null && typeof v === 'object' ? v[key] : undefined), obj);
}

// Plain-language problems with a stored config ([] = fine). attributeIds, when
// given, also checks that every "save to" field still exists.
function checkHttpConfig(c = {}, attributeIds = null) {
  const problems = [];
  if (!METHODS.includes(c.method)) problems.push('Choose GET or POST.');
  let url = null;
  try { url = new URL(render(c.url, { name: 'x', phone: '1' }, encodeURIComponent)); } catch { /* below */ }
  if (!url || url.protocol !== 'https:') problems.push('Enter the full address, starting with https://');
  else {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (url.username || url.password) problems.push('Remove the username/password from the address; use a header instead.');
    if (isBadHostname(host) || (net.isIP(host) && isPrivateIP(host))) problems.push(UNREACHABLE);
  }
  const headers = Array.isArray(c.headers) ? c.headers : [];
  if (headers.length > MAX_HEADERS) problems.push(`At most ${MAX_HEADERS} headers.`);
  for (const h of headers) {
    const name = String(h.name || '');
    if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) problems.push(`"${name}" is not a valid header name.`);
    else if (BLOCKED_HEADERS.has(name.toLowerCase())) problems.push(`The ${name} header is set by Wasi.`);
    else if (!h.secret) problems.push(`The ${name} header has no value.`);
  }
  if (c.method === 'POST' && String(c.body || '').trim()) {
    if (String(c.body).length > 10_000) problems.push('The body is longer than 10,000 characters.');
    else {
      try { JSON.parse(render(c.body, { name: 'x', phone: '1' }, jsonEscape)); } catch { problems.push('The body is not valid JSON.'); }
    }
  }
  const saves = Array.isArray(c.save) ? c.save : [];
  if (saves.length > MAX_SAVES) problems.push(`At most ${MAX_SAVES} saved values.`);
  for (const s of saves) {
    if (!/^[A-Za-z0-9_.-]{1,200}$/.test(String(s.path || ''))) problems.push(`"${s.path || ''}" is not a valid answer path (use dots, like order.status).`);
    if (!s.attribute_id) problems.push(`Choose the contact field for "${s.path}".`);
    else if (attributeIds && !attributeIds.has(s.attribute_id)) problems.push(`The contact field for "${s.path}" no longer exists.`);
  }
  return problems;
}

// Header values arrive in plain text from the editor and are stored only as
// `secret` (encrypted). A header sent back without a value keeps the stored
// secret of the header with the same name.
function sealHeaders(incoming, stored = []) {
  const old = new Map((stored || []).map((h) => [h.name, h.secret]));
  return (Array.isArray(incoming) ? incoming : []).map((h) => {
    const name = String(h.name || '').trim();
    const value = typeof h.value === 'string' ? h.value : '';
    if (value) return { name, secret: encrypt(value) };
    return old.get(name) ? { name, secret: old.get(name) } : { name };
  });
}

// What the browser sees: header names and whether a value is saved.
function maskNode(node) {
  if (node?.type !== 'http_request') return node;
  const headers = (node.config?.headers || []).map((h) => ({ name: h.name, saved: !!h.secret }));
  return { ...node, config: { ...node.config, headers } };
}

// The DNS lookup the request itself uses: refuses any private address.
function safeLookup(hostname, options, cb) {
  transport.lookup(hostname, { all: true }, (err, addresses) => {
    if (err) return cb(err);
    if (!addresses.length || addresses.some((a) => transport.isBlocked(a.address))) {
      return cb(Object.assign(new Error(UNREACHABLE), { code: 'BLOCKED' }));
    }
    if (options && options.all) return cb(null, addresses);
    return cb(null, addresses[0].address, addresses[0].family);
  });
}

// Never throws. Returns { ok, status, json, host, error }.
function callHttp(c, contact, { timeoutMs = TIMEOUT_MS } = {}) {
  let url;
  try { url = new URL(render(c.url, contact, encodeURIComponent)); } catch { return Promise.resolve({ ok: false, error: 'The address is not valid.' }); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (url.protocol !== 'https:' || url.username || url.password) return Promise.resolve({ ok: false, host, error: 'The address must start with https:// and have no password in it.' });
  if (isBadHostname(host) || (net.isIP(host) && transport.isBlocked(host))) return Promise.resolve({ ok: false, host, error: UNREACHABLE });

  const method = METHODS.includes(c.method) ? c.method : 'GET';
  const headers = { 'User-Agent': 'Wasi-Flow/1.0', Accept: 'application/json' };
  for (const h of c.headers || []) {
    if (!h.secret || BLOCKED_HEADERS.has(String(h.name).toLowerCase())) continue;
    try { headers[h.name] = decrypt(h.secret); } catch { return Promise.resolve({ ok: false, host, error: `The saved value of the ${h.name} header can't be read; enter it again.` }); }
  }
  let body = null;
  if (method === 'POST') {
    body = render(String(c.body || '').trim() || '{}', contact, jsonEscape);
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = Buffer.byteLength(body);
  }

  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve({ host, ...r }); } };
    let req;
    try {
      req = transport.request(url, { method, headers, lookup: safeLookup }, (res) => {
        const status = res.statusCode;
        if (status >= 300 && status < 400) {
          res.resume(); req.destroy();
          return finish({ ok: false, status, error: 'The address answered with a redirect, which is not followed.' });
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BYTES) { req.destroy(); finish({ ok: false, status, error: 'The answer is larger than 64 KB.' }); } else chunks.push(chunk);
        });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
          const ok = status >= 200 && status < 300;
          finish({ ok, status, json, error: ok ? null : `The address answered ${status}.` });
        });
        res.on('error', (err) => finish({ ok: false, status, error: err.message }));
      });
    } catch (err) {
      return finish({ ok: false, error: err.message });
    }
    timer = setTimeout(() => { req.destroy(); finish({ ok: false, error: `No answer within ${Math.round(timeoutMs / 1000)} seconds.` }); }, timeoutMs);
    req.on('error', (err) => finish({ ok: false, error: err.code === 'BLOCKED' ? err.message : `Could not reach ${host}: ${err.message}` }));
    if (body) req.write(body);
    req.end();
  });
}

module.exports = {
  METHODS, MAX_BYTES, transport, render, getPath, checkHttpConfig, sealHeaders, maskNode, safeLookup, callHttp,
};
