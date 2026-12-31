// Calendar days in India time (no daylight saving, always +05:30), as
// 'YYYY-MM-DD' strings, which also compare and sort correctly.
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const istDate = (t = new Date()) => new Date(new Date(t).getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
const istInstant = (date, hour = 0) => new Date(`${date}T${String(hour).padStart(2, '0')}:00:00+05:30`);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const shortDay = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`; // "2 Jan"
const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

module.exports = { DAY_MS, istDate, istInstant, addDays, shortDay, isDate };
