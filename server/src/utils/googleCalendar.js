// Demo calls in the connected Google Calendar (build-docs/features/sales-leads.md).
// We choose the event id, so asking twice after a lost answer cannot make two events.
const { api } = require('./googleAuth');

const URL_ = 'https://www.googleapis.com/calendar/v3';
const EVENTS = `${URL_}/calendars/primary/events`;
const LINK_WAIT_MS = 1000;

// Busy times as [start, end] in ms.
async function busy(token, from, to) {
  const r = await api(token, 'POST', `${URL_}/freeBusy`, {
    timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), items: [{ id: 'primary' }],
  }, 'read the calendar');
  const [calendar] = Object.values(r.calendars || {});
  if (!calendar || calendar.errors?.length) throw new Error('Google refused (read the calendar): no answer for this calendar');
  return (calendar.busy || []).map((b) => [Date.parse(b.start), Date.parse(b.end)]);
}

// One more try when Google did not answer.
async function twice(fn) {
  try { return await fn(); } catch (err) { if (!err.unsure) throw err; return fn(); }
}

const times = ({ start, end }) => ({
  start: { dateTime: new Date(start).toISOString(), timeZone: 'Asia/Kolkata' },
  end: { dateTime: new Date(end).toISOString(), timeZone: 'Asia/Kolkata' },
});
const get = (token, id) => api(token, 'GET', `${EVENTS}/${id}`, null, 'read the event');

// Google sometimes makes the Meet link a moment after the event.
async function meetLink(token, event) {
  let e = event;
  for (let i = 0; !e.hangoutLink && i < 3; i += 1) {
    await new Promise((r) => { setTimeout(r, LINK_WAIT_MS); });
    e = await get(token, event.id);
  }
  if (!e.hangoutLink) throw new Error('Google made the event without a Meet link');
  return e.hangoutLink;
}

// call: { id, start, end, title, description, email }. Google emails the invite.
async function create(token, c) {
  const body = {
    id: c.id, summary: c.title, description: c.description, ...times(c),
    ...(c.email ? { attendees: [{ email: c.email }] } : {}),
    guestsCanInviteOthers: false,
    conferenceData: { createRequest: { requestId: c.id, conferenceSolutionKey: { type: 'hangoutsMeet' } } },
  };
  const event = await twice(() => api(token, 'POST', `${EVENTS}?conferenceDataVersion=1&sendUpdates=all`, body, 'add the event')
    .catch((err) => { if (err.status === 409) return get(token, c.id); throw err; }));
  return meetLink(token, event);
}

async function move(token, c) {
  const event = await twice(() => api(token, 'PATCH', `${EVENTS}/${c.id}?sendUpdates=all`,
    { status: 'confirmed', ...times(c), ...(c.email ? { attendees: [{ email: c.email }] } : {}) }, 'move the event'));
  return meetLink(token, event);
}

const gone = (err) => [404, 410].includes(err.status);
const remove = (token, id) => twice(() => api(token, 'DELETE', `${EVENTS}/${id}?sendUpdates=all`, null, 'remove the event')
  .catch((err) => { if (!gone(err)) throw err; }));

module.exports = { busy, create, move, remove, gone };
