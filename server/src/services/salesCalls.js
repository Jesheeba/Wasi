// Demo calls for Wasi's own leads: free times, booking, moving, cancelling
// (build-docs/features/sales-leads.md). No database connection is held while
// Google is asked.
const crypto = require('crypto');
const repo = require('../repositories/salesLeadsRepo');
const wasiGoogle = require('./wasiGoogle');
const calendar = require('../utils/googleCalendar');

const HOUR = 3600_000;
const IST = 5.5 * HOUR;
const CALL_MS = repo.CALL_MINUTES * 60_000;
const CALL_HOURS = [11, 12, 14, 15, 16];

// Website times: Monday to Friday, from 2 hours to 14 days ahead, India time.
function callTimes(now = Date.now()) {
  const today = Math.floor((now + IST) / (24 * HOUR));
  const times = [];
  for (let day = today; day <= today + 14; day += 1) {
    if ([0, 6].includes(new Date(day * 24 * HOUR).getUTCDay())) continue;
    for (const hour of CALL_HOURS) {
      const at = day * 24 * HOUR + hour * HOUR - IST;
      if (at >= now + 2 * HOUR && at <= now + 14 * 24 * HOUR) times.push(new Date(at).toISOString());
    }
  }
  return times;
}

const overlaps = (start, list) => list.some(([s, e]) => s < start + CALL_MS && e > start);
// The calendar without this lead's own call, which it is about to leave.
const without = (list, own) => (own ? list.flatMap(([s, e]) => [[s, Math.min(e, own)], [Math.max(s, own + CALL_MS), e]].filter(([a, b]) => a < b)) : list);
const problem = (code, message) => Object.assign(new Error(message), { code });

// books: false = Google cannot be asked, so a time can only be requested.
async function freeTimes(leadId) {
  const times = callTimes().map((t) => Date.parse(t));
  const from = times[0];
  const to = times[times.length - 1] + CALL_MS;
  let taken = await repo.callsBetween(from, to, leadId);
  let books = false;
  try {
    if (await wasiGoogle.ready()) {
      taken = taken.concat(await wasiGoogle.withToken((token) => calendar.busy(token, from, to)));
      books = true;
    }
  } catch (err) {
    console.error('salesCalls: calendar not read:', err.message);
  }
  return { books, times: times.filter((t) => !overlaps(t, taken)).map((t) => new Date(t).toISOString()) };
}

const removeEvent = (eventId) => wasiGoogle.withToken((token) => calendar.remove(token, eventId));

// Books or moves. Throws code 'clash' (someone has this exact time), 'overlap'
// (something else is on, allowOverlap books anyway), 'wait', 'gone' or 'google'.
// Returns the lead with its call.
async function book(leadId, at, { allowOverlap = false, adminId = null } = {}) {
  const start = new Date(at).getTime();
  const lead = await repo.findById(leadId);
  if (!lead) throw problem('gone', 'Lead not found');
  if (lead.call_link && new Date(lead.call_at).getTime() === start) return lead;

  const google = (fn) => wasiGoogle.withToken(fn).catch((err) => {
    console.error(`salesCalls: Google did not book for lead ${leadId}:`, err.message);
    throw problem('google', err.message);
  });
  const own = lead.call_at && new Date(lead.call_at).getTime();
  const busy = await google((token) => calendar.busy(token, start, start + CALL_MS));
  if (!allowOverlap && overlaps(start, without(busy, own))) throw problem('overlap', 'Something else is in the calendar at that time.');

  const newEventId = () => crypto.randomUUID().replace(/-/g, '');
  const held = await repo.holdCall(leadId, new Date(start), { allowOverlap, newEventId: newEventId() });
  if (held.gone) throw problem('gone', 'Lead not found');
  if (held.wait) throw problem('wait', 'This demo is being booked right now. Try again in a few minutes.');
  if (held.clash === 'same') throw problem('clash', 'Another lead has a demo at exactly that time.');
  if (held.clash) throw problem('overlap', 'Another lead has a demo at that time.');

  let { eventId } = held;
  const event = () => ({
    id: eventId, start, end: start + CALL_MS, email: lead.email,
    title: `Wasi demo: ${lead.business_name || lead.name}`,
    description: 'A 45-minute demo of Wasi. To change the time, reply to our message or write to support@sirahdigital.in.',
  });
  let link;
  try {
    link = await google(async (token) => {
      if (!held.moving) return calendar.create(token, event());
      return calendar.move(token, event()).catch((err) => {
        if (!calendar.gone(err)) throw err;
        eventId = newEventId(); // someone deleted it in Google Calendar
        return calendar.create(token, event());
      });
    });
  } catch (err) {
    await repo.releaseCall(held.before);
    // If the event was made after all, nobody should keep an invite to it.
    if (!held.moving) await removeEvent(eventId).catch(() => {});
    throw err;
  }
  const saved = await repo.confirmCall(leadId, { at: new Date(start), link, eventId, movedFrom: held.moving ? held.before.call_at : null, adminId });
  if (!saved) {
    await removeEvent(eventId).catch((err) => console.error('salesCalls: event of a deleted lead not removed:', err.message));
    throw problem('gone', 'Lead not found');
  }
  return repo.findById(leadId);
}

// Null when there is no coming call. removed: false = the event is still in Google.
async function cancel(leadId, adminId) {
  const call = await repo.dropCall(leadId, adminId);
  if (!call) return null;
  try {
    await removeEvent(call.call_event_id);
    return { removed: true };
  } catch (err) {
    console.error(`salesCalls: event not removed for lead ${leadId}:`, err.message);
    return { removed: false };
  }
}

async function finishCutOff() {
  for (const l of await repo.takeUnfinishedCalls()) {
    await removeEvent(l.call_event_id).catch((err) => console.error(`salesCalls: event not removed for lead ${l.id}:`, err.message));
  }
}

module.exports = { callTimes, freeTimes, book, cancel, finishCutOff };
