/* ============================================================
   Leads - Wasi's own sales leads (build-docs/features/sales-leads.md).
   Loaded after app.js and uses its helpers (apiFetch, esc, badge, showConfirm,
   pageSlice, ...). Same rules: every dynamic value goes through esc().
   ============================================================ */
const LEAD_STAGES = [
  // team: a person may move a card here. The others say how a lead arrived.
  { id: 'didnt_book', label: "Didn't book" },
  { id: 'signed_up', label: 'Signed up, not paid' },
  { id: 'webinar', label: 'Webinar', hideEmpty: true },
  { id: 'survey', label: 'Survey', hideEmpty: true },
  { id: 'new', label: 'New', team: true },
  { id: 'contacted', label: 'Contacted', team: true },
  { id: 'not_attended', label: 'Not attended', team: true },
  { id: 'demo_done', label: 'Demo done', team: true },
  { id: 'nurturing', label: 'Nurturing', team: true },
  { id: 'won', label: 'Won', team: true },
  { id: 'lost', label: 'Lost', team: true },
];
const LEAD_SOURCES = {
  signup: 'Signed up on Wasi', demo_form: 'Demo form', webinar: 'Webinar', survey: 'Survey',
  phone: 'Phone call', whatsapp: 'WhatsApp', instagram: 'Instagram', facebook: 'Facebook',
  referral: 'Referral', event: 'Event or workshop', walk_in: 'Walk-in', other: 'Other',
};
const LEAD_FIELDS = {
  name: 'name', business_name: 'business name', phone: 'mobile number', email: 'email', city: 'city',
  business_type: 'type of business', team_size: 'team size', follow_up_on: 'follow-up date', whatsapp_consent: 'WhatsApp permission',
};
const LEAD_COLUMN_LIMIT = 50;
const LEAD_SEQUENCES = {
  A: "Didn't pick a demo time", S: 'Signed up, not paid', C: 'Missed the demo', D: 'Had the demo, not paid',
};
const MESSAGE_STATUS = {
  sending: 'sending', retry: 'will be tried again', sent: 'sent', delivered: 'delivered', read: 'read', failed: 'not sent', skipped: 'not sent',
};
const leadsState = { rows: [], tile: 'all', mode: 'board', openId: null, seq: 0, reportDays: 30 };

const stageLabel = (id) => LEAD_STAGES.find((s) => s.id === id)?.label || titleCase(id);
const sourceLabel = (id) => LEAD_SOURCES[id] || titleCase(id);
const leadEl = (id) => document.getElementById(`lead-${id}`);
// Today in India: follow-up dates are plain days, not moments.
const indiaDay = (at) => new Date(at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const indiaToday = () => indiaDay(Date.now());
const plainDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const isClosedLead = (l) => l.stage === 'won' || l.stage === 'lost';
const isFollowUpDue = (l) => Boolean(l.follow_up_on) && !isClosedLead(l) && l.follow_up_on <= indiaToday();
const receivedWithin = (l, days) => Date.now() - new Date(l.created_at).getTime() < days * 86400000;

const LEAD_TILES = {
  all: () => true,
  // They wrote back, or asked for a demo time nobody has confirmed yet.
  waiting: (l) => l.pause_reason === 'reply' || (l.stage === 'new' && Boolean(l.requested_call_at)),
  today: (l) => Boolean(l.call_link) && indiaDay(l.call_at) === indiaToday(),
  due: isFollowUpDue,
  unpaid: (l) => l.stage === 'signed_up',
};

// The server's reasons without the field name in front ("phone: Enter a full ...").
function leadErrorText(err) {
  const d = err.data && err.data.details;
  return Array.isArray(d) && d.length ? d.map((t) => `${t.replace(/^[a-z_]+: /, '').replace(/\.$/, '')}.`).join(' ') : err.message;
}

async function loadLeadGoogle() {
  try {
    leadsState.google = await apiFetch('/api/admin/sales-leads/google');
    document.getElementById('leads-google-banner').hidden = !leadsState.google.broken;
  } catch (err) {
    if (err.status !== 401) console.error('Google status not loaded:', err.message);
  }
}

async function loadLeads() {
  setInlineError('leads-error', null);
  finishLeadGoogle() || loadLeadGoogle();
  const board = document.getElementById('leads-board');
  if (!leadsState.rows.length) board.innerHTML = '<div class="lead-board-state"><span class="skeleton skel-title"></span><span class="skeleton skel-line"></span></div>';
  try {
    leadsState.rows = await apiFetch('/api/admin/sales-leads');
    renderLeads();
  } catch (err) {
    if (err.status === 401) return;
    if (!leadsState.rows.length) board.innerHTML = '';
    setInlineError('leads-error', leadErrorText(err), loadLeads);
  }
}

// A booked demo that is still to come.
const comingCall = (l) => Boolean(l.call_link) && new Date(l.call_at) > new Date();

function leadsFiltered() {
  const q = document.getElementById('leads-search').value.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const source = document.getElementById('leads-source-filter').value;
  const stage = document.getElementById('leads-stage-filter').value;
  const days = Number(document.getElementById('leads-received-filter').value);
  const rows = leadsState.rows.filter((l) => LEAD_TILES[leadsState.tile](l)
    && (!source || l.source === source)
    && (!stage || l.stage === stage)
    && (!days || receivedWithin(l, days))
    && (!q || [l.name, l.business_name, l.email, l.city].some((v) => (v || '').toLowerCase().includes(q))
      || (digits.length >= 3 && (l.phone || '').includes(digits))));
  return leadsState.tile === 'today' ? rows.sort((a, b) => new Date(a.call_at) - new Date(b.call_at)) : rows;
}

function renderLeads() {
  for (const key of Object.keys(LEAD_TILES)) {
    document.getElementById(`leads-tile-${key}`).textContent = leadsState.rows.filter(LEAD_TILES[key]).length;
    document.querySelector(`[data-lead-tile="${key}"]`).setAttribute('aria-pressed', String(leadsState.tile === key));
  }
  document.querySelectorAll('[data-lead-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.leadMode === leadsState.mode)));
  // Search and filters are for the cards; the report counts everything.
  document.querySelector('#view-leads .table-toolbar').classList.toggle('is-report', leadsState.mode === 'report');
  document.getElementById('leads-report').hidden = leadsState.mode !== 'report';
  const rows = leadsFiltered();
  document.getElementById('leads-count').textContent = `${rows.length} lead${rows.length === 1 ? '' : 's'}`;
  document.getElementById('leads-board').hidden = leadsState.mode !== 'board';
  document.getElementById('leads-list').hidden = leadsState.mode !== 'list';
  if (leadsState.mode === 'board') renderLeadBoard(rows); else if (leadsState.mode === 'list') renderLeadList(rows);
  refreshIcons();
}

function leadStageSelect(l) {
  const own = LEAD_STAGES.find((s) => s.id === l.stage);
  const options = LEAD_STAGES.filter((s) => s.team).map((s) => `<option value="${s.id}" ${s.id === l.stage ? 'selected' : ''}>${esc(s.label)}</option>`);
  if (own && !own.team) options.unshift(`<option value="${esc(l.stage)}" selected disabled>${esc(own.label)}</option>`);
  return `<select class="form-input lead-stage-select" data-lead-stage="${esc(l.id)}" aria-label="Stage for ${esc(l.name)}">${options.join('')}</select>`;
}

const followUpBadge = (l) => (l.follow_up_on && !isClosedLead(l)
  ? badge(`Follow up ${plainDay(l.follow_up_on)}`, isFollowUpDue(l) ? 'danger' : 'neutral') : '');
const callTime = (at) => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});
const leadFlags = (l) => [
  l.call_link && ['new', 'contacted'].includes(l.stage) ? badge(`${comingCall(l) ? 'Demo' : 'Demo was'} ${callTime(l.call_at)}`, comingCall(l) ? 'success' : 'warning') : '',
  l.requested_call_at && ['new', 'contacted'].includes(l.stage) ? badge(`Asked for ${callTime(l.requested_call_at)}`, 'info') : '',
  l.pause_reason === 'reply' ? badge('Replied', 'warning') : '',
  l.pause_reason === 'team' ? badge('Follow-ups paused', 'neutral') : '',
  l.opted_out_at ? badge('Asked us to stop', 'danger') : '',
  followUpBadge(l),
].filter(Boolean).join(' ');
const businessLine = (l) => (l.business_name && l.business_name !== l.name ? l.business_name : '');

