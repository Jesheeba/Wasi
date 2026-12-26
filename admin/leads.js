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
const leadsState = { rows: [], tile: 'all', mode: 'board', openId: null, seq: 0 };

const stageLabel = (id) => LEAD_STAGES.find((s) => s.id === id)?.label || titleCase(id);
const sourceLabel = (id) => LEAD_SOURCES[id] || titleCase(id);
const leadEl = (id) => document.getElementById(`lead-${id}`);
// Today in India: follow-up dates are plain days, not moments.
const indiaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const plainDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const isClosedLead = (l) => l.stage === 'won' || l.stage === 'lost';
const isFollowUpDue = (l) => Boolean(l.follow_up_on) && !isClosedLead(l) && l.follow_up_on <= indiaToday();
const receivedWithin = (l, days) => Date.now() - new Date(l.created_at).getTime() < days * 86400000;

const LEAD_TILES = {
  all: () => true,
  week: (l) => receivedWithin(l, 7),
  due: isFollowUpDue,
  unpaid: (l) => l.stage === 'signed_up',
};

// The server's reasons without the field name in front ("phone: Enter a full ...").
function leadErrorText(err) {
  const d = err.data && err.data.details;
  return Array.isArray(d) && d.length ? d.map((t) => `${t.replace(/^[a-z_]+: /, '').replace(/\.$/, '')}.`).join(' ') : err.message;
}

