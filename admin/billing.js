/* Admin > Billing: This month, Reminders, Follow-ups, Coupons, Subscriptions,
   and the billing part of Client Detail. Loaded after app.js and uses its
   helpers. Design: build-docs/features/admin-billing-ux.md, contract:
   admin-billing-spec.md. Everything shown is India time. */

const BILLING_API = '/api/admin/billing';
const IST_MS = 5.5 * 60 * 60 * 1000;

const billing = {
  rows: [],              // This month
  missed: [],
  tile: 'all',
  pinned: new Set(),     // rows just acted on stay in the filtered list until the next load
  busy: new Set(),
  schedules: [],
  audienceDay: null,
  log: { rows: [], summary: null, senderConfigured: true },
  logTimer: null,
  settings: null,        // as saved on the server
  coupons: [],
  couponTile: 'all',
  coupon: null,          // the one open in the drawer, null = new
  previewSeq: 0,
  previewTimer: null,
  previewFailed: false,
  plans: null,
  offlineRow: null,
  editSchedule: null,
  drawerStart: '',
};

const bEl = (id) => document.getElementById(id);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const rupees = (n) => `Rs ${Number(n || 0).toLocaleString('en-IN')}`;
const canSeeBilling = () => ['super_admin', 'platform_admin', 'billing'].includes(state.admin?.role);
const billingApi = (path, method, body) => apiFetch(`${BILLING_API}${path}`, method ? { method, body: JSON.stringify(body || {}) } : {});