function leadCard(l) {
  const lines = [businessLine(l), l.phone ? `+${l.phone}` : l.email].filter(Boolean);
  return `
    <article class="lead-card" draggable="true" data-lead-card="${esc(l.id)}">
      <button type="button" class="lead-card-name" data-lead-open="${esc(l.id)}">${esc(l.name)}</button>
      ${lines.map((t) => `<div class="lead-card-line">${esc(t)}</div>`).join('')}
      <div class="lead-card-line">${esc(sourceLabel(l.source))} · ${formatDate(l.created_at)}</div>
      ${leadFlags(l)}
      ${leadStageSelect(l)}
    </article>`;
}

function renderLeadBoard(rows) {
  const board = document.getElementById('leads-board');
  if (!rows.length) {
    const none = !leadsState.rows.length;
    board.innerHTML = `<div class="lead-board-state"><div class="empty-state"><i data-lucide="target" class="empty-icon"></i>
      <div class="empty-title">${none ? 'No leads yet' : 'No leads match'}</div>
      <div>${none ? 'Use Add lead for people who call or message. Accounts that sign up and do not pay appear here after an hour.' : 'Change the search or the filters.'}</div></div></div>`;
    return;
  }
  board.innerHTML = LEAD_STAGES.map((s) => {
    const cards = rows.filter((l) => l.stage === s.id);
    if (s.hideEmpty && !cards.length) return '';
    const more = cards.length - LEAD_COLUMN_LIMIT;
    return `
      <section class="lead-col" ${s.team ? `data-lead-drop="${s.id}"` : ''} aria-label="${esc(s.label)}">
        <h2 class="lead-col-head">${esc(s.label)} <span class="lead-col-count">${cards.length}</span></h2>
        <div class="lead-col-cards">
          ${cards.slice(0, LEAD_COLUMN_LIMIT).map(leadCard).join('')}
          ${more > 0 ? `<div class="lead-col-more">${more} more. Use the list view to see them all.</div>` : ''}
        </div>
      </section>`;
  }).join('');
}

function renderLeadList(rows) {
  const tbody = document.getElementById('leads-table-body');
  const pagerId = 'leads-pager';
  if (!rows.length) {
    document.getElementById(pagerId).hidden = true;
    tbody.innerHTML = emptyRow(6, leadsState.rows.length ? 'No leads match' : 'No leads yet', leadsState.rows.length ? 'Change the search or the filters.' : 'Use Add lead to enter the first one.', 'target');
    return;
  }
  tbody.innerHTML = pageSlice('leads', rows, 25, pagerId, renderLeads).map((l) => `
    <tr>
      <td data-label="Lead"><button type="button" class="lead-card-name" data-lead-open="${esc(l.id)}">${esc(l.name)}</button>${businessLine(l) ? `<div class="cell-sub">${esc(businessLine(l))}</div>` : ''}</td>
      <td data-label="Contact">${l.phone ? `+${esc(l.phone)}` : ''}${l.email ? `<div class="cell-sub">${esc(l.email)}</div>` : ''}</td>
      <td data-label="Source">${esc(sourceLabel(l.source))}</td>
      <td data-label="Received">${formatDate(l.created_at)}</td>
      <td data-label="Follow up">${leadFlags(l) || '-'}</td>
      <td data-label="Stage">${leadStageSelect(l)}</td>
    </tr>`).join('');
}

