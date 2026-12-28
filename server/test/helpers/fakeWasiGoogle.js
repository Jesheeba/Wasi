// A fake Google for Wasi's own calendar and mailbox: events, busy times, mail.
// fetch(url, opts) answers, or returns null when the address is not Google's.
const SCOPE = 'https://www.googleapis.com/auth/';
const reply = (status, body) => ({ ok: status < 400, status, json: async () => { if (body === null) throw new SyntaxError('empty'); return body; } });
const refuse = (status, message, code) => reply(status, { error: { message, status: code } });

function fakeWasiGoogle() {
  const g = {
    scopes: ['calendar.events', 'calendar.freebusy', 'gmail.send'], email: 'support@wasi.local',
    events: new Map(), busy: [], mail: [], calls: [], revoked: [], refreshFails: null,
    fail: {}, // { create | move | remove | mail | busy: 'lost' | 'down' | 'refused' }
  };
  let tokens = 0;
  g.expired = new Set();
  const broken = (what) => {
    const mode = g.fail[what];
    if (mode === 'refused') return refuse(403, `${what} API has not been used in project`, 'PERMISSION_DENIED');
    if (mode === 'down') return refuse(503, 'Unavailable', 'UNAVAILABLE');
    return null;
  };
  const lost = (what) => { if (g.fail[what] === 'lost') { delete g.fail[what]; throw new TypeError('socket hang up'); } };
  g.fetch = async (address, opts = {}) => {
    const u = new URL(String(address));
    if (!/(^|\.)googleapis\.com$/.test(u.hostname)) return null;
    const method = opts.method || 'GET';
    if (u.pathname === '/token') {
      const p = new URLSearchParams(opts.body);
      if (p.get('grant_type') === 'refresh_token') {
        g.calls.push('refresh');
        if (g.refreshFails) return reply(400, { error: g.refreshFails });
        tokens += 1;
        return reply(200, { access_token: `at-${tokens}`, expires_in: 3600 });
      }
      if (p.get('code') === 'bad') return reply(400, { error: 'invalid_grant' });
      const id = Buffer.from(JSON.stringify({ email: g.email })).toString('base64url');
      return reply(200, { access_token: 'at-first', refresh_token: 'rt-SECRET', expires_in: 3600, id_token: `x.${id}.y`, scope: ['openid', 'email', ...g.scopes.map((s) => SCOPE + s)].join(' ') });
    }
    if (u.pathname === '/revoke') { g.revoked.push(new URLSearchParams(opts.body).get('token')); return reply(200, {}); }
    if (g.expired.has(opts.headers.Authorization)) return refuse(401, 'Invalid Credentials', 'UNAUTHENTICATED');
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (u.hostname === 'gmail.googleapis.com') {
      const no = broken('mail'); if (no) return no;
      const raw = Buffer.from(body.raw, 'base64url').toString();
      const [head, content] = raw.split('\r\n\r\n');
      const headers = Object.fromEntries(head.replace(/\r\n /g, ' ').split('\r\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]));
      headers.Subject = headers.Subject.replace(/\?= =\?/g, '?==?').replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b) => Buffer.from(b, 'base64').toString());
      g.mail.push({ headers, html: Buffer.from(content, 'base64').toString(), raw });
      lost('mail');
      return reply(200, { id: 'm1' });
    }
    if (u.pathname.endsWith('/freeBusy')) {
      const no = broken('busy'); if (no) return no;
      const from = Date.parse(body.timeMin); const to = Date.parse(body.timeMax);
      const all = [...g.busy, ...[...g.events.values()].filter((e) => e.status !== 'cancelled').map((e) => [Date.parse(e.start.dateTime), Date.parse(e.end.dateTime)])];
      return reply(200, { calendars: { primary: { busy: all.filter(([s, e]) => s < to && e > from).map(([s, e]) => ({ start: new Date(s).toISOString(), end: new Date(e).toISOString() })) } } });
    }
    const id = u.pathname.split('/events/')[1];
    g.calls.push(`${method} ${u.search}`);
    if (method === 'POST') {
      const no = broken('create'); if (no) return no;
      if (g.events.has(body.id)) return refuse(409, 'The requested identifier already exists.', 'ALREADY_EXISTS');
      g.events.set(body.id, { ...body, status: 'confirmed', hangoutLink: body.conferenceData && `https://meet.google.com/${body.id.slice(0, 10)}` });
      lost('create');
      return reply(200, g.events.get(body.id));
    }
    const event = g.events.get(id);
    if (!event) return refuse(404, 'Not Found', 'NOT_FOUND');
    if (method === 'GET') return reply(200, event);
    if (method === 'PATCH') {
      const no = broken('move'); if (no) return no;
      Object.assign(event, body);
      return reply(200, event);
    }
    const no = broken('remove'); if (no) return no;
    g.events.delete(id);
    return reply(204, null);
  };
  return g;
}

module.exports = { fakeWasiGoogle };