/* ---------- India dates ---------- */
const toIst = (t) => new Date(new Date(t).getTime() + IST_MS);
const istToday = () => toIst(Date.now()).toISOString().slice(0, 10);
// Accepts YYYY-MM-DD (already an India day) or a timestamp.
const istDay = (v) => (/^\d{4}-\d\d-\d\d$/.test(v) ? v : toIst(v).toISOString().slice(0, 10));
const istAt = (day, hour) => Date.parse(`${day}T${String(hour).padStart(2, '0')}:00:00+05:30`);
function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
// The same day `n` months later; a shorter month uses its last day.
function addMonths(day, n, dom = Number(day.slice(8))) {
  const first = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(dom, last));
  return first.toISOString().slice(0, 10);
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// "2 Jan"; the year is added when it is not this year, or when asked for.
function dayText(v, withYear = false) {
  if (!v) return '-';
  const day = istDay(v);
  const text = `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1].slice(0, 3)}`;
  return withYear || day.slice(0, 4) !== istToday().slice(0, 4) ? `${text} ${day.slice(0, 4)}` : text;
}
const hourText = (h, m = 0) => `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
function timeText(v) {
  if (!v) return '-';
  const d = toIst(v);
  return `${dayText(v, true)}, ${hourText(d.getUTCHours(), d.getUTCMinutes())}`;
}
function ordinal(n) {
  const v = n % 100;
  return n + (['th', 'st', 'nd', 'rd'][(v - 20) % 10] || ['th', 'st', 'nd', 'rd'][v] || 'th');
}

/* ---------- Shared pieces ---------- */
function showBillingAccess(allowed) {
  bEl('billing-no-access').hidden = allowed;
  bEl('billing-tabs').hidden = !allowed;
  bEl('refresh-billing-btn').hidden = !allowed;
}
// Runs `show` unless the login page or the "no access" note already explains it.
function billingFailed(err, show) {
  if (err.status === 401) return;
  if (err.status === 403) showBillingAccess(false);
  else show(err);
}

// Redraws a list and leaves the keyboard where it was: same control in the same
// row, else that row, else the tab's search box. An open dialog or drawer that
// was opened from the list goes back to the new copy of its button too.
function redrawKeepingFocus(host, html, fallbackId) {
  const placeOf = (el) => (host.contains(el) ? { rowId: el.closest('[data-row-id]')?.dataset.rowId, key: el.dataset.key } : null);
  const focused = placeOf(document.activeElement);
  const openers = [...document.querySelectorAll('.modal-overlay.open')]
    .map((overlay) => [overlay, placeOf(modalReturnFocus.get(overlay))]).filter(([, place]) => place);
  host.innerHTML = html;
  bindRowMenus(host);
  refreshIcons();
  const now = ({ rowId, key }) => {
    const row = [...host.querySelectorAll('[data-row-id]')].find((r) => r.dataset.rowId === rowId);
    return (row && ([...row.querySelectorAll('[data-key]')].find((k) => k.dataset.key === key) || row.querySelector('button, input'))) || bEl(fallbackId);
  };
  if (focused) now(focused)?.focus({ preventScroll: true });
  openers.forEach(([overlay, place]) => modalReturnFocus.set(overlay, now(place)));
}

const rowMenuHtml = (label, items) => `
  <div class="row-actions-menu">
    <button type="button" class="row-actions-trigger" aria-haspopup="true" aria-expanded="false" data-row-menu-trigger data-key="menu" aria-label="${esc(label)}" title="Actions"><i data-lucide="more-vertical" class="icon-16"></i></button>
    <div class="row-actions-popover" role="menu">${items.filter(Boolean).map(([act, text, danger]) =>
      `<button type="button" role="menuitem" data-act="${act}"${danger ? ' class="danger"' : ''}>${esc(text)}</button>`).join('')}</div>
  </div>`;

// One listener per list: runs handlers[data-act](row id, element). A menu item
// hands the focus back to its "..." button first, so a dialog returns there.
function bindActs(host, handlers) {
  host.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn || !handlers[btn.dataset.act]) return;
    btn.closest('.row-actions-menu')?.querySelector('[data-row-menu-trigger]').focus();
    handlers[btn.dataset.act](btn.closest('[data-row-id]')?.dataset.rowId, btn);
  });
}

// showConfirm with one field: focus starts in it, Enter presses the button, and
// a wrong value keeps the dialog open with the focus in the field.
function askWithField(fieldId, { onConfirm, ...opts }) {
  showConfirm({
    ...opts,
    onConfirm: async () => {
      const input = bEl(fieldId);
      try {
        await onConfirm(input.value.trim());
      } catch (err) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
        throw err;
      }
    },
  });
  const input = bEl(fieldId);
  input.focus({ preventScroll: true });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); bEl('confirm-modal-action-btn').click(); }
  });
  return input;
}

const formState = (form) => JSON.stringify([...form.querySelectorAll('input, select, textarea')].map((f) => (['checkbox', 'radio'].includes(f.type) ? f.checked : f.value)));
function openBillingDrawer(id, focusId) {
  const overlay = bEl(id);
  openOverlay(overlay);
  drawerFilled(id);
  if (focusId) setTimeout(() => bEl(focusId)?.focus({ preventScroll: true }), 40);
}
// What the form holds now counts as "no changes".
function drawerFilled(id) {
  const form = bEl(id).querySelector('form');
  billing.drawerStart = form ? formState(form) : '';
}
const closeDrawer = (overlay) => overlay.classList.remove('open');
function askCloseDrawer(overlay) {
  const form = overlay.querySelector('form');
  if (!form || formState(form) === billing.drawerStart) { closeDrawer(overlay); return; }
  confirmLeave(() => closeDrawer(overlay));
}
// The question closes first, so the focus goes back to what opened the drawer.
function confirmLeave(leave) {
  showConfirm({
    title: 'Leave without saving?', body: '<p>Your changes will be lost.</p>', confirmLabel: 'Leave',
    onConfirm: () => { closeConfirm(); setTimeout(leave, 0); },
  });
}
function closeBillingDrawers() {
  document.querySelectorAll('[data-billing-drawer].open').forEach(closeDrawer);
}

// Shows `errors` ({ field id: text }) beside the fields; focuses the first one.
function showFieldErrors(root, errors) {
  root.querySelectorAll('.field-error').forEach((e) => { e.textContent = ''; });
  root.querySelectorAll('.has-error').forEach((e) => e.classList.remove('has-error'));
  root.querySelectorAll('[aria-invalid]').forEach((e) => e.removeAttribute('aria-invalid'));
  const wrong = [];
  Object.entries(errors).forEach(([id, text]) => {
    const note = bEl(`${id}-error`);
    if (note) { note.textContent = text; note.closest('.field')?.classList.add('has-error'); }
    let field = bEl(id);
    if (field && !field.matches('input, select')) field = field.querySelector('input'); // the plan list
    if (field) { field.setAttribute('aria-invalid', 'true'); wrong.push(field); }
  });
  [...root.querySelectorAll('input, select')].find((f) => wrong.includes(f))?.focus();
  return Object.keys(errors).length > 0;
}

async function whileSaving(btn, work) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    return await work();
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

const wholeNumber = (text, min, max) => {
  const n = Number(text);
  return /^\d+$/.test(text) && n >= min && n <= max ? n : null;
};
const rangeError = (min, max) => `Enter a whole number from ${min} to ${max}.`;

const settingsNow = () => billingApi('/settings');
async function billingPlans() {
  billing.plans = billing.plans || await billingApi('/plans');
  return billing.plans;
}

/* ---------- Tabs ---------- */
const BILLING_LOADERS = {
  month: () => loadMonth(),
  reminders: () => { loadReminders(); startPaymentRemindersPolling(); },
  followups: () => loadFollowUps(),
  coupons: () => loadCoupons(),
  subscriptions: () => loadSubscriptions(),
};

function openBillingTab(tab) {
  const root = bEl('view-billing');
  showTab(root, tab);
  const allowed = canSeeBilling();
  showBillingAccess(allowed);
  if (!allowed) return;
  // Only the tab strip moves, never the page.
  const strip = root.querySelector('[data-tabs="billing"]');
  const btn = bEl(`tab-billing-${tab}`);
  strip.scrollLeft = btn.offsetLeft - (strip.clientWidth - btn.offsetWidth) / 2;
  BILLING_LOADERS[tab]();
}

function selectBillingTab(tab) {
  if (tab === state.viewTab.billing) return;
  if (followUpsDirty()) bEl('tab-billing-followups').focus(); // where Cancel returns to
  if (askBeforeLeavingFollowUps(() => { selectBillingTab(tab); bEl(`tab-billing-${tab}`).focus(); })) return;
  state.viewTab.billing = tab;
  writeHash('billing', 'replace');
  closeAllRowActionMenus();
  stopPaymentRemindersPolling();
  openBillingTab(tab);
}

// Logging out: nothing of this admin's work may stay for the next one.
function forgetBilling() {
  stopPaymentRemindersPolling();
  closeBillingDrawers();
  Object.assign(billing, { settings: null, rows: [], coupons: [], plans: null });
  state.billingById = null;
}

/* ---------------------------------------------------------------
   This month
   --------------------------------------------------------------- */
const MONTH_TILES = [
  ['all', 'All clients'], ['check', 'Not checked yet'], ['paid', 'Paid'],
  ['unpaid', 'Unpaid'], ['hold', 'Extra time given'], ['off', 'Switched off'],
];
const inTile = (row, tile) => tile === 'all' || row.state === tile || (tile === 'unpaid' && row.state === 'cannot_warn');

// Badge and the small line under it, for one /month row.
function billingBadgeParts(row) {
  const until = (day) => (day ? `until ${dayText(day)}` : '');
  const since = (day) => (day ? `since ${dayText(day)}` : '');
  const covered = row.paid_until && istDay(row.paid_until) >= istToday();
  switch (row.state) {
    case 'paid': return ['Paid', 'success', covered ? `${row.source === 'online' ? 'online, ' : ''}${until(row.paid_until)}` : (row.paid_confirmed_on ? `marked ${dayText(row.paid_confirmed_on)}` : '')];
    case 'unpaid': return ['Unpaid', 'danger', since(row.unpaid_since)];
    case 'hold': return ['Extra time', 'warning', until(row.hold_until)];
    case 'cannot_warn': return ['Could not warn', 'danger', since(row.unpaid_since) && `unpaid ${since(row.unpaid_since)}`];
    case 'off': return ['Switched off', 'danger', since(row.off_since)];
    case 'trial': return ['Trial', 'info', until(row.trial_ends_at)];
    default: return row.cover_ended
      ? ['Due', 'warning', row.paid_until ? `paid until ${dayText(row.paid_until)}` : 'their paid time has ended']
      : ['Not checked yet', 'neutral', ''];
  }
}
function billingBadge(row, { withLine = false } = {}) {
  const [label, tone, line] = billingBadgeParts(row);
  if (!withLine) return badge(label, tone, line);
  return `${badge(label, tone)}${line ? `<span class="cell-sub">${esc(line)}</span>` : ''}${row.refund_note ? `<span class="cell-sub">${esc(row.refund_note)}</span>` : ''}`;
}

const STEP_LABEL = { reminder: 'Reminder', warning: 'Warning', service_off: 'Service off' };
function nextStepText(row) {
  const next = row.next_action;
  if (!next) return null;
  const at = istDay(next.on) === next.on ? '' : ` ${hourText(toIst(next.on).getUTCHours(), toIst(next.on).getUTCMinutes())}`;
  return `${STEP_LABEL[next.kind] || next.kind}, ${dayText(next.on)}${at}`;
}
function nextStepHtml(row) {
  const text = nextStepText(row);
  if (text) return row.next_action.kind === 'service_off' ? `<strong>${esc(text)}</strong>` : esc(text);
  const why = row.state === 'off' ? 'service is already off'
    : row.state === 'cannot_warn' ? 'the warning could not be sent'
    : row.billing_reminders === false ? 'reminders are off for this client'
    : row.state === 'trial' ? 'on trial' : '';
  return `Nothing planned${why ? `<span class="cell-sub">${why}</span>` : ''}`;
}
function lastMessageText(row) {
  const m = row.last_message;
  if (!m) return 'None yet';
  const how = { read: 'read', delivered: 'delivered', sent: 'sent, not delivered yet', failed: `failed${m.error ? `: ${m.error}` : ''}` }[m.status] || m.status;
  return `${dayText(m.at)}, ${how}`;
}

// Rows by client id, for the Clients list and Client Detail. Never throws: those
// pages also work without it.
async function loadBillingById() {
  state.billingById = null;
  if (!canSeeBilling()) return;
  try {
    const { rows } = await billingApi('/month');
    state.billingById = Object.fromEntries(rows.map((r) => [r.id, r]));
  } catch (_e) { /* the page shows the stored Paid / Unpaid instead */ }
}

const byNextStep = (a, b) => {
  const at = (r) => (r.next_action ? Date.parse(r.next_action.on) : Infinity);
  const [x, y] = [at(a), at(b)];
  return x === y ? a.name.localeCompare(b.name) : x - y;
};

async function loadMonth() {
  setMonthAlert(null);
  bEl('bm-tiles').innerHTML = MONTH_TILES.map(() => '<div class="stat-tile" aria-hidden="true"><span class="skeleton sk-text w-70"></span><span class="skeleton sk-kpi w-50"></span></div>').join('');
  showTableLoading('bm-table-body', 5);
  bEl('bm-count').textContent = '';
  try {
    const month = await billingApi('/month');
    billing.rows = [...month.rows].sort(byNextStep);
    billing.pinned.clear();
    resetPage('month');
    renderMonth(month);
  } catch (err) {
    billingFailed(err, () => {
      bEl('bm-tiles').innerHTML = '';
      showTableError('bm-table-body', 5, err.message, loadMonth);
    });
  }
}

// After an action: fresh facts, same order, and the row stays in view.
async function refreshMonth(id) {
  billing.pinned.add(id);
  try {
    const month = await billingApi('/month');
    const fresh = new Map(month.rows.map((r) => [r.id, r]));
    const known = new Set(billing.rows.map((r) => r.id));
    billing.rows = [...billing.rows.map((r) => fresh.get(r.id) || r), ...month.rows.filter((r) => !known.has(r.id))];
    renderMonth(month);
  } catch (err) {
    billingFailed(err, () => reportError(err, 'Saved, but the list could not be refreshed'));
  }
}

function renderMonth(month) {
  billing.missed = month.missed || [];
  const cannotWarn = billing.rows.filter((r) => r.state === 'cannot_warn').length;
  const missed = billing.missed[0];
  if (month.sender_ok === false) setMonthAlert('Payment messages cannot be sent right now, so nobody will be reminded or warned.', 'sender', 'See why');
  else if (missed) setMonthAlert(`The reminder for ${dayText(missed.on)} did not go out.`, 'missed', 'Send it now');
  else if (cannotWarn) {
    setMonthAlert(cannotWarn === 1
      ? '1 client could not be warned, so its service stays on. Call them, or check their phone number.'
      : `${cannotWarn} clients could not be warned, so their service stays on. Call them, or check their phone number.`, 'cannot_warn', 'Show them');
  } else setMonthAlert(null);

  redrawTiles('bm-tiles', 'data-bm-tile', MONTH_TILES, (key) => billing.rows.filter((r) => inTile(r, key)).length, billing.tile);
  drawMonthTable();
}

function setMonthAlert(text, act, label) {
  const host = bEl('bm-alert');
  host.hidden = !text;
  host.innerHTML = text ? `<span>${esc(text)}</span><button type="button" class="btn-secondary btn-sm" data-act="${act}">${label}</button>` : '';
}

function redrawTiles(hostId, attr, tiles, count, current) {
  const host = bEl(hostId);
  const focused = host.contains(document.activeElement) && document.activeElement.getAttribute(attr);
  host.innerHTML = tiles.map(([key, label]) => `
    <button type="button" class="stat-tile" ${attr}="${key}" aria-pressed="${key === current}">
      <span class="stat-tile-label">${label}</span><span class="stat-tile-value">${count(key)}</span>
    </button>`).join('');
  if (focused) host.querySelector(`[${attr}="${focused}"]`)?.focus({ preventScroll: true });
}
function pressTile(hostId, attr, current) {
  bEl(hostId).querySelectorAll(`[${attr}]`).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute(attr) === current)));
}
function setMonthTile(tile) {
  billing.tile = tile;
  billing.pinned.clear();
  resetPage('month');
  pressTile('bm-tiles', 'data-bm-tile', tile);
  drawMonthTable();
}

function monthVisibleRows() {
  const q = bEl('bm-search').value.trim().toLowerCase();
  const pays = bEl('bm-paytype').value;
  return billing.rows.filter((r) => (inTile(r, billing.tile) || billing.pinned.has(r.id))
    && (!pays || (r.source === 'online') === (pays === 'online'))
    && (!q || r.name.toLowerCase().includes(q)));
}

const markedByHand = (r) => r.state === 'paid' && r.paid_confirmed_on && !(r.paid_until && istDay(r.paid_until) >= istToday());
const showsPaid = (r) => !['paid', 'trial'].includes(r.state);
const showsUnpaid = (r) => r.payment_status !== 'unpaid' && r.state !== 'trial';

function monthRowHtml(r) {
  const name = esc(r.name);
  return `
    <tr data-row-id="${esc(r.id)}">
      <td data-label="Client"><span class="bill-cell"><button type="button" class="link-btn bill-name" data-act="open" data-key="name">${name}</button><span class="cell-sub">${esc(r.plan || 'No plan')}</span></span></td>
      <td data-label="Payment"><span class="bill-cell">${billingBadge(r, { withLine: true })}</span></td>
      <td data-label="Last reminder" class="cell-wrap"><span class="bill-cell">${esc(lastMessageText(r))}</span></td>
      <td data-label="Next step"><span class="bill-cell">${nextStepHtml(r)}</span></td>
      <td data-label="Actions">
        <div class="row-actions-inline bill-row-actions">
          ${showsPaid(r) ? `<button type="button" class="btn-secondary btn-sm" data-act="paid" data-key="paid" data-bm-paid aria-label="Paid: ${name}">Paid</button>` : ''}
          ${showsUnpaid(r) ? `<button type="button" class="btn-secondary btn-sm" data-act="unpaid" data-key="unpaid" data-bm-unpaid aria-label="Unpaid: ${name}">Unpaid</button>` : ''}
          ${rowMenuHtml(`Actions for ${r.name}`, [
            ['record', 'Record payment'],
            r.state !== 'trial' && ['hold', r.hold_until && r.state === 'hold' ? 'Change extra time' : 'Give more days'],
            r.state === 'hold' && ['endhold', 'End extra time'],
            r.state === 'cannot_warn' && ['told', 'I told them'],
            ['reminders', r.billing_reminders === false ? 'Start reminders' : 'Stop reminders'],
            markedByHand(r) && ['undopaid', 'Undo Paid'],
            ['open', 'Open client'],
          ])}
        </div>
      </td>
    </tr>`;
}

function drawMonthTable() {
  const all = monthVisibleRows();
  const tbody = bEl('bm-table-body');
  bEl('bm-count').textContent = plural(all.length, 'client');
  let html;
  if (!all.length) {
    bEl('bm-pager').hidden = true;
    html = billing.rows.length
      ? stateRow(5, '<div class="empty-state"><i data-lucide="search-x" class="empty-icon"></i><div class="empty-title">No clients here</div><div>Choose another tile or clear the search.</div><button type="button" class="btn-secondary" data-act="showall">Show all</button></div>')
      : emptyRow(5, 'No active clients yet', 'Clients appear here once their account is on.', 'users');
  } else {
    html = pageSlice('month', all, 25, 'bm-pager', drawMonthTable).map(monthRowHtml).join('');
  }
  redrawKeepingFocus(tbody, html, 'bm-search');
}

/* ---------- Actions on one client (This month and Client Detail) ---------- */
const onClientDetail = () => bEl('view-client-detail').classList.contains('active');
const afterClientAction = (row) => (onClientDetail() ? loadClientDetail(row.id, { quiet: true }) : refreshMonth(row.id));

async function saveForClient(row, path, body, message) {
  // note: the server says what this means for the client now, for example unpaid again.
  const { note } = await billingApi(`/clients/${row.id}/${path}`, 'POST', body);
  showToast(note || message, 'success');
  afterClientAction(row);
}
// For actions without a question: one at a time per client, errors as a toast.
async function runNow(row, work) {
  if (billing.busy.has(row.id)) return;
  billing.busy.add(row.id);
  try {
    await work();
  } catch (err) {
    if (err.status !== 401) reportError(err, `Could not save this for ${row.name}`);
    if (onClientDetail()) loadClientDetail(row.id, { quiet: true }); // puts a switch back
  } finally {
    billing.busy.delete(row.id);
  }
}

function markPaid(row) {
  const save = async () => {
    await apiFetch(`/api/clients/${row.id}/payment-status`, { method: 'POST', body: JSON.stringify({ paid: true }) });
    showToast(row.state === 'off'
      ? `${row.name} marked paid. Service is back on.`
      : `${row.name} marked paid for ${MONTHS[Number(istToday().slice(5, 7)) - 1]}.`, 'success');
    afterClientAction(row);
  };
  if (row.source !== 'online') { runNow(row, save); return; }
  showConfirm({
    title: 'Mark as paid outside Wasi?',
    body: `<p>${esc(row.name)} pays online. If you mark it paid here, Wasi stops checking its online payments until it next pays online, and will not switch it off by itself.</p>`,
    confirmLabel: 'Mark as paid', busyLabel: 'Saving…', danger: false, onConfirm: save,
  });
}

async function markUnpaid(row) {
  let s;
  try { s = await settingsNow(); } catch (err) { if (err.status !== 401) reportError(err, 'Could not load the follow-up dates'); return; }
  const on = (days) => esc(dayText(addDays(istToday(), days)));
  const lines = s.steps.map((x) => `<li>${on(x.days)}: WhatsApp ${x.kind === 'warning' ? 'warning' : 'reminder'}</li>`);
  if (s.suspend_enabled) lines.push(`<li>${on(s.suspend_after_days)}: service is switched off, with a WhatsApp notice</li>`);
  const held = row.hold_until && istDay(row.hold_until) >= istToday();
  showConfirm({
    title: `Mark ${row.name} as unpaid?`,
    body: `<p>This starts the follow-up:</p><ul class="bill-list">${lines.join('')}</ul>
      ${held ? `<p>It has extra time until ${esc(dayText(row.hold_until))}, so nothing happens before that day is over.</p>` : ''}
      <p>Press Paid at any time to stop it. Nothing is sent right now.</p>
      ${s.suspend_enabled ? '' : '<p>Service stays on, because automatic switch-off is turned off.</p>'}`,
    confirmLabel: 'Mark as unpaid', busyLabel: 'Saving…',
    onConfirm: async () => {
      await apiFetch(`/api/clients/${row.id}/payment-status`, { method: 'POST', body: JSON.stringify({ paid: false }) });
      showToast(`${row.name} marked unpaid.`, 'success');
      afterClientAction(row);
    },
  });
}

function giveMoreDays(row) {
  const today = istToday();
  const running = row.hold_until && istDay(row.hold_until) >= today;
  const input = askWithField('bm-extra-until', {
    title: `Give ${row.name} more days`,
    body: `
      <label class="field-label" for="bm-extra-until">Until (this day included)</label>
      <input type="date" id="bm-extra-until" class="form-input" min="${addDays(today, 1)}" max="${addDays(today, 60)}" value="${running ? esc(istDay(row.hold_until)) : ''}" aria-describedby="confirm-modal-error bm-extra-hint" />
      <div class="chip-row bill-chips" role="group" aria-label="Quick choices">${[3, 7, 15].map((n) => `<button type="button" class="chip-btn" data-extra-days="${n}">${n} days</button>`).join('')}</div>
      <p class="form-hint" id="bm-extra-hint">No reminders, warnings or switch-off until this day is over. The follow-up then carries on from where it stopped.</p>
      ${row.state === 'off' ? '<p id="bm-extra-off" aria-live="polite"></p>' : ''}`,
    confirmLabel: 'Give more days', busyLabel: 'Saving…', danger: false,
    onConfirm: async (until) => {
      if (!until) throw new Error('Pick a date.');
      if (until <= today) throw new Error('Pick a date after today.');
      if (until > addDays(today, 60)) throw new Error('Pick a date within 60 days.');
      await saveForClient(row, 'hold', { until }, `${row.name} has until ${dayText(until)}.${row.state === 'off' ? ' Service is back on.' : ''}`);
    },
  });
  const showOff = () => {
    const note = bEl('bm-extra-off');
    if (note) note.textContent = `Service comes back on now.${input.value ? ` It can go off again from ${dayText(addDays(input.value, 1))} unless you mark it paid.` : ''}`;
  };
  input.addEventListener('input', showOff);
  bEl('confirm-modal-body').querySelectorAll('[data-extra-days]').forEach((b) => b.addEventListener('click', () => {
    input.value = addDays(today, Number(b.dataset.extraDays));
    showOff();
  }));
  showOff();
}

function endExtraTime(row) {
  const next = nextStepText(row);
  const counting = row.payment_status === 'unpaid';
  showConfirm({
    title: 'End extra time now?',
    body: `<p>${counting ? 'The follow-up carries on from where it stopped.' : 'Reminders can be sent again.'}${next ? ` Next step planned so far: <strong>${esc(next)}</strong>.${counting ? ' It can now come sooner.' : ''}` : ''}</p>`,
    confirmLabel: 'End extra time', busyLabel: 'Saving…', danger: false,
    onConfirm: () => saveForClient(row, 'hold', { until: null }, `Extra time ended for ${row.name}.`),
  });
}

function switchReminders(row) {
  if (row.billing_reminders === false) {
    runNow(row, () => saveForClient(row, 'reminders', { enabled: true }, `${row.name} gets monthly reminders again.`));
    return;
  }
  showConfirm({
    title: `Stop monthly reminders for ${row.name}?`,
    body: '<p>It gets no payment reminders until you start them again. If you mark it unpaid, the warning and switch-off still happen.</p>',
    confirmLabel: 'Stop reminders', busyLabel: 'Saving…', danger: false,
    onConfirm: () => saveForClient(row, 'reminders', { enabled: false }, `Reminders stopped for ${row.name}.`),
  });
}

function toldThem(row) {
  showConfirm({
    title: `Did you tell ${row.name} yourself?`,
    body: '<p>The WhatsApp warning could not be sent. If you told them by phone or in person, the follow-up carries on, and service is switched off on its day if they are still unpaid.</p>',
    confirmLabel: 'I told them', busyLabel: 'Saving…', danger: false,
    onConfirm: () => saveForClient(row, 'told', {}, `Saved. The follow-up for ${row.name} carries on.`),
  });
}

const undoPaid = (row) => runNow(row, () => saveForClient(row, 'undo-paid', {}, `${row.name} is back to Not checked yet.`));

/* ---------------------------------------------------------------
   Reminders
   --------------------------------------------------------------- */
function loadReminders() {
  loadSchedules();
  loadPaymentReminders();
}

async function loadSchedules() {
  const list = bEl('pr-sched-list');
  if (!list.children.length) list.innerHTML = '<div class="schedule-row" aria-hidden="true"><span class="skeleton sk-title w-50"></span></div>';
  try {
    // The joining-day line is extra: without it the dates still show.
    const [rows, settings] = await Promise.all([billingApi('/schedules'), settingsNow().catch(() => null)]);
    billing.schedules = rows;
    drawSchedules();
    await drawNextReminder(settings?.joining_day_reminder);
  } catch (err) {
    billingFailed(err, () => {
      bEl('pr-next-text').innerHTML = '';
      list.innerHTML = `<div class="error-state" role="alert"><div>${esc(err.message)}</div><button type="button" class="btn-secondary" data-act="retry">Try again</button></div>`;
    });
  }
}

const missedSchedule = () => billing.schedules.find((s) => s.missed_on) || null;
const nextSchedule = () => billing.schedules.filter((s) => s.enabled && s.next_run_at)
  .sort((a, b) => Date.parse(a.next_run_at) - Date.parse(b.next_run_at))[0] || null;

async function drawNextReminder(joiningDay) {
  const next = nextSchedule();
  const missed = missedSchedule();
  const host = bEl('pr-next-text');
  billing.audienceDay = next && !missed ? istDay(next.next_run_at) : istToday();
  const draw = (count) => {
    host.innerHTML = `
      ${missed ? `<p class="bill-next-missed"><strong>Missed: ${esc(dayText(missed.missed_on))}</strong></p>` : ''}
      <h2 class="card-title">${next ? `Next reminder: ${esc(timeText(next.next_run_at))}` : 'No reminder is planned.'}</h2>
      <p class="card-sub">${next ? count : 'Add a date below.'}</p>
      ${joiningDay ? '<p class="card-sub">Each client also gets one on its own joining day. <button type="button" class="link-btn" data-act="joining">Change this</button></p>' : ''}`;
  };
  draw('Working out who gets it…');
  if (!next) return;
  try {
    const a = await billingApi(`/audience?at=${istDay(next.next_run_at)}`);
    draw(`${plural(a.included.length, 'client')} will get it. ${a.left_out.length} will not.`);
  } catch (err) {
    billingFailed(err, () => draw('Could not work out who gets it. Press Refresh to try again.'));
  }
}

const scheduleName = (s) => `${ordinal(s.day_of_month)} of every month, ${hourText(s.send_hour)}`;
// The normal date of the run a move or skip is about, and the one after it.
const normalRun = (s) => (movePending(s) ? s.moved_from : istDay(s.next_run_at));
const followingRun = (s) => addMonths(normalRun(s), 1, s.day_of_month);
const movePending = (s) => Boolean(s.moved_from) && istDay(s.moved_to || s.moved_from) >= istToday();

function drawSchedules() {
  const rows = billing.schedules;
  const html = rows.length ? rows.map((s) => {
    const moved = s.enabled && movePending(s);
    const skipped = moved && !s.moved_to;
    const next = !s.enabled ? 'Off. Nothing will be sent.'
      : !s.next_run_at ? 'No next date'
      : skipped ? `Skipping ${esc(dayText(s.moved_from))}. Next: ${esc(dayText(s.next_run_at))}`
      : moved ? `Next: <strong>${esc(dayText(s.moved_to))}</strong> (moved from ${esc(dayText(s.moved_from))})`
      : `Next: ${esc(dayText(s.next_run_at, true))}`;
    const name = scheduleName(s);
    const last = s.last_run_on ? `Last: ${dayText(s.last_run_on)}${s.last_run_summary ? `, ${s.last_run_summary}` : ''}` : 'Has not run yet';
    return `
      <div class="schedule-row" data-row-id="${esc(s.id)}">
        <div class="schedule-when">
          <strong>${name}</strong>
          <span class="schedule-line">${next}${moved ? ' <button type="button" class="link-btn" data-act="undo" data-key="undo">Undo</button>' : ''}</span>
          <span class="schedule-line">${esc(last)}</span>
        </div>
        <div class="schedule-actions">
          <label class="wasi-toggle"><input type="checkbox" data-sched-toggle data-key="toggle" aria-label="${name}, on or off" ${s.enabled ? 'checked' : ''}><span class="wasi-toggle-label">${s.enabled ? 'On' : 'Off'}</span></label>
          ${s.enabled && s.next_run_at && !skipped ? '<button type="button" class="btn-secondary btn-sm" data-act="move" data-key="move">Change next date</button>' : ''}
          ${rowMenuHtml(`Actions for ${name}`, [
            s.enabled && s.next_run_at && !moved && ['skip', 'Skip next'], ['edit', 'Edit'], ['delete', 'Delete', true],
          ])}
        </div>
      </div>`;
  }).join('') : `
      <div class="empty-state"><i data-lucide="calendar" class="empty-icon"></i><div class="empty-title">No monthly date</div><div>Clients are not reminded on a fixed day.</div>
        <button type="button" class="btn-secondary" data-act="add">Add date</button></div>`;
  redrawKeepingFocus(bEl('pr-sched-list'), html, 'pr-sched-add-btn');
}

const scheduleById = (id) => billing.schedules.find((s) => s.id === id);

async function toggleSchedule(id, box) {
  try {
    await billingApi(`/schedules/${id}`, 'PATCH', { enabled: box.checked });
  } catch (err) {
    box.checked = !box.checked;
    if (err.status !== 401) reportError(err, 'Could not change this date');
    return;
  }
  loadSchedules();
}

function changeNextDate(s) {
  const normal = normalRun(s);
  const following = followingRun(s);
  const input = askWithField('pr-move-date', {
    title: 'Change the next date',
    body: `<p>Only this time. After that it goes back to the ${scheduleName(s)}.</p>
      <label class="field-label" for="pr-move-date">New date</label>
      <input type="date" id="pr-move-date" class="form-input" min="${istToday()}" max="${addDays(following, -1)}" value="${esc(istDay(s.next_run_at))}" aria-describedby="confirm-modal-error pr-move-live" />
      <p class="form-hint" id="pr-move-live" aria-live="polite"></p>`,
    confirmLabel: 'Change date', busyLabel: 'Saving…', danger: false,
    onConfirm: async (date) => {
      if (!date) throw new Error('Pick a date.');
      if (istAt(date, s.send_hour) <= Date.now()) throw new Error('That time has already passed.');
      if (date >= following) throw new Error(`Pick a day before the next one, ${dayText(following)}.`);
      if (date === normal) {
        if (movePending(s)) await billingApi(`/schedules/${s.id}/move`, 'DELETE');
      } else await billingApi(`/schedules/${s.id}/move`, 'POST', { date });
      showToast(`Next reminder: ${dayText(date)}.`, 'success');
      loadSchedules();
    },
  });
  const live = () => { bEl('pr-move-live').textContent = input.value ? `${dayText(input.value)} this time, then ${dayText(following)}.` : ''; };
  input.addEventListener('input', live);
  live();
}

function skipNext(s) {
  const day = normalRun(s);
  showConfirm({
    title: `Skip the reminder on ${dayText(day)}?`,
    body: `<p>Nobody gets this reminder. The next one goes on ${esc(dayText(followingRun(s)))}.</p>`,
    confirmLabel: 'Skip it', busyLabel: 'Saving…', danger: false,
    onConfirm: async () => {
      await billingApi(`/schedules/${s.id}/move`, 'POST', { date: null });
      showToast(`The reminder on ${dayText(day)} is skipped.`, 'success');
      loadSchedules();
    },
  });
}

async function undoMove(s) {
  try {
    await billingApi(`/schedules/${s.id}/move`, 'DELETE');
    showToast('Undone.', 'success');
  } catch (err) {
    if (err.status !== 401) reportError(err, 'Could not undo this');
  }
  loadSchedules();
}

function deleteSchedule(s) {
  showConfirm({
    title: 'Delete this date?',
    body: `<p>No reminder will go on the ${ordinal(s.day_of_month)} any more. Old messages stay in the list below.</p>`,
    confirmLabel: 'Delete', busyLabel: 'Deleting…',
    onConfirm: async () => {
      await billingApi(`/schedules/${s.id}`, 'DELETE');
      showToast('Date deleted.', 'success');
      loadSchedules();
    },
  });
}

function openScheduleDrawer(s = null) {
  billing.editSchedule = s;
  const day = bEl('pr-sched-day');
  const hour = bEl('pr-sched-hour');
  if (!day.options.length) {
    for (let d = 1; d <= 31; d++) day.add(new Option(ordinal(d), d));
    for (let h = 0; h < 24; h++) hour.add(new Option(hourText(h), h));
  }
  day.value = s ? s.day_of_month : 1;
  hour.value = s ? s.send_hour : 10;
  bEl('pr-sched-title').textContent = s ? 'Edit this date' : 'Add a monthly date';
  bEl('pr-sched-save-btn').textContent = s ? 'Save changes' : 'Add date';
  bEl('pr-sched-second').hidden = !billing.schedules.some((x) => x.id !== s?.id);
  setInlineError('pr-sched-error', null);
  showFieldErrors(bEl('pr-sched-form'), {});
  drawScheduleHints();
  openBillingDrawer('pr-sched-drawer', 'pr-sched-day');
}
function drawScheduleHints() {
  const day = Number(bEl('pr-sched-day').value);
  const hour = Number(bEl('pr-sched-hour').value);
  bEl('pr-sched-day-hint').textContent = day > 28 ? 'Shorter months use the last day.' : '';
  let first = addMonths(istToday(), 0, day);
  if (istAt(first, hour) <= Date.now()) first = addMonths(istToday(), 1, day);
  bEl('pr-sched-first').textContent = `First one: ${dayText(first)}.`;
}
async function saveSchedule(e) {
  e.preventDefault();
  const form = bEl('pr-sched-form');
  const s = billing.editSchedule;
  const body = { day_of_month: Number(bEl('pr-sched-day').value), send_hour: Number(bEl('pr-sched-hour').value) };
  setInlineError('pr-sched-error', null);
  const taken = billing.schedules.some((x) => x.id !== s?.id && x.day_of_month === body.day_of_month);
  if (showFieldErrors(form, taken ? { 'pr-sched-day': `There is already a reminder on the ${ordinal(body.day_of_month)}.` } : {})) return;
  try {
    await whileSaving(bEl('pr-sched-save-btn'), () => billingApi(s ? `/schedules/${s.id}` : '/schedules', s ? 'PATCH' : 'POST', body));
  } catch (err) {
    if (err.status !== 401) setInlineError('pr-sched-error', err.message);
    return;
  }
  closeDrawer(bEl('pr-sched-drawer'));
  showToast(s ? 'Date saved.' : 'Date added.', 'success');
  loadSchedules();
}

/* ---------- Who gets it, and Send now ---------- */
async function openAudience(day = billing.audienceDay || istToday()) {
  const body = bEl('pr-preview-body');
  bEl('pr-preview-date').textContent = dayText(day, true);
  body.innerHTML = '<div class="skeleton-block" aria-hidden="true"><span class="skeleton skel-title"></span><span class="skeleton skel-line"></span><span class="skeleton skel-line"></span></div>';
  if (!bEl('pr-preview-drawer').classList.contains('open')) openBillingDrawer('pr-preview-drawer');
  try {
    const a = await billingApi(`/audience?at=${day}`);
    const list = (rows, second) => (rows.length
      ? `<ul class="bill-people">${rows.map((c) => `<li><span>${esc(c.name)}</span><span class="cell-secondary">${esc(second(c))}</span></li>`).join('')}</ul>`
      : '<p class="muted-text">Nobody.</p>');
    body.innerHTML = `
      <p class="drawer-lede">Worked out now. It is checked again just before sending.</p>
      <div class="drawer-section"><h3 class="drawer-section-title">Will get it (${a.included.length})</h3>${list(a.included, (c) => c.phone || '')}</div>
      <div class="drawer-section"><h3 class="drawer-section-title">Will not get it (${a.left_out.length})</h3>${list(a.left_out, (c) => c.reason)}</div>`;
  } catch (err) {
    if (err.status === 401) return;
    body.innerHTML = `<div class="error-state" role="alert"><div>${esc(err.message)}</div><button type="button" class="btn-secondary" id="pr-preview-retry">Try again</button></div>`;
    bEl('pr-preview-retry').addEventListener('click', () => openAudience(day));
  }
}

const ALREADY_TODAY = 'Already reminded today';
// Outward-facing and cannot be taken back, so the question lists exactly who
// gets it, worked out by the server just now. `missed`: the run this replaces.
async function sendRemindersNow(missed = null) {
  let audience;
  let emails;
  try {
    const [a, clients] = await Promise.all([billingApi(`/audience?at=${istToday()}`), apiFetch('/api/clients')]);
    audience = a;
    emails = new Map(clients.map((c) => [c.id, c.email]));
  } catch (err) {
    if (err.status !== 401) reportError(err, 'Could not load the list of clients');
    return;
  }
  const { included, left_out: leftOut } = audience;
  const already = leftOut.filter((c) => c.reason === ALREADY_TODAY).length;
  const n = included.length;
  showConfirm({
    title: n ? `Send payment reminder to ${n} active client${n === 1 ? '' : 's'}?` : 'Nobody to remind',
    body: `${n ? `<p>This sends a WhatsApp message to ${n === 1 ? 'this client' : 'these clients'} now. It cannot be taken back.</p>
      <ul class="recipient-list" tabindex="0" aria-label="Clients who get it">${included.map((c) => `<li><span>${esc(c.name)}</span><span class="cell-secondary">${esc(emails.get(c.id) || '')}</span></li>`).join('')}</ul>` : ''}
      ${already ? `<p class="mt-2">${already === 1 ? '1 client was already reminded today and is left out.' : `${already} clients were already reminded today and are left out.`}</p>` : ''}
      ${leftOut.length ? `<p class="mt-2">${leftOut.length} will not get it. <button type="button" class="link-btn" id="pr-send-why">See why</button></p>` : ''}
      ${!n && !leftOut.length ? '<p>There are no active clients.</p>' : ''}`,
    confirmLabel: n ? `Send to ${plural(n, 'client')}` : null, busyLabel: 'Sending… do not close this page.', danger: false,
    onConfirm: async () => {
      const r = await apiFetch('/api/admin/payment-notifications/send-reminders', {
        method: 'POST', body: JSON.stringify({ confirm: true, ...(missed ? { schedule_id: missed } : {}) }),
      });
      showToast(`${r.sent} sent, ${r.failed} failed.`, r.failed ? 'error' : 'success');
      if (state.viewTab.billing === 'reminders') loadReminders(); else loadMonth();
    },
  });
  bEl('pr-send-why')?.addEventListener('click', () => { closeConfirm(); setTimeout(() => openAudience(istToday()), 0); });
}

/* ---------- Message log ---------- */
const PR_KIND_LABELS = {
  payment_reminder: 'Payment reminder',
  suspension_warning: 'Suspension warning',
  service_suspended: 'Service suspended',
};
const PR_WHY_LABELS = { scheduled: 'Joining day', nonpayment_timeline: 'Unpaid follow-up', manual_bulk: 'Sent by you', admin_schedule: 'Monthly date' };
// sent = accepted by Meta only, delivered = reached the phone, read = opened.
const PR_STATUS_TONE = { sent: 'neutral', delivered: 'info', read: 'success', failed: 'danger' };
const PR_STATUS_LABEL = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed' };

function startPaymentRemindersPolling() {
  stopPaymentRemindersPolling();
  billing.logTimer = setInterval(() => loadPaymentReminders({ quiet: true }), 15000);
}
function stopPaymentRemindersPolling() {
  clearInterval(billing.logTimer);
  billing.logTimer = null;
}

async function loadPaymentReminders({ quiet = false } = {}) {
  if (!quiet) showTableLoading('pr-table-body', 9);
  try {
    const qs = new URLSearchParams();
    for (const key of ['status', 'kind']) {
      const v = bEl(`pr-filter-${key}`).value;
      if (v) qs.set(key, v);
    }
    const log = await apiFetch(`/api/admin/payment-notifications?${qs}`);
    // Nothing new: leave the page alone, so a screen reader stays quiet too.
    if (quiet && JSON.stringify(log) === JSON.stringify(billing.log)) return;
    billing.log = log;
    if (!quiet) resetPage('pr');
    bEl('pr-count').setAttribute('aria-live', quiet ? 'off' : 'polite');
    renderPaymentReminders();
  } catch (err) {
    if (!quiet) billingFailed(err, () => showTableError('pr-table-body', 9, err.message, () => loadPaymentReminders()));
  }
}

function paymentRemindersVisibleRows() {
  const q = bEl('pr-filter-search').value.trim().toLowerCase();
  if (!q) return billing.log.rows;
  return billing.log.rows.filter((r) =>
    (r.client_name || '').toLowerCase().includes(q) || (r.recipient_phone || '').toLowerCase().includes(q));
}

function renderPaymentReminders() {
  const { summary, senderConfigured } = billing.log;
  const banner = bEl('pr-sender-banner');
  banner.style.display = senderConfigured ? 'none' : 'flex';
  banner.innerHTML = senderConfigured ? '' : `
    <i data-lucide="alert-triangle" class="icon-16"></i>
    <span class="alert-body"><strong>Payment messages can't be sent yet.</strong> Wasi's own WhatsApp number for these messages is not connected, so every message below is recorded as Failed. Ask the person who runs the server to connect it.</span>`;

  if (summary) {
    bEl('pr-summary').innerHTML = [
      { label: 'Total sent', value: summary.total },
      { label: 'Delivered', value: summary.delivered_only + summary.read },
      { label: 'Read', value: summary.read },
      { label: 'Not yet delivered', value: summary.sent_only },
      { label: 'Failed', value: summary.failed, tone: summary.failed > 0 ? 'danger' : undefined },
      { label: 'Clients reminded', value: summary.clients_reminded },
    ].map((t) => kpiTileHtml(t)).join('');
  }

  const all = paymentRemindersVisibleRows();
  bEl('pr-count').textContent = plural(all.length, 'message');
  const tbody = bEl('pr-table-body');
  if (!all.length) {
    bEl('pr-pager').hidden = true;
    tbody.innerHTML = emptyRow(9, 'No payment messages recorded', 'Reminders, warnings and suspension notices will be listed here once sent.', 'bell-ring');
    refreshIcons();
    return;
  }
  tbody.innerHTML = pageSlice('pr', all, 25, 'pr-pager', renderPaymentReminders).map((r) => `
    <tr>
      <td data-label="Client">${esc(r.client_name)}</td>
      <td data-label="Phone">${esc(r.recipient_phone || '-')}</td>
      <td data-label="Message">${esc(PR_KIND_LABELS[r.kind] || r.kind)}</td>
      <td data-label="Why">${esc(PR_WHY_LABELS[r.trigger] || r.trigger)}</td>
      <td data-label="Status">${badge(PR_STATUS_LABEL[r.status] || r.status, PR_STATUS_TONE[r.status] || 'neutral')}</td>
      <td data-label="Sent">${timeText(r.sent_at || r.created_at)}</td>
      <td data-label="Delivered">${timeText(r.delivered_at)}</td>
      <td data-label="Read">${timeText(r.read_at)}</td>
      <td data-label="Problem" class="cell-wrap">${esc(r.error_message || '')}</td>
    </tr>`).join('');
  refreshIcons();
}

function exportPaymentRemindersCsv() {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // neutralize spreadsheet formula injection
    return `"${s.replace(/"/g, '""')}"`;
  };
  const when = (v) => (v ? timeText(v) : '');
  const lines = [['Client', 'Phone', 'Message', 'Why', 'Status', 'Sent', 'Delivered', 'Read', 'Failed', 'Problem'],
    ...paymentRemindersVisibleRows().map((r) => [
      r.client_name, r.recipient_phone, PR_KIND_LABELS[r.kind] || r.kind, PR_WHY_LABELS[r.trigger] || r.trigger,
      PR_STATUS_LABEL[r.status] || r.status, when(r.sent_at), when(r.delivered_at), when(r.read_at), when(r.failed_at), r.error_message,
    ])].map((row) => row.map(cell).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `payment-reminders-${istToday()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------------------------------------------------------------
   Follow-ups
   --------------------------------------------------------------- */
const MAX_STEPS = 4;

async function loadFollowUps() {
  const form = bEl('billing-settings-form');
  billing.settings = null;
  form.hidden = true;
  setInlineError('bs-load-error', null);
  bEl('bs-loading').hidden = false;
  try {
    billing.settings = await settingsNow();
    fillFollowUps();
    form.hidden = false;
  } catch (err) {
    billingFailed(err, () => setInlineError('bs-load-error', err.message, loadFollowUps));
  } finally {
    bEl('bs-loading').hidden = true;
  }
}

function fillFollowUps() {
  const s = billing.settings;
  drawSteps(s.steps);
  bEl('bs-suspend-on').checked = s.suspend_enabled;
  bEl('bs-suspend-days').value = s.suspend_after_days;
  bEl('bs-online-days').value = s.online_grace_days;
  bEl('bs-online-warning').checked = s.online_warning;
  bEl('bs-joining').checked = s.joining_day_reminder;
  bEl('bs-skip-online').checked = s.skip_paid_ahead;
  bEl('bs-skip-new').value = s.skip_new_days;
  setInlineError('bs-error', null);
  showFieldErrors(bEl('billing-settings-form'), {});
  followUpsChanged();
}

function drawSteps(steps) {
  bEl('bs-steps').innerHTML = steps.map((s, i) => `
    <div class="bill-step field" data-step>
      <div class="bill-step-row">
        <input type="number" class="form-input" id="bs-step-${i}" data-step-days min="1" max="60" step="1" inputmode="numeric" value="${esc(s.days)}" aria-label="Step ${i + 1}, days after unpaid" aria-describedby="bs-step-${i}-error" />
        <span>days after unpaid:</span>
        <select class="form-input" data-step-kind aria-label="Step ${i + 1}, message">
          <option value="reminder"${s.kind === 'reminder' ? ' selected' : ''}>Reminder ("please pay")</option>
          <option value="warning"${s.kind === 'warning' ? ' selected' : ''}>Warning ("service will be switched off")</option>
        </select>
        ${steps.length > 1 ? `<button type="button" class="btn-ghost btn-sm" data-step-remove="${i}" aria-label="Remove step ${i + 1}"><i data-lucide="x" class="icon-14"></i></button>` : ''}
      </div>
      <div class="field-error" id="bs-step-${i}-error"></div>
    </div>`).join('');
  bEl('bs-step-add').hidden = steps.length >= MAX_STEPS;
  bEl('bs-step-limit').hidden = steps.length < MAX_STEPS;
  refreshIcons();
}

// The form as typed (text, not numbers), so "changed" is exact.
const readSteps = () => [...bEl('bs-steps').querySelectorAll('[data-step]')].map((row) => ({
  days: row.querySelector('[data-step-days]').value.trim(), kind: row.querySelector('[data-step-kind]').value,
}));
const readFollowUps = () => ({
  steps: readSteps(),
  suspend_enabled: bEl('bs-suspend-on').checked,
  suspend_after_days: bEl('bs-suspend-days').value.trim(),
  online_grace_days: bEl('bs-online-days').value.trim(),
  online_warning: bEl('bs-online-warning').checked,
  joining_day_reminder: bEl('bs-joining').checked,
  skip_paid_ahead: bEl('bs-skip-online').checked,
  skip_new_days: bEl('bs-skip-new').value.trim(),
});
function followUpsDirty() {
  const s = billing.settings;
  if (!s) return false;
  const typed = readFollowUps();
  return Object.keys(typed).some((k) => (k === 'steps'
    ? JSON.stringify(typed.steps) !== JSON.stringify(s.steps.map((x) => ({ days: String(x.days), kind: x.kind })))
    : String(typed[k]) !== String(s[k])));
}

// { errors by field id, value } - value is what the server gets.
function checkFollowUps() {
  const f = readFollowUps();
  const errors = {};
  const seen = new Set();
  const steps = f.steps.map((s, i) => {
    const days = wholeNumber(s.days, 1, 60);
    if (days === null) errors[`bs-step-${i}`] = rangeError(1, 60);
    else if (seen.has(days)) errors[`bs-step-${i}`] = 'Two steps are on the same day.';
    else if (s.kind === 'warning' && !f.suspend_enabled) errors[`bs-step-${i}`] = 'A warning says service will be switched off. Turn switch-off on, or change it to a reminder.';
    seen.add(days);
    return { days, kind: s.kind };
  });
  // Off: the number is not in use, so a wrong one must not block saving.
  const off = wholeNumber(f.suspend_after_days, 2, 90) ?? (f.suspend_enabled ? null : billing.settings.suspend_after_days);
  if (off === null) errors['bs-suspend-days'] = rangeError(2, 90);
  else if (f.suspend_enabled && !Object.keys(errors).length) {
    if (steps.some((s) => s.days >= off)) errors['bs-suspend-days'] = 'Switch-off must come after the last step.';
    else if (!steps.some((s) => s.kind === 'warning')) errors['bs-suspend-days'] = 'Add a warning before switch-off, so the client is told.';
  }
  const online = wholeNumber(f.online_grace_days, 0, 30);
  if (online === null) errors['bs-online-days'] = rangeError(0, 30);
  const skipNew = wholeNumber(f.skip_new_days, 0, 60);
  if (skipNew === null) errors['bs-skip-new'] = rangeError(0, 60);
  return {
    errors,
    value: { ...f, steps: steps.sort((a, b) => a.days - b.days), suspend_after_days: off, online_grace_days: online, skip_new_days: skipNew },
  };
}

function followUpsChanged() {
  const { errors, value } = checkFollowUps();
  const dirty = followUpsDirty();
  bEl('bs-save-btn').disabled = !dirty;
  bEl('bs-reset-btn').disabled = !dirty;
  bEl('bs-suspend-days').disabled = !value.suspend_enabled;
  bEl('bs-online-hint').textContent = value.online_warning
    ? 'After this their service is switched off. They see a notice inside Wasi and get one WhatsApp warning when the wait starts.'
    : 'After this their service is switched off. They see a notice inside Wasi, but get no WhatsApp message.';
  const wrong = Object.keys(errors).some((id) => id.startsWith('bs-step') || id === 'bs-suspend-days');
  const on = (days) => dayText(addDays(istToday(), days));
  const text = wrong ? '' : `Marked unpaid on ${dayText(istToday())}: ${[
    ...value.steps.map((s) => `${s.kind} on ${on(s.days)}`),
    value.suspend_enabled ? `service off on ${on(value.suspend_after_days)}` : 'service stays on',
  ].join(', ')}.`;
  if (bEl('bs-example').textContent !== text) bEl('bs-example').textContent = text;
}

function addStep() {
  const steps = readSteps();
  const last = Math.max(0, ...steps.map((s) => Number(s.days) || 0));
  drawSteps([...steps, { days: Math.min(60, last + 1), kind: 'reminder' }]);
  followUpsChanged();
  bEl(`bs-step-${steps.length}`).focus();
}
function removeStep(i) {
  const steps = readSteps();
  steps.splice(i, 1);
  drawSteps(steps);
  followUpsChanged();
  (bEl(`bs-step-${i}`) || bEl('bs-step-add')).focus();
}

const FOLLOWUP_FIELDS = {
  steps: 'bs-step-0', suspend_after_days: 'bs-suspend-days', online_grace_days: 'bs-online-days', skip_new_days: 'bs-skip-new',
};
function followUpsRefused(err) {
  if (err.status === 401) return;
  if (FOLLOWUP_FIELDS[err.body?.field]) showFieldErrors(bEl('billing-settings-form'), { [FOLLOWUP_FIELDS[err.body.field]]: err.message });
  setInlineError('bs-error', err.message);
}

async function saveFollowUps(e) {
  e.preventDefault();
  const { errors, value } = checkFollowUps();
  setInlineError('bs-error', [...new Set(Object.values(errors))].join(' ') || null);
  if (showFieldErrors(bEl('billing-settings-form'), errors)) return;
  const save = async () => {
    await billingApi('/settings', 'PUT', value);
    billing.settings = value;
    fillFollowUps();
    showToast('Saved.', 'success');
  };
  let changes = [];
  try {
    await whileSaving(bEl('bs-save-btn'), async () => {
      ({ changes } = await billingApi('/settings?check=1', 'PUT', value));
      if (!changes.length) await save();
    });
  } catch (err) { followUpsRefused(err); return; }
  if (!changes.length) { followUpsChanged(); return; }
  const when = (day) => (istDay(day) <= istToday() ? 'today' : dayText(day));
  const line = (c) => {
    const what = c.what === 'service_off' ? 'service off' : 'warning';
    const was = c.was ? `, was ${esc(when(c.was))}` : '';
    if (!c.now) return `${esc(c.name)}: <strong>no ${what}</strong>${was}`;
    const day = when(c.now);
    return `${esc(c.name)}: ${what} ${day === 'today' ? '' : 'on '}<strong>${esc(day)}</strong>${was}`;
  };
  showConfirm({
    title: 'Save these changes?',
    body: `<p>${changes.length === 1 ? 'This client is' : 'These clients are'} affected now:</p><ul class="bill-list">${changes.map((c) => `<li>${line(c)}</li>`).join('')}</ul>`,
    confirmLabel: 'Save', busyLabel: 'Saving…',
    danger: changes.some((c) => c.what === 'service_off' && c.now && (!c.was || c.now < c.was)),
    onConfirm: save,
  });
}

// Returns true when it asked instead; `go(historyMode)` runs if the admin leaves.
function askBeforeLeavingFollowUps(go) {
  if (!state.token || !bEl('view-billing').classList.contains('active') || !followUpsDirty()) return false;
  // Browser Back has already changed the address: put it back until the answer.
  const movedAway = location.hash !== hashForView('billing');
  if (movedAway) history.pushState({ view: 'billing' }, '', hashForView('billing'));
  confirmLeave(() => {
    billing.settings = null; // nothing left to lose
    go(movedAway ? 'push' : undefined);
  });
  return true;
}

/* ---------------------------------------------------------------
   Coupons
   --------------------------------------------------------------- */
const COUPON_TILES = [['all', 'All'], ['live', 'Live'], ['scheduled', 'Starts later'], ['ended', 'Ended'], ['used_up', 'Used up'], ['off', 'Off']];
const COUPON_TONE = { live: 'success', scheduled: 'info', ended: 'neutral', used_up: 'neutral', off: 'neutral' };
const couponById = (id) => billing.coupons.find((c) => c.id === id);
const isLocked = (c) => Boolean(c && (c.locked || c.uses > 0));
function offerText(c) {
  if (c.offer_type === 'percent_off') return `${c.offer_value}% off`;
  return c.offer_type === 'amount_off' ? `${rupees(c.offer_value)} off` : `Pay ${rupees(c.offer_value)}`;
}
function couponDates(c) {
  if (c.ends_on) return `${dayText(c.starts_on)} to ${dayText(c.ends_on)}`;
  return c.status === 'scheduled' ? `From ${dayText(c.starts_on)}, no end date` : 'No end date';
}

async function loadCoupons() {
  if (!billing.coupons.length) showTableLoading('coupons-table-body', 9);
  try {
    billing.coupons = await billingApi('/coupons');
    redrawTiles('coupon-tiles', 'data-coupon-tile', COUPON_TILES,
      (key) => billing.coupons.filter((c) => key === 'all' || c.status === key).length, billing.couponTile);
    drawCoupons();
  } catch (err) {
    billingFailed(err, () => {
      bEl('coupon-tiles').innerHTML = '';
      showTableError('coupons-table-body', 9, err.message, loadCoupons);
    });
  }
}

function couponRowHtml(c) {
  const code = esc(c.code);
  const used = c.max_uses ? `${c.uses} of ${c.max_uses}` : String(c.uses);
  const noLimit = c.status === 'live' && !c.ends_on && !c.max_uses;
  return `
    <tr data-row-id="${esc(c.id)}">
      <td data-label="Code"><span class="bill-cell"><button type="button" class="link-btn bill-name" data-act="edit" data-key="edit" aria-label="${code}, edit">${code}</button>${c.note ? `<span class="cell-sub bill-note">${esc(c.note)}</span>` : ''}</span></td>
      <td data-label="Offer"><span class="bill-cell">${esc(offerText(c))}${c.extra_instagram_days ? `<span class="cell-sub">and Instagram for ${plural(c.extra_instagram_days, 'day')}</span>` : ''}</span></td>
      <td data-label="Plans" class="cell-wrap"><span class="bill-cell">${esc(c.plans.join(', '))}</span></td>
      <td data-label="Dates">${esc(couponDates(c))}</td>
      <td data-label="Used"><button type="button" class="link-btn" data-act="uses" data-key="uses" aria-label="${used} used, see who used ${code}">${used}</button></td>
      <td data-label="Money received">${rupees(c.revenue_inr)}</td>
      <td data-label="Status"><span class="bill-badges">${badge(COUPON_TILES.find(([k]) => k === c.status)?.[1] || c.status, COUPON_TONE[c.status])}${noLimit ? badge('No limit', 'warning') : ''}</span></td>
      <td data-label="On"><label class="wasi-toggle"><input type="checkbox" data-coupon-toggle data-key="toggle" aria-label="${code} on or off" ${c.enabled ? 'checked' : ''}></label></td>
      <td data-label="Actions">${rowMenuHtml(`Actions for ${c.code}`, [['edit', 'Edit'], ['uses', 'Who used it'], ['copy', 'Copy code'], !isLocked(c) && ['delete', 'Delete', true]])}</td>
    </tr>`;
}

function drawCoupons() {
  const q = bEl('coupon-search').value.trim().toLowerCase();
  const all = billing.coupons.filter((c) => (billing.couponTile === 'all' || c.status === billing.couponTile)
    && (!q || c.code.toLowerCase().includes(q) || (c.note || '').toLowerCase().includes(q)));
  bEl('coupon-count').textContent = plural(all.length, 'coupon');
  let html;
  if (all.length) html = pageSlice('coupons', all, 25, 'coupons-pager', drawCoupons).map(couponRowHtml).join('');
  else {
    bEl('coupons-pager').hidden = true;
    const [title, text, act, label] = billing.coupons.length
      ? ['No coupons here', 'Choose another tile or clear the search.', 'showall', 'Show all']
      : ['No coupons yet', 'Make a code to give clients a lower price.', 'new', 'New coupon'];
    html = stateRow(9, `<div class="empty-state"><i data-lucide="ticket-percent" class="empty-icon"></i><div class="empty-title">${title}</div><div>${text}</div><button type="button" class="btn-secondary" data-act="${act}">${label}</button></div>`);
  }
  redrawKeepingFocus(bEl('coupons-table-body'), html, 'coupon-search');
}

function toggleCoupon(c, box) {
  const save = () => billingApi(`/coupons/${c.id}`, 'PATCH', { enabled: !c.enabled });
  if (!c.enabled) {
    if (c.ends_on && c.ends_on < istToday()) {
      box.checked = false;
      showToast(`This coupon ended on ${dayText(c.ends_on)}. Change the end date first.`, 'error');
      return;
    }
    save().then(() => { showToast(`${c.code} is on.`, 'success'); loadCoupons(); }).catch((err) => {
      box.checked = false;
      if (err.status !== 401) reportError(err, `Could not switch on ${c.code}`);
    });
    return;
  }
  box.checked = true; // until confirmed
  showConfirm({
    title: `Switch off ${c.code}?`,
    body: '<p>Nobody can use it from now. People who already paid keep their price.</p>',
    confirmLabel: 'Switch off', busyLabel: 'Saving…', danger: false,
    onConfirm: async () => { await save(); showToast(`${c.code} is off.`, 'success'); loadCoupons(); },
  });
}

function deleteCoupon(c) {
  showConfirm({
    title: `Delete ${c.code}?`, body: '<p>It was never used. This cannot be undone.</p>',
    confirmLabel: 'Delete', busyLabel: 'Deleting…',
    onConfirm: async () => {
      await billingApi(`/coupons/${c.id}`, 'DELETE');
      showToast(`${c.code} deleted.`, 'success');
      loadCoupons();
    },
  });
}

/* ---------- New / edit coupon ---------- */
const partnerName = (plan) => titleCase(plan.partner_app_id);
const planTag = (p) => (p.whatsapp && p.instagram ? 'WhatsApp + Instagram' : p.instagram ? 'Instagram' : 'WhatsApp');

async function openCoupon(c = null) {
  let plans;
  try { plans = await billingPlans(); } catch (err) { if (err.status !== 401) reportError(err, 'Could not load the plans'); return; }
  billing.coupon = c;
  const form = bEl('coupon-form');
  form.reset();
  setInlineError('coupon-error', null);
  bEl('coupon-drawer-title').textContent = c ? `Edit ${c.code}` : 'New coupon';
  bEl('coupon-save-btn').textContent = c ? 'Save changes' : 'Create coupon';
  bEl('coupon-plans').innerHTML = plans.map((p) => `
    <label class="choice bill-plan"><input type="checkbox" value="${esc(p.id)}" ${c?.plans.includes(p.id) ? 'checked' : ''} /><span>${esc(p.id)}</span>
      ${badge(planTag(p), 'neutral')}${p.partner_app_id ? badge(`${partnerName(p)} only`, 'info') : ''}</label>`).join('');
  bEl('coupon-code').value = c?.code || '';
  bEl('coupon-note').value = c?.note || '';
  form.elements['coupon-offer'].value = c?.offer_type || 'amount_off';
  bEl('coupon-value').value = c?.offer_value || '';
  bEl('coupon-extra').value = c?.extra_instagram_days ? 'instagram' : '';
  bEl('coupon-extra-days').value = c?.extra_instagram_days || 30;
  bEl('coupon-start').value = c?.starts_on || istToday();
  bEl('coupon-end').value = c?.ends_on || '';
  bEl('coupon-once').checked = c ? c.once_per_client : true;
  bEl('coupon-max').value = c?.max_uses || '';
  bEl('coupon-enabled').checked = c ? c.enabled : true;

  const locked = isLocked(c);
  const why = !locked ? '' : c.uses ? `Used ${plural(c.uses, 'time')}` : 'A client has opened a payment with it';
  bEl('coupon-locked').hidden = !locked;
  bEl('coupon-locked').textContent = locked ? `${why}, so the code, offer and plans are fixed. Make a new coupon for a different offer.` : '';
  [bEl('coupon-code'), ...form.elements['coupon-offer'], bEl('coupon-value'), bEl('coupon-plans-all'), bEl('coupon-extra'), bEl('coupon-extra-days'),
    ...bEl('coupon-plans').querySelectorAll('input')].forEach((f) => { f.disabled = locked; });

  showFieldErrors(form, {});
  drawCouponLabels();
  openBillingDrawer('coupon-drawer', locked ? 'coupon-note' : 'coupon-code');
  previewCoupon();
}

const couponOffer = () => bEl('coupon-form').elements['coupon-offer'].value;
const couponPlans = () => [...bEl('coupon-plans').querySelectorAll('input:checked')].map((i) => i.value);
function drawCouponLabels() {
  bEl('coupon-value-label').textContent = { amount_off: 'Rupees off', percent_off: 'Percent off', fixed_price: 'They pay' }[couponOffer()];
  bEl('coupon-extra-days-field').hidden = !bEl('coupon-extra').value;
}
const couponValue = () => wholeNumber(bEl('coupon-value').value.trim(), 1, couponOffer() === 'percent_off' ? 100 : 1000000);

// Prices always come from the server. Resolves false when they could not be worked out.
async function previewCoupon() {
  clearTimeout(billing.previewTimer);
  const seq = ++billing.previewSeq;
  const host = bEl('coupon-preview');
  const value = couponValue();
  const plans = couponPlans();
  const show = (html, failed) => {
    billing.previewFailed = failed;
    bEl('coupon-save-btn').disabled = failed && !isLocked(billing.coupon);
    host.innerHTML = html;
  };
  if (value === null || !plans.length) { show('<p class="muted-text">Enter the offer and tick a plan to see the price.</p>', false); return true; }
  try {
    const rows = await billingApi('/coupons/preview', 'POST', { offer_type: couponOffer(), offer_value: value, plans });
    if (seq !== billing.previewSeq) return true;
    const gst = new Set(billing.plans.filter((p) => p.gst_inr > 0).map((p) => p.id));
    show(`<ul class="bill-prices">${rows.map((r) => `<li>${esc(r.plan)}: ${r.you_pay_inr === r.price_inr ? '' : `<span class="sr-only">was </span><span class="strike-price">${rupees(r.price_inr)}</span> <span class="sr-only">now </span>`}<strong>${rupees(r.you_pay_inr)}</strong>${gst.has(r.plan) ? ' <span class="muted-text">with GST</span>' : ''}</li>`).join('')}</ul>`, false);
    return true;
  } catch (err) {
    if (seq !== billing.previewSeq || err.status === 401) return false;
    show('<p>Could not work out the price. <button type="button" class="link-btn" id="coupon-preview-retry">Try again</button></p>', true);
    bEl('coupon-preview-retry').addEventListener('click', () => previewCoupon());
    return false;
  }
}

const COUPON_FIELDS = {
  code: 'coupon-code', offer_value: 'coupon-value', plans: 'coupon-plans', extra_instagram_days: 'coupon-extra-days',
  starts_on: 'coupon-start', ends_on: 'coupon-end', max_uses: 'coupon-max',
};

function readCoupon() {
  const c = billing.coupon;
  const errors = {};
  const max = bEl('coupon-max').value.trim();
  const body = {
    note: bEl('coupon-note').value.trim() || null,
    starts_on: bEl('coupon-start').value,
    ends_on: bEl('coupon-end').value || null,
    once_per_client: bEl('coupon-once').checked,
    max_uses: max ? wholeNumber(max, 1, 1000000) : null,
    enabled: bEl('coupon-enabled').checked,
  };
  if (!isLocked(c)) {
    Object.assign(body, {
      code: bEl('coupon-code').value.trim().toUpperCase(),
      offer_type: couponOffer(),
      offer_value: couponValue(),
      plans: couponPlans(),
      extra_instagram_days: bEl('coupon-extra').value ? wholeNumber(bEl('coupon-extra-days').value.trim(), 1, 365) : null,
    });
    if (!/^[A-Z0-9]{3,20}$/.test(body.code)) errors['coupon-code'] = 'Enter a code with 3 to 20 letters and numbers.';
    else if (billing.coupons.some((x) => x.id !== c?.id && x.code === body.code)) errors['coupon-code'] = `${body.code} already exists.`;
    if (body.offer_value === null) errors['coupon-value'] = body.offer_type === 'percent_off' ? 'Enter a percent from 1 to 100.' : 'Enter an amount above 0.';
    if (!body.plans.length) errors['coupon-plans'] = 'Tick at least one plan.';
    if (bEl('coupon-extra').value) {
      const has = billing.plans.find((p) => p.instagram && body.plans.includes(p.id));
      if (has) errors['coupon-extra-days'] = `${has.id} already includes Instagram. Remove the free extra or untick this plan.`;
      else if (body.extra_instagram_days === null) errors['coupon-extra-days'] = 'Enter 1 to 365 days.';
    }
  }
  if (!body.starts_on) errors['coupon-start'] = 'Pick a date.';
  else if (body.ends_on && body.ends_on < body.starts_on) errors['coupon-end'] = 'The last day must be on or after the first day.';
  if (max && body.max_uses === null) errors['coupon-max'] = 'Enter a whole number above 0, or leave it empty.';
  else if (c && body.max_uses && body.max_uses < c.uses) errors['coupon-max'] = `It was already used ${plural(c.uses, 'time')}. Enter ${c.uses} or more.`;
  return { body, errors };
}

async function saveCoupon(e) {
  e.preventDefault();
  const c = billing.coupon;
  const { body, errors } = readCoupon();
  setInlineError('coupon-error', null);
  if (showFieldErrors(bEl('coupon-form'), errors)) return;
  const save = async () => {
    await billingApi(c ? `/coupons/${c.id}` : '/coupons', c ? 'PATCH' : 'POST', body);
    showToast(c ? `${c.code} saved.` : `${body.code} created.`, 'success');
  };
  const done = () => { closeDrawer(bEl('coupon-drawer')); loadCoupons(); };
  if (!c && !body.ends_on && !body.max_uses) {
    showConfirm({
      title: 'Create this coupon?', body: '<p>It has no end date and no limit.</p>', confirmLabel: 'Create coupon', busyLabel: 'Saving…', danger: false,
      onConfirm: async () => {
        try { await save(); } catch (err) {
          if (!COUPON_FIELDS[err.body?.field]) throw err;
          closeConfirm();
          setTimeout(() => couponRefused(err), 0);
          return;
        }
        closeConfirm();
        setTimeout(done, 0);
      },
    });
    return;
  }
  try {
    await whileSaving(bEl('coupon-save-btn'), save);
    done();
  } catch (err) { couponRefused(err); }
}
function couponRefused(err) {
  if (err.status === 401) return;
  const field = COUPON_FIELDS[err.body?.field];
  if (!field || bEl(field).closest('[hidden]')) setInlineError('coupon-error', err.message);
  else showFieldErrors(bEl('coupon-form'), { [field]: err.message });
}

async function openCouponUses(c) {
  bEl('coupon-usage-code').textContent = c.code;
  showTableLoading('coupon-usage-body', 5);
  if (!bEl('coupon-usage-drawer').classList.contains('open')) openBillingDrawer('coupon-usage-drawer');
  try {
    const rows = await billingApi(`/coupons/${c.id}/uses`);
    const extra = (u) => (!u.extra_ends_at ? '-' : u.extra_open ? `Instagram until ${dayText(u.extra_ends_at)}` : 'Ended');
    bEl('coupon-usage-body').innerHTML = rows.length ? rows.map((u) => `
      <tr data-row-id="${esc(u.client_id || '')}">
        <td data-label="Client">${u.client_id ? `<button type="button" class="link-btn bill-name" data-act="open">${esc(u.client_name)}</button>` : esc(u.client_name || 'Deleted client')}</td>
        <td data-label="Plan">${esc(u.plan || '-')}</td>
        <td data-label="Paid">${rupees(u.paid_inr)}</td>
        <td data-label="Date">${dayText(u.paid_at)}</td>
        <td data-label="Free extra">${esc(extra(u))}</td>
      </tr>`).join('') : emptyRow(5, 'Nobody has used it yet.', '', 'ticket-percent');
    refreshIcons();
  } catch (err) {
    if (err.status !== 401) showTableError('coupon-usage-body', 5, err.message, () => openCouponUses(c));
  }
}

/* ---------------------------------------------------------------
   Subscriptions
   --------------------------------------------------------------- */
async function loadSubscriptions() {
  const grid = bEl('billing-stats');
  grid.innerHTML = Array.from({ length: 3 }, () =>
    '<div class="kpi-tile" aria-hidden="true"><span class="skeleton sk-kpi w-50"></span><span class="skeleton sk-text w-70"></span></div>'
  ).join('');
  showTableLoading('billing-table-body', 5);
  try {
    const overview = await billingApi('/overview');
    state.billingRows = overview.subscriptions;
    resetPage('billing');
    grid.innerHTML = [
      { icon: 'indian-rupee', label: 'Expected each month', value: rupees(overview.estimatedMrr) },
      { icon: 'check-circle', label: 'Active Subscriptions', value: overview.activeCount },
      { icon: 'alert-triangle', label: 'Not paid or failed', value: overview.failedOrPendingCount, tone: overview.failedOrPendingCount > 0 ? 'warning' : undefined },
    ].map((c) => kpiTileHtml(c)).join('');
    drawSubscriptions();
  } catch (err) {
    billingFailed(err, () => {
      grid.innerHTML = '';
      showTableError('billing-table-body', 5, err.message, loadSubscriptions);
    });
  }
}

function drawSubscriptions() {
  const all = state.billingRows;
  if (!all.length) bEl('billing-pager').hidden = true;
  bEl('billing-table-body').innerHTML = all.length ? pageSlice('billing', all, 25, 'billing-pager', drawSubscriptions).map((s) => `
    <tr>
      <td data-label="Client">${esc(s.client_name)}</td>
      <td data-label="Plan">${esc(s.plan)}</td>
      <td data-label="Status">${statusBadge(s.status)}</td>
      <td data-label="Renews At">${dayText(s.renews_at)}</td>
      <td data-label="Payment Ref" class="cell-mono">${esc(s.payment_provider_ref || '-')}</td>
    </tr>`).join('') : emptyRow(5, 'No subscriptions yet', 'Subscriptions appear here once a client picks a plan.', 'credit-card');
  refreshIcons();
}

/* ---------------------------------------------------------------
   Payments that came to you directly
   --------------------------------------------------------------- */
const METHOD_LABEL = { upi: 'UPI', bank: 'Bank transfer', cash: 'Cash', card: 'Card', other: 'Other' };

function offlineListHtml(rows) {
  if (!rows.length) return '<p class="muted-text">No payments recorded yet.</p>';
  return `<ul class="bill-payments">${rows.map((p) => `
    <li data-row-id="${esc(p.id)}">
      <div>
        <strong${p.voided_at ? ' class="strike-price"' : ''}>${rupees(p.amount_inr)}</strong> on ${esc(dayText(p.paid_on))}, ${esc(METHOD_LABEL[p.method] || p.method)}
        <span class="cell-sub">${[p.plan, p.gst_inr ? `GST ${rupees(p.gst_inr)}` : '', p.covers_until && `paid until ${dayText(p.covers_until)}`, p.reference && `reference ${p.reference}`, p.note].filter(Boolean).map(esc).join(' · ')}</span>
        ${p.voided_at ? `<span class="cell-sub">Not counted: ${esc(p.void_reason)}</span>` : ''}
      </div>
      ${p.voided_at ? '' : `<button type="button" class="btn-ghost btn-sm" data-act="void" aria-label="Entered by mistake: ${rupees(p.amount_inr)} on ${esc(dayText(p.paid_on))}">Entered by mistake</button>`}
    </li>`).join('')}</ul>`;
}

// Fills `host` with one client's recorded payments.
async function loadOffline(host, row) {
  host.innerHTML = '<span class="skeleton sk-title w-70" aria-hidden="true"></span>';
  try {
    const rows = await billingApi(`/offline-payments?clientId=${encodeURIComponent(row.id)}`);
    host.innerHTML = offlineListHtml(rows);
    host.querySelectorAll('[data-act="void"]').forEach((b) => b.addEventListener('click', () => {
      const payment = rows.find((p) => p.id === b.closest('[data-row-id]').dataset.rowId);
      voidPayment(row, payment, () => loadOffline(host, row));
    }));
  } catch (err) {
    if (err.status === 401) return;
    host.innerHTML = `<div class="inline-error" role="alert"><span>${esc(err.message)}</span><button type="button" class="btn-secondary btn-sm">Try again</button></div>`;
    host.querySelector('button').addEventListener('click', () => loadOffline(host, row));
  }
}

function voidPayment(row, p, reload) {
  askWithField('offline-void-reason', {
    title: 'Was this payment entered by mistake?',
    body: `<p>${rupees(p.amount_inr)} from ${esc(row.name)} on ${esc(dayText(p.paid_on))} stops counting. It stays in the list with your reason.</p>
      <label class="field-label" for="offline-void-reason">Reason</label>
      <input type="text" id="offline-void-reason" class="form-input" maxlength="200" autocomplete="off" aria-describedby="confirm-modal-error" />`,
    confirmLabel: 'Stop counting it', busyLabel: 'Saving…',
    onConfirm: async (reason) => {
      if (!reason) throw new Error('Write a reason.');
      const { note } = await billingApi(`/offline-payments/${p.id}/void`, 'POST', { reason });
      showToast(note || 'This payment no longer counts.', 'success');
      if (onClientDetail()) afterClientAction(row); // redraws the list too
      else { reload(); refreshMonth(row.id); }
    },
  });
}

async function openOffline(row) {
  let plans;
  try { plans = await billingPlans(); } catch (err) { if (err.status !== 401) reportError(err, 'Could not load the plans'); return; }
  billing.offlineRow = row;
  bEl('offline-form').reset();
  setInlineError('offline-error', null);
  showFieldErrors(bEl('offline-form'), {});
  bEl('offline-client').textContent = row.name;
  bEl('offline-plan').innerHTML = `<option value="">No plan</option>${plans.map((p) => `<option value="${esc(p.id)}">${esc(p.id)}</option>`).join('')}`;
  bEl('offline-plan').value = plans.some((p) => p.id === row.plan) ? row.plan : '';
  bEl('offline-paid-on').value = istToday();
  bEl('offline-paid-on').max = istToday();
  bEl('offline-covers').value = addMonths(istToday(), 1);
  fillOfflinePrice();
  openBillingDrawer('offline-drawer', 'offline-plan');
  loadOffline(bEl('offline-earlier'), row);
}
function fillOfflinePrice() {
  const plan = billing.plans.find((p) => p.id === bEl('offline-plan').value);
  bEl('offline-amount').value = plan ? plan.price_inr + plan.gst_inr : '';
  bEl('offline-gst').value = plan ? plan.gst_inr : 0;
}

const OFFLINE_FIELDS = { amount_inr: 'offline-amount', gst_inr: 'offline-gst', paid_on: 'offline-paid-on', covers_until: 'offline-covers' };
async function saveOffline(e) {
  e.preventDefault();
  const row = billing.offlineRow;
  const body = {
    client_id: row.id,
    plan: bEl('offline-plan').value || null,
    amount_inr: wholeNumber(bEl('offline-amount').value.trim(), 1, 10000000),
    gst_inr: wholeNumber(bEl('offline-gst').value.trim() || '0', 0, 10000000),
    paid_on: bEl('offline-paid-on').value,
    covers_until: bEl('offline-covers').value,
    method: bEl('offline-method').value,
    reference: bEl('offline-reference').value.trim() || null,
    note: bEl('offline-note').value.trim() || null,
  };
  const errors = {};
  if (body.amount_inr === null) errors['offline-amount'] = 'Enter an amount above 0.';
  if (body.gst_inr === null) errors['offline-gst'] = 'Enter 0 or more.';
  else if (body.amount_inr !== null && body.gst_inr > body.amount_inr) errors['offline-gst'] = 'GST cannot be more than the amount.';
  if (!body.paid_on) errors['offline-paid-on'] = 'Pick a date.';
  else if (body.paid_on > istToday()) errors['offline-paid-on'] = 'Pick today or an earlier day.';
  if (!body.covers_until) errors['offline-covers'] = 'Pick a date.';
  else if (body.paid_on && body.covers_until < body.paid_on) errors['offline-covers'] = 'This must be on or after the day they paid.';
  setInlineError('offline-error', null);
  if (showFieldErrors(bEl('offline-form'), errors)) return;
  try {
    await whileSaving(bEl('offline-save-btn'), () => billingApi('/offline-payments', 'POST', body));
  } catch (err) {
    if (err.status === 401) return;
    const field = OFFLINE_FIELDS[err.body?.field];
    if (field) showFieldErrors(bEl('offline-form'), { [field]: err.message });
    else setInlineError('offline-error', err.message);
    return;
  }
  closeDrawer(bEl('offline-drawer'));
  // The server leaves the client as it is when the payment has already run out.
  showToast(body.covers_until >= istToday() ? `Payment saved. ${row.name} is marked paid.` : 'Payment saved. It only pays for past days, so nothing else changed.', 'success');
  afterClientAction(row);
}

/* ---------------------------------------------------------------
   Client Detail > Billing & Service
   --------------------------------------------------------------- */
// The server's row; a client that is not on This month (still being set up, or
// switched off by an admin) falls back to what its own record says.
const clientBillingRow = (client) => state.billingById?.[client.id] || {
  id: client.id, name: client.name, plan: null, state: null, payment_status: client.payment_status, source: null,
  hold_until: client.payment_hold_until || null, billing_reminders: client.billing_reminders, next_action: null,
};

function clientBillingBannerHtml(client) {
  const row = clientBillingRow(client);
  const next = nextStepText(row);
  let text = '';
  if (row.state === 'off' || (client.status === 'suspended' && client.auto_suspended_for_nonpayment)) {
    text = `<strong>Switched off for not paying${row.off_since ? ` since ${esc(dayText(row.off_since))}` : ''}.</strong> Mark this client paid to switch service back on.`;
  } else if (row.state === 'cannot_warn') {
    text = '<strong>Could not warn this client, so service stays on.</strong> Call them, or check their phone number.';
  } else if (client.payment_status === 'unpaid') {
    const since = row.unpaid_since || client.payment_marked_unpaid_at;
    text = `<strong>Unpaid${since ? ` since ${esc(dayText(since))}` : ''}.</strong>${next ? ` Next: ${esc(next)}.` : ''}`;
  }
  return text ? `<div class="alert alert-danger"><span>${text}</span></div>` : '';
}

function clientBillingRowsHtml(client) {
  if (!canSeeBilling()) return '';
  const row = clientBillingRow(client);
  const held = row.hold_until && istDay(row.hold_until) >= istToday();
  const btn = (act, label) => `<button type="button" class="btn-secondary btn-sm" id="client-bill-${act}" data-client-bill="${act}">${label}</button>`;
  const value = (html) => `<span class="bill-detail-value">${html}</span>`;
  return `
    ${row.state ? detailRow('This month', value(`${billingBadge(row)} ${row.state === 'check' ? btn('paid', 'Paid') : ''}${markedByHand(row) ? btn('undopaid', 'Undo Paid') : ''}${row.state === 'cannot_warn' ? btn('told', 'I told them') : ''}`)) : ''}
    ${row.state ? detailRow('Next step', nextStepHtml(row)) : ''}
    ${detailRow('Extra time', value(held
      ? `Until ${esc(dayText(row.hold_until))} ${btn('hold', 'Change')}${btn('endhold', 'End')}`
      : row.state && row.state !== 'trial' ? `None ${btn('hold', 'Give more days')}` : 'None'))}
    ${detailRow('Monthly reminders', `<label class="wasi-toggle"><input type="checkbox" id="billing-reminders-toggle" aria-label="Monthly reminders on or off" ${row.billing_reminders === false ? '' : 'checked'}><span class="wasi-toggle-label">${row.billing_reminders === false ? 'Off' : 'On'}</span></label>`)}
    <p class="detail-sub-note"><button type="button" class="link-btn" data-client-bill="month">See this month</button></p>`;
}

const clientOfflineCardHtml = () => (canSeeBilling() ? `
  <div class="detail-card" id="client-offline-card">
    <div class="card-head-row bill-card-head">
      <h2 class="detail-card-title">Payments you received directly</h2>
      <button type="button" class="btn-secondary btn-sm" id="client-bill-record" data-client-bill="record">Record payment</button>
    </div>
    <div id="client-offline-list"></div>
  </div>` : '');

function bindClientBilling(client) {
  if (!canSeeBilling()) return;
  const row = clientBillingRow(client);
  const acts = {
    paid: () => markPaid(row), undopaid: () => undoPaid(row), told: () => toldThem(row),
    hold: () => giveMoreDays(row), endhold: () => endExtraTime(row), record: () => openOffline(row),
    month: () => { switchView('billing', { tab: 'month' }); focusViewHeading(); },
  };
  bEl('client-detail-content').querySelectorAll('[data-client-bill]').forEach((b) => b.addEventListener('click', acts[b.dataset.clientBill]));
  // The switches show what is saved; the action itself redraws the page.
  bEl('payment-toggle').addEventListener('change', (e) => {
    const paid = e.target.checked;
    e.target.checked = !paid;
    if (paid) markPaid(row); else markUnpaid(row);
  });
  bEl('billing-reminders-toggle').addEventListener('change', (e) => {
    e.target.checked = !e.target.checked;
    switchReminders(row);
  });
  loadOffline(bEl('client-offline-list'), row);
}

/* ---------------------------------------------------------------
   Wiring
   --------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', () => {
  initTablist(document.querySelector('#view-billing [role="tablist"]'), selectBillingTab);
  on('refresh-billing-btn', 'click', () => {
    if (!askBeforeLeavingFollowUps(() => openBillingTab(state.viewTab.billing))) openBillingTab(state.viewTab.billing);
  });
  document.querySelectorAll('[data-billing-drawer]').forEach((overlay) => overlay.addEventListener('click', (e) => {
    if (e.target === overlay || e.target.closest('[data-close-billing]')) askCloseDrawer(overlay);
  }));

  // This month
  const withRow = (fn) => (id) => { const row = billing.rows.find((r) => r.id === id); if (row) fn(row); };
  bindActs(bEl('bm-table-body'), {
    open: (id) => openClientDetail(id, { tab: 'billing' }),
    paid: withRow(markPaid), unpaid: withRow(markUnpaid), record: withRow(openOffline), hold: withRow(giveMoreDays),
    endhold: withRow(endExtraTime), told: withRow(toldThem), reminders: withRow(switchReminders), undopaid: withRow(undoPaid),
    showall: () => {
      bEl('bm-search').value = '';
      bEl('bm-paytype').value = '';
      setMonthTile('all');
    },
  });
  bindActs(bEl('bm-alert'), {
    sender: () => { switchView('billing', { tab: 'reminders' }); bEl('tab-billing-reminders').focus(); },
    missed: () => sendRemindersNow(billing.missed[0]?.schedule_id),
    cannot_warn: () => setMonthTile('cannot_warn'),
  });
  on('bm-tiles', 'click', (e) => { const b = e.target.closest('[data-bm-tile]'); if (b) setMonthTile(b.dataset.bmTile); });
  const filterMonth = () => { resetPage('month'); drawMonthTable(); };
  on('bm-search', 'input', filterMonth);
  on('bm-paytype', 'change', filterMonth);

  // Reminders
  const list = bEl('pr-sched-list');
  const withSchedule = (fn) => (id) => { const s = scheduleById(id); if (s) fn(s); };
  bindActs(list, {
    move: withSchedule(changeNextDate), skip: withSchedule(skipNext), undo: withSchedule(undoMove),
    edit: withSchedule(openScheduleDrawer), delete: withSchedule(deleteSchedule), add: () => openScheduleDrawer(), retry: loadSchedules,
  });
  list.addEventListener('change', (e) => {
    if (e.target.matches('[data-sched-toggle]')) toggleSchedule(e.target.closest('[data-row-id]').dataset.rowId, e.target);
  });
  bindActs(bEl('pr-next'), { joining: () => { selectBillingTab('followups'); bEl('tab-billing-followups').focus(); } });
  on('pr-preview-btn', 'click', () => openAudience());
  on('pr-send-all-btn', 'click', () => sendRemindersNow(missedSchedule()?.id));
  on('pr-sched-add-btn', 'click', () => openScheduleDrawer());
  on('pr-sched-day', 'change', drawScheduleHints);
  on('pr-sched-hour', 'change', drawScheduleHints);
  on('pr-sched-form', 'submit', saveSchedule);
  on('pr-export-btn', 'click', exportPaymentRemindersCsv);
  on('pr-filter-status', 'change', () => loadPaymentReminders());
  on('pr-filter-kind', 'change', () => loadPaymentReminders());
  on('pr-filter-search', 'input', () => { resetPage('pr'); renderPaymentReminders(); });

  // Follow-ups
  on('billing-settings-form', 'submit', saveFollowUps);
  on('billing-settings-form', 'input', followUpsChanged);
  on('bs-step-add', 'click', addStep);
  on('bs-steps', 'click', (e) => { const b = e.target.closest('[data-step-remove]'); if (b) removeStep(Number(b.dataset.stepRemove)); });
  on('bs-reset-btn', 'click', () => { fillFollowUps(); bEl('bs-step-0').focus(); });

  // Coupons
  const withCoupon = (fn) => (id) => { const c = couponById(id); if (c) fn(c); };
  const setCouponTile = (tile) => {
    billing.couponTile = tile;
    resetPage('coupons');
    pressTile('coupon-tiles', 'data-coupon-tile', tile);
    drawCoupons();
  };
  bindActs(bEl('coupons-table-body'), {
    edit: withCoupon(openCoupon), uses: withCoupon(openCouponUses), copy: withCoupon((c) => copyText(c.code, `${c.code} copied.`)),
    delete: withCoupon(deleteCoupon), new: () => openCoupon(), showall: () => { bEl('coupon-search').value = ''; setCouponTile('all'); },
  });
  bEl('coupons-table-body').addEventListener('change', (e) => {
    if (e.target.matches('[data-coupon-toggle]')) toggleCoupon(couponById(e.target.closest('[data-row-id]').dataset.rowId), e.target);
  });
  on('coupon-tiles', 'click', (e) => { const b = e.target.closest('[data-coupon-tile]'); if (b) setCouponTile(b.dataset.couponTile); });
  on('coupon-search', 'input', () => { resetPage('coupons'); drawCoupons(); });
  on('coupon-new-btn', 'click', () => openCoupon());
  on('coupon-form', 'submit', saveCoupon);
  const previewSoon = () => {
    drawCouponLabels();
    clearTimeout(billing.previewTimer);
    billing.previewTimer = setTimeout(previewCoupon, 300);
  };
  on('coupon-value', 'input', previewSoon);
  on('coupon-form', 'change', (e) => { if (e.target.matches('[name="coupon-offer"], #coupon-plans input')) previewSoon(); else drawCouponLabels(); });
  on('coupon-plans-all', 'click', () => {
    const partner = new Set(billing.plans.filter((p) => p.partner_app_id).map((p) => p.id));
    bEl('coupon-plans').querySelectorAll('input').forEach((i) => { i.checked = i.checked || !partner.has(i.value); });
    previewSoon();
  });
  bindActs(bEl('coupon-usage-body'), { open: (id) => openClientDetail(id, { tab: 'billing' }) });

  // Record payment
  on('offline-form', 'submit', saveOffline);
  on('offline-plan', 'change', fillOfflinePrice);
  on('offline-paid-on', 'change', (e) => { if (e.target.value) bEl('offline-covers').value = addMonths(e.target.value, 1); });
});