/* --------------------------------------------------------------- moving */
// Asks the server what could be sent with this move. Nothing to send and no
// reason to ask for: the card just moves.
async function requestLeadMove(id, stage) {
  const lead = leadsState.rows.find((l) => l.id === id);
  if (!lead || lead.stage === stage) return;
  renderLeads(); // the picker shows the real stage until the move is done
  try {
    const { offer } = await apiFetch(`/api/admin/sales-leads/${id}/stage-message?stage=${stage}`);
    const canSend = offer && (!offer.whatsapp.blocked || !offer.email.blocked);
    if (canSend || stage === 'lost') confirmLeadMove(lead, stage, canSend ? offer : null);
    else await moveLead(id, stage);
  } catch (err) {
    if (err.status === 401) return;
    reportError(err, 'Could not move the lead');
  }
}

function confirmLeadMove(lead, stage, offer) {
  const field = (id) => document.getElementById(id);
  const reason = stage !== 'lost' ? '' : `<div class="form-group"><label class="form-label" for="lead-lost-reason">Why? (optional, only your team sees it)</label>
    <input type="text" id="lead-lost-reason" class="form-input" maxlength="300" autocomplete="off" /></div>`;
  const choice = (id, label, blocked) => `<label class="lead-check"><input type="checkbox" id="${id}" ${blocked ? 'disabled' : 'checked'} /> <span>${label}${blocked ? `<span class="form-hint">${esc(blocked)}</span>` : ''}</span></label>`;
  const message = !offer ? '' : `
    ${choice('lead-send-whatsapp', 'Send on WhatsApp', offer.whatsapp.blocked)}
    ${offer.whatsapp.blocked ? '' : `<div class="lead-message-text">${esc(offer.whatsapp.text)}</div>`}
    ${choice('lead-send-email', 'Send by email', offer.email.blocked)}
    ${offer.email.blocked ? '' : `
      <div class="form-group"><label class="form-label" for="lead-send-subject">Email subject</label><input type="text" id="lead-send-subject" class="form-input" maxlength="200" value="${esc(offer.email.subject)}" /></div>
      <div class="form-group"><label class="form-label" for="lead-send-body">Email text</label><textarea id="lead-send-body" class="form-input" rows="6" maxlength="5000">${esc(offer.email.body)}</textarea></div>`}`;
  const ticked = (id) => Boolean(offer && field(id).checked);
  showConfirm({
    title: `Move ${lead.name} to ${stageLabel(stage)}?`,
    body: `<div class="lead-move">${reason}${message}</div>`,
    confirmLabel: 'Move',
    danger: false,
    onConfirm: () => {
      const send = {};
      if (ticked('lead-send-whatsapp')) send.whatsapp = true;
      if (ticked('lead-send-email')) send.email = { subject: field('lead-send-subject').value, body: field('lead-send-body').value };
      return moveLead(lead.id, stage, { lostReason: field('lead-lost-reason')?.value, send: Object.keys(send).length ? send : null })
        .catch((err) => { throw new Error(leadErrorText(err)); });
    },
  });
  // The button always says what pressing it does.
  const label = () => {
    field('confirm-modal-action-btn').textContent = ticked('lead-send-whatsapp') || ticked('lead-send-email') ? 'Move and send' : offer ? 'Move without sending' : 'Move';
  };
  ['lead-send-whatsapp', 'lead-send-email'].forEach((id) => field(id)?.addEventListener('change', label));
  label();
}

async function moveLead(id, stage, { lostReason, send } = {}) {
  const { sent = [], ...lead } = await apiFetch(`/api/admin/sales-leads/${id}/stage`, {
    method: 'POST', body: JSON.stringify({ stage, ...(lostReason ? { lost_reason: lostReason } : {}), ...(send ? { send } : {}) }),
  });
  replaceLead(lead);
  const channel = (s) => (s.channel === 'email' ? 'Email' : 'WhatsApp message');
  const failed = sent.filter((s) => !s.sent);
  const done = sent.filter((s) => s.sent).map((s) => `${channel(s)} sent.`);
  showToast([`${lead.name} moved to ${stageLabel(stage)}.`, ...done].join(' '), 'success');
  if (failed.length) showToast(failed.map((s) => `${channel(s)} not sent${s.retry ? ' yet, it will be tried again' : `: ${s.error}`}.`).join(' '), 'error');
  if (leadsState.openId === id) await openLead(id, { keepForm: true });
}

function replaceLead(lead) {
  const i = leadsState.rows.findIndex((l) => l.id === lead.id);
  if (i === -1) leadsState.rows.unshift(lead); else leadsState.rows[i] = lead;
  renderLeads();
}

/* --------------------------------------------------------------- drawer */
const LEAD_INPUTS = ['name', 'business_name', 'phone', 'email', 'city', 'business_type', 'team_size', 'follow_up_on'];

function showLeadDrawer(isNew) {
  setInlineError('lead-drawer-error', null);
  document.querySelectorAll('[data-lead-new]').forEach((el) => { el.hidden = !isNew; });
  document.querySelectorAll('[data-lead-existing]').forEach((el) => { el.hidden = isNew; });
  leadEl('save-btn').textContent = isNew ? 'Add lead' : 'Save changes';
  document.getElementById('lead-drawer').classList.add('open');
}

function openAddLead() {
  leadsState.openId = null;
  leadEl('form').reset();
  leadEl('drawer-title').textContent = 'Add lead';
  leadEl('drawer-subtitle').textContent = 'Someone who called, messaged, was referred or was met in person';
  showLeadDrawer(true);
}