async function loadLeads() {
  setInlineError('leads-error', null);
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

function leadsFiltered() {
  const q = document.getElementById('leads-search').value.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const source = document.getElementById('leads-source-filter').value;
  const stage = document.getElementById('leads-stage-filter').value;
  const days = Number(document.getElementById('leads-received-filter').value);
  return leadsState.rows.filter((l) => LEAD_TILES[leadsState.tile](l)
    && (!source || l.source === source)
    && (!stage || l.stage === stage)
    && (!days || receivedWithin(l, days))
    && (!q || [l.name, l.business_name, l.email, l.city].some((v) => (v || '').toLowerCase().includes(q))
      || (digits.length >= 3 && (l.phone || '').includes(digits))));
}

function renderLeads() {
  for (const key of Object.keys(LEAD_TILES)) {
    document.getElementById(`leads-tile-${key}`).textContent = leadsState.rows.filter(LEAD_TILES[key]).length;
    document.querySelector(`[data-lead-tile="${key}"]`).setAttribute('aria-pressed', String(leadsState.tile === key));
  }
  document.querySelectorAll('[data-lead-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.leadMode === leadsState.mode)));
  const rows = leadsFiltered();
  document.getElementById('leads-count').textContent = `${rows.length} lead${rows.length === 1 ? '' : 's'}`;
  document.getElementById('leads-board').hidden = leadsState.mode !== 'board';
  document.getElementById('leads-list').hidden = leadsState.mode !== 'list';
  if (leadsState.mode === 'board') renderLeadBoard(rows); else renderLeadList(rows);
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
const businessLine = (l) => (l.business_name && l.business_name !== l.name ? l.business_name : '');

function leadCard(l) {
  const lines = [businessLine(l), l.phone ? `+${l.phone}` : l.email].filter(Boolean);
  return `
    <article class="lead-card" draggable="true" data-lead-card="${esc(l.id)}">
      <button type="button" class="lead-card-name" data-lead-open="${esc(l.id)}">${esc(l.name)}</button>
      ${lines.map((t) => `<div class="lead-card-line">${esc(t)}</div>`).join('')}
      <div class="lead-card-line">${esc(sourceLabel(l.source))} · ${formatDate(l.created_at)}</div>
      ${followUpBadge(l)}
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
      <td data-label="Follow up">${followUpBadge(l) || '-'}</td>
      <td data-label="Stage">${leadStageSelect(l)}</td>
    </tr>`).join('');
}

/* --------------------------------------------------------------- moving */
function requestLeadMove(id, stage) {
  const lead = leadsState.rows.find((l) => l.id === id);
  if (!lead || lead.stage === stage) return;
  if (stage !== 'lost') {
    moveLead(id, stage).catch((err) => {
      if (err.status === 401) return;
      reportError(err, 'Could not move the lead');
      renderLeads(); // puts the stage picker back
    });
    return;
  }
  renderLeads(); // the picker shows the real stage until this is confirmed
  showConfirm({
    title: `Move ${lead.name} to Lost?`,
    body: `<div class="form-group"><label class="form-label" for="lead-lost-reason">Why? (optional)</label>
      <input type="text" id="lead-lost-reason" class="form-input" maxlength="300" autocomplete="off" /></div>`,
    confirmLabel: 'Move to Lost',
    onConfirm: () => moveLead(id, 'lost', document.getElementById('lead-lost-reason').value),
  });
}

async function moveLead(id, stage, lostReason) {
  const lead = await apiFetch(`/api/admin/sales-leads/${id}/stage`, {
    method: 'POST', body: JSON.stringify(lostReason ? { stage, lost_reason: lostReason } : { stage }),
  });
  replaceLead(lead);
  showToast(`${lead.name} moved to ${stageLabel(stage)}.`, 'success');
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
    renderLeadTimeline(lead.events);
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

function leadEventText(e) {
  const d = e.detail || {};
  if (e.type === 'created') return `Added from ${sourceLabel(d.source)}, in ${stageLabel(d.stage)}`;
  if (e.type === 'stage') return `Moved from ${stageLabel(d.from)} to ${stageLabel(d.to)}${d.reason ? `: ${d.reason}` : ''}`;
  if (e.type === 'signed_up') return `Signed up on Wasi as ${d.account}`;
  if (e.type === 'account_paid') return 'Paid for their Wasi account';
  if (e.type === 'note') return d.text;
  if (e.type === 'edited') return `Changed ${(d.fields || []).map((f) => LEAD_FIELDS[f] || f).join(', ')}`
    + (d.follow_up_on ? ` (${plainDay(d.follow_up_on)})` : '');
  return titleCase(e.type);
}

function renderLeadTimeline(events) {
  leadEl('timeline').innerHTML = events.map((e) => `
    <li class="lead-event${e.type === 'note' ? ' is-note' : ''}">
      <div class="lead-event-text">${esc(leadEventText(e))}</div>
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

/* --------------------------------------------------------------- export */
function exportLeadsCsv() {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // a spreadsheet must not run it as a formula
    return `"${s.replace(/"/g, '""')}"`;
  };
  const head = ['Name', 'Business', 'Phone', 'Email', 'City', 'Type of business', 'Team size', 'Source', 'Stage', 'Lost reason', 'Follow up on', 'WhatsApp permission', 'Received'];
  const lines = leadsFiltered().map((l) => [l.name, l.business_name, l.phone, l.email, l.city, l.business_type, l.team_size,
    sourceLabel(l.source), stageLabel(l.stage), l.lost_reason, l.follow_up_on, l.whatsapp_consent_at ? 'Yes' : 'No', formatDateTime(l.created_at)]);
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
  document.querySelectorAll('[data-lead-mode]').forEach((b) => b.addEventListener('click', () => { leadsState.mode = b.dataset.leadMode; redraw(); }));
  document.getElementById('leads-refresh-btn').addEventListener('click', loadLeads);
  document.getElementById('leads-export-btn').addEventListener('click', exportLeadsCsv);
  document.getElementById('leads-add-btn').addEventListener('click', openAddLead);

  leadEl('form').addEventListener('submit', submitLead);
  leadEl('add-note-btn').addEventListener('click', addLeadNote);
  leadEl('delete-btn').addEventListener('click', confirmDeleteLead);
  document.querySelectorAll('[data-close-lead]').forEach((b) => b.addEventListener('click', closeLeadDrawer));

  // Cards, rows and the drawer are redrawn often, so their controls are handled here.
  document.addEventListener('click', (e) => {
    const open = e.target.closest('[data-lead-open]');
    if (open) openLead(open.dataset.leadOpen);
    const account = e.target.closest('[data-lead-account]');
    if (account) openClientDetail(account.dataset.leadAccount);
  });
  document.addEventListener('change', (e) => {
    if (e.target.matches('[data-lead-stage]')) {
      const { leadStage } = e.target.dataset;
      const stage = e.target.value;
      if (stage === 'lost') e.target.value = leadsState.rows.find((l) => l.id === leadStage)?.stage || stage;
      requestLeadMove(leadStage, stage);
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