async function openLead(id, { keepForm = false } = {}) {
  const seq = ++leadsState.seq;
  try {
    const lead = await apiFetch(`/api/admin/sales-leads/${id}`);
    if (seq !== leadsState.seq) return; // another card was opened meanwhile
    leadsState.openId = id;
    leadEl('drawer-title').textContent = lead.name;
    leadEl('drawer-subtitle').textContent = `${sourceLabel(lead.source)} · received ${formatDateTime(lead.created_at)}`;
    if (!keepForm) {
      leadEl('form').reset();
      LEAD_INPUTS.forEach((f) => { leadEl(f).value = (f === 'phone' && lead.phone ? `+${lead.phone}` : lead[f]) || ''; });
      leadEl('whatsapp_consent').checked = Boolean(lead.whatsapp_consent_at);
      leadEl('new-note').value = '';
    }
    leadEl('stage-slot').innerHTML = leadStageSelect(lead) + (lead.lost_reason ? `<div class="form-hint">Reason: ${esc(lead.lost_reason)}</div>` : '');
    leadEl('account').innerHTML = lead.client_id
      ? `<button type="button" class="btn-secondary btn-sm" data-lead-account="${esc(lead.client_id)}">Open their Wasi account</button>` : '';
    leadEl('delete-btn').hidden = Boolean(lead.client_id) || !['super_admin', 'platform_admin'].includes(state.admin?.role);
    renderLeadFollowUps(lead);
    renderLeadCall(lead, keepForm);
    renderLeadTimeline(lead.events, lead.messages);
    if (!document.getElementById('lead-drawer').classList.contains('open')) showLeadDrawer(false);
  } catch (err) {
    if (err.status === 401) return;
    reportError(err, 'Could not open the lead');
    if (err.status === 404) loadLeads();
  }
}

function closeLeadDrawer() {
  leadsState.seq += 1; // a card still loading must not open over the next page
  leadsState.openId = null;
  document.getElementById('lead-drawer').classList.remove('open');
}

function renderLeadCall(l, keepForm) {
  const coming = comingCall(l);
  const google = leadsState.google || {};
  const canBook = google.connected && !google.broken && l.stage !== 'won';
  leadEl('call').innerHTML = [
    coming ? `<p>Booked for <strong>${esc(callTime(l.call_at))}</strong>, India time.</p>
      <p><a href="${esc(l.call_link)}" target="_blank" rel="noopener">Open Google Meet</a></p>
      <button type="button" class="btn-secondary btn-sm" data-lead-call-cancel>Cancel the demo</button>
      <p class="form-hint">Move or cancel it here, not in Google Calendar. Wasi does not see changes made there.</p>`
      : l.call_link ? `<p>The last demo was on ${esc(callTime(l.call_at))}. Move the card to Demo done or Not attended.</p>` : '',
    google.broken ? '<p>Google access was removed. Connect it again in Follow-ups and forms to book demos.</p>'
      : google.connected === false ? '<p>To book demos with a Google Meet link, connect Google in Follow-ups and forms.</p>' : '',
  ].join('');
  leadEl('call-form').hidden = !canBook;
  leadEl('call-btn').textContent = coming ? 'Move the demo' : 'Book the demo';
  if (keepForm) return;
  // The form shows India time wherever the browser is.
  const start = coming ? l.call_at : l.requested_call_at && new Date(l.requested_call_at) > new Date() ? l.requested_call_at : null;
  leadEl('call-at').value = start ? new Date(new Date(start).getTime() + 5.5 * 3600000).toISOString().slice(0, 16) : '';
  leadEl('call-confirm').checked = true;
}

async function bookLeadCall(bookAnyway = false) {
  const id = leadsState.openId;
  const value = leadEl('call-at').value;
  setInlineError('lead-drawer-error', null);
  if (!value) { leadEl('call-at').focus(); return; }
  const btn = leadEl('call-btn');
  btn.disabled = true;
  try {
    const { sent, ...lead } = await apiFetch(`/api/admin/sales-leads/${id}/call`, {
      method: 'POST',
      body: JSON.stringify({ at: new Date(`${value}:00+05:30`).toISOString(), confirm: leadEl('call-confirm').checked, ...(bookAnyway ? { book_anyway: true } : {}) }),
    });
    replaceLead(lead);
    showToast(`Demo booked for ${callTime(lead.call_at)}.`, 'success');
    const failed = sent.filter((s) => !s.sent);
    if (failed.length) showToast(`Confirmation not sent by ${failed.map((s) => `${s.channel === 'email' ? 'email' : 'WhatsApp'} (${s.error})`).join(' or ')}.`, 'error');
    if (leadsState.openId === id) await openLead(id, { keepForm: true });
  } catch (err) {
    if (err.status === 401) return;
    if (err.data?.code === 'overlap' && !bookAnyway) {
      showConfirm({ title: 'Book it anyway?', body: esc(err.message), confirmLabel: 'Book anyway', danger: false, onConfirm: () => bookLeadCall(true) });
      return;
    }
    setInlineError('lead-drawer-error', leadErrorText(err));
    document.getElementById('lead-drawer-error').scrollIntoView({ block: 'nearest' });
  } finally {
    btn.disabled = false;
  }
}

function confirmCancelLeadCall() {
  const id = leadsState.openId;
  const lead = leadsState.rows.find((l) => l.id === id);
  if (!lead) return;
  showConfirm({
    title: `Cancel the demo with ${lead.name}?`,
    body: `The event and its Meet link are removed and the reminders stop. ${lead.email ? 'Google emails them that it is cancelled.' : 'They have no email address, so tell them yourself.'}`,
    confirmLabel: 'Cancel the demo',
    onConfirm: async () => {
      const { removed, ...changed } = await apiFetch(`/api/admin/sales-leads/${id}/call`, { method: 'DELETE' });
      replaceLead(changed);
      if (removed) showToast('Demo cancelled.', 'success');
      else showToast('Demo cancelled in Wasi, but Google did not remove the event. Delete it in Google Calendar.', 'error');
      if (leadsState.openId === id) await openLead(id);
    },
  });
}

function renderLeadFollowUps(l) {
  const why = l.opted_out_at ? 'They asked us to stop. No follow-ups go to them.'
    : l.pause_reason === 'reply' ? 'They replied on WhatsApp, so automatic follow-ups wait. Answer them in the Wasi inbox.'
      : l.paused_at ? 'Automatic follow-ups are paused.' : '';
  leadEl('follow-ups').innerHTML = (l.requested_call_at && !comingCall(l) ? `<p>Asked for a demo on <strong>${esc(callTime(l.requested_call_at))}</strong> (India time). Confirm it with them.</p>` : '')
    + (why ? `<p>${esc(why)}</p>` : '')
    + (l.opted_out_at || isClosedLead(l) ? '' : `<button type="button" class="btn-secondary btn-sm" data-lead-pause="${l.paused_at ? 'false' : 'true'}">${l.paused_at ? 'Resume follow-ups' : 'Pause follow-ups'}</button>`);
}

async function setLeadPaused(paused) {
  const id = leadsState.openId;
  try {
    replaceLead(await apiFetch(`/api/admin/sales-leads/${id}/follow-ups`, { method: 'POST', body: JSON.stringify({ paused }) }));
    if (leadsState.openId === id) await openLead(id, { keepForm: true });
  } catch (err) {
    if (err.status !== 401) setInlineError('lead-drawer-error', leadErrorText(err));
  }
}

function leadMessageText(m) {
  const name = m.subject && m.channel === 'email' ? `Email "${m.subject}"` : m.channel === 'email' ? 'Email' : 'WhatsApp message';
  return `${name}: ${MESSAGE_STATUS[m.status] || m.status}${m.error && ['failed', 'skipped', 'retry'].includes(m.status) ? ` (${m.error})` : ''}\n${m.body}`;
}

function leadEventText(e) {
  const d = e.detail || {};
  if (e.type === 'created') return `Added from ${sourceLabel(d.source)}, in ${stageLabel(d.stage)}`;
  if (e.type === 'stage') return `Moved from ${stageLabel(d.from)} to ${stageLabel(d.to)}${d.reason ? `: ${d.reason}` : ''}`;
  if (e.type === 'signed_up') return `Signed up on Wasi as ${d.account}`;
  if (e.type === 'account_paid') return 'Paid for their Wasi account';
  if (e.type === 'note') return d.text;
  if (e.type === 'demo_form') return 'Filled in the demo form again';
  if (e.type === 'call_requested') return `Asked for a demo on ${callTime(d.at)}`;
  if (e.type === 'call_booked') return `Demo booked for ${callTime(d.at)}`;
  if (e.type === 'call_moved') return `Demo moved from ${callTime(d.from)} to ${callTime(d.at)}`;
  if (e.type === 'call_cancelled') return `Demo on ${callTime(d.at)} cancelled`;
  if (e.type === 'replied') return `Replied on WhatsApp: ${d.text || '(no text)'}`;
  if (e.type === 'opted_out') return d.via === 'email' ? 'Unsubscribed from an email' : 'Sent STOP on WhatsApp';
  if (e.type === 'paused') return 'Follow-ups paused';
  if (e.type === 'resumed') return 'Follow-ups resumed';
  if (e.type === 'webinar') return `Registered for the webinar ${d.title} (${d.when})`;
  if (e.type === 'survey') return [`Answered the survey ${d.title}`, ...(d.answers || []).map((x) => `${x.q}: ${x.a || '-'}`)].join('\n');
  if (e.type === 'edited') return `Changed ${(d.fields || []).map((f) => LEAD_FIELDS[f] || f).join(', ')}`
    + (d.follow_up_on ? ` (${plainDay(d.follow_up_on)})` : '');
  return titleCase(e.type);
}

function renderLeadTimeline(events, messages = leadsState.messages) {
  leadsState.messages = messages;
  const rows = [...events, ...messages.map((m) => ({ type: 'message', message: m, created_at: m.created_at, admin_name: m.admin_name }))]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  leadEl('timeline').innerHTML = rows.map((e) => `
    <li class="lead-event${e.type === 'note' ? ' is-note' : ''}">
      <div class="lead-event-text">${esc(e.message ? leadMessageText(e.message) : leadEventText(e))}</div>
      <div class="lead-event-meta">${formatDateTime(e.created_at)} · ${esc(e.admin_name || 'Wasi')}</div>
    </li>`).join('');
}

async function submitLead(e) {
  e.preventDefault();
  setInlineError('lead-drawer-error', null);
  const id = leadsState.openId;
  const body = Object.fromEntries(LEAD_INPUTS.map((f) => [f, leadEl(f).value.trim()]));
  body.whatsapp_consent = leadEl('whatsapp_consent').checked;
  if (!id) Object.assign(body, { source: leadEl('source').value, stage: leadEl('stage').value, note: leadEl('note').value });
  const btn = leadEl('save-btn');
  btn.disabled = true;
  try {
    const lead = await apiFetch(`/api/admin/sales-leads${id ? `/${id}` : ''}`, { method: id ? 'PATCH' : 'POST', body: JSON.stringify(body) });
    replaceLead(lead);
    closeLeadDrawer();
    showToast(id ? 'Lead saved.' : 'Lead added.', 'success');
  } catch (err) {
    if (err.status === 401) return;
    const existing = err.data && err.data.leadId;
    setInlineError('lead-drawer-error', leadErrorText(err));
    if (existing) {
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'btn-secondary btn-sm';
      open.textContent = 'Open that lead';
      open.addEventListener('click', async () => { closeLeadDrawer(); await openLead(existing); });
      document.getElementById('lead-drawer-error').append(' ', open);
    }
    document.getElementById('lead-drawer-error').scrollIntoView({ block: 'nearest' });
  } finally {
    btn.disabled = false;
  }
}

async function addLeadNote() {
  const input = leadEl('new-note');
  const id = leadsState.openId;
  const text = input.value.trim();
  if (!text || !id) { input.focus(); return; }
  const btn = leadEl('add-note-btn');
  btn.disabled = true;
  try {
    const events = await apiFetch(`/api/admin/sales-leads/${id}/notes`, { method: 'POST', body: JSON.stringify({ text }) });
    if (leadsState.openId !== id) return;
    renderLeadTimeline(events);
    input.value = '';
  } catch (err) {
    if (err.status !== 401) setInlineError('lead-drawer-error', leadErrorText(err));
  } finally {
    btn.disabled = false;
  }
}

function confirmDeleteLead() {
  const id = leadsState.openId;
  const lead = leadsState.rows.find((l) => l.id === id);
  if (!lead) return;
  showConfirm({
    title: `Delete ${lead.name}?`,
    body: 'The card, its notes and its history are removed for good.',
    confirmLabel: 'Delete lead',
    onConfirm: async () => {
      await apiFetch(`/api/admin/sales-leads/${id}`, { method: 'DELETE' });
      leadsState.rows = leadsState.rows.filter((l) => l.id !== id);
      closeLeadDrawer();
      renderLeads();
      showToast('Lead deleted.', 'success');
    },
  });
}

/* --------------------------------------------------------------- report */
async function loadLeadReport() {
  const box = document.getElementById('leads-report');
  const seq = (leadsState.reportSeq = (leadsState.reportSeq || 0) + 1);
  box.innerHTML = '<div class="lead-board-state"><span class="skeleton skel-title"></span><span class="skeleton skel-line"></span></div>';
  try {
    const r = await apiFetch(`/api/admin/sales-leads/report?days=${leadsState.reportDays}`);
    if (seq !== leadsState.reportSeq) return;
    const share = (x) => (x.total ? `${x.ok} of ${x.total} (${Math.round((x.ok / x.total) * 100)}%)` : 'None yet');
    const table = (caption, heads, rows, none) => `<h2 class="lead-report-title">${caption}</h2>${rows.length
      ? `<div class="table-scroll"><table class="data-table stack-mobile"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((c) => `<tr>${c.map((v, i) => `<td data-label="${heads[i]}">${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
      : `<p class="form-hint">${none}</p>`}`;
    const names = { contacted: 'Moved to Contacted', not_attended: 'Moved to Not attended', demo_done: 'Moved to Demo done', won: 'Moved to Won', lost: 'Moved to Lost',
      call_booked: 'Demo confirmation', call_1d: 'Demo reminder, 1 day before', call_1h: 'Demo reminder, 1 hour before', call_5m: 'Demo reminder, 5 minutes before' };
    box.innerHTML = `
      <label class="lead-report-days">Leads from the last <select class="form-input" id="leads-report-days" aria-label="Period">${[7, 30, 90, 365].map((d) => `<option value="${d}" ${d === r.days ? 'selected' : ''}>${d} days</option>`).join('')}</select></label>
      <p>${r.new_leads} new lead${r.new_leads === 1 ? '' : 's'} in this time.</p>
      ${table('How far they got', ['Step', 'Leads'], r.rates.map((x) => [x.label, share(x)]))}
      ${table('Where they came from', ['Source', 'Leads', 'Won'], r.sources.map((x) => [sourceLabel(x.source), x.leads, x.won]), 'No leads in this time.')}
      ${table('Messages', ['Message', 'By', 'Sent', 'Read', 'Not sent'], r.messages.map((x) => [names[x.key] || `${LEAD_SEQUENCES[x.key[0]]}, step ${x.key[1]}`, x.channel === 'email' ? 'Email' : 'WhatsApp', x.sent, x.channel === 'email' ? 'Not known' : x.read, x.not_sent]), 'No messages in this time.')}`;
  } catch (err) {
    if (err.status === 401) return;
    box.innerHTML = '';
    setInlineError('leads-error', leadErrorText(err), loadLeadReport);
  }
}

/* --------------------------------------------------- follow-ups and forms */
const canChangeLeadSettings = () => ['super_admin', 'platform_admin'].includes(state.admin?.role);

async function openLeadSettings() {
  try {
    renderLeadSettings(await apiFetch('/api/admin/sales-leads/settings'));
    document.getElementById('lead-settings').classList.add('open');
  } catch (err) {
    if (err.status !== 401) reportError(err, 'Could not open the settings');
  }
}
function closeLeadSettings() {
  document.getElementById('lead-settings').classList.remove('open');
}

const stepWhen = (h) => (h < 24 ? `After ${h} hour${h === 1 ? '' : 's'}` : `After ${h / 24} day${h === 24 ? '' : 's'}`);

function renderLeadTemplates(templates) {
  const kind = { approved: ['Approved', 'success'], pending: ['Waiting for Meta', 'warning'], rejected: ['Refused by Meta', 'danger'], not_submitted: ['Not sent to Meta', 'neutral'] };
  leadEl('templates').innerHTML = `<details class="lead-texts"><summary>${templates.filter((t) => t.status === 'approved').length} of ${templates.length} approved</summary>
    ${templates.map((t) => `<div class="lead-message-text">${badge(...(kind[t.status] || [titleCase(t.status), 'warning']))}<br>${esc(t.text)}</div>`).join('')}</details>`;
  leadEl('templates-btn').hidden = !canChangeLeadSettings() || !templates.some((t) => t.status === 'not_submitted');
}

function renderLeadGoogle(g) {
  leadsState.google = g;
  document.getElementById('leads-google-banner').hidden = !g.broken;
  const button = (label) => (canChangeLeadSettings() ? `<button type="button" class="btn-secondary btn-sm" data-lead-google-connect>${label}</button>` : '');
  leadEl('google').innerHTML = g.connected
    ? `<p>${badge(...(g.broken ? ['Access removed', 'danger'] : ['Connected', 'success']))} ${esc(g.email)}</p>
      <p class="form-hint">Demos are booked in this calendar, and all of Wasi's email goes out from this address. Wasi cannot read the mailbox.</p>
      <div class="lead-google-actions">${button(g.broken ? 'Connect again' : 'Connect another account')}
      ${canChangeLeadSettings() ? '<button type="button" class="btn-secondary btn-sm" data-lead-google-disconnect>Disconnect</button>' : ''}</div>`
    : `<p class="form-hint">Connect support@sirahdigital.in once. Demos then get a Google Meet link in its calendar, and Wasi sends its email from it. Tick every box on Google's page. Wasi cannot read the mailbox.</p>
      ${g.configured ? button('Connect Google') : '<p>Not ready: GOOGLE_CLIENT_SECRET is missing on the server.</p>'}`;
}

async function connectLeadGoogle(btn) {
  btn.disabled = true;
  try {
    const { url } = await apiFetch('/api/admin/sales-leads/google/connect', { method: 'POST' });
    location.assign(url);
  } catch (err) {
    btn.disabled = false;
    if (err.status !== 401) setInlineError('lead-settings-error', leadErrorText(err));
  }
}

function confirmDisconnectLeadGoogle() {
  showConfirm({
    title: 'Disconnect Google?',
    body: 'Demos can no longer be booked, and Wasi stops sending email: demo reminders, follow-ups, ticket alerts, team invites and password resets. Demos already in the calendar stay there.',
    confirmLabel: 'Disconnect',
    onConfirm: async () => {
      await apiFetch('/api/admin/sales-leads/google', { method: 'DELETE' });
      renderLeadSettings(await apiFetch('/api/admin/sales-leads/settings'));
      showToast('Google disconnected.', 'success');
    },
  });
}

// Back from Google's page. The one-time code leaves the address bar at once.
function finishLeadGoogle() {
  const params = new URLSearchParams(location.search);
  const step = params.get('google');
  if (!step) return false;
  history.replaceState(history.state, '', `${location.pathname}#leads`);
  (async () => {
    if (step === 'finish') {
      showToast('Checking the Google connection...');
      try {
        const g = await apiFetch('/api/admin/sales-leads/google/finish', { method: 'POST', body: JSON.stringify({ code: params.get('code') || '', state: params.get('state') || '' }) });
        showToast(`Google connected: ${g.email}. A test email is in its inbox.`, 'success');
      } catch (err) {
        if (err.status === 401) return;
        showErrorDialog({ title: 'Google was not connected', message: err.message.replace(/^Google was not connected\. /, '') });
        await loadLeadGoogle();
        return;
      }
    } else {
      showToast('Google was not connected.', 'error');
    }
    await loadLeadGoogle();
    await openLeadSettings();
  })();
  return true;
}

function renderLeadSettings(s) {
  setInlineError('lead-settings-error', null);
  renderLeadGoogle(s.google);
  leadEl('settings-email').hidden = s.email_ready;
  leadEl('sequences').innerHTML = Object.entries(s.sequences).map(([id, q]) => `
    <div class="lead-sequence">
      <label class="lead-check"><input type="checkbox" data-lead-sequence="${id}" ${q.on_since ? 'checked' : ''} /> <span>${esc(LEAD_SEQUENCES[id])}${q.on_since ? `<span class="form-hint">On since ${formatDateTime(q.on_since)}</span>` : ''}</span></label>
      <details class="lead-texts"><summary>${q.steps.length} messages</summary>
        ${q.steps.map((t) => `<div class="lead-message-text"><strong>${stepWhen(t.afterHours)}, ${t.channel === 'email' ? `email: ${esc(t.subject)}` : 'WhatsApp'}</strong>\n${esc(t.text)}</div>`).join('')}
      </details>
    </div>`).join('');
  renderLeadTemplates(s.templates);
  leadEl('webinar-open').checked = s.webinar.open;
  ['title', 'when', 'link'].forEach((f) => { leadEl(`webinar-${f}`).value = s.webinar[f]; });
  leadEl('survey-open').checked = s.survey.open;
  leadEl('survey-title').value = s.survey.title;
  leadEl('survey-questions').value = s.survey.questions.map((q) => [q.text, ...q.options].join(' | ')).join('\n');
  const edit = canChangeLeadSettings();
  leadEl('settings-form').querySelectorAll('input, textarea').forEach((el) => { el.disabled = !edit; });
  leadEl('settings-save').hidden = !edit;
}

async function saveLeadSettings(e) {
  e.preventDefault();
  setInlineError('lead-settings-error', null);
  const questions = leadEl('survey-questions').value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const [text, ...options] = l.split('|').map((p) => p.trim()).filter(Boolean);
    return { text: text || '', options };
  });
  const body = {
    sequences: Object.fromEntries([...document.querySelectorAll('[data-lead-sequence]')].map((el) => [el.dataset.leadSequence, el.checked])),
    webinar: { open: leadEl('webinar-open').checked, title: leadEl('webinar-title').value, when: leadEl('webinar-when').value, link: leadEl('webinar-link').value },
    survey: { open: leadEl('survey-open').checked, title: leadEl('survey-title').value, questions },
  };
  const btn = leadEl('settings-save');
  btn.disabled = true;
  try {
    await apiFetch('/api/admin/sales-leads/settings', { method: 'PUT', body: JSON.stringify(body) });
    closeLeadSettings();
    showToast('Saved.', 'success');
  } catch (err) {
    if (err.status === 401) return;
    setInlineError('lead-settings-error', leadErrorText(err));
    document.getElementById('lead-settings-error').scrollIntoView({ block: 'nearest' });
  } finally {
    btn.disabled = false;
  }
}

function confirmLeadTemplates() {
  showConfirm({
    title: 'Send these texts to Meta?',
    body: 'Every text that Meta has not seen yet is sent for approval from the Wasi support account. An approved text cannot be changed here afterwards. Nothing goes to any lead.',
    confirmLabel: 'Send to Meta',
    danger: false,
    onConfirm: async () => {
      const s = await apiFetch('/api/admin/sales-leads/templates', { method: 'POST' });
      renderLeadTemplates(s.templates);
      if (s.failed.length) setInlineError('lead-settings-error', `Meta refused: ${s.failed.join(' ')}`);
      else showToast('Sent to Meta. Approval can take up to a day.', 'success');
    },
  });
}

/* --------------------------------------------------------------- export */
function exportLeadsCsv() {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not run it as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const head = ['Name', 'Business', 'Phone', 'Email', 'City', 'Type of business', 'Team size', 'Source', 'Stage', 'Lost reason', 'Follow up on', 'WhatsApp permission', 'Asked for demo on', 'Demo on', 'Asked to stop', 'Received'];
  const lines = leadsFiltered().map((l) => [l.name, l.business_name, l.phone, l.email, l.city, l.business_type, l.team_size,
    sourceLabel(l.source), stageLabel(l.stage), l.lost_reason, l.follow_up_on, l.whatsapp_consent_at ? 'Yes' : 'No', l.requested_call_at ? callTime(l.requested_call_at) : '', l.call_link ? callTime(l.call_at) : '', l.opted_out_at ? 'Yes' : 'No', formatDateTime(l.created_at)]);
  const blob = new Blob(['\ufeff', [head, ...lines].map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `wasi-leads-${indiaToday()}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* --------------------------------------------------------------- wiring */
document.addEventListener('DOMContentLoaded', () => {
  const option = ([v, label]) => `<option value="${esc(v)}">${esc(label)}</option>`;
  document.getElementById('leads-source-filter').insertAdjacentHTML('beforeend', Object.entries(LEAD_SOURCES).map(option).join(''));
  document.getElementById('leads-stage-filter').insertAdjacentHTML('beforeend', LEAD_STAGES.map((s) => option([s.id, s.label])).join(''));

  const redraw = () => { resetPage('leads'); renderLeads(); };
  document.getElementById('leads-search').addEventListener('input', redraw);
  ['source', 'stage', 'received'].forEach((f) => document.getElementById(`leads-${f}-filter`).addEventListener('change', redraw));
  document.querySelectorAll('[data-lead-tile]').forEach((b) => b.addEventListener('click', () => { leadsState.tile = b.dataset.leadTile; redraw(); }));
  document.querySelectorAll('[data-lead-mode]').forEach((b) => b.addEventListener('click', () => {
    leadsState.mode = b.dataset.leadMode;
    redraw();
    if (leadsState.mode === 'report') loadLeadReport();
  }));
  document.getElementById('leads-refresh-btn').addEventListener('click', loadLeads);
  document.getElementById('leads-export-btn').addEventListener('click', exportLeadsCsv);
  document.getElementById('leads-add-btn').addEventListener('click', openAddLead);

  document.getElementById('leads-settings-btn').addEventListener('click', openLeadSettings);
  document.querySelectorAll('[data-close-lead-settings]').forEach((b) => b.addEventListener('click', closeLeadSettings));
  leadEl('settings-form').addEventListener('submit', saveLeadSettings);
  leadEl('templates-btn').addEventListener('click', confirmLeadTemplates);

  leadEl('form').addEventListener('submit', submitLead);
  leadEl('add-note-btn').addEventListener('click', addLeadNote);
  leadEl('delete-btn').addEventListener('click', confirmDeleteLead);
  leadEl('call-btn').addEventListener('click', () => bookLeadCall());
  document.querySelectorAll('[data-close-lead]').forEach((b) => b.addEventListener('click', closeLeadDrawer));

  // Cards, rows and the drawer are redrawn often, so their controls are handled here.
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-lead-open]');
    if (open) openLead(open.dataset.leadOpen);
    const account = e.target.closest('[data-lead-account]');
    if (account) openClientDetail(account.dataset.leadAccount);
    const pause = e.target.closest('[data-lead-pause]');
    if (pause) setLeadPaused(pause.dataset.leadPause === 'true');
    if (e.target.closest('[data-lead-call-cancel]')) confirmCancelLeadCall();
    const connect = e.target.closest('[data-lead-google-connect]');
    if (connect) connectLeadGoogle(connect);
    if (e.target.closest('[data-lead-google-disconnect]')) confirmDisconnectLeadGoogle();
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-lead-stage]')) {
      const { leadStage } = e.target.dataset;
      const stage = e.target.value;
      e.target.value = leadsState.rows.find((l) => l.id === leadStage)?.stage || stage; // until the move is done
      requestLeadMove(leadStage, stage);
    }
    if (e.target.id === 'leads-report-days') {
      leadsState.reportDays = Number(e.target.value);
      loadLeadReport();
    }
  });

  const board = document.getElementById('leads-board');
  const clearDrop = () => board.querySelectorAll('.is-drop').forEach((c) => c.classList.remove('is-drop'));
  board.addEventListener('dragstart', (e) => {
    const card = e.target.closest?.('[data-lead-card]');
    if (!card) return;
    e.dataTransfer.setData('text/plain', card.dataset.leadCard);
    e.dataTransfer.effectAllowed = 'move';
  });
  board.addEventListener('dragover', (e) => {
    const col = e.target.closest('[data-lead-drop]');
    clearDrop();
    if (!col) return;
    e.preventDefault();
    col.classList.add('is-drop');
  });
  board.addEventListener('dragleave', (e) => { if (!board.contains(e.relatedTarget)) clearDrop(); });
  board.addEventListener('dragend', clearDrop);
  board.addEventListener('drop', (e) => {
    const col = e.target.closest('[data-lead-drop]');
    clearDrop();
    if (!col) return;
    e.preventDefault();
    requestLeadMove(e.dataTransfer.getData('text/plain'), col.dataset.leadDrop);
  });
});
