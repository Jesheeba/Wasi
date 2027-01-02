/* WASI WhatsApp CRM Application Logic */

document.addEventListener('DOMContentLoaded', () => {

  // In production this app is served by the same Express process as the API
  // (see server/src/app.js), so same-origin relative paths just work. The
  // only time we need an absolute cross-port URL is local dev, where the
  // static files are served separately via `npm start` (:3000) from the API
  // (:4000, `npm run dev` in server/).
  // Google Play's payments policy: a subscription bought inside the Android app
  // must use Play Billing (15% fee) and the app may not link out to pay. So the
  // Android app (mobile/, user agent tag set in capacitor.config.json) shows no
  // checkout at all; clients subscribe on the website. CSS hides the entry
  // points via html.in-android-app; openChoosePlanModal refuses as a backstop.
  const IS_ANDROID_APP = /WasiAndroidApp/.test(navigator.userAgent)
    || window.Capacitor?.getPlatform?.() === 'android';
  if (IS_ANDROID_APP) document.documentElement.classList.add('in-android-app');

  const API_BASE = (['localhost', '127.0.0.1'].includes(location.hostname) && location.port !== '4000')
    ? 'http://localhost:4000'
    : '';

  const state = {
    user: null,
    // actorType/actorRole/actorId - item 5.5 (PLAN.md). 'owner' + 'Owner' is
    // the default because every session used to BE the owner; a team-member
    // login/resume overwrites these three in enterApp. Nothing outside the
    // items-1-5 UI added this pass reads actorRole yet (see this session's
    // report on scope: pre-existing nav items like Broadcasts/Automation
    // aren't role-gated here, deliberately, per the agreed UI-pass scope).
    actorType: 'owner',
    actorRole: 'Owner',
    actorId: null,
    currentView: 'chat',
    activeChatId: null,
    // Set once per chat-open (openActiveChat), from the message id
    // computeUnreadDividerMessageId lands on - never recomputed by a poll
    // tick, so the "Unread messages" line can't jump or vanish mid-session.
    // Cleared to null whenever a different chat opens.
    activeChatUnreadDividerMessageId: null,
    // Snapshot of chat.count (server's unread_count) taken the instant a
    // chat is opened, before openActiveChat clears it to 0 - the input to
    // computeUnreadDividerMessageId's one-time placement guess.
    activeChatUnreadCountAtOpen: 0,
    chats: [],
    contacts: [],
    tagsById: {},
    broadcasts: [],
    automationRules: [],
    flows: [],
    currentFlowGraph: null,
    flowView: 'list',
    wabaConnected: false,
    marketingMessagesOn: false, // GIF template headers need it (gif-templates.md)
    templates: [],
    tickets: [],
    libraryEntries: [],
    librarySelectedEntry: null,
    metaLibraryEntries: [],
    metaLibrarySelectedEntry: null,
    teamMembers: [],
    cannedResponses: [],
    chatQueueFilter: 'all',
    activeChatNotes: [],
    contactAttributes: [],
    // item 8.5 - which contact (if any) the Contacts-view detail panel
    // currently has open; the staleness guard for
    // renderContactAttributesInto/renderContactTagsInto calls made from
    // that panel, parallel to activeChatId's role for the Chat drawer.
    activeContactDetailId: null,
    // Consent hardening Phase 2 - Contacts-view bulk-select, a Set (not an
    // array) so add/remove/has are O(1) regardless of how many contacts a
    // client selects. Cleared on every renderContacts() re-render (a fresh
    // contact list may not contain the same ids) and after a bulk action
    // completes.
    selectedContactIds: new Set()
  };

  const refreshIcons = () => {
    if (window.lucide) {
      window.lucide.createIcons();
    }
  };
  refreshIcons();

  // Mobile sidebar drawer (below the 900px tablet breakpoint - see
  // index.css's matching @media block and breakpoints.css for the shared
  // value). #sidebar itself is untouched above that width; this only ever
  // toggles a class, the actual show/hide behavior lives entirely in CSS.
  (function setupMobileSidebar() {
    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('mobile-sidebar-toggle-btn');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (!sidebar || !toggleBtn || !backdrop) return;

    const closeSidebar = () => {
      sidebar.classList.remove('mobile-open');
      backdrop.classList.remove('visible');
    };
    const openSidebar = () => {
      sidebar.classList.add('mobile-open');
      backdrop.classList.add('visible');
    };

    toggleBtn.addEventListener('click', () => {
      if (sidebar.classList.contains('mobile-open')) closeSidebar();
      else openSidebar();
    });
    backdrop.addEventListener('click', closeSidebar);
    // Picking a nav item should close the drawer - otherwise it stays open,
    // covering the view the user just navigated to.
    sidebar.querySelectorAll('.nav-item').forEach((item) => {
      item.addEventListener('click', closeSidebar);
    });
  })();

  // --- API helpers ---
  async function authFetch(path, options = {}) {
    const token = localStorage.getItem('client_token');
    // A FormData body (the business-profile picture upload) needs the
    // browser to set its own multipart Content-Type with a boundary - an
    // explicit 'application/json' here would break that, and every existing
    // caller already sends a JSON string body, so this only changes
    // behavior for the one new caller that passes FormData.
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
    const { timeoutMs = 45_000, ...restOptions } = options;
    let res;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        ...restOptions,
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(options.headers || {})
        }
      });
    } catch (err) {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw new Error('Request timed out. Please check your connection and try again.');
      }
      throw err;
    }
    if (res.status === 401) {
      localStorage.removeItem('client_token');
      stopPolling();
      showAuthView('Session expired, please log in again.');
      const authErr = new Error('Session expired, please log in again.');
      authErr.isAuthError = true;
      throw authErr;
    }
    if (res.status === 403) {
      // API-only partner plan (build-docs/features/partner-plan.md): this
      // screen is not part of the plan - show the API-only page instead.
      const body403 = await res.clone().json().catch(() => ({}));
      if (body403.code === 'plan_api_only') {
        stopPolling();
        showApiOnlyScreen();
        const apiOnlyErr = new Error(body403.error);
        apiOnlyErr.isApiOnlyError = true;
        throw apiOnlyErr;
      }
    }
    if (res.status === 402) {
      // Account is unpaid or was suspended mid-session (e.g. the auto-suspend
      // runner fired while this tab was open) - tear down to the block screen
      // the same way a 401 tears down to the login screen. Token stays valid
      // (this isn't a logout) so GET /api/auth/me and /api/billing/* -
      // exempt from this check server-side - keep working from here.
      const blockBody = await res.clone().json().catch(() => ({}));
      stopPolling();
      showSuspendedScreen(blockBody.error === 'payment_required' ? 'unpaid' : 'suspended');
      const suspendedErr = new Error('Your subscription has ended.');
      suspendedErr.isSuspendedError = true;
      throw suspendedErr;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body.error || `Request failed (${res.status})`);
      // The template form's error handler reads err.body.details for the
      // specific validation reasons (numbered params, missing sample
      // values, etc.) - this was never actually attached, so that path was
      // silently dead code; every failure just showed the generic
      // top-level message. Attaching it here fixes that for every caller,
      // not just templates.
      err.body = body;
      err.status = res.status;
      throw err;
    }
    if (options.asBlob) return res.blob();
    return res.status === 204 ? null : res.json();
  }

  // Base64url-decodes the JWT payload only (no signature check - this is a
  // same-tab identity comparison, not an auth decision; the server already
  // verifies signature + tokenVersion on every request). Returns the tenant
  // (client account) the token acts as, or null if unreadable.
  function tokenTenantId(token) {
    if (!token) return null;
    try {
      const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload.type === 'team_member' ? payload.clientId : payload.sub;
    } catch (_e) {
      return null;
    }
  }

  function timeLabel(isoString) {
    if (!isoString) return '';
    return new Date(isoString).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Full local date+time, for hover/tap tooltips and status-timeline lines -
  // never truncated to just a time the way timeLabel is.
  function fullTimeLabel(isoString) {
    if (!isoString) return '';
    return new Date(isoString).toLocaleString([], {
      day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }

  function isSameLocalDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function startOfLocalDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  // WhatsApp's own date-separator ladder: Today / Yesterday / weekday name
  // (within 7 days) / "23 September" (this year) / "23 September 2025"
  // (older). Compares LOCAL calendar days (viewer's own timezone), not a
  // rolling 24h window - a chat opened at 00:30 must say "Today" correctly.
  function dateLabel(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    const now = new Date();
    if (isSameLocalDay(d, now)) return 'Today';

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (isSameLocalDay(d, yesterday)) return 'Yesterday';

    const diffDays = Math.round((startOfLocalDay(now) - startOfLocalDay(d)) / 86400000);
    if (diffDays > 0 && diffDays < 7) return d.toLocaleDateString([], { weekday: 'long' });
    if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString([], { day: 'numeric', month: 'long' });
    return d.toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' });
  }

  // Chat list convention: time-only for something that happened today,
  // otherwise the same date ladder dateLabel uses (minus "Today" itself,
  // which never applies once the same-day branch below already caught it).
  function chatListTimeLabel(isoString) {
    if (!isoString) return '';
    const d = new Date(isoString);
    if (isSameLocalDay(d, new Date())) return timeLabel(isoString);
    return dateLabel(isoString);
  }

  // For embedding into an HTML attribute (the tooltip text lives in
  // data-full-time, read back out via CSS attr()) - escapeHtml alone doesn't
  // escape quotes, which would break out of the attribute.
  function escapeAttr(str) {
    return String(str || '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // A customer can hide their phone number; `phone` then holds WhatsApp's own
  // ID for them ("IN.1349..."), which only the server needs
  // (build-docs/features/hidden-phone-numbers.md).
  const isHiddenPhone = (p) => /^[A-Z]{2}\.(ENT\.)?[A-Za-z0-9]+$/.test(p || '');
  const phoneLabel = (p) => (isHiddenPhone(p) ? 'Phone number hidden' : p || '');

  // Adapts real API rows (tag_id, created_at, unread_count, ...) into the flat
  // shape the existing renderers expect (tag name, created, time, count).
  function adaptContact(c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      tag: state.tagsById[c.tag_id]?.name || '-',
      // Every tag the contact has: the primary tag_id plus contact_tags.
      tags: [...new Set([c.tag_id, ...(c.tag_ids || [])].filter(Boolean))]
        .map((id) => state.tagsById[id]?.name).filter(Boolean),
      status: c.status,
      created: (c.created_at || '').slice(0, 10),
      optInStatus: c.opt_in_status || 'unknown',
      optInSource: c.opt_in_source || null,
      optInAt: c.opt_in_status === 'opted_in' ? c.opt_in_at : c.opt_out_at
    };
  }

  function adaptChat(c) {
    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      tag: state.tagsById[c.tag_id]?.name || '-',
      tagId: c.tag_id || null,
      // Raw ISO, not pre-formatted - chatListTimeLabel derives the
      // WhatsApp-style label (time-only for today, else a date) at render
      // time, so "Today" stays correct across midnight without a re-adapt.
      time: c.last_message_at,
      count: c.unread_count,
      // item 2/5.5 - previously dropped by this adapter entirely, so no
      // renderer could see them even though the API already returns both.
      status: c.status || 'open',
      assignedTeamMemberId: c.assigned_team_member_id || null,
      // item 7 - the linked contact record, if any (chats.contact_id),
      // needed to fetch/save its per-contact attribute values.
      contactId: c.contact_id || null,
      // AI assistant: the client's own mute, the system's cooldown and a
      // pending handover are three different things (SPEC section 6).
      aiMuted: Boolean(c.ai_muted),
      aiCooldownUntil: c.ai_cooldown_until || null,
      // 'infinity' (until a person acts) arrives as null in JSON, so it has its own flag.
      aiPausedUntilPerson: Boolean(c.ai_paused_until_person),
      aiHandoverReason: c.ai_handover_reason || null
    };
  }

  function adaptBroadcast(b) {
    return {
      id: b.id,
      title: b.title,
      tag: state.tagsById[b.tag_id]?.name || '-',
      status: b.status,
      delivered: String(b.delivered_count),
      readRate: `${Number(b.read_rate).toFixed(1)}%`,
      date: b.scheduled_at ? toIstInput(new Date(b.scheduled_at).getTime()).slice(0, 10) : (b.scheduled_date || b.created_at || '').toString().slice(0, 10),
      scheduledAt: b.scheduled_at || null,
      statusReason: b.status_reason || '',
      // Stage 6 - extra fields the list endpoint already returns, surfaced for
      // the redesigned table (no new request). delivered_count is the SENT
      // count (see broadcastsRepo.list), delivered_rate is delivered/sent.
      templateName: b.template_name || '',
      recipientCount: b.recipient_count || 0,
      deliveredRate: `${Number(b.delivered_rate || 0).toFixed(1)}%`,
      audience: b.contact_list_id ? 'Contact list' : b.segment_id ? 'Segment' : (state.tagsById[b.tag_id]?.name || 'Everyone'),
      skippedConsent: b.skipped_consent_count || 0,
      // item 12 follow-up - kept separate from skippedConsent above: the
      // two are different reasons a recipient never got sent to, and
      // showing one undifferentiated "N skipped" badge labeled as a
      // consent issue was actively wrong (not just vague) for this reason.
      skippedSmartSending: b.skipped_smart_sending_count || 0
    };
  }

  async function refreshContacts() {
    const contacts = await authFetch('/api/contacts');
    state.contacts = contacts.map(adaptContact);
  }

  async function refreshBroadcasts() {
    const broadcasts = await authFetch('/api/broadcasts');
    state.broadcasts = broadcasts.map(adaptBroadcast);
  }

  async function refreshAutomationRules() {
    // Column names (title, trigger, action, status) already match the shape
    // the renderer expects - no adapter needed.
    state.automationRules = await authFetch('/api/automation-rules');
  }

  async function refreshTemplates() {
    // Column names (name, category, body) already match the shape the
    // renderer expects - no adapter needed.
    state.templates = await authFetch('/api/templates');
  }

  async function refreshTickets() {
    state.tickets = await authFetch('/api/support-tickets');
  }

  async function loadInitialData() {
    const [tags, contacts, chats, broadcasts, automationRules, flows, templates, tickets, teamMembers, cannedResponses, contactAttributes] = await Promise.all([
      authFetch('/api/tags'),
      authFetch('/api/contacts'),
      authFetch('/api/chats'),
      authFetch('/api/broadcasts'),
      authFetch('/api/automation-rules'),
      authFetch('/api/automation-flows'),
      authFetch('/api/templates'),
      authFetch('/api/support-tickets'),
      // item 5.5 - team roster (assign/@mention pickers) and canned
      // responses (composer autocomplete) both need to be available the
      // moment the Chat view opens, not fetched lazily per-chat.
      authFetch('/api/team-members'),
      authFetch('/api/canned-responses'),
      // item 7 - attribute type DEFINITIONS (not per-contact values, those
      // are fetched per-chat in openActiveChat) needed to render the Chat
      // drawer's Attributes section for whichever contact is open.
      authFetch('/api/contact-attributes')
    ]);

    state.tagsById = Object.fromEntries(tags.map(t => [t.id, t]));
    state.contacts = contacts.map(adaptContact);
    state.chats = chats.map(adaptChat);
    state.broadcasts = broadcasts.map(adaptBroadcast);
    state.automationRules = automationRules;
    state.flows = flows;
    state.templates = templates;
    state.tickets = tickets;
    state.teamMembers = teamMembers;
    state.cannedResponses = cannedResponses;
    state.contactAttributes = contactAttributes;
  }

  // html.booting shows #boot-view instead of the login page and the dashboard
  // (index.html's head script sets it before first paint when a login is
  // stored). build-docs/features/session-switch-and-loading.md
  let leavingPage = false;
  function setBooting(on) {
    if (leavingPage && !on) return; // a late answer must not uncover the old page
    document.documentElement.classList.toggle('booting', on);
  }

  const SIGNED_OUT_KEY = 'wasi-signed-out';

  // Ends the session. If one was open, the page reloads: hiding the dashboard
  // left the previous account's rendered pages and cached data in memory, and
  // the next account to log in saw them under its own name. `message` is shown
  // on the login page after the reload.
  function showAuthView(message = '') {
    if (leavingPage) return; // several requests can answer 401 together
    if (state.user) {
      leavingPage = true;
      state.user = null;
      stopPolling();
      try { sessionStorage.setItem(SIGNED_OUT_KEY, message); } catch (_e) { /* storage unavailable - only the message is lost */ }
      setBooting(true); // nothing to click or type into while the page goes away
      location.replace(location.pathname);
      return;
    }
    setBooting(false);
    // Clears whichever view hash the previous session left behind - a
    // fresh login (possibly a different account, on a shared browser)
    // shouldn't inherit "go straight to Templates" from someone else's
    // last session. enterApp reads the hash unconditionally, so this is
    // the one place that needs to reset it, covering both an explicit
    // logout and a session actually expiring mid-use (a real 401).
    if (location.hash) location.hash = '';
    appShell.style.display = 'none';
    suspendedView.style.display = 'none';
    apiOnlyView.style.display = 'none';
    authView.style.display = '';
    stopSendabilityBannerPolling();
    stopCallPolling();
    stopNeedsPersonPolling();
  }

  // client-suspension-paywall feature - hard block for status='suspended'.
  // Called both from enterApp (login/resume) and authFetch's 402 branch
  // (mid-session suspension). The token stays valid - this isn't a logout -
  // so GET /api/auth/me, /api/auth/team/me and /api/billing/* (server-side
  // exempt, see requireActiveSubscription.js) keep working from here.
  // kind: 'suspended' (service turned off) or 'unpaid' (signed up, never paid -
  // build-docs/features/unpaid-signup-block.md).
  function showSuspendedScreen(kind = 'suspended') {
    setBooting(false);
    if (location.hash) location.hash = '';
    appShell.style.display = 'none';
    authView.style.display = 'none';
    apiOnlyView.style.display = 'none';
    suspendedView.style.display = 'flex';
    stopSendabilityBannerPolling();

    const isOwner = state.actorType !== 'team_member';
    const payBtn = document.getElementById('suspended-view-pay-btn');
    const msgEl = document.getElementById('suspended-view-message');
    if (payBtn) payBtn.style.display = isOwner ? '' : 'none';
    const unpaid = kind === 'unpaid';
    const titleEl = document.getElementById('suspended-view-title');
    if (titleEl) titleEl.textContent = unpaid ? 'Complete your payment' : 'Your subscription has ended';
    if (payBtn) payBtn.textContent = unpaid ? 'Choose a plan and pay' : 'Pay to continue';
    if (msgEl) {
      msgEl.textContent = isOwner && IS_ANDROID_APP
        ? "This account's subscription is not active."
        : isOwner && unpaid
        ? 'Your account is created. Choose a plan and complete payment to start using Wasi.'
        : isOwner
        ? 'Pay to continue using Wasi.'
        : unpaid
        ? 'Ask your account owner to complete payment to start using Wasi.'
        : 'Ask your account owner to renew the subscription to continue using Wasi.';
    }
  }

  document.getElementById('suspended-view-pay-btn')?.addEventListener('click', async () => {
    // Reuses the existing Subscription-tab plan picker (renderSubscriptionTab's
    // own logic) instead of building a second checkout UI - owner-only, same
    // /api/billing/* routes that stay reachable while suspended.
    try {
      const [subscription, plans] = await Promise.all([
        authFetch('/api/billing/subscription'),
        authFetch('/api/billing/plans'),
      ]);
      openChoosePlanModal(plans, subscription?.plan);
    } catch (err) {
      reportError(err);
    }
  });

  // API-only partner plan page (build-docs/features/partner-plan.md). Only
  // calls routes that stay open for that plan: onboarding status, lead-ads,
  // billing.
  // Partner-plan accounts (build-docs/features/partner-plan.md) are managed in
  // the partner app: this page only sends them back there (owner, 2026-12-22).
  async function showApiOnlyScreen(partnerName) {
    setBooting(false);
    if (location.hash) location.hash = '';
    appShell.style.display = 'none';
    authView.style.display = 'none';
    suspendedView.style.display = 'none';
    apiOnlyView.style.display = 'flex';
    stopSendabilityBannerPolling();
    stopCallPolling();
    const name = partnerName || state.user?.partnerName || 'your partner app';
    const link = document.getElementById('api-only-partner-link');
    const message = document.getElementById('api-only-message');
    document.getElementById('api-only-title').textContent = `Your account is managed in ${name}`;
    message.textContent = `Use ${name} for WhatsApp, payments and Facebook leads. There is nothing to do here.`;
    link.textContent = `Go to ${name}`;
    link.hidden = !state.user?.partnerUrl;
    if (state.user?.partnerUrl) link.href = state.user.partnerUrl;
    // Signed up through the partner but never clicked Allow: the partner has no
    // key yet, so nothing works there. Tell them how to finish it.
    let apps = null;
    try { apps = await authFetch('/api/partner/connections'); } catch { /* keep the plain message */ }
    if (Array.isArray(apps) && !apps.length) {
      message.textContent = `${name} is not linked to this account yet. Go back to ${name}, click Connect WhatsApp and then Allow. You will not need to sign up or pay again.`;
    }
  }
  document.getElementById('api-only-logout-btn')?.addEventListener('click', () => {
    stopPolling();
    localStorage.removeItem('client_token');
    localStorage.removeItem('actor_type');
    showAuthView();
  });

  document.getElementById('suspended-view-logout-btn')?.addEventListener('click', () => {
    stopPolling();
    localStorage.removeItem('client_token');
    localStorage.removeItem('actor_type');
    showAuthView();
  });

  // Shared HTML escaper (UI redesign Stage 2): `esc` is the short name for
  // escapeHtml below; every dynamic value placed in an innerHTML template string
  // must go through it.
  const esc = (v) => escapeHtml(v);
  window.esc = esc;

  // type: 'info' (default) | 'success' | 'error'. Errors stay longer and carry
  // a close button; #toast-container is an aria-live region. Existing
  // showToast(message) call sites keep working unchanged.
  // CSV imports add 91 to numbers typed without a country code
  // (build-docs/features/phone-duplicates.md); say so, so a foreign number
  // typed without + can be spotted.
  // Why rows were left out: a popup opens by itself listing every rejected
  // row (row number, name, phone, reason); the status keeps a "See why" link
  // to reopen it and names the skipped columns. Text only (textContent and
  // showErrorDialog's escaping): names and phones come from the uploaded file.
  function appendImportNotes(status, errors) {
    if (!errors || !errors.length) return;
    const rows = errors.filter((e) => !e.type);
    const values = errors.filter((e) => e.type === 'field_value');
    const names = errors.filter((e) => e.type === 'unreadable_name');
    const columns = errors.filter((e) => e.type === 'unrecognized_column');
    const named = columns.filter((e) => e.column).map((e) => `"${e.column}"`);
    const columnNotes = [
      ...(named.length ? [`Columns not imported (only name, phone, tags are read): ${named.join(', ')}.`] : []),
      ...columns.filter((e) => !e.column).map((e) => e.reason),
    ];
    const line = (text) => { const el = document.createElement('div'); el.textContent = text; return el; };
    columnNotes.forEach((t) => status.append(line(t)));
    if (!rows.length && !values.length && !names.length) return;
    const notImported = rows.length ? `${rows.length} row${rows.length === 1 ? ' was' : 's were'} not imported` : '';
    const notSaved = values.length ? `${values.length} value${values.length === 1 ? ' was' : 's were'} not saved` : '';
    const notRead = names.length ? `${names.length} name${names.length === 1 ? '' : 's'} could not be read` : '';
    const what = [notImported, notSaved, notRead].filter(Boolean).join(', ');
    const openWhy = () => showErrorDialog({
      title: what.charAt(0).toUpperCase() + what.slice(1),
      details: [...rows, ...values, ...names].map((e) => `Row ${e.row}: ${e.reason}`),
    });
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'link-btn';
    btn.textContent = `See why ${what}`;
    btn.addEventListener('click', openWhy);
    status.append(btn);
    openWhy();
  }

  function codeAddedNote(n) {
    return n ? ` ${n} number${n === 1 ? '' : 's'} had 91 added (write + and the code for numbers outside India).` : '';
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    toast.appendChild(msg);
    const dismiss = () => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 200);
    };
    if (type === 'error') {
      const close = document.createElement('button');
      close.type = 'button';
      close.className = 'toast-close';
      close.setAttribute('aria-label', 'Dismiss');
      close.textContent = '×';
      close.addEventListener('click', dismiss);
      toast.appendChild(close);
    }
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(dismiss, type === 'error' ? 6000 : 2800);
  }

  // Shared by every form-submit handler below - none of them disabled
  // their submit button or showed any "in progress" state while the
  // request was in flight, so a slow request (or one that genuinely hangs)
  // looked identical to nothing happening at all: the user would click
  // again, stacking duplicate requests, and only see an error toast long
  // after the clicks that actually caused it. Call at the top of a submit
  // handler (after any early-return validation, so an invalid form never
  // gets stuck disabled) and call the returned function in a `finally`.
  function withSubmitLoading(form, label) {
    const btn = form?.querySelector('button[type="submit"]');
    if (!btn) return () => {};
    const original = btn.innerHTML; // innerHTML, so a button's icon survives the restore
    btn.disabled = true;
    btn.textContent = label;
    return () => { btn.disabled = false; btn.innerHTML = original; };
  }

  // --- Auth Handlers ---
  const authView = document.getElementById('auth-view');
  const appShell = document.getElementById('app-shell');
  const suspendedView = document.getElementById('suspended-view');
  const apiOnlyView = document.getElementById('api-only-view');
  const loginForm = document.getElementById('login-form');
  // The time of day in India, for the login page and Home.
  function greetingNow() {
    const hour = Number(new Date().toLocaleString('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }));
    return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  }
  // One page for every login: owner, team and forgot password share the card.
  const LOGIN_CARDS = { owner: 'owner-login-card', team: 'team-login-card', forgot: 'forgot-card' };
  function showLogin(kind, focus) {
    authView.dataset.form = kind;
    Object.entries(LOGIN_CARDS).forEach(([k, id]) => { document.getElementById(id).hidden = k !== kind; });
    sayLogin(kind);
    ['owner', 'team'].forEach((k) => {
      const tab = document.getElementById(`tab-${k}`);
      const on = (kind === 'team') === (k === 'team');
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
    });
    if (focus) document.querySelector(`#${LOGIN_CARDS[kind]} input`).focus();
  }
  // The line under the heading: an error, a result, or (no text) what it said at first.
  function sayLogin(kind, text, bad) {
    const card = document.getElementById(LOGIN_CARDS[kind]);
    const line = card.querySelector('.login-sub');
    line.dataset.first ||= line.textContent;
    line.textContent = text || line.dataset.first;
    line.classList.toggle('is-bad', !!bad);
    card.querySelectorAll('input').forEach((i) => (bad ? i.setAttribute('aria-invalid', 'true') : i.removeAttribute('aria-invalid')));
  }
  authView.addEventListener('click', (e) => {
    const to = e.target.closest('[data-login]');
    if (to) { e.preventDefault(); showLogin(to.dataset.login, !to.matches('.login-tab')); }
    const eye = e.target.closest('.password-toggle-btn');
    if (!eye) return;
    const input = document.getElementById(eye.getAttribute('aria-controls'));
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    eye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  authView.querySelector('.login-tabs').addEventListener('keydown', (e) => {
    if (!e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const to = authView.dataset.form === 'team' ? 'owner' : 'team';
    showLogin(to);
    document.getElementById(`tab-${to}`).focus();
  });
  authView.addEventListener('input', () => { if (authView.querySelector('.login-view:not([hidden]) .is-bad')) sayLogin(authView.dataset.form); });

  // No WebSocket/SSE in v1 - short-interval polling while the chat view is
  // open is the simplest correct way to surface inbound WhatsApp messages
  // and delivery-status changes that arrive via the Meta webhook server-side
  // (see server/src/routes/metaWebhook.js) without the user refreshing.
  let pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      if (state.currentView !== 'chat' || !state.user) return;
      try {
        if (state.activeChatId) {
          let since = state.lastMessageAt;
          // Meta can fill in an "unsupported" message seconds later under the
          // same id and time, which a plain "since the newest" would miss.
          const pending = (state.activeChatMessages || []).find((m) => isUnsupported(m) && Date.now() - new Date(m.sent_at) < 120000);
          if (pending) since = new Date(new Date(pending.sent_at) - 1000).toISOString();
          const fresh = await authFetch(`/api/chats/${state.activeChatId}/messages${since ? `?since=${encodeURIComponent(since)}` : ''}`);
          if (fresh.length) {
            const byId = new Map((state.activeChatMessages || []).map(m => [m.id, m]));
            fresh.forEach(m => byId.set(m.id, m));
            state.activeChatMessages = Array.from(byId.values()).sort((a, b) => new Date(a.sent_at) - new Date(b.sent_at));
            state.lastMessageAt = state.activeChatMessages[state.activeChatMessages.length - 1].sent_at;
            renderMessages(state.activeChatMessages);
          }
          // Unconditional, not just on new messages - the window's
          // remaining-time countdown (and whether it just closed) changes
          // with the clock even when nothing new arrived.
          renderChatWindowStatus();
        }
        const chats = await authFetch('/api/chats');
        state.chats = chats.map(adaptChat);
        renderChatList(state.chatTagFilter);
      } catch (_err) {
        // Transient poll failure - don't spam a toast every 4s over it.
      }
    }, 4000);
  }
  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  // --- Sendability banner ("why can't my client send" gap) ---
  // A client whose WABA is blocked/limited by Meta used to see a completely
  // normal app - the only person who could find out why was an admin
  // running a script. The data already exists on the wabas row (sendable,
  // sendable_reason, health_status, probe_error_code - GET
  // /api/onboarding/whatsapp/status already returns it, no new Meta call
  // needed); this just renders it as plain English via the shared
  // server/src/utils/sendabilityMessages.js (also used by admin's
  // client-detail view and the chat-send error path below, so all three
  // read identical wording, never a hand-duplicated copy).
  let sendabilityBannerTimer = null;

  const SENDABILITY_DISMISS_KEY = 'sendability_banner_dismissed';
  function isSendabilityBannerDismissed(key) {
    try { return sessionStorage.getItem(SENDABILITY_DISMISS_KEY) === key; } catch (_e) { return false; }
  }
  function rememberSendabilityBannerDismissed(key) {
    try { sessionStorage.setItem(SENDABILITY_DISMISS_KEY, key); } catch (_e) { /* storage unavailable - just hides until next refresh */ }
  }

  function renderSendabilityBanner(waba) {
    const banner = document.getElementById('sendability-banner');
    if (!banner) return;
    const info = window.sendabilityMessages ? window.sendabilityMessages.describeSendability(waba) : null;
    state.paymentProblem = waba?.payment_problem || null; // the campaign Review step warns with it
    if (!info) {
      banner.className = 'sendability-banner';
      banner.innerHTML = '';
    } else {
      // Dismissible (changed by direct request - it was non-dismissible
      // before). Dismissal is remembered for this browser session only, and
      // only for this exact state (severity + code + headline): reloading in a
      // new session, or the state changing to something different, shows it
      // again, so a newly-blocked account is never hidden by an old dismissal.
      const key = `${info.severity}|${info.code ?? ''}|${info.headline}`;
      if (isSendabilityBannerDismissed(key)) {
        banner.className = 'sendability-banner';
        banner.innerHTML = '';
      } else {
        banner.className = `sendability-banner visible severity-${info.severity}`;
        banner.innerHTML = `
          <span class="sendability-banner-headline">${escapeHtml(info.headline)}</span>
          ${info.code != null ? `<span class="sendability-banner-code">#${escapeHtml(String(info.code))}</span>` : ''}
          <span class="sendability-banner-action">${escapeHtml(info.action)}${info.actionKey === 'fix_payment' ? ' <button type="button" class="inline-help-btn" data-payment-help>See how</button>' : ''}</span>
          <button type="button" class="sendability-banner-close" aria-label="Dismiss" title="Dismiss">&times;</button>
        `;
        banner.querySelector('.sendability-banner-close').addEventListener('click', () => {
          rememberSendabilityBannerDismissed(key);
          banner.className = 'sendability-banner';
          banner.innerHTML = '';
          updateSendabilityBannerLayout();
        });
      }
    }
    updateSendabilityBannerLayout();
  }

  // Measures the banner's real rendered height (its text can wrap to more
  // than one line at narrow widths) into a CSS custom property index.css
  // uses to reserve space for it - see index.css's #app-shell/.main-wrapper/
  // .mobile-sidebar-toggle comments for why this can't just be a fixed
  // guessed pixel value.
  function updateSendabilityBannerLayout() {
    const banner = document.getElementById('sendability-banner');
    const height = banner && banner.classList.contains('visible') ? banner.offsetHeight : 0;
    document.documentElement.style.setProperty('--sendability-banner-h', `${height}px`);
  }

  window.addEventListener('resize', () => {
    if (document.getElementById('sendability-banner')?.classList.contains('visible')) {
      updateSendabilityBannerLayout();
    }
  });

  async function refreshSendabilityBanner() {
    try {
      const status = await authFetch('/api/onboarding/whatsapp/status');
      renderSendabilityBanner(status.connected ? status.waba : null);
    } catch (_err) {
      // Transient poll failure - leave whatever was last shown standing
      // rather than flicker a real banner off over a network blip.
    }
  }

  // sendabilityMonitorRunner.js refreshes the underlying data hourly (see
  // its own STALE_AFTER_MS) - polling this every 5 minutes is plenty to
  // surface a change promptly without hammering the endpoint, and it runs
  // regardless of which view is open (unlike startPolling's chat-only poll),
  // since this banner is meant to be visible everywhere in the app.
  function startSendabilityBannerPolling() {
    if (sendabilityBannerTimer) return;
    sendabilityBannerTimer = setInterval(refreshSendabilityBanner, 5 * 60 * 1000);
  }
  function stopSendabilityBannerPolling() {
    clearInterval(sendabilityBannerTimer);
    sendabilityBannerTimer = null;
    renderSendabilityBanner(null);
  }

  // item 5.5 (+ this follow-up) - deliberately narrow scope: hides/disables
  // only the surfaces whose backing API an Agent's token is actually
  // rejected from. Not the broader gating initiative (that would also
  // cover Settings sub-tabs like Wallet/Billing/Developer/Webhook, which
  // are owner-only for EVERY team role, not Agent-specific - flagged
  // separately, not done here since it's a different, larger scope than
  // "hide what Agent specifically can't reach"). Safe to call every time
  // enterApp runs, including on a plain owner session (Owner always sees
  // everything - every check below is a no-op for actorRole 'Owner').
  //
  // Top-level nav items hidden for Agent, and why (matches item 1's real
  // route-level requireRole grants, not a guess):
  //   Campaigns          -> /api/broadcasts is Admin/Manager only
  //   Template Library   -> /api/template-library is Admin/Manager only
  //   Automation         -> /api/automation-rules + /api/automation-flows are Admin/Manager only
  //   Analytics          -> /api/analytics is Admin/Manager only (not just the SLA sub-tab)
  // Template itself stays visible - GET /api/templates is Agent-reachable
  // (an Agent needs to pick an approved template when the 24h window is
  // closed), only create/edit/delete are Admin/Manager, and those controls
  // already live inside the Template view itself, not the nav.
  function applyRoleGating() {
    const isAgent = state.actorRole === 'Agent';
    const slaNavItem = document.querySelector('[data-rep-view="sla"]');
    if (slaNavItem) slaNavItem.style.display = isAgent ? 'none' : '';
    const inviteBtn = document.getElementById('open-invite-member-modal');
    if (inviteBtn) inviteBtn.style.display = isAgent ? 'none' : '';
    const addCannedBtn = document.getElementById('open-add-canned-response-modal');
    if (addCannedBtn) addCannedBtn.style.display = isAgent ? 'none' : '';
    // Create controls whose API route is Admin/Manager only (requireRole on
    // the server is the real gate; this just avoids offering a 403).
    document.querySelectorAll('[data-manage-only]').forEach((el) => { el.hidden = isAgent; });

    const agentHiddenViews = ['campaigns', 'template-library', 'automation', 'analytics', 'whatsapp-flows', 'ctwa', 'ecommerce', 'integrations'];
    agentHiddenViews.forEach((view) => {
      const navEl = document.querySelector(`.nav-item[data-view="${view}"]`);
      if (navEl) navEl.style.display = isAgent ? 'none' : '';
    });
  }

  // WhatsApp off (Instagram-only plan, or an admin's switch: instagram-plans.md,
  // whatsapp-admin-switch.md): the WhatsApp pages, settings and automation tabs
  // stay, in a lighter colour; the menu groups the pages under "WhatsApp". They
  // open, and using anything on them shows the plans. Only the Home sections are hidden. The server refuses WhatsApp changes too
  // (requireActiveSubscription.js).
  const WHATSAPP_VIEWS = ['chat', 'campaigns', 'template', 'template-library', 'whatsapp-flows', 'ctwa', 'payments', 'ecommerce', 'analytics', 'integrations'];
  const WHATSAPP_SETTINGS = ['whatsapp', 'ai-assistant', 'marketing-consent', 'canned-responses', 'developer', 'webhook'];
  const hasWhatsapp = () => state.user?.whatsapp !== false;
  function applyPlanGating() {
    const off = !hasWhatsapp();
    const locked = [
      ...WHATSAPP_VIEWS.map((v) => `.nav-item[data-view="${v}"]`),
      ...WHATSAPP_SETTINGS.map((s) => `.sec-nav-item[data-sec-view="${s}"]`),
      '#automation-tab-rules', '#automation-tab-sequences',
    ];
    if (off) automationView.tab = 'flows'; // the one tab that works without WhatsApp
    document.querySelectorAll(WHATSAPP_AREAS).forEach((el) => el.classList.toggle('wa-locked-area', off));
    document.querySelectorAll(locked.join()).forEach((el) => {
      el.classList.toggle('is-locked', off);
      el.querySelector('[data-wa-lock]')?.remove();
      if (off) el.insertAdjacentHTML('beforeend', '<span class="sr-only" data-wa-lock>, needs WhatsApp</span>');
    });
    if (off) groupWhatsappMenu();
    document.querySelectorAll('[data-whatsapp-only]').forEach((el) => el.classList.toggle('plan-hidden', off));
    document.getElementById('page-help-tour').hidden = off; // the tour shows the WhatsApp pages
  }

  // What works first, then every WhatsApp page under one heading with one "Add"
  // button. Never undone in place: the page reloads when WhatsApp is switched on.
  function groupWhatsappMenu() {
    if (document.getElementById('nav-wa-add')) return;
    const nav = document.querySelector('.sidebar-nav');
    nav.querySelectorAll('.nav-group-label').forEach((label) => label.classList.add('plan-hidden'));
    nav.insertAdjacentHTML('beforeend', '<div class="nav-group-label nav-wa-label">WhatsApp <button type="button" class="btn-secondary btn-auto" id="nav-wa-add" aria-label="Add WhatsApp">Add</button></div>');
    nav.append(...WHATSAPP_VIEWS.map((v) => nav.querySelector(`[data-view="${v}"]`)));
    document.getElementById('nav-wa-add').addEventListener('click', offerWhatsapp);
  }

  // Everything a client works with that belongs to WhatsApp.
  const WHATSAPP_AREAS = [
    ...WHATSAPP_VIEWS.map((v) => `#view-${v}`), ...WHATSAPP_SETTINGS.map((s) => `#sec-view-${s}`),
    '#automation-panel-rules', '#automation-panel-sequences', '#open-create-rule-btn', '#open-create-sequence-btn',
  ].join();
  // Using a control there shows the plans instead. Tabs and page help still work.
  ['mousedown', 'click', 'submit'].forEach((type) => document.addEventListener(type, (e) => {
    if (!(e.target instanceof Element) || !e.target.closest('.wa-locked-area') || e.target.closest('[role="tab"], .page-help-btn')) return;
    const control = e.target.closest('button, a, input, select, textarea, label, summary, form, [role="button"], [role="switch"]');
    if (type !== 'submit' && (!control || control.tagName === 'FORM') && getComputedStyle(e.target).cursor !== 'pointer') return;
    e.preventDefault();
    e.stopPropagation();
    if (type !== 'mousedown') offerWhatsapp();
  }, true));
  function offerWhatsapp() {
    const isTeam = state.actorType === 'team_member';
    if (!isTeam && !state.user.whatsappInPlan && !IS_ANDROID_APP) {
      openAddChannel('whatsapp');
      return;
    }
    showConfirm({
      title: 'WhatsApp is not switched on for your account',
      body: isTeam ? 'Ask the account owner to add it, or message the Wasi team.' : 'Message the Wasi team to switch it on.',
      confirmLabel: 'Message the Wasi team',
      danger: false,
      onConfirm: () => {
        const subject = document.getElementById('new-ticket-subject');
        if (!subject.value) subject.value = 'Switch on WhatsApp for my account';
        openTicketForm();
      },
    });
  }
  // An admin switched WhatsApp on while this tab was open: start again with it.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !state.user || hasWhatsapp()) return;
    const me = await authFetch(state.actorType === 'team_member' ? '/api/auth/team/me' : '/api/auth/me').catch(() => null);
    if (me?.whatsapp) window.location.reload();
  });

  // actor - item 5.5: { type: 'owner'|'team_member', role, id }. Defaults to
  // an owner session so every pre-existing call site (nothing before this
  // pass ever passed a second argument) keeps working unchanged.
  // Renewal check (build-docs/features/renewal-check.md): warn from 3 days
  // before the paid month ends; after it, say when the account is blocked.
  function renderRenewalBanner(renewal) {
    const banner = document.getElementById('renewal-banner');
    if (!banner) return;
    const soon = renewal && new Date(renewal.paidUntil).getTime() - Date.now() < 3 * 24 * 60 * 60 * 1000;
    banner.hidden = !soon;
    if (!soon) return;
    const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
    const what = { whatsapp: 'Your WhatsApp', instagram: 'Your Instagram' }[renewal.addOn] || 'Your plan';
    document.getElementById('renewal-banner-title').textContent = renewal.lapsed
      ? `${what} ended on ${day(renewal.paidUntil)}`
      : `${what} ends on ${day(renewal.paidUntil)}`;
    document.getElementById('renewal-banner-text').textContent = renewal.lapsed
      ? `Pay by ${day(renewal.graceEndsAt)} to keep ${renewal.addOn ? 'it' : 'Wasi'} running. After that, ${renewal.addOn ? 'it is switched off' : 'sending stops'} until you pay.`
      : `Pay now to keep ${renewal.addOn ? 'it' : 'Wasi'} running without a break. Your new month starts when this one ends.`;
    // Same plan picker as the suspended screen, with the current plan chosen.
    document.getElementById('renewal-banner-pay').onclick = async () => {
      try {
        const [subscription, plans] = await Promise.all([authFetch('/api/billing/subscription'), authFetch('/api/billing/plans')]);
        openChoosePlanModal(plans, subscription?.plan);
        document.querySelector(`#choose-plan-options .plan-option[data-plan-id="${CSS.escape(renewal.plan)}"]`)?.click();
      } catch (err) {
        reportError(err);
      }
    };
  }

  async function enterApp(client, actor) {
    state.user = client;
    state.actorType = actor?.type || 'owner';
    state.actorRole = actor?.role || 'Owner';
    state.actorId = actor?.id || client?.id || null;
    // Cross-tab tenant-isolation guard (see the 'storage' listener below) -
    // records which account's token this tab is actually running on, so a
    // DIFFERENT account logging in on another tab can be detected even
    // though it overwrites the same shared localStorage key.
    state.sessionTenantId = tokenTenantId(localStorage.getItem('client_token'));

    if (client?.status === 'suspended' || client?.status === 'pending_setup') {
      showSuspendedScreen(client.status === 'pending_setup' ? 'unpaid' : 'suspended');
      return;
    }
    if (client?.apiOnly) {
      showApiOnlyScreen(client.partnerName);
      return;
    }

    authView.style.display = 'none';
    suspendedView.style.display = 'none';
    apiOnlyView.style.display = 'none';
    appShell.style.display = 'flex';
    setBooting(true); // until this account's own data is in the page
    renderRenewalBanner(client?.renewal);

    // The sidebar account indicator was a hardcoded "Mohamed" left over from
    // the original mockup - every client saw the same name/avatar regardless
    // of which account was actually logged in, which is exactly what made a
    // resumed/wrong session look like "a different account" instead of an
    // obvious, catchable mismatch. Same class of bug initialsFor's own
    // comment describes for chat avatars ("AK" for every contact).
    const profileItem = document.getElementById('user-profile-item');
    if (profileItem) {
      const nameEl = profileItem.querySelector('.nav-text');
      const avatarEl = profileItem.querySelector('.avatar');
      // A team member sees their own name + role (there's no separate "who
      // am I" indicator elsewhere), not the client account's name - that
      // would read as impersonating the owner.
      const label = state.actorType === 'team_member'
        ? `${client.name || 'Team member'} (${state.actorRole})`
        : (client.name || client.email || 'Account');
      if (nameEl) nameEl.textContent = label;
      if (avatarEl) avatarEl.textContent = initialsFor(client.name || client.email || state.actorRole);
    }
    applyRoleGating();
    applyPlanGating();

    try {
      await loadInitialData();
    } catch (err) {
      reportError(err);
    }
    // Restores whichever top-level view the URL hash names (kept in sync by
    // switchView below) instead of always landing on Chat - a reload used to
    // silently discard wherever the user actually was (Templates, Broadcasts,
    // etc.), which after the session-resume confirmation card already felt
    // like being logged out, this made it worse by also losing their place.
    // Falls back to 'home' (pro-redesign-program phase 3) for a missing/unrecognized hash (a fresh login,
    // a stale/renamed view, or a hash left over from something else).
    await applySocialAccess();
    if (!state.user) return; // signed out while loading: the page is reloading
    const requestedView = location.hash.slice(1);
    try {
      switchView(VALID_VIEWS.has(requestedView) ? requestedView : 'home');
    } finally {
      setBooting(false);
    }
    startPolling();
    startCallPolling();
    startNeedsPersonPolling();
    refreshSendabilityBanner();
    startSendabilityBannerPolling();
  }

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const restoreSubmit = withSubmitLoading(loginForm, 'Logging in…');

    try {
      const res = await fetch(`${API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');

      localStorage.setItem('client_token', data.token);
      localStorage.setItem('actor_type', 'owner');
      await enterApp(data.client, { type: 'owner', role: 'Owner', id: data.client.id });
    } catch (err) {
      sayLogin('owner', err.message, true);
    } finally {
      restoreSubmit();
    }
  });

  // "Continue with Google" on the login screen (build-docs/features/google-login.md).
  // Signs in an existing account (linking Google if the email matches); an
  // unknown Google account is sent to signup, never created here.
  async function initGoogleLogin() {
    let clientId = null;
    try {
      const res = await fetch(`${API_BASE}/api/auth/google/config`);
      ({ clientId } = await res.json());
    } catch (_) { return; }
    if (!clientId) return;
    for (let i = 0; i < 50 && !(window.google && google.accounts && google.accounts.id); i += 1) {
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!(window.google && google.accounts && google.accounts.id)) return;
    google.accounts.id.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      callback: async ({ credential }) => {
        try {
          const res = await fetch(`${API_BASE}/api/auth/google`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential, intent: 'login' }),
          });
          const data = await res.json();
          if (res.status === 404 && data.code === 'no_account') {
            // Hand the Google sign-in to the signup page so it only asks for
            // the business name, not the email again (read once there).
            try { sessionStorage.setItem('wasi_google_signup_credential', credential); } catch (_) { /* storage unavailable */ }
            showToast('No Wasi account uses this Google account yet. Opening signup…', 'info');
            setTimeout(() => { window.location.href = '/marketing/signup.html'; }, 1200);
            return;
          }
          if (!res.ok) throw new Error(data.error || 'Google sign-in failed');
          localStorage.setItem('client_token', data.token);
          localStorage.setItem('actor_type', 'owner');
          await enterApp(data.client, { type: 'owner', role: 'Owner', id: data.client.id });
        } catch (err) {
          reportError(err);
        }
      },
    });
    // Google draws this button in an iframe: pick its dark style to match the
    // theme, and redraw it when the theme changes.
    const drawGoogleButton = () => {
      const el = document.getElementById('google-login-button');
      el.innerHTML = '';
      const room = el.parentElement.clientWidth || 300; // 0 while another login is shown
      google.accounts.id.renderButton(el, {
        theme: document.documentElement.dataset.theme === 'dark' ? 'filled_black' : 'outline',
        size: 'large', text: 'continue_with', shape: 'pill', width: Math.min(400, room),
      });
    };
    document.getElementById('google-login').hidden = false; // before drawing: its width is measured
    drawGoogleButton();
    window.addEventListener('wasi-themechange', drawGoogleButton);
  }
  initGoogleLogin();

  // item 5.5 - team-member login (PLAN.md item 1's other login surface).
  // Reuses the SAME localStorage['client_token'] key as the owner flow, not
  // a second key - authFetch already sends whatever's there with no
  // awareness of token type, so there's no reason to fork that mechanism;
  // only the resume/logout paths need to know which endpoint to re-validate
  // against, tracked via the small 'actor_type' key below.
  const teamLoginForm = document.getElementById('team-login-form');
  teamLoginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tenantSlug = document.getElementById('team-login-tenant-slug').value.trim();
    const email = document.getElementById('team-login-email').value.trim();
    const password = document.getElementById('team-login-password').value;
    const restoreSubmit = withSubmitLoading(teamLoginForm, 'Logging in…');

    try {
      const res = await fetch(`${API_BASE}/api/auth/team/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantSlug, email, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');

      localStorage.setItem('client_token', data.token);
      localStorage.setItem('actor_type', 'team_member');
      // The login response only carries {id, name, role} - no clientStatus,
      // needed to know whether to show the suspended-account block screen
      // (build-docs/features/client-suspension-paywall.md). One extra call,
      // same endpoint session-resume already uses for exactly this reason.
      const me = await authFetch('/api/auth/team/me');
      await enterApp({ name: me.name, email: me.email, status: me.clientStatus, whatsapp: me.whatsapp }, { type: 'team_member', role: me.role, id: me.id });
    } catch (err) {
      sayLogin('team', err.message, true);
    } finally {
      restoreSubmit();
    }
  });

  document.getElementById('forgot-password-link').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('forgot-email').value = document.getElementById('login-email').value.trim();
    showLogin('forgot', true);
  });
  const forgotForm = document.getElementById('forgot-form');
  forgotForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const restoreSubmit = withSubmitLoading(forgotForm, 'Sending…');
    try {
      const res = await fetch(`${API_BASE}/api/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: document.getElementById('forgot-email').value.trim() })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      sayLogin('forgot', data.message || 'If that email is registered, a reset link has been sent.');
    } catch (err) {
      sayLogin('forgot', err instanceof TypeError || !err.message ? 'Could not reach the server. Please try again.' : err.message, true);
    } finally {
      restoreSubmit();
    }
  });

  document.getElementById('user-profile-item')?.addEventListener('click', () => {
    showConfirm({
      title: 'Log out?',
      body: 'You can log back in any time.',
      confirmLabel: 'Log out',
      onConfirm: () => { logOut(); },
    });
  });
  // An Instagram automation that is open is saved first. Not saved: the person decides.
  async function logOut() {
    const out = () => {
      stopPolling();
      localStorage.removeItem('client_token');
      localStorage.removeItem('actor_type');
      showAuthView();
    };
    if (await window.igAutomations.finish()) { out(); return; }
    await new Promise((r) => { setTimeout(r); }); // the first question closes itself after its answer
    showConfirm({ title: 'Log out without saving?', body: 'Your last change to the Instagram automation is not saved.', confirmLabel: 'Log out', onConfirm: out });
  }

  // Resumes a session on page load if a token is already stored (spec §3
  // step 7: don't force a returning user to re-type their password every
  // refresh). A reload must land the user straight back on the same page
  // with no interruption - a "resume as {account}?" confirmation card was
  // tried here previously as an anti-mismatch safeguard, but from the
  // user's side a click-to-continue on every single reload reads exactly
  // like a logout, which is the opposite of the goal. Straight back to a
  // silent resume.
  document.getElementById('boot-retry-btn')?.addEventListener('click', () => location.reload());
  document.getElementById('boot-login-btn')?.addEventListener('click', () => {
    localStorage.removeItem('client_token');
    localStorage.removeItem('actor_type');
    showAuthView();
  });

  (async () => {
    // Just signed out (see showAuthView): stay on the login page, even if
    // another tab has stored a different account's login meanwhile.
    let signedOut = null;
    try {
      signedOut = sessionStorage.getItem(SIGNED_OUT_KEY);
      sessionStorage.removeItem(SIGNED_OUT_KEY);
    } catch (_e) { /* storage unavailable */ }
    if (signedOut) showToast(signedOut, 'error');
    const token = localStorage.getItem('client_token');
    if (!token || signedOut !== null) { setBooting(false); return; }
    // item 5.5 - a team-member session needs its own re-validation endpoint
    // (GET /api/auth/team/me), since /api/auth/me is owner-only and would
    // 403 a team_member token. Defaults to 'owner' for a token stored
    // before this pass existed, or if the marker is ever missing/corrupted.
    const actorType = localStorage.getItem('actor_type') || 'owner';
    try {
      if (actorType === 'team_member') {
        const me = await authFetch('/api/auth/team/me');
        await enterApp({ name: me.name, email: me.email, status: me.clientStatus, whatsapp: me.whatsapp }, { type: 'team_member', role: me.role, id: me.id });
      } else {
        const client = await authFetch('/api/auth/me');
        await enterApp(client, { type: 'owner', role: 'Owner', id: client.id });
      }
    } catch (err) {
      // Only clear the token on a genuine auth failure (a real 401 - already
      // handled/logged by authFetch itself above). This used to clear it on
      // ANY failure, including a network error or the request simply timing
      // out - both very possible on this very first request of the page
      // (a cold-started server, a slow connection), and both had nothing to
      // do with whether the token was actually still valid. That bug looked
      // exactly like "automatically logged out" on first load: the token
      // was gone before the user ever saw why, so even a manual reload
      // could only start a fresh login, never actually resume. Leaving the
      // token in place on a non-auth failure means a reload gets a clean
      // second attempt and can resume normally once whatever was transient
      // clears up.
      if (err.isAuthError) {
        localStorage.removeItem('client_token');
        localStorage.removeItem('actor_type');
      } else if (!state.user) {
        document.getElementById('boot-loading').hidden = true;
        document.getElementById('boot-error').hidden = false;
      } else {
        setBooting(false);
        reportError(err);
      }
    }
  })();

  // Cross-tab tenant-isolation guard - localStorage['client_token'] is
  // shared across every tab on this origin, so logging into a DIFFERENT
  // account in one tab (or a second browser tab left open) silently
  // overwrites the token every other open tab is using. Without this, that
  // other tab's next poll (startPolling, every 4s) would fetch and render
  // the NEW account's chats/contacts while its own UI chrome still shows
  // the OLD account's name - exactly the "wrong account's conversation
  // showed up" bug this fixes. The 'storage' event only fires in tabs that
  // did NOT make the write, which is exactly the tab that needs to react;
  // comparing decoded tenant ids (not raw token strings) means a tab stays
  // open normally if the SAME account simply re-logs-in/refreshes its
  // token elsewhere.
  function endSessionIfAccountChanged() {
    const token = localStorage.getItem('client_token');
    if (!state.user || tokenTenantId(token) === state.sessionTenantId) return;
    showAuthView(token
      ? 'You were signed out because a different account logged in on another tab.'
      : 'You were signed out on another tab.');
  }
  window.addEventListener('storage', (e) => {
    if (e.key === 'client_token') endSessionIfAccountChanged();
  });
  // A page the browser froze and brought back (Back button) missed those events.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) endSessionIfAccountChanged();
  });

  // --- Navigation Router ---
  const navItems = document.querySelectorAll('.nav-item');
  const viewContainers = document.querySelectorAll('.view-container');
  // Every real top-level view a URL hash is allowed to name - derived from
  // the nav markup itself so this can't drift out of sync with it.
  const VALID_VIEWS = new Set(Array.from(navItems, (item) => item.dataset.view).filter(Boolean));
  let isProgrammaticHashChange = false;

  const switchView = (targetView) => {
    state.currentView = targetView;
    // Keeps the URL hash in sync with whatever view is showing, so a reload
    // (or the browser's own back/forward) lands back here instead of always
    // resetting to Chat - see enterApp's own comment for why this mattered.
    // The isProgrammaticHashChange guard on the hashchange listener below
    // stops this from re-triggering switchView on its own write.
    if (location.hash.slice(1) !== targetView) {
      isProgrammaticHashChange = true;
      location.hash = targetView;
    }

    navItems.forEach(item => {
      if (item.dataset.view === targetView) {
        item.classList.add('active');
      } else {
        item.classList.remove('active');
      }
    });

    viewContainers.forEach(container => {
      if (container.id === `view-${targetView}`) {
        container.classList.add('active');
      } else {
        container.classList.remove('active');
      }
    });

    if (targetView === 'chat') {
      // Render whatever's cached immediately (no blank flash), then refresh
      // from the server - state.chats is only otherwise updated by the
      // poller (startPolling), which is a no-op while any other view is
      // active, so a chat that arrived while the user was elsewhere never
      // shows up here until this explicit refetch.
      renderChatList(state.chatTagFilter);
      authFetch('/api/chats').then(chats => {
        state.chats = chats.map(adaptChat);
        state.chatListError = false;
        if (state.currentView === 'chat') renderChatList(state.chatTagFilter);
      }).catch(() => {
        // Only surfaces (as a retry state) when there is nothing cached to show.
        state.chatListError = true;
        if (state.currentView === 'chat') renderChatList(state.chatTagFilter);
      });

      // teamMembers/cannedResponses/contactAttributes only otherwise load
      // once at session start (loadInitialData) - an agent's tab can stay
      // open on Chat all day while another admin invites someone, adds a
      // canned response, or defines a new attribute elsewhere. Each of
      // those Settings mutations already refreshes state.X for the tab
      // that made the change (renderTeamTable/renderCannedResponsesTable/
      // renderAttributesTable); this covers every OTHER open tab, the same
      // staleness fix as chats/contacts/templates above, refetched every
      // time Chat becomes the active view since that's where all three are
      // actually consumed (assign/@mention pickers, the "/" canned-response
      // autocomplete, the contact drawer's Attributes section).
      authFetch('/api/team-members').then(teamMembers => { state.teamMembers = teamMembers; }).catch(() => {});
      authFetch('/api/canned-responses').then(cannedResponses => { state.cannedResponses = cannedResponses; }).catch(() => {});
      authFetch('/api/contact-attributes').then(contactAttributes => { state.contactAttributes = contactAttributes; }).catch(() => {});
    }
    if (targetView === 'contacts') {
      // Same staleness fix as the chat view above: state.contacts is only
      // otherwise updated by loadInitialData() at login, so a contact
      // created since then (e.g. by an inbound message, or by connecting a
      // WhatsApp number that syncs new data) never shows up here without
      // this explicit refetch.
      renderContacts();
      authFetch('/api/contacts').then(contacts => {
        state.contacts = contacts.map(adaptContact);
        contactsView.loadState = 'ready';
        if (state.currentView === 'contacts') renderContacts();
      }).catch(() => {
        // Keep showing whatever is already loaded; only surface the error
        // state when there is nothing to show.
        if (!state.contacts.length && state.currentView === 'contacts') {
          contactsView.loadState = 'error';
          renderContacts();
        }
      });
    }
    if (targetView === 'campaigns') {
      renderBroadcasts();
      renderMessagingLimitCard(document.getElementById('campaign-limit-card'));
      // Same staleness fix as contacts above: refetch on every view open so
      // sends/recipient counts that moved since login show up.
      refreshBroadcasts().then(() => {
        campaignsView.loadState = 'ready';
        if (state.currentView === 'campaigns') renderBroadcasts();
      }).catch(() => {
        if (!state.broadcasts.length && state.currentView === 'campaigns') {
          campaignsView.loadState = 'error';
          renderBroadcasts();
        }
      });
    }
    if (targetView === 'automation') { setAutomationTab(automationView.tab); reloadAutomationWithState(); }
    if (targetView === 'template') {
      // Same staleness fix - a template synced after login (e.g. right
      // after connecting a WhatsApp number, which pulls in existing
      // approved templates from Meta) never appeared here until a full page
      // reload, since state.templates was never refetched on view switch.
      reloadTemplatesWithState();
    }
    if (targetView === 'template-library') {
      // Curated reference content, not live per-client data (unlike
      // chat/contacts above) - only changes when an admin re-runs
      // seedTemplateLibrary.js, so caching for the session avoids refetching
      // the same 36+ rows every time this view is opened.
      if (!state.libraryEntries.length) loadTemplateLibrary();
      else renderLibraryGrid();
      if (!state.metaLibraryEntries.length) loadMetaTemplateLibrary();
      else renderMetaLibraryGrid();
    }
    if (targetView === 'support') renderTickets();
    if (targetView === 'home') renderHome();
    if (targetView === 'analytics') renderMessageAnalytics();
    if (targetView === 'payments') renderPaymentsTable();
    if (targetView === 'ctwa') renderAdsView();
    if (targetView === 'instagram') renderInstagram(); else window.igComments?.hide();
    if (targetView === 'integrations') renderIntegrations();
    if (targetView === 'whatsapp-flows') renderWaForms();
    if (targetView === 'ecommerce') { renderEcommerce(); renderCatalogSetting(); }
    // The Whatsapp sub-tab ships marked active by default (index.html) but
    // previously only rendered real data on an explicit sub-nav click -
    // landing here from the main nav showed static placeholder markup
    // indefinitely. renderWhatsAppSettings itself no-ops safely if the
    // client hasn't clicked into a different sub-tab (its target selector
    // only matches inside #sec-view-whatsapp).
    if (targetView === 'settings') {
      if (document.querySelector('.sec-nav-item.active.is-locked')) document.querySelector('.sec-nav-item[data-sec-view="team"]').click();
      else renderWhatsAppSettings();
    }

    refreshIcons();
  };

  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const view = item.dataset.view;
      if (view) switchView(view);
    });
  });

  // Skip link: move focus without touching the URL hash, which drives routing.
  document.querySelector('.skip-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.querySelector(e.currentTarget.getAttribute('href'))?.focus();
  });
  // Keyboard access (Enter/Space) for the role="button" nav items and the
  // profile item - they're <a>/<div> without href, so not natively activatable.
  document.querySelectorAll('.nav-item[role="button"]').forEach((el) => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
    });
  });

  // Lets the browser's own back/forward buttons move between views too,
  // now that switchView keeps the hash in sync - a real side benefit of the
  // fix, not the main point of it. Ignores the hashchange switchView's own
  // `location.hash = ...` write fires (isProgrammaticHashChange), so this
  // never re-runs switchView on a change it just caused itself, and ignores
  // any change before the user is actually logged in (nothing to switch to
  // yet - enterApp reads the hash directly once login/resume completes).
  window.addEventListener('hashchange', () => {
    if (isProgrammaticHashChange) { isProgrammaticHashChange = false; return; }
    if (!state.user) return;
    const requestedView = location.hash.slice(1);
    if (VALID_VIEWS.has(requestedView) && requestedView !== state.currentView) {
      switchView(requestedView);
    }
  });

  // --- Chat View Handlers ---
  const chatEmptyPlaceholder = document.getElementById('chat-empty-placeholder');
  const chatActiveWorkspace = document.getElementById('chat-active-workspace');

  // Mobile-only back button (chat-header, index.html) - returns to the chat
  // list. Just removes the class openActiveChat sets; doesn't touch
  // state.activeChatId or the desktop inline display toggles, so reopening
  // the same chat (or the desktop layout) is unaffected.
  document.getElementById('chat-back-to-list-btn')?.addEventListener('click', () => {
    document.getElementById('view-chat')?.classList.remove('chat-mobile-conversation-open', 'chat-drawer-open');
    syncChatDrawerAria();
  });

  // Contact drawer: inline column on wide screens, slide-over sheet below
  // 1280px (index.css). The class lives on #view-chat; these are no-ops
  // visually at widths where the drawer is always inline.
  function syncChatDrawerAria() {
    const open = document.getElementById('view-chat')?.classList.contains('chat-drawer-open');
    document.getElementById('chat-info-toggle-btn')?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  function setChatDrawerOpen(open) {
    document.getElementById('view-chat')?.classList.toggle('chat-drawer-open', !!open);
    syncChatDrawerAria();
    if (open) document.getElementById('chat-drawer-close-btn')?.focus?.();
  }
  document.getElementById('chat-info-toggle-btn')?.addEventListener('click', () => {
    setChatDrawerOpen(!document.getElementById('view-chat').classList.contains('chat-drawer-open'));
  });
  document.getElementById('chat-drawer-close-btn')?.addEventListener('click', () => {
    setChatDrawerOpen(false);
    document.getElementById('chat-info-toggle-btn')?.focus?.();
  });
  document.getElementById('chat-drawer-backdrop')?.addEventListener('click', () => setChatDrawerOpen(false));

  // Overflow menu in the conversation header (design-system .menu). Closes on
  // outside click, Escape (focus returns to the trigger), and after a menu
  // action; the Assign <select> stays open while being used.
  const chatMoreMenu = document.getElementById('chat-more-menu');
  const chatMoreMenuBtn = document.getElementById('chat-more-menu-btn');
  function setChatMenuOpen(open) {
    if (!chatMoreMenu) return;
    chatMoreMenu.classList.toggle('open', !!open);
    chatMoreMenuBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  chatMoreMenuBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setChatMenuOpen(!chatMoreMenu.classList.contains('open'));
  });
  chatMoreMenu?.addEventListener('click', (e) => {
    if (e.target.closest('.menu-item')) setChatMenuOpen(false);
  });
  chatMoreMenu?.addEventListener('change', (e) => {
    if (e.target.id === 'chat-assign-select') setChatMenuOpen(false);
  });
  document.addEventListener('click', (e) => {
    if (chatMoreMenu && chatMoreMenu.classList.contains('open') && !chatMoreMenu.contains(e.target)) setChatMenuOpen(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (chatMoreMenu?.classList.contains('open')) { setChatMenuOpen(false); chatMoreMenuBtn?.focus(); return; }
    const view = document.getElementById('view-chat');
    if (view?.classList.contains('chat-drawer-open')) setChatDrawerOpen(false);
  });

  // Status ticks mirror WhatsApp's own convention; 'failed' gets a retry
  // affordance instead since silently dropping a message is worse than
  // surfacing that it needs one click to resend. Both cases carry a
  // stacked-timeline tooltip (sent/delivered/read, or failed + reason) from
  // messages.sent_at/delivered_at/read_at/failed_at - "if we have them": a
  // null column is just omitted, never guessed at.
  function statusBadge(m) {
    if (m.direction !== 'out') return '';
    const lines = [`Sent: ${fullTimeLabel(m.sent_at)}`];
    if (m.delivered_at) lines.push(`Delivered: ${fullTimeLabel(m.delivered_at)}`);
    if (m.read_at) lines.push(`Read: ${fullTimeLabel(m.read_at)}`);

    if (m.status === 'failed') {
      if (m.failed_at) lines.push(`Failed: ${fullTimeLabel(m.failed_at)}`);
      const reason = m.error_reason || 'Send failed';
      return `
        <span class="msg-status-wrap" data-status="failed" tabindex="0">
          <button type="button" class="msg-retry-btn" data-retry-id="${m.id}" title="${escapeAttr(reason)}">⚠ Retry</button>
          <span class="msg-tooltip" role="tooltip">${escapeHtml(reason)}<br>${lines.map(escapeHtml).join('<br>')}</span>
        </span>`;
    }
    // A login code Meta never confirmed (undelivered-login-codes.md). No Retry:
    // the code has expired, so the app has to send a new one.
    if (m.status === 'sent' && m.undelivered_at) {
      return `
        <span class="msg-status-wrap" data-status="undelivered" tabindex="0">
          <span class="msg-status" data-status="undelivered">⚠ Not delivered</span>
          <span class="msg-tooltip" role="tooltip">The phone could not be reached in time. This code has expired, send a new one.<br>${lines.map(escapeHtml).join('<br>')}</span>
        </span>`;
    }
    const tick = { pending: '🕒', sent: '✓', delivered: '✓✓', read: '✓✓' }[m.status] || '';
    return `
      <span class="msg-status-wrap" data-status="${m.status}" tabindex="0">
        <span class="msg-status" data-status="${m.status}">${tick}</span>
        <span class="msg-tooltip" role="tooltip">${lines.map(escapeHtml).join('<br>')}</span>
      </span>`;
  }

  // A message bubble. `showMeta` is true only for the last message in its
  // group (item 5 - time/ticks shown once, at the bottom of the group).
  // Every bubble still gets a hover/tap tooltip with the full date+time
  // (item 3) via data-full-time, and a screen-reader-only <time> when the
  // visible one is suppressed, so grouping never costs accessibility.
  // source === 'whatsapp_app' means this outbound message is a Coexistence
  // echo (routes/metaWebhook.js's handleMessageEchoes) - a reply the
  // business sent from their own phone via the WhatsApp Business app, which
  // this app never originated and never called Meta to send. Visually
  // distinguished so a client doesn't mistake it for something sent through
  // Wasi (it has no retry/status lifecycle the way a message this app sent
  // does - statusBadge already only renders ticks for direction === 'out'
  // generally, which an echo also satisfies, but its status is always
  // hardcoded 'delivered' at insert, never 'pending'/'failed').
  // Quick-reaction set - the same small, fixed palette WhatsApp's own
  // long-press reaction bar offers (not an open emoji keyboard; Meta's API
  // accepts any single emoji, but a short fixed set matches the real app's
  // own UX and needs no picker library).
  const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

  // Customer files and messages WhatsApp won't share
  // (build-docs/features/inbox-media-and-unsupported.md).
  const isUnsupported = (m) => m.direction === 'in' && m.body === '[unsupported]';
  const UNSUPPORTED_TEXT = {
    edit: "The customer edited a message. WhatsApp doesn't share the new text.",
    poll_creation: "The customer sent a poll. WhatsApp doesn't share polls with Wasi.",
    poll_update: "The customer voted in a poll. WhatsApp doesn't share poll votes with Wasi.",
    group_invite: "The customer sent a group invite. WhatsApp doesn't share it with Wasi.",
    pin: "The customer pinned a message.",
    gif: "The customer sent a GIF that WhatsApp didn't share. Ask them to send it as a photo or video.",
    hsm: "A template message from another business, such as a login code. WhatsApp doesn't share these with Wasi.",
  };
  function unsupportedText(m) {
    if (Number(m.meta_error_code) === 131060) return "WhatsApp hasn't shared this message with Wasi. If this number is also on the WhatsApp Business app, open the chat on that phone to read it.";
    return UNSUPPORTED_TEXT[m.error_reason] || "WhatsApp didn't share this message with Wasi. Ask the customer to send it again as text.";
  }

  const MEDIA_LABEL = { image: 'Photo', video: 'Video', audio: 'Voice message', sticker: 'Sticker', document: 'Document' };
  const mediaLabel = (m) => (m.media.kind === 'document' && m.media.filename) || MEDIA_LABEL[m.media.kind] || 'File';
  const loadedMedia = new Map(); // message id -> object URL, for the open chat only

  // One plain line for a message: used by quotes and the reply banner.
  function messageText(m) {
    if (isUnsupported(m)) return unsupportedText(m);
    if (m.media) return [mediaLabel(m), m.media.caption].filter(Boolean).join(': ');
    if (m.shared?.kind === 'location') return ['Location', m.shared.name || m.shared.address].filter(Boolean).join(': ');
    if (m.shared) return `Contact: ${m.shared.contacts.map((c) => c.name || c.phones[0] || c.emails[0]).join(', ')}`;
    return m.body || '';
  }

  // Cards for what customers share (build-docs/features/inbox-message-cards.md).
  const icon = (name) => `<i data-lucide="${name}" aria-hidden="true"></i>`;

  function sharedHtml(shared) {
    if (shared.kind === 'location') {
      const point = `${Number(shared.latitude)},${Number(shared.longitude)}`;
      return `<a class="msg-card msg-place" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(point)}" target="_blank" rel="noopener noreferrer">
        <span class="msg-place-map">${icon('map-pin')}</span>
        <span class="msg-card-text"><strong>${escapeHtml(shared.name || 'Location')}</strong><span>${escapeHtml(shared.address || point.replace(',', ', '))}</span></span>
        <span class="msg-card-foot">${icon('navigation')} Open in Google Maps<span class="sr-only"> (new tab)</span></span></a>`;
    }
    const row = (name, what) => (v) => `<div class="msg-contact-row">${icon(name)}<span>${escapeHtml(v)}</span><button type="button" class="icon-btn sm" data-copy-text="${escapeAttr(v)}" title="Copy" aria-label="Copy ${what} ${escapeAttr(v)}">${icon('copy')}</button></div>`;
    const cards = shared.contacts.map((c) => `<div class="msg-contact">
      <div class="msg-card-head"><span class="msg-avatar" aria-hidden="true">${escapeHtml(initialsFor(c.name))}</span>
        <span class="msg-card-text"><strong>${escapeHtml(c.name || 'Contact')}</strong>${c.company ? `<span>${escapeHtml(c.company)}</span>` : ''}</span></div>
      ${c.phones.map(row('phone', 'number')).join('')}${c.emails.map(row('mail', 'email')).join('')}</div>`);
    return `<div class="msg-card">${cards.join('')}${shared.more ? `<div class="msg-card-foot">and ${shared.more} more</div>` : ''}</div>`;
  }

  // Photos open by themselves when scrolled into view; WhatsApp keeps files
  // about 30 days, so older ones wait for a click.
  const PHOTO_AUTO_MS = 30 * 24 * 60 * 60 * 1000;
  const photoErrors = new Map(); // message id -> why it didn't open
  const clockTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  function mediaHtml(m) {
    const { kind, caption, filename } = m.media;
    const captionHtml = caption ? `<div class="msg-caption">${escapeHtml(caption)}</div>` : '';
    if (kind === 'audio') {
      return `<div class="msg-card msg-voice" data-voice="${m.id}">
        <button type="button" class="msg-round-btn" data-open-media="${m.id}" aria-label="Play voice message">${icon('play')}${icon('pause')}</button>
        <input type="range" min="0" max="1000" value="0" disabled aria-label="Position in voice message">
        <span class="msg-voice-time">${icon('mic')}</span></div>`;
    }
    if (kind === 'image' || kind === 'sticker') {
      const url = loadedMedia.get(m.id);
      const label = escapeAttr([mediaLabel(m), caption].filter(Boolean).join(': '));
      if (url) return `<button type="button" class="msg-photo${kind === 'sticker' ? ' is-sticker' : ''}" data-open-media="${m.id}" aria-label="Open ${label}"><img src="${url}" alt=""></button>${captionHtml}`;
      const auto = m.direction === 'in' && !photoErrors.has(m.id) && Date.now() - new Date(m.sent_at) < PHOTO_AUTO_MS;
      return `<button type="button" class="msg-photo is-empty${kind === 'sticker' ? ' is-sticker' : ''}" data-open-media="${m.id}"${auto ? ' data-auto-photo' : ''} aria-label="View ${label}">
        ${icon('image')}<span>${escapeHtml(photoErrors.get(m.id) || (auto ? 'Loading photo' : 'View photo'))}</span></button>${captionHtml}`;
    }
    if (kind === 'video') {
      return `<button type="button" class="msg-photo is-video" data-open-media="${m.id}" aria-label="Play video${caption ? `: ${escapeAttr(caption)}` : ''}"><span class="msg-round-btn">${icon('play')}</span><span>Video</span></button>${captionHtml}`;
    }
    const ext = (/\.([a-z0-9]{1,4})$/i.exec(filename || '') || [])[1];
    return `<button type="button" class="msg-card msg-file" data-open-media="${m.id}" aria-label="Download ${escapeAttr(mediaLabel(m))}">
      <span class="msg-file-type${/^pdf$/i.test(ext) ? ' is-pdf' : ''}">${ext ? escapeHtml(ext.toUpperCase()) : icon('file')}</span>
      <span class="msg-card-text"><strong>${escapeHtml(mediaLabel(m))}</strong><span>Tap to download</span></span>${icon('download')}</button>${captionHtml}`;
  }

  const fetchMessageFile = async (chatId, id) => URL.createObjectURL(await authFetch(`/api/chats/${chatId}/messages/${id}/media`, { asBlob: true, timeoutMs: 120_000 }));

  // Loads a file for the open chat once; null when the chat changed meanwhile.
  const filesLoading = new Map(); // message id -> promise, so a redraw or a click never fetches twice
  async function loadMessageFile(id) {
    if (loadedMedia.has(id)) return loadedMedia.get(id);
    if (!filesLoading.has(id)) {
      filesLoading.set(id, fetchMessageFile(state.activeChatId, id).finally(() => filesLoading.delete(id)));
    }
    const url = await filesLoading.get(id);
    if (!(state.activeChatMessages || []).some((m) => m.id === id)) {
      URL.revokeObjectURL(url);
      return null;
    }
    loadedMedia.set(id, url);
    return url;
  }

  // Two at a time, so a chat full of photos doesn't flood WhatsApp or the server.
  const photoQueue = [];
  let photosLoading = 0;
  function loadNextPhotos() {
    while (photosLoading < 2 && photoQueue.length) {
      const id = photoQueue.shift();
      photosLoading += 1;
      const chatId = state.activeChatId;
      loadMessageFile(id)
        .catch((err) => { if (state.activeChatId === chatId) photoErrors.set(id, err.status === 410 ? 'No longer on WhatsApp' : 'Could not load. Tap to try again'); })
        .finally(() => { photosLoading -= 1; redrawMessage(id); loadNextPhotos(); });
    }
  }
  const photoObserver = new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      photoObserver.unobserve(target);
      const id = target.dataset.openMedia;
      if (!loadedMedia.has(id) && !photoQueue.includes(id)) photoQueue.push(id);
    }
    loadNextPhotos();
  }, { root: document.getElementById('chat-messages-container'), rootMargin: '200px' });

  // Swaps one message's file in place, so the rest of the chat doesn't redraw.
  function redrawMessage(id) {
    const m = (state.activeChatMessages || []).find((x) => x.id === id);
    const old = document.querySelector(`#chat-messages-container [data-open-media="${CSS.escape(id)}"]`);
    if (!m?.media || !old) return;
    old.parentElement.innerHTML = mediaHtml({ ...m });
    refreshIcons();
  }

  // One player outside the message list, so a new message arriving (which
  // redraws the list) never stops a voice note.
  const voice = { id: null, audio: new Audio() };
  function drawVoice() {
    document.querySelectorAll('#chat-messages-container [data-voice]').forEach((el) => {
      if (el.dataset.voice !== voice.id) {
        el.classList.remove('is-playing');
        return;
      }
      const { currentTime, duration, paused } = voice.audio;
      const range = el.querySelector('input');
      el.classList.toggle('is-playing', !paused);
      el.querySelector('button').setAttribute('aria-label', paused ? 'Play voice message' : 'Pause voice message');
      range.disabled = !Number.isFinite(duration);
      range.value = range.disabled ? 0 : Math.round((currentTime / duration) * 1000);
      range.setAttribute('aria-valuetext', clockTime(currentTime));
      el.querySelector('.msg-voice-time').textContent = clockTime(paused && !currentTime && !range.disabled ? duration : currentTime);
    });
  }
  ['play', 'pause', 'timeupdate', 'loadedmetadata', 'ended'].forEach((ev) => voice.audio.addEventListener(ev, drawVoice));
  function stopVoice() {
    voice.audio.pause();
    voice.audio.removeAttribute('src');
    voice.id = null;
  }

  function showMediaViewer(m, url) {
    const dialog = document.getElementById('media-viewer');
    const isVideo = m.media.kind === 'video';
    document.getElementById('media-viewer-body').innerHTML = isVideo
      ? `<video controls autoplay src="${url}" aria-label="Video from the customer"></video>`
      : `<img src="${url}" alt="${escapeAttr(m.media.caption || `${mediaLabel(m)} from the customer`)}">`;
    document.getElementById('media-viewer-caption').textContent = m.media.caption || mediaLabel(m);
    const save = document.getElementById('media-viewer-save');
    save.href = url;
    save.download = m.media.kind;
    dialog.showModal();
  }
  document.getElementById('media-viewer')?.addEventListener('click', (e) => {
    if (e.target.id === 'media-viewer' || e.target.id === 'media-viewer-body' || e.target.closest('[data-close-viewer]')) e.currentTarget.close();
  });
  document.getElementById('media-viewer')?.addEventListener('close', () => { document.getElementById('media-viewer-body').innerHTML = ''; });

  async function openMessageMedia(messageId, btn) {
    const chatId = state.activeChatId;
    const m = (state.activeChatMessages || []).find((x) => x.id === messageId);
    if (!m?.media || btn.getAttribute('aria-busy') === 'true') return;
    const { kind } = m.media;
    if (kind === 'audio' && voice.id === messageId) {
      if (voice.audio.paused) voice.audio.play().catch(reportError); else voice.audio.pause();
      return;
    }
    btn.setAttribute('aria-busy', 'true');
    try {
      if (kind === 'document') {
        // Saved, never opened here: a customer's HTML file must not run in Wasi.
        const a = document.createElement('a');
        a.href = await fetchMessageFile(chatId, messageId);
        a.download = m.media.filename || 'document';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
        return;
      }
      const shown = loadedMedia.has(messageId);
      const url = await loadMessageFile(messageId);
      if (!url || state.activeChatId !== chatId) return;
      if (kind === 'audio') {
        voice.id = messageId;
        voice.audio.src = url;
        await voice.audio.play();
      } else {
        photoErrors.delete(messageId);
        if (!shown && kind !== 'video') redrawMessage(messageId);
        showMediaViewer(m, url);
      }
    } catch (err) {
      if (err.name !== 'AbortError') reportError(err.name === 'NotSupportedError' ? new Error("This browser can't play this voice message. Try Chrome.") : err);
    } finally {
      btn.removeAttribute('aria-busy');
    }
  }

  function renderMessageBubble(m, showMeta) {
    const bodyHtml = isUnsupported(m) ? `<span class="msg-unavailable">${escapeHtml(unsupportedText(m))}</span>`
      : m.media ? mediaHtml(m) : m.shared ? sharedHtml(m.shared) : `<div class="msg-text">${m.body.replace(/</g, '&lt;')}</div>`;
    const isEcho = m.source === 'whatsapp_app';
    const sentViaAppHtml = m.sent_via_app
      ? `<span class="msg-api-label" title="Sent by your own app/integration using a Wasi API key">🔌 via ${escapeHtml(m.sent_via_app)}</span>`
      : '';
    const aiLabelHtml = m.ai_reply_id ? '<span class="msg-ai-label" title="Written and sent by your AI assistant">✨ Assistant</span>' : '';
    const metaHtml = showMeta
      ? `<div class="msg-time">${isEcho ? '<span class="msg-echo-label" title="Sent from the WhatsApp Business app on your phone, not through Wasi">📱 Sent from phone</span>' : sentViaAppHtml + aiLabelHtml}<time class="msg-time-value" datetime="${m.sent_at}">${timeLabel(m.sent_at)}</time>${statusBadge(m)}</div>`
      : `<time class="sr-only" datetime="${m.sent_at}">${fullTimeLabel(m.sent_at)}</time>`;

    // Reply/quote (2026-11-23) - the quoted message is looked up from the
    // already-loaded state.activeChatMessages rather than a server round
    // trip; a target outside the currently-loaded window (e.g. a reply to
    // a much older message than the inbox has fetched) just shows nothing
    // here rather than a broken reference - the real server-side link
    // (messages.reply_to_message_id) is unaffected either way.
    const replyTarget = m.reply_to_message_id
      ? (state.activeChatMessages || []).find((x) => x.id === m.reply_to_message_id)
      : null;
    const quoteHtml = replyTarget
      ? `<div class="msg-quote">${escapeHtml(messageText(replyTarget).slice(0, 120))}</div>`
      : '';

    // Each party has at most one active reaction on a message (Meta's own
    // model - see migration 102's comment), so at most 2 badges ever show:
    // the customer's and the agent's, never stacked beyond that.
    // The emoji only; hovering (or focusing the message) says who reacted.
    const reactionBadges = [
      { who: 'Customer', title: 'The customer reacted', emoji: m.customer_reaction_emoji },
      { who: 'You', title: 'Your business reacted', emoji: m.agent_reaction_emoji },
    ].filter((r) => r.emoji);
    const reactionHtml = reactionBadges.length
      ? `<div class="msg-reactions">${reactionBadges.map((r) => `<span class="msg-reaction-badge" role="img" aria-label="${r.title}: ${escapeAttr(r.emoji)}"><span class="msg-reaction-who">${r.who}</span> ${escapeHtml(r.emoji)}</span>`).join('')}</div>`
      : '';

    // Hover-reveal action icons, matching WhatsApp's own convention - react
    // opens the quick-reaction bar inline, reply sets the composer's
    // reply-to state. Both are no-ops (hidden via CSS) on a message with
    // no meta_message_id yet (still 'pending', nothing on Meta to target).
    const actionsHtml = m.meta_message_id
      ? `<div class="msg-actions">
          <button type="button" class="msg-action-btn" data-react-message="${m.id}" title="React" aria-label="React to this message"><i data-lucide="smile-plus" class="icon-14"></i></button>
          <button type="button" class="msg-action-btn" data-reply-message="${m.id}" title="Reply" aria-label="Reply to this message"><i data-lucide="reply" class="icon-14"></i></button>
        </div>`
      : '';

    return `
      <div class="msg-bubble ${m.direction === 'in' ? 'msg-in' : 'msg-out'}${isEcho ? ' msg-echo' : ''}${!isUnsupported(m) && (m.media || m.shared) ? ' msg-rich' : ''}" data-message-id="${m.id}" data-full-time="${escapeAttr(fullTimeLabel(m.sent_at))}" tabindex="0">
        ${actionsHtml}
        ${quoteHtml}
        <div>${bodyHtml}</div>
        ${metaHtml}
        ${reactionHtml}
      </div>`;
  }

  const MESSAGE_GROUP_WINDOW_MS = 5 * 60 * 1000;

  // Interleaves date separators, the unread divider (if any), and grouped
  // message clusters into one flat list of render items. A date separator
  // or the unread divider always breaks a group - WhatsApp never shows a
  // continuous group spanning either.
  function buildMessageRenderItems(messages, dividerMessageId) {
    const items = [];
    let currentGroup = null;
    let lastDateKey = null;

    messages.forEach((m) => {
      const sentDate = new Date(m.sent_at);
      const dateKey = `${sentDate.getFullYear()}-${sentDate.getMonth()}-${sentDate.getDate()}`;

      if (dateKey !== lastDateKey) {
        items.push({ type: 'date', iso: m.sent_at });
        lastDateKey = dateKey;
        currentGroup = null;
      }
      if (dividerMessageId && m.id === dividerMessageId) {
        items.push({ type: 'divider' });
        currentGroup = null;
      }
      // A voice call (whatsapp-calling.md) sits between message groups.
      if (m.kind === 'call') {
        items.push({ type: 'call', call: m.call });
        currentGroup = null;
        return;
      }

      const prevInGroup = currentGroup && currentGroup.messages[currentGroup.messages.length - 1];
      const canContinue = currentGroup
        && currentGroup.direction === m.direction
        && (sentDate.getTime() - new Date(prevInGroup.sent_at).getTime()) <= MESSAGE_GROUP_WINDOW_MS;

      if (canContinue) {
        currentGroup.messages.push(m);
      } else {
        currentGroup = { type: 'group', direction: m.direction, messages: [m] };
        items.push(currentGroup);
      }
    });

    return items;
  }

  function renderMessageRenderItem(item) {
    if (item.type === 'date') {
      return `<div class="chat-date-separator"><span>${escapeHtml(dateLabel(item.iso))}</span></div>`;
    }
    if (item.type === 'divider') {
      return `<div class="chat-unread-divider"><span>Unread messages</span></div>`;
    }
    if (item.type === 'call') return renderCallEvent(item.call);
    const bubbles = item.messages.map((m, i) => renderMessageBubble(m, i === item.messages.length - 1)).join('');
    return `<div class="msg-group msg-group-${item.direction === 'in' ? 'in' : 'out'}">${bubbles}</div>`;
  }

  // unreadCount is chats.unread_count as of chat-open time - a GUESS about
  // which currently-loaded message it corresponds to, not authoritative.
  // Any mismatch (more unread than inbound messages we actually have)
  // bails out to "no divider" rather than risk placing it at the wrong
  // message: a missing divider is a minor miss, a wrong one tells someone
  // they've read something they haven't.
  function computeUnreadDividerMessageId(messages, unreadCount) {
    if (!unreadCount || unreadCount <= 0) return null;
    const inboundIndices = [];
    messages.forEach((m, i) => { if (m.direction === 'in') inboundIndices.push(i); });
    if (unreadCount > inboundIndices.length) return null;
    const firstUnreadIndex = inboundIndices[inboundIndices.length - unreadCount];
    return messages[firstUnreadIndex]?.id || null;
  }

  // isInitialOpen distinguishes "just opened this chat" (compute the unread
  // divider fresh, scroll to it or to the bottom) from every other call -
  // a poll tick, a retry, a send - which must never recompute the divider
  // (it stays put for the life of the open chat, per direct instruction)
  // and must never yank the reader's scroll position: it's restored as-is,
  // except when the reader was already at the bottom, where staying
  // pinned to the bottom as new content arrives is the expected behavior,
  // not a yank.
  function renderMessages(messages, { isInitialOpen = false } = {}) {
    const msgContainer = document.getElementById('chat-messages-container');
    if (!msgContainer) return;

    const prevScrollTop = msgContainer.scrollTop;
    const prevScrollHeight = msgContainer.scrollHeight;
    const wasNearBottom = (prevScrollHeight - prevScrollTop - msgContainer.clientHeight) < 80;

    let dividerId;
    if (isInitialOpen) {
      loadedMedia.forEach((url) => URL.revokeObjectURL(url));
      loadedMedia.clear();
      photoErrors.clear();
      photoQueue.length = 0;
      stopVoice();
      dividerId = computeUnreadDividerMessageId(messages, state.activeChatUnreadCountAtOpen);
      state.activeChatUnreadDividerMessageId = dividerId;
    } else {
      const pending = state.activeChatUnreadDividerMessageId;
      dividerId = pending && messages.some(m => m.id === pending) ? pending : null;
    }

    const items = buildMessageRenderItems(withCallEvents(messages), dividerId);
    msgContainer.innerHTML = items.map(renderMessageRenderItem).join('');
    if (msgContainer.querySelector('[data-lucide]')) refreshIcons();
    photoObserver.disconnect();
    msgContainer.querySelectorAll('[data-auto-photo]').forEach((el) => photoObserver.observe(el));
    drawVoice();
    noteCallPermissionReply(messages);

    if (isInitialOpen) {
      const dividerEl = dividerId ? msgContainer.querySelector('.chat-unread-divider') : null;
      if (dividerEl) {
        dividerEl.scrollIntoView({ block: 'center' });
      } else {
        msgContainer.scrollTop = msgContainer.scrollHeight;
      }
    } else if (wasNearBottom) {
      msgContainer.scrollTop = msgContainer.scrollHeight;
    } else {
      msgContainer.scrollTop = Math.min(prevScrollTop, msgContainer.scrollHeight - msgContainer.clientHeight);
    }
  }

  // Delegated once - renderMessages rebuilds the container's innerHTML on
  // every poll tick, so a listener bound to an individual button would be
  // gone by the time the user clicks it.
  document.getElementById('chat-messages-container')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-retry-id]');
    if (btn) {
      if (state.activeChatId) {
        try {
          await authFetch(`/api/chats/${state.activeChatId}/messages/${btn.dataset.retryId}/retry`, { method: 'POST' });
          await refreshActiveChatMessages();
        } catch (err) {
          reportError(err);
        }
      }
      return;
    }

    const mediaBtn = e.target.closest('[data-open-media]');
    if (mediaBtn) {
      openMessageMedia(mediaBtn.dataset.openMedia, mediaBtn);
      return;
    }
    if (e.target.closest('.msg-voice, .msg-place')) return;

    const replyBtn = e.target.closest('[data-reply-message]');
    if (replyBtn) {
      setComposerReplyTarget(replyBtn.dataset.replyMessage);
      return;
    }

    const reactBtn = e.target.closest('[data-react-message]');
    if (reactBtn) {
      openQuickReactionBar(reactBtn.dataset.reactMessage, reactBtn);
      return;
    }

    // Tap-to-reveal (item 3/4): toggles the hover tooltip on a bubble or a
    // status-tick cluster for touch devices, which have no :hover. Ignored
    // when the tap landed on the retry button itself (handled above).
    const tipTrigger = e.target.closest('.msg-bubble, .msg-status-wrap');
    if (tipTrigger) {
      const wasOpen = tipTrigger.classList.contains('tooltip-open');
      document.querySelectorAll('.tooltip-open').forEach(el => el.classList.remove('tooltip-open'));
      if (!wasOpen) tipTrigger.classList.add('tooltip-open');
    }
  });

  document.getElementById('chat-messages-container')?.addEventListener('input', (e) => {
    const id = e.target.closest('[data-voice]')?.dataset.voice;
    if (id && id === voice.id) voice.audio.currentTime = (e.target.value / 1000) * voice.audio.duration;
  });

  // Any "copy this" button: contact cards, the business number.
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-copy-text]');
    if (btn) navigator.clipboard.writeText(btn.dataset.copyText).then(() => showToast('Copied', 'success')).catch(() => showToast('Could not copy'));
  });

  // Closes any tap-opened tooltip when the user taps/clicks elsewhere.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.msg-bubble, .msg-status-wrap')) {
      document.querySelectorAll('.tooltip-open').forEach(el => el.classList.remove('tooltip-open'));
    }
  });

  async function refreshActiveChatMessages(opts) {
    if (!state.activeChatId) return;
    const messages = await authFetch(`/api/chats/${state.activeChatId}/messages`);
    state.activeChatMessages = messages;
    state.lastMessageAt = messages.length ? messages[messages.length - 1].sent_at : null;
    renderMessages(messages, opts);
    renderChatWindowStatus();
  }

  // Mirrors messagingService.js's SESSION_WINDOW_MS / canSendFreeform exactly
  // (24h since the last INBOUND message) - same client-side-mirror reasoning
  // as extractTemplateParams: no server module to require() from a
  // no-build-step page. GET /api/chats/:id/messages returns full history, no
  // limit (chatsRepo.listMessages), so this is safe to compute from
  // state.activeChatMessages rather than needing a dedicated endpoint.
  const SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

  function computeSessionWindow(messages) {
    const inboundTimes = (messages || [])
      .filter(m => m.direction === 'in')
      .map(m => new Date(m.sent_at).getTime());
    if (!inboundTimes.length) return { open: false, lastInboundAt: null, closesAt: null };
    const lastInboundMs = Math.max(...inboundTimes);
    const closesAtMs = lastInboundMs + SESSION_WINDOW_MS;
    return { open: Date.now() < closesAtMs, lastInboundAt: new Date(lastInboundMs).toISOString(), closesAt: new Date(closesAtMs).toISOString() };
  }

  function formatDuration(ms) {
    const totalMinutes = Math.max(0, Math.round(ms / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }

  // Drives both the visible banner and whether plain text is even
  // attemptable - the whole point being asked for here: an agent should
  // never be able to type into a dead composer and think it sent. Nothing
  // previously surfaced this at all (README-level gap, not a bug fix).
  function renderChatWindowStatus() {
    const banner = document.getElementById('chat-window-status');
    if (!banner || !state.activeChatId) return;
    const window_ = computeSessionWindow(state.activeChatMessages);
    state.sessionWindowOpen = window_.open;

    if (window_.open) {
      const remaining = new Date(window_.closesAt).getTime() - Date.now();
      banner.style.display = '';
      banner.classList.add('is-open'); banner.classList.remove('is-closed');
      banner.textContent = `You can reply freely for ${formatDuration(remaining)}. Each new message from the customer gives you 24 hours again.`;
      if (chatMessageInput) { chatMessageInput.disabled = false; chatMessageInput.placeholder = "Type a message or '/' for templates..."; }
      if (sendMsgBtn) sendMsgBtn.disabled = false;
    } else {
      banner.style.display = '';
      banner.classList.add('is-closed'); banner.classList.remove('is-open');
      banner.textContent = window_.lastInboundAt
        ? 'Their last message was over 24 hours ago, so WhatsApp only takes a template from here. Type / to choose one.'
        : 'They have not written to you yet, so WhatsApp only takes a template from here. Type / to choose one.';
      if (chatMessageInput) chatMessageInput.placeholder = "Type '/' to send a template";
      if (sendMsgBtn) sendMsgBtn.disabled = true;
    }
  }

  // First letter of the first two words of a name - used to replace what
  // was a hardcoded "AK" (Alex Kumar's initials) shown for every contact
  // regardless of their actual name.
  function initialsFor(name) {
    const parts = (name || '').replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  async function openActiveChat(chat) {
    state.activeChatId = chat.id;
    state.activeChatCalls = [];
    state.activeChatCallsSig = '';
    sendChatReadReceipt(chat.id);
    // Snapshot the unread count and reset the divider before anything below
    // (including the unread_count=0 PATCH further down) can touch either -
    // this is the one moment the "how many are unread" guess is taken; it's
    // never recomputed for the rest of this chat's open session.
    state.activeChatUnreadCountAtOpen = chat.count || 0;
    state.activeChatUnreadDividerMessageId = null;
    if (chatEmptyPlaceholder) chatEmptyPlaceholder.style.display = 'none';
    if (chatActiveWorkspace) chatActiveWorkspace.style.display = 'flex';
    // Mobile-only (<=640px, index.css): swaps the single visible panel from
    // the chat list to the active conversation. No-op at desktop widths -
    // nothing there reads this class.
    document.getElementById('view-chat')?.classList.add('chat-mobile-conversation-open');
    document.getElementById('view-chat')?.classList.remove('chat-drawer-open');
    syncChatDrawerAria();
    document.querySelectorAll('#inbox-chat-list .chat-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.chatId === chat.id);
    });

    const initials = initialsFor(chat.name);
    document.getElementById('active-chat-avatar').innerText = initials;
    document.getElementById('active-chat-name').innerText = chat.name;
    document.getElementById('drawer-contact-avatar').innerText = initials;
    document.getElementById('drawer-contact-name').innerText = chat.name;
    document.getElementById('drawer-contact-phone').innerText = phoneLabel(chat.phone);

    // chat.tag is already resolved to the contact's real (single) tag name,
    // or the '-' placeholder for untagged (see adaptChat) - a contact has
    // exactly one tag_id, never the two-badge "Lead" + "High Intent" pair
    // this used to hardcode for every contact regardless of reality.
    const headerTag = document.getElementById('active-chat-tag');
    const hasTag = chat.tag && chat.tag !== '-';
    headerTag.style.display = hasTag ? '' : 'none';
    headerTag.innerText = hasTag ? chat.tag : '';
    document.getElementById('drawer-contact-tags').style.display = '';
    document.getElementById('drawer-contact-tags').innerHTML = hasTag
      ? `<span class="tag-badge">${escapeHtml(chat.tag)}</span>`
      : '<span class="contact-drawer-muted">No tag assigned</span>';

    // The primary badge above and the multi-tag chips below read two different
    // tables (contacts.tag_id vs contact_tags), and migration 061 copied every
    // primary tag into contact_tags - so the same tag would show twice. The
    // 'contact-tags-rendered' listener (below renderContactTagsInto) hides the
    // primary badge whenever that tag is already a chip.
    renderContactAttributesInto(document.getElementById('drawer-contact-attributes'), chat.contactId, () => state.activeChatId !== chat.id);
    renderContactTagsInto(document.getElementById('drawer-contact-tags-wrapper'), chat.contactId, () => state.activeChatId !== chat.id);

    try {
      await refreshActiveChatMessages({ isInitialOpen: true });
      loadActiveChatCalls();
      refreshCallPermission(chat.id);
    } catch (err) {
      reportError(err);
    }

    // chats.unread_count only ever increments server-side (an inbound
    // message bumps it - chatsRepo.insertInbound) - nothing previously
    // cleared it back to 0 on view, anywhere in this codebase. Update the
    // local badge immediately (chat.count is a live reference into
    // state.chats, see adaptChat), then persist so it stays cleared across
    // a reload/poll refresh instead of a stale count reappearing.
    if (chat.count) {
      chat.count = 0;
      renderChatList(state.chatTagFilter);
      try {
        await authFetch(`/api/chats/${chat.id}`, { method: 'PATCH', body: JSON.stringify({ unread_count: 0 }) });
      } catch (_err) {
        // Non-fatal - the badge already cleared locally; next poll will
        // just re-show the count if this write didn't stick.
      }
    }

    renderChatActionBar(chat);
    // Notes are lazy-loaded only if the panel is already open (a prior
    // chat's session left it toggled on) - most chat-opens never touch
    // notes, so this avoids a GET /:id/notes round trip on every single
    // chat click.
    document.getElementById('chat-notes-section').style.display = 'none';
    state.activeChatNotes = [];
  }

  /* ---------------------------------------------------------------
     item 2/5.5 - assign/unassign/resolve/reopen action bar
     --------------------------------------------------------------- */
  function renderChatActionBar(chat) {
    const statusBadge = document.getElementById('chat-status-badge');
    const isResolved = chat.status === 'resolved';
    statusBadge.textContent = isResolved ? 'Resolved' : 'Open';
    statusBadge.className = isResolved ? 'badge badge-neutral' : 'badge badge-success';

    const select = document.getElementById('chat-assign-select');
    select.innerHTML = '<option value="">Assign to…</option>' +
      state.teamMembers.map(m => `<option value="${m.id}" ${m.id === chat.assignedTeamMemberId ? 'selected' : ''}>${escapeHtml(m.name)} (${escapeHtml(m.role)})</option>`).join('');

    document.getElementById('chat-unassign-btn').style.display = chat.assignedTeamMemberId ? '' : 'none';
    document.getElementById('chat-needs-bar').hidden = !chat.aiHandoverReason || isResolved;
    document.getElementById('chat-needs-text').textContent = `Needs a person: ${chat.aiHandoverReason || ''}`;
    renderChatAiState(chat);
    document.getElementById('chat-resolve-btn').style.display = isResolved ? 'none' : '';
    document.getElementById('chat-reopen-btn').style.display = isResolved ? '' : 'none';

    // Agent role: per PLAN.md item 2, may only assign a chat to THEMSELVES,
    // never resolve/reopen (Admin/Manager only per requireRole on those
    // routes - matching that server-side gate here so an Agent doesn't see
    // controls that would just 403). The select itself stays usable for an
    // Agent so they can still claim an unassigned chat.
    const isAgent = state.actorRole === 'Agent';
    document.getElementById('chat-resolve-btn').disabled = isAgent;
    document.getElementById('chat-reopen-btn').disabled = isAgent;
    if (isAgent) {
      Array.from(select.options).forEach(opt => {
        if (opt.value && opt.value !== state.actorId) opt.disabled = true;
      });
    }
  }

  // AI assistant state in the chat header (SPEC sections 6, 13, 15). The
  // client's mute is a toggle; the system's cooldown is a read-only note and
  // never shares that toggle. Nothing renders for a client without the agent.
  const AI_SILENT_REASON = {
    human_active: 'a team member was active', outside_schedule: 'inside staff hours', window_closed: 'the 24-hour window had closed',
    cap_reached: 'the monthly limit was reached', rate_limited: 'the per-chat limit was reached', no_api_key: 'no API key is set',
    not_in_pilot: 'this number is not in the pilot', muted: 'it is paused in this chat', cooldown: 'it paused after handing over',
  };
  async function renderChatAiState(chat) {
    const note = document.getElementById('chat-ai-note');
    const muteBtn = document.getElementById('chat-ai-mute-btn');
    const setNote = (text, kind) => {
      note.hidden = !text;
      note.textContent = text || '';
      note.className = `chat-ai-note${kind ? ` is-${kind}` : ''}`;
    };
    setNote('');
    muteBtn.hidden = true;
    let info;
    try {
      info = await authFetch(`/api/ai-agent/chats/${encodeURIComponent(chat.id)}`);
    } catch (_) {
      return; // no access or no agent: show nothing
    }
    if (state.activeChatId !== chat.id) return; // the user moved on
    if (!info.agentEnabled && !chat.aiHandoverReason) return;

    muteBtn.hidden = false;
    document.getElementById('chat-ai-mute-label').textContent = chat.aiMuted ? 'Resume AI in this chat' : 'Pause AI in this chat';
    const cooling = chat.aiCooldownUntil && new Date(chat.aiCooldownUntil) > new Date();
    if (chat.aiHandoverReason) return; // said in the line under the header
    if (chat.aiMuted) return setNote('AI paused in this chat', 'muted');
    if (chat.aiPausedUntilPerson) return setNote('AI paused until your team replies', 'muted');
    if (cooling) return setNote(`AI paused until ${new Date(chat.aiCooldownUntil).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} after handing over`, 'muted');
    const gate = info.lastGate;
    const lastReply = info.lastReply;
    if (gate && (!lastReply || new Date(gate.created_at) > new Date(lastReply.created_at)) && AI_SILENT_REASON[gate.gate]) {
      return setNote(`AI did not reply: ${AI_SILENT_REASON[gate.gate]}`);
    }
    if (lastReply && lastReply.source_titles && lastReply.source_titles.length && lastReply.outcome === 'sent') {
      return setNote(`AI answered from: ${lastReply.source_titles.join(', ')}`);
    }
  }

  document.getElementById('chat-ai-mute-btn')?.addEventListener('click', async () => {
    const chat = state.chats.find((c) => c.id === state.activeChatId);
    if (!chat) return;
    try {
      await authFetch(`/api/chats/${encodeURIComponent(chat.id)}/ai-mute`, { method: 'POST', body: JSON.stringify({ muted: !chat.aiMuted }) });
      showToast(chat.aiMuted ? 'AI resumed in this chat' : 'AI paused in this chat', 'success');
      await refreshActiveChatFromServer();
    } catch (err) {
      reportError(err);
    }
  });

  document.getElementById('chat-needs-done-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const chat = state.chats.find((c) => c.id === state.activeChatId);
    if (!chat) return;
    btn.disabled = true;
    try {
      await authFetch(`/api/chats/${encodeURIComponent(chat.id)}/needs-person-done`, { method: 'POST' });
      chat.aiHandoverReason = null; // also right if another chat was opened meanwhile
      await refreshActiveChatFromServer();
      pollNeedsPerson(); // the count in the menu
      showToast('Marked done', 'success');
    } catch (err) {
      reportError(err);
    } finally { btn.disabled = false; }
  });

  async function refreshActiveChatFromServer() {
    const updated = await authFetch(`/api/chats/${state.activeChatId}`);
    const idx = state.chats.findIndex(c => c.id === updated.id);
    const adapted = adaptChat(updated);
    if (idx >= 0) state.chats[idx] = { ...state.chats[idx], ...adapted };
    renderChatActionBar(adapted);
    renderChatList(state.chatTagFilter);
  }

  document.getElementById('chat-assign-select')?.addEventListener('change', async (e) => {
    const teamMemberId = e.target.value;
    if (!teamMemberId || !state.activeChatId) return;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/assign`, { method: 'POST', body: JSON.stringify({ teamMemberId }) });
      await refreshActiveChatFromServer();
      showToast('Chat assigned.');
    } catch (err) {
      reportError(err);
    }
  });

  document.getElementById('chat-unassign-btn')?.addEventListener('click', async () => {
    if (!state.activeChatId) return;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/unassign`, { method: 'POST' });
      await refreshActiveChatFromServer();
      showToast('Chat unassigned.');
    } catch (err) {
      reportError(err);
    }
  });

  document.getElementById('chat-resolve-btn')?.addEventListener('click', async () => {
    if (!state.activeChatId) return;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/resolve`, { method: 'POST' });
      await refreshActiveChatFromServer();
      showToast('Chat marked resolved.');
    } catch (err) {
      reportError(err);
    }
  });

  document.getElementById('chat-reopen-btn')?.addEventListener('click', async () => {
    if (!state.activeChatId) return;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/reopen`, { method: 'POST' });
      await refreshActiveChatFromServer();
      showToast('Chat reopened.');
    } catch (err) {
      reportError(err);
    }
  });

  /* ---------------------------------------------------------------
     item 3/5.5 - internal notes with @mention
     --------------------------------------------------------------- */
  async function renderChatNotes() {
    const list = document.getElementById('chat-notes-list');
    if (!state.activeChatId) return;
    try {
      state.activeChatNotes = await authFetch(`/api/chats/${state.activeChatId}/notes`);
    } catch (err) {
      reportError(err);
      return;
    }
    if (!state.activeChatNotes.length) {
      list.innerHTML = '<div class="chat-note-empty">No internal notes on this chat yet.</div>';
      return;
    }
    list.innerHTML = state.activeChatNotes.map(n => `
      <div class="chat-note">
        <div class="chat-note-author">${escapeHtml(n.author ? n.author.name : 'You')}</div>
        <div class="chat-note-body">${escapeHtml(n.body)}</div>
        ${n.mentions && n.mentions.length ? `<div class="chat-note-mentions">${n.mentions.map(m => '@' + escapeHtml(m.name)).join(' ')}</div>` : ''}
      </div>
    `).join('');
  }

  document.getElementById('chat-notes-toggle-btn')?.addEventListener('click', async () => {
    const section = document.getElementById('chat-notes-section');
    const nowVisible = section.style.display === 'none';
    section.style.display = nowVisible ? '' : 'none';
    // Below 1280px the drawer is a sheet - reveal it so the notes are seen.
    if (nowVisible) setChatDrawerOpen(true);
    if (nowVisible) await renderChatNotes();
  });

  // @mention autocomplete - same slash-picker mechanism templates already
  // use (see renderSlashPicker below), reused for team members instead of
  // templates since the interaction (type a trigger character, filter a
  // list, click/select to insert) is identical.
  const noteInput = document.getElementById('chat-note-input');
  const mentionPicker = document.getElementById('note-mention-picker');
  let pendingNoteMentions = [];

  function closeMentionPicker() {
    if (mentionPicker) mentionPicker.style.display = 'none';
  }

  function renderMentionPicker(filterText) {
    if (!mentionPicker) return;
    const matches = state.teamMembers.filter(m => m.name.toLowerCase().includes(filterText.toLowerCase()));
    if (!matches.length) { closeMentionPicker(); return; }
    mentionPicker.innerHTML = matches.map(m => `
      <div class="mention-picker-item pick-row-sm" data-member-id="${m.id}" data-member-name="${escapeHtml(m.name)}">${escapeHtml(m.name)} <span class="text-faint">(${escapeHtml(m.role)})</span></div>
    `).join('');
    mentionPicker.style.display = '';
    mentionPicker.querySelectorAll('.mention-picker-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.memberId;
        const name = item.dataset.memberName;
        if (!pendingNoteMentions.includes(id)) pendingNoteMentions.push(id);
        // Replace the trailing "@partial" the user was typing with the full name.
        noteInput.value = noteInput.value.replace(/@[^@]*$/, `@${name} `);
        closeMentionPicker();
        noteInput.focus();
      });
    });
  }

  noteInput?.addEventListener('input', () => {
    const val = noteInput.value;
    const match = val.match(/@([^@\s]*)$/);
    if (match) renderMentionPicker(match[1]);
    else closeMentionPicker();
  });

  document.getElementById('chat-note-submit-btn')?.addEventListener('click', async () => {
    const body = noteInput.value.trim();
    if (!body || !state.activeChatId) return;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ body, mentions: pendingNoteMentions }),
      });
      noteInput.value = '';
      pendingNoteMentions = [];
      closeMentionPicker();
      await renderChatNotes();
    } catch (err) {
      reportError(err);
    }
  });

  // --- Per-contact custom attribute values (item 7) + additive multi-tags
  // (item 8) - generalized (item 8.5) to render into ANY container/wrapper
  // for ANY contactId, not just the Chat drawer. Both the drawer
  // (openActiveChat, above) and the Contacts-view detail panel
  // (openContactDetailPanel, below) call these same two functions; neither
  // has its own copy of the fetch/render/save logic. `isStale()` is a
  // caller-supplied check (run after the async fetch returns) so a late
  // response from an abandoned chat-switch or panel-close never paints
  // into what's now showing something else - each caller knows what
  // "still relevant" means for its own surface (state.activeChatId for the
  // drawer, state.activeContactDetailId for the panel).
  //
  // attr.type picks the input kind (boolean -> select, so a user can't
  // type "yes" and get a 400; date -> a real date picker) - real
  // validation still happens server-side (validateContactAttributeValue),
  // this just steers most users away from a value that would fail it.
  async function renderContactAttributesInto(container, contactId, isStale) {
    if (!container) return;
    container.dataset.contactId = contactId || '';
    if (!contactId) {
      container.innerHTML = '<span class="fs-label text-faint">No linked contact record.</span>';
      return;
    }
    if (!state.contactAttributes.length) {
      container.innerHTML = '<span class="fs-label text-faint">No custom attributes defined yet - add one in Settings &gt; Attributes.</span>';
      return;
    }
    container.innerHTML = '<span class="fs-label text-faint">Loading…</span>';
    let values;
    try {
      values = (await authFetch(`/api/contacts/${contactId}/attributes`)).values;
    } catch (err) {
      container.innerHTML = `<span class="fs-label text-danger">${escapeHtml(err.message)}</span>`;
      return;
    }
    if (isStale()) return;

    const valueByAttrId = Object.fromEntries(values.map(v => [v.attributeId, v.value]));
    container.innerHTML = state.contactAttributes.map(attr => {
      const current = valueByAttrId[attr.id] ?? '';
      const inputHtml = attr.type === 'boolean'
        ? `<select class="form-input contact-attr-input select-compact" data-attribute-id="${attr.id}">
             <option value=""${current === '' ? ' selected' : ''}>-</option>
             <option value="true"${current === 'true' ? ' selected' : ''}>True</option>
             <option value="false"${current === 'false' ? ' selected' : ''}>False</option>
           </select>`
        : `<input type="${attr.type === 'number' ? 'number' : attr.type === 'date' ? 'date' : 'text'}" class="form-input contact-attr-input select-compact" data-attribute-id="${attr.id}" value="${escapeHtml(current)}" />`;
      return `
        <div class="mb-2">
          <div class="fs-caption text-muted mb-px">${escapeHtml(attr.name)}</div>
          ${inputHtml}
          <div class="contact-attr-status fs-caption mt-px" data-attribute-id="${attr.id}"></div>
        </div>
      `;
    }).join('');
  }

  // One delegated listener (not one per surface) - reads the target
  // contactId from the closest ancestor's data-contact-id, set above at
  // render time, so this works for every container that ever calls
  // renderContactAttributesInto, present or future.
  document.addEventListener('change', async (e) => {
    const input = e.target.closest('.contact-attr-input');
    if (!input) return;
    const container = input.closest('[data-contact-id]');
    const contactId = container?.dataset.contactId;
    if (!contactId) return;
    const attributeId = input.dataset.attributeId;
    const status = container.querySelector(`.contact-attr-status[data-attribute-id="${attributeId}"]`);
    const value = input.value;
    if (value === '') { if (status) status.textContent = ''; return; }

    if (status) { status.textContent = 'Saving…'; setTone(status, 'muted'); }
    try {
      await authFetch(`/api/contacts/${contactId}/attributes/${attributeId}`, {
        method: 'PUT', body: JSON.stringify({ value }),
      });
      if (status) {
        setTone(status, 'success');
        status.textContent = 'Saved';
        setTimeout(() => { if (status.textContent === 'Saved') status.textContent = ''; }, 1500);
      }
    } catch (err) {
      if (status) { setTone(status, 'danger'); status.textContent = err.message; }
    }
  });

  // Additive multi-tags - separate from the single primary tag
  // (contacts.tag_id, rendered directly from chat.tag/adaptContact
  // wherever each surface shows it) - this section never touches it.
  // `wrapper` is the .contact-tags-wrapper element containing a
  // .contact-tags-chips container and a .contact-tags-select picker
  // (index.html - both the Chat drawer and the Contacts detail panel use
  // this exact same shape).
  async function renderContactTagsInto(wrapper, contactId, isStale) {
    if (!wrapper) return;
    const chipsContainer = wrapper.querySelector('.contact-tags-chips');
    const select = wrapper.querySelector('.contact-tags-select');
    if (!chipsContainer || !select) return;
    wrapper.dataset.contactId = contactId || '';
    if (!contactId) {
      chipsContainer.innerHTML = '';
      select.style.display = 'none';
      return;
    }
    select.style.display = '';
    let tags;
    try {
      tags = (await authFetch(`/api/contacts/${contactId}/tags`)).tags;
    } catch (err) {
      chipsContainer.innerHTML = `<span class="fs-caption text-danger">${escapeHtml(err.message)}</span>`;
      return;
    }
    if (isStale()) return;

    chipsContainer.innerHTML = tags.map(t => `
      <span class="tag-badge inline-row" data-tag-id="${t.id}">
        ${escapeHtml(t.name)}
        <span class="drawer-remove-extra-tag-btn is-clickable fw-700" data-tag-id="${t.id}" title="Remove tag">&times;</span>
      </span>
    `).join('');

    // Lets a surface that also shows the single primary tag (the Chat drawer)
    // drop its own badge when the same tag is already one of these chips.
    wrapper.dispatchEvent(new CustomEvent('contact-tags-rendered', { detail: { tags } }));

    const attachedIds = new Set(tags.map(t => t.id));
    const available = Object.values(state.tagsById).filter(t => !attachedIds.has(t.id));
    select.innerHTML = '<option value="">+ Add tag…</option>' + available.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  }

  // Chat drawer only: hide the primary-tag badge (or the "No tag assigned"
  // placeholder) when the chips below already cover it - see the note in the
  // chat-open render path. Display-only; neither table is touched.
  document.getElementById('drawer-contact-tags-wrapper')?.addEventListener('contact-tags-rendered', (e) => {
    const chat = (state.chats || []).find(c => c.id === state.activeChatId);
    const primary = document.getElementById('drawer-contact-tags');
    if (!chat || !primary) return;
    const chipIds = new Set(e.detail.tags.map(t => t.id));
    primary.style.display = (chat.tagId ? chipIds.has(chat.tagId) : chipIds.size > 0) ? 'none' : '';
  });

  // Two delegated listeners (remove-chip click, add-tag select change),
  // each shared across every .contact-tags-wrapper - re-renders by finding
  // the SAME wrapper's chips/select again via closest(), no per-surface
  // wiring needed.
  document.addEventListener('click', async (e) => {
    const btn = e.target.closest('.drawer-remove-extra-tag-btn');
    if (!btn) return;
    const wrapper = btn.closest('.contact-tags-wrapper');
    const contactId = wrapper?.dataset.contactId;
    if (!contactId) return;
    try {
      await authFetch(`/api/contacts/${contactId}/tags/${btn.dataset.tagId}`, { method: 'DELETE' });
      renderContactTagsInto(wrapper, contactId, () => wrapper.dataset.contactId !== contactId);
    } catch (err) {
      reportError(err);
    }
  });

  document.addEventListener('change', async (e) => {
    const select = e.target.closest('.contact-tags-select');
    if (!select) return;
    const tagId = select.value;
    if (!tagId) return;
    const wrapper = select.closest('.contact-tags-wrapper');
    const contactId = wrapper?.dataset.contactId;
    if (!contactId) { select.value = ''; return; }
    try {
      await authFetch(`/api/contacts/${contactId}/tags`, { method: 'POST', body: JSON.stringify({ tagId }) });
      renderContactTagsInto(wrapper, contactId, () => wrapper.dataset.contactId !== contactId);
    } catch (err) {
      reportError(err);
      select.value = '';
    }
  });

  // --- Contacts-view contact detail panel (item 8.5) ---
  // The second caller of the two generalized functions above - opens on a
  // Contacts-table row click (see the delegated listener on
  // #contacts-table-body, wired alongside renderContacts), shows the same
  // tags/attributes sections the Chat drawer already has. No primary-tag
  // (contacts.tag_id) UI here, by explicit decision - this panel only
  // surfaces what items 7/8 already built.
  // PLAN.md item 10 - Contact 360 activity timeline. Read-only; the
  // endpoint already merges all 4 sources server-side (contactTimelineRepo.js),
  // this just labels each event type for display.
  const TIMELINE_EVENT_LABELS = {
    message_in: 'Message received',
    message_out: 'Message sent',
    broadcast_sent: 'Campaign sent',
    flow_entered: 'Entered flow',
    consent_changed: 'Consent changed',
  };
  function timelineEventDetailText(event) {
    const d = event.detail || {};
    switch (event.type) {
      case 'message_in':
      case 'message_out':
        return d.body || '';
      case 'broadcast_sent':
        return d.title || d.templateName || '';
      case 'flow_entered':
        return d.flowName || '';
      case 'consent_changed':
        return `${d.event || ''}${d.source ? ` via ${d.source}` : ''}`;
      default:
        return '';
    }
  }
  async function renderContactTimeline(container, contactId, isStale) {
    if (!container) return;
    if (!contactId) { container.innerHTML = ''; return; }
    container.innerHTML = '<span>Loading…</span>';
    let events;
    try {
      events = (await authFetch(`/api/contacts/${contactId}/timeline`)).events;
    } catch (err) {
      container.innerHTML = `<span class="text-danger">${escapeHtml(err.message)}</span>`;
      return;
    }
    if (isStale()) return;
    container.innerHTML = events.length
      ? events.map(e => `
        <div class="timeline-item">
          <div class="fs-caption fw-600 text-body">${escapeHtml(TIMELINE_EVENT_LABELS[e.type] || e.type)}</div>
          <div class="fs-caption text-muted">${escapeHtml(timelineEventDetailText(e))}</div>
          <div class="fs-caption text-faint mt-px">${escapeHtml(new Date(e.at).toLocaleString())}</div>
        </div>
      `).join('')
      : '<span>No activity yet.</span>';
  }

  // Stage 5 - key/value summary at the top of the contact drawer; only
  // fields the contacts API already returns (no invented data).
  function renderContactSummary(contact) {
    const el = document.getElementById('contact-detail-summary');
    if (!el) return;
    const badge = OPT_IN_BADGE[contact.optInStatus] || OPT_IN_BADGE.unknown;
    const statusCls = String(contact.status || '').toLowerCase() === 'active' ? 'badge-success' : 'badge-neutral';
    el.innerHTML = `
      <dt>Status</dt><dd><span class="badge ${statusCls}">${esc(contact.status || '-')}</span></dd>
      <dt>Consent</dt><dd><span class="badge ${badge.cls}">${esc(badge.label)}</span></dd>
      <dt>Tag</dt><dd>${contact.tag && contact.tag !== '-' ? `<span class="tag-badge">${esc(contact.tag)}</span>` : '<span class="contacts-muted">-</span>'}</dd>
      <dt>Added</dt><dd>${esc(contact.created || '-')}</dd>`;
  }

  function openContactDetailPanel(contactId) {
    const contact = state.contacts.find(c => c.id === contactId);
    if (!contact) return;
    state.activeContactDetailId = contactId;
    document.getElementById('contact-detail-name').textContent = contact.name;
    document.getElementById('contact-detail-phone').textContent = phoneLabel(contact.phone);
    const avatarEl = document.getElementById('contact-detail-avatar');
    if (avatarEl) avatarEl.textContent = contactInitials(contact.name);
    renderContactSummary(contact);
    const danger = document.getElementById('contact-detail-danger');
    if (danger) danger.hidden = state.actorRole === 'Agent';
    document.getElementById('modal-contact-detail')?.classList.add('open');
    renderContactOptInInto(document.getElementById('contact-detail-optin'), contact);
    renderContactAttributesInto(document.getElementById('contact-detail-attributes'), contactId, () => state.activeContactDetailId !== contactId);
    renderContactTagsInto(document.getElementById('contact-detail-tags-wrapper'), contactId, () => state.activeContactDetailId !== contactId);
    renderContactTimeline(document.getElementById('contact-detail-timeline'), contactId, () => state.activeContactDetailId !== contactId);
  }

  // Consent hardening Phase 2 - the detail panel's per-contact opt-in
  // control. "Mark opted in" opens the same confirmation modal bulk opt-in
  // uses (single id); "Mark opted out" is a plain yes/no confirm - opting
  // OUT doesn't need evidence of permission, it's the opposite action, so
  // the heavier statement-confirmation flow doesn't apply. An opted_out
  // contact shows neither button as clickable - sticky opt-out
  // (consentRepo.recordEvent, Phase 1) would refuse the request anyway;
  // this just doesn't let the user reach a doomed request in the first
  // place, with an explanation of why. Any role that can open this panel
  // may mark opted_out (matches routes/contacts.js's own requireRole list);
  // "Mark opted in" is hidden for an Agent, matching that same route's
  // in-handler Agent-can't-opt-in check.
  function renderContactOptInInto(container, contact) {
    if (!container) return;
    const badge = OPT_IN_BADGE[contact.optInStatus] || OPT_IN_BADGE.unknown;
    const detail = contact.optInSource
      ? `${contact.optInSource}${contact.optInAt ? ' · ' + contact.optInAt.slice(0, 10) : ''}`
      : 'No consent event recorded yet.';

    const canOptIn = state.actorRole !== 'Agent';
    let actionsHtml = '';
    if (contact.optInStatus === 'opted_out') {
      actionsHtml = `<div class="fs-caption text-muted mt-2">Opted-out contacts can only opt back in themselves (e.g. replying START) - this can't be overridden here.</div>`;
    } else {
      if (contact.optInStatus !== 'opted_in' && canOptIn) {
        actionsHtml += `<button type="button" class="btn-secondary btn-auto btn-xs mt-2 mr-2" id="contact-detail-mark-opted-in-btn">Mark opted in</button>`;
      }
      actionsHtml += `<button type="button" class="btn-secondary btn-auto btn-xs mt-2" id="contact-detail-mark-opted-out-btn">Mark opted out</button>`;
    }

    container.innerHTML = `
      <span class="badge ${badge.cls}">${esc(badge.label)}</span>
      <div class="fs-caption text-muted mt-1">${esc(detail)}</div>
      ${actionsHtml}
    `;
    refreshIcons();

    document.getElementById('contact-detail-mark-opted-in-btn')?.addEventListener('click', () => {
      openOptInConfirmModal([contact.id], { contactName: contact.name });
    });
    document.getElementById('contact-detail-mark-opted-out-btn')?.addEventListener('click', () => {
      showConfirm({
        title: 'Mark opted out?',
        body: `${escapeHtml(contact.name)} will no longer receive Marketing-category messages from this account.`,
        confirmLabel: 'Mark opted out',
        danger: true,
        onConfirm: async () => {
          try {
            await authFetch(`/api/contacts/${contact.id}/consent`, {
              method: 'POST',
              body: JSON.stringify({ event: 'opted_out', source: 'client_marked' }),
            });
            await refreshContacts();
            renderContacts();
            const refreshedContact = state.contacts.find((c) => c.id === contact.id);
            if (refreshedContact) renderContactOptInInto(document.getElementById('contact-detail-optin'), refreshedContact);
            showToast('Marked opted out.');
          } catch (err) {
            reportError(err);
          }
        },
      });
    });
  }

  document.getElementById('contacts-table-body')?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'TR') return;
    const row = e.target.closest('tr[data-contact-id]');
    if (row) openContactDetailPanel(row.dataset.contactId);
  });

  document.getElementById('contacts-table-body')?.addEventListener('click', (e) => {
    // Consent hardening Phase 2 - checking a row's own selection checkbox
    // must not also open the detail panel underneath it.
    if (e.target.closest('.contacts-row-checkbox')) return;
    const row = e.target.closest('tr[data-contact-id]');
    if (!row) return;
    openContactDetailPanel(row.dataset.contactId);
  });

  // The shared [data-close-modal] handler (below, in --- Modals ---) only
  // ever removes the 'open' class - it doesn't know about this panel's own
  // staleness-guard state, so clearing activeContactDetailId needs its own
  // listener: without it, a fetch still in flight when the panel is closed
  // would find isStale() still false and paint into a hidden modal.
  document.querySelector('#modal-contact-detail [data-close-modal]')?.addEventListener('click', () => {
    state.activeContactDetailId = null;
  });

  /* ---------------------------------------------------------------
     New Conversation - the only way to originate a chat with a contact
     who's never messaged in. Two steps: pick a contact (or enter a new
     number), then - only if the 24h session window isn't already open -
     an approved template, handed off to the existing Send Chat Template
     modal for the actual params/preview/send. WhatsApp's Cloud API can't
     originate or re-open a conversation with free text, so the template
     step isn't optional whenever the window is closed, whether this is a
     brand-new chat (never opened) or an existing one that's gone quiet.
     --------------------------------------------------------------- */
  function openNewConversationModal() {
    document.getElementById('new-conversation-contact-search').value = '';
    document.getElementById('new-conversation-contact-results').innerHTML = '';
    document.getElementById('new-conversation-contact-results').style.display = 'none';
    document.getElementById('new-conversation-new-number-fields').style.display = 'none';
    document.getElementById('new-conversation-new-name').value = '';
    document.getElementById('new-conversation-new-phone').value = '';
    document.getElementById('new-conversation-step-who').style.display = '';
    document.getElementById('new-conversation-step-template').style.display = 'none';
    document.getElementById('modal-new-conversation')?.classList.add('open');
  }
  function closeNewConversationModal() {
    document.getElementById('modal-new-conversation')?.classList.remove('open');
  }
  document.getElementById('new-conversation-trigger')?.addEventListener('click', openNewConversationModal);
  document.getElementById('start-new-chat-btn')?.addEventListener('click', openNewConversationModal);

  document.getElementById('new-conversation-contact-search')?.addEventListener('input', (e) => {
    const q = e.target.value.trim().toLowerCase();
    const resultsEl = document.getElementById('new-conversation-contact-results');
    if (!q) { resultsEl.innerHTML = ''; resultsEl.style.display = 'none'; return; }

    const matches = state.contacts.filter(c =>
      c.name.toLowerCase().includes(q) || (c.phone || '').toLowerCase().includes(q)
    ).slice(0, 20);
    resultsEl.style.display = '';
    resultsEl.innerHTML = matches.length
      ? matches.map(c => `
          <div class="new-conversation-contact-item pick-row pick-row-split" data-contact-id="${c.id}">
            <span class="fs-label fw-600">${escapeHtml(c.name)}</span>
            <span class="fs-label text-muted">${escapeHtml(phoneLabel(c.phone))}</span>
          </div>
        `).join('')
      : '<div class="pick-empty">No contacts match.</div>';
    resultsEl.querySelectorAll('.new-conversation-contact-item').forEach(item => {
      item.addEventListener('click', () => {
        const contact = state.contacts.find(c => c.id === item.dataset.contactId);
        if (contact) proceedWithContact(contact);
      });
    });
  });

  document.getElementById('new-conversation-toggle-new-number')?.addEventListener('click', () => {
    document.getElementById('new-conversation-new-number-fields').style.display = '';
  });

  document.getElementById('new-conversation-new-number-continue')?.addEventListener('click', async () => {
    const name = document.getElementById('new-conversation-new-name').value.trim();
    const phone = document.getElementById('new-conversation-new-phone').value.trim();
    if (!name || !phone) { showToast('Enter a name and phone number.'); return; }

    const btn = document.getElementById('new-conversation-new-number-continue');
    btn.disabled = true;
    try {
      // opt_in_status is never set here - it defaults to 'unknown' at the
      // DB level (contacts table, migration 012_consent_tracking.js), the
      // same as every contact added via the Contacts view's Add Contact
      // form. That's what makes assertConsentForTemplate correctly refuse
      // a Marketing-category template to a number nobody has actually
      // opted in yet, even though this flow makes it easy to reach one.
      const contact = await authFetch('/api/contacts', {
        method: 'POST',
        body: JSON.stringify({ name, phone }),
      });
      const adapted = adaptContact(contact);
      state.contacts.unshift(adapted);
      await proceedWithContact(adapted);
    } catch (err) {
      reportError(err);
    } finally {
      btn.disabled = false;
    }
  });

  // Always goes through POST /api/chats with contact_id set - the backend
  // dedupes via findOrCreateByContact (server/src/routes/chats.js), so this
  // is safe to call for a contact who already has a chat: it returns that
  // same chat rather than creating a duplicate. Real message history is
  // then fetched to compute the actual session-window state - never
  // inferred from "is this chat new or old", since an existing chat can be
  // just as cold as a brand-new one.
  async function proceedWithContact(contact) {
    try {
      const chatRaw = await authFetch('/api/chats', {
        method: 'POST',
        body: JSON.stringify({ name: contact.name, phone: contact.phone, contact_id: contact.id }),
      });
      const messages = await authFetch(`/api/chats/${chatRaw.id}/messages`);
      const windowOpen = computeSessionWindow(messages).open;

      let chat = state.chats.find(c => c.id === chatRaw.id);
      if (!chat) {
        chat = adaptChat(chatRaw);
        state.chats.unshift(chat);
      }

      if (state.currentView !== 'chat') switchView('chat');
      await openActiveChat(chat);
      renderChatList(state.chatTagFilter);

      if (windowOpen) {
        closeNewConversationModal();
        return;
      }

      // Window closed (or never opened) - a template is required. The chat
      // is already open underneath (state.activeChatId is set), so once a
      // template is picked, the existing Send Chat Template modal sends
      // straight into it and refreshes this same view.
      document.getElementById('new-conversation-step-who').style.display = 'none';
      document.getElementById('new-conversation-step-template').style.display = '';
      renderNewConversationTemplateList();
    } catch (err) {
      reportError(err);
    }
  }

  function renderNewConversationTemplateList() {
    const listEl = document.getElementById('new-conversation-template-list');
    const introEl = document.getElementById('new-conversation-template-intro');
    introEl.textContent = "This contact hasn't messaged in the last 24 hours, so the conversation has to start with an approved template.";

    const approved = (state.templates || []).filter(t => t.status === 'approved');
    if (!approved.length) {
      listEl.innerHTML = '<div class="pick-empty">No approved templates on this account yet.</div>';
      return;
    }
    listEl.innerHTML = approved.map(t => `
      <div class="new-conversation-template-item pick-row" data-template-name="${escapeHtml(t.name)}">
        <div class="fs-label fw-600">${escapeHtml(t.name)}</div>
        <div class="fs-caption text-muted">${escapeHtml(t.category)} &middot; ${escapeHtml((t.body || '').slice(0, 60))}</div>
      </div>
    `).join('');
    listEl.querySelectorAll('.new-conversation-template-item').forEach(item => {
      item.addEventListener('click', () => {
        const template = approved.find(t => t.name === item.dataset.templateName);
        closeNewConversationModal();
        if (template) openSendTemplateModal(template);
      });
    });
  }

  document.getElementById('new-conversation-back-btn')?.addEventListener('click', () => {
    document.getElementById('new-conversation-step-template').style.display = 'none';
    document.getElementById('new-conversation-step-who').style.display = '';
  });

  const chatMessageInput = document.getElementById('chat-message-input');
  const sendMsgBtn = document.getElementById('send-msg-btn');

  async function sendCurrentMessage() {
    const text = chatMessageInput?.value.trim();
    if (!text || !state.activeChatId) return;
    // Proactive, not just reactive - sendMsgBtn is already disabled when the
    // window is closed (renderChatWindowStatus), but Enter-to-send bypasses
    // a disabled button, and this is exactly the failure mode reported live:
    // a message that looked sent (input cleared optimistically below) but
    // never left, with only a toast that's easy to miss as the only sign.
    if (state.sessionWindowOpen === false) {
      showToast('WhatsApp only takes a template here now. Type / to choose one.');
      return;
    }
    chatMessageInput.value = '';
    const replyToMessageId = state.composerReplyToMessageId || undefined;
    clearComposerReplyTarget();

    try {
      await authFetch(`/api/chats/${state.activeChatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ type: 'text', body: text, replyToMessageId })
      });
      await refreshActiveChatMessages();
    } catch (err) {
      // session_window_closed / waba_not_connected are real, explainable
      // states (see server/src/services/messagingService.js) - surface the
      // server's message as-is rather than a generic "request failed".
      reportError(err);
      chatMessageInput.value = text; // give the draft back so it isn't lost
      if (replyToMessageId) setComposerReplyTarget(replyToMessageId); // give the reply target back too
    }
  }

  // Reply/quote (2026-11-23) - the composer's "replying to X" banner.
  // state.composerReplyToMessageId is read by sendCurrentMessage above and
  // cleared on every send attempt (success or failure re-sets it from the
  // caught error path, so a failed send doesn't silently drop the reply
  // target along with the draft text).
  function setComposerReplyTarget(messageId) {
    const target = (state.activeChatMessages || []).find((m) => m.id === messageId);
    if (!target) return;
    state.composerReplyToMessageId = messageId;
    const banner = document.getElementById('chat-reply-banner');
    if (!banner) return;
    document.getElementById('chat-reply-banner-text').textContent = messageText(target).slice(0, 160);
    banner.style.display = 'flex';
    chatMessageInput?.focus();
  }

  function clearComposerReplyTarget() {
    state.composerReplyToMessageId = null;
    const banner = document.getElementById('chat-reply-banner');
    if (banner) banner.style.display = 'none';
  }

  document.getElementById('chat-reply-banner-close-btn')?.addEventListener('click', clearComposerReplyTarget);

  // Emoji reactions (2026-11-23) - a small fixed popover anchored to the
  // message bubble that triggered it, closed on an outside click/Escape or
  // after a pick (handled by the delegated click listener above, which
  // reads data-reaction-bar-for off this same element).
  function closeQuickReactionBar() {
    document.getElementById('msg-quick-reaction-bar')?.remove();
  }

  function openQuickReactionBar(messageId, anchorEl) {
    closeQuickReactionBar();
    const bar = document.createElement('div');
    bar.id = 'msg-quick-reaction-bar';
    bar.className = 'msg-quick-reaction-bar';
    bar.innerHTML = QUICK_REACTIONS.map((e) => `<button type="button" class="msg-quick-reaction-btn" data-pick-reaction="${e}">${e}</button>`).join('');
    // Appended to <body>, not #chat-messages-container, so it can float
    // above the message list and never gets clipped by its scroll area -
    // its own click listener is attached directly here rather than relying
    // on that container's delegated listener, which this element sits
    // outside of entirely.
    bar.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-pick-reaction]');
      if (!btn) return;
      const emoji = btn.dataset.pickReaction;
      closeQuickReactionBar();
      if (state.activeChatId) {
        try {
          await authFetch(`/api/chats/${state.activeChatId}/messages/${messageId}/react`, {
            method: 'POST',
            body: JSON.stringify({ emoji }),
          });
          await refreshActiveChatMessages();
        } catch (err) {
          reportError(err);
        }
      }
    });
    document.body.appendChild(bar);
    const rect = anchorEl.getBoundingClientRect();
    bar.style.position = 'fixed';
    bar.style.top = `${Math.max(8, rect.top - 44)}px`;
    bar.style.left = `${Math.max(8, rect.left - 60)}px`;
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#msg-quick-reaction-bar') && !e.target.closest('[data-react-message]')) closeQuickReactionBar();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeQuickReactionBar(); });

  sendMsgBtn?.addEventListener('click', sendCurrentMessage);
  chatMessageInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (isSlashPickerOpen()) { selectHighlightedSlashItem(); return; }
      sendCurrentMessage();
    }
    if (e.key === 'Escape' && isSlashPickerOpen()) closeSlashPicker();
  });

  /* ---------------------------------------------------------------
     Slash-command template picker
     --------------------------------------------------------------- */
  const slashPicker = document.getElementById('template-slash-picker');
  let slashHighlightIndex = 0;

  function isSlashPickerOpen() {
    return slashPicker && slashPicker.style.display !== 'none';
  }

  function closeSlashPicker() {
    if (slashPicker) slashPicker.style.display = 'none';
  }

  // item 4/5.5 - canned responses share this exact picker with templates
  // (same trigger character, same filter-as-you-type interaction), listed
  // first since picking a canned response is a plain text insert (no modal),
  // the faster of the two paths. Matched against shortcut minus its leading
  // '/' (chatMessageInput's value already has that stripped by the caller -
  // see the 'input' listener below), so typing "/ref" matches a "/refund"
  // shortcut the same way "/ship" would match a "shipping_update" template.
  function renderSlashPicker(filterText) {
    if (!slashPicker) return;
    const cannedMatches = (state.cannedResponses || [])
      .filter(c => c.shortcut.replace(/^\//, '').toLowerCase().includes(filterText.toLowerCase()));
    const approved = (state.templates || []).filter(t => t.status === 'approved');
    const templateMatches = approved.filter(t => t.name.toLowerCase().includes(filterText.toLowerCase()));

    if (!cannedMatches.length && !templateMatches.length) {
      slashPicker.innerHTML = approved.length || (state.cannedResponses || []).length
        ? '<div class="pick-empty">No matches.</div>'
        : '<div class="pick-empty">No approved templates or canned responses on this account yet.</div>';
      slashPicker.style.display = '';
      return;
    }

    slashHighlightIndex = 0;
    let index = 0;
    const cannedHTML = cannedMatches.map((c) => {
      const html = `
        <div class="slash-picker-item${index === 0 ? ' is-active' : ''}" data-kind="canned" data-canned-id="${c.id}" data-index="${index}">
          <div class="fs-label fw-600">${escapeHtml(c.shortcut)}</div>
          <div class="fs-caption text-muted">${escapeHtml((c.body || '').slice(0, 60))}</div>
        </div>`;
      index += 1;
      return html;
    }).join('');
    const templateHTML = templateMatches.map((t) => {
      const html = `
        <div class="slash-picker-item${index === 0 ? ' is-active' : ''}" data-kind="template" data-template-name="${escapeHtml(t.name)}" data-index="${index}">
          <div class="fs-label fw-600">${escapeHtml(t.name)}</div>
          <div class="fs-caption text-muted">${escapeHtml(t.category)} &middot; ${escapeHtml((t.body || '').slice(0, 60))}</div>
        </div>`;
      index += 1;
      return html;
    }).join('');
    slashPicker.innerHTML = cannedHTML + templateHTML;
    slashPicker.style.display = '';

    slashPicker.querySelectorAll('.slash-picker-item[data-kind="canned"]').forEach(item => {
      item.addEventListener('click', () => selectSlashCannedResponse(item.dataset.cannedId));
    });
    slashPicker.querySelectorAll('.slash-picker-item[data-kind="template"]').forEach(item => {
      item.addEventListener('click', () => selectSlashTemplate(item.dataset.templateName));
    });
  }

  function selectHighlightedSlashItem() {
    const highlighted = slashPicker?.querySelector(`.slash-picker-item[data-index="${slashHighlightIndex}"]`);
    if (!highlighted) return;
    if (highlighted.dataset.kind === 'canned') selectSlashCannedResponse(highlighted.dataset.cannedId);
    else selectSlashTemplate(highlighted.dataset.templateName);
  }

  function selectSlashTemplate(templateName) {
    const template = (state.templates || []).find(t => t.name === templateName);
    closeSlashPicker();
    chatMessageInput.value = '';
    if (template) openSendTemplateModal(template);
  }

  // Unlike a template (which opens a modal - variables/preview/send are a
  // real multi-step flow), a canned response is a plain body of text with
  // no variables - inserting it directly into the composer, still editable
  // before send, is the whole feature.
  function selectSlashCannedResponse(cannedId) {
    const canned = (state.cannedResponses || []).find(c => c.id === cannedId);
    closeSlashPicker();
    if (canned) chatMessageInput.value = canned.body;
    chatMessageInput.focus();
  }

  chatMessageInput?.addEventListener('input', () => {
    const val = chatMessageInput.value;
    if (val.startsWith('/')) {
      renderSlashPicker(val.slice(1));
    } else {
      closeSlashPicker();
    }
  });

  // Outside-click closes the picker without needing a blur-timing race
  // against the item click handlers above.
  document.addEventListener('click', (e) => {
    if (!isSlashPickerOpen()) return;
    if (e.target === chatMessageInput || slashPicker?.contains(e.target)) return;
    closeSlashPicker();
  });

  /* ---------------------------------------------------------------
     Send Template modal - the actual send, reusing the exact backend
     path (POST /api/chats/:id/messages, type: 'template') broadcasts
     and flow send_template nodes already use, so opt-in enforcement
     (assertConsentForTemplate in messagingService.sendChatMessage)
     applies automatically - nothing here bypasses it, it can't be
     bypassed from this layer since the check lives server-side.
     --------------------------------------------------------------- */
  let sendTemplateTarget = null; // the template object while this modal is open
  let sendTemplateHeaderMediaAssetId = null; // set once a new header file has been uploaded for this send

  // Body params + (if TEXT) header params, deduped - mirrors
  // routes/broadcasts.js's requiredParamNames on the server for the same
  // template shape, but this is a one-off ad hoc send with values typed
  // directly, not a contact-field/static mapping like broadcasts use.
  function requiredParamsFor(template) {
    // Authentication templates have no custom body/header for Meta to scan
    // placeholders out of (Meta generates that text itself) - the usual
    // {{name}} extraction below always returns []. Found live 2026-11-04:
    // that left the Send modal showing "This template has no parameters"
    // with no input field at all, while the server (messagingService.js)
    // unconditionally requires a code for this category - a real dead end,
    // not just a cosmetic mismatch. 'code' is a fixed single param, not
    // extracted, since Authentication templates always need exactly one.
    if (template.category === 'Authentication') return ['code'];
    const names = extractTemplateParams(template.body || '');
    if (template.header_type === 'TEXT' && template.header_content) {
      extractTemplateParams(template.header_content).forEach(p => { if (!names.includes(p)) names.push(p); });
    }
    return names;
  }

  function setSendTemplateError(message) {
    const el = document.getElementById('send-chat-template-error');
    if (!el) return;
    el.textContent = message || '';
    el.style.display = message ? '' : 'none';
  }

  function openSendTemplateModal(template) {
    sendTemplateTarget = template;
    sendTemplateHeaderMediaAssetId = null;
    setSendTemplateError(null);
    document.getElementById('send-chat-template-name').textContent = template.name;

    const mediaField = document.getElementById('send-chat-template-media');
    const mediaFileInput = document.getElementById('send-chat-template-media-file');
    const mediaStatus = document.getElementById('send-chat-template-media-status');
    mediaFileInput.value = '';
    mediaStatus.textContent = '';
    mediaField.style.display = MEDIA_HEADER_TYPES.includes(template.header_type) ? '' : 'none';
    document.getElementById('send-chat-template-lto').style.display = template.limited_time_offer?.hasExpiration ? '' : 'none';

    const params = requiredParamsFor(template);
    const paramsContainer = document.getElementById('send-chat-template-params');
    paramsContainer.innerHTML = params.length
      ? params.map(p => `
          <div class="form-group">
            <label class="form-label">${escapeHtml(p)}</label>
            <input type="text" class="form-input send-chat-template-param-input" data-param="${escapeHtml(p)}" />
          </div>
        `).join('')
      : '<div class="note">This template has no parameters.</div>';

    paramsContainer.querySelectorAll('.send-chat-template-param-input').forEach(input => {
      input.addEventListener('input', updateSendTemplatePreview);
    });

    updateSendTemplatePreview();
    document.getElementById('modal-send-chat-template')?.classList.add('open');
  }

  function collectSendTemplateParamValues() {
    const values = {};
    document.querySelectorAll('.send-chat-template-param-input').forEach(input => {
      values[input.dataset.param] = input.value.trim();
    });
    return values;
  }

  // Shared by the send-to-a-contact preview below AND the standalone
  // Templates-view preview (openTemplateChatPreview) AND the Create/Edit
  // Template modal's own live preview (updateTemplatePreview) - one bubble
  // renderer so all three can never drift into showing a template
  // differently from how it actually sends. header/body/footer text runs
  // through substituteTemplateParams so a {{param}} shows its real sample
  // value (or "[param]" if one isn't set yet) instead of the raw
  // placeholder syntax. headerMediaNote is optional context specific to
  // the send flow ("will send with the file you chose above") - omitted
  // entirely for a read-only preview, where there's nothing to choose.
  function renderTemplateBubbleMarkup(t, values, headerMediaNote) {
    // Authentication templates store no body/header of their own (Meta
    // generates that wording) - the generic rendering below would otherwise
    // show a blank bubble. This approximates Meta's real auto-generated
    // text (a verification-code message + an auto-added Copy Code button)
    // so the preview isn't misleadingly empty; it's not Meta's exact
    // wording, which this app never receives or stores.
    if (t.category === 'Authentication') {
      const code = (values && values.code) || '[code]';
      return `<div>Your verification code is ${escapeHtml(code)}. ${t.auth_options?.codeExpirationMinutes ? `This code expires in ${escapeHtml(String(t.auth_options.codeExpirationMinutes))} minutes. ` : ''}${t.auth_options?.addSecurityDisclaimer ? 'Do not share this code with anyone. ' : ''}</div>
        <div class="template-preview-buttons"><div class="template-preview-button">&#128203; Copy code</div></div>`;
    }
    let html = '';
    if (t.header_type === 'TEXT' && t.header_content) {
      html += `<div class="template-preview-header">${escapeHtml(substituteTemplateParams(t.header_content, values))}</div>`;
    } else if (MEDIA_HEADER_TYPES.includes(t.header_type)) {
      const label = `${headerTypeLabel(t.header_type)} header`;
      html += `<div class="template-preview-header">${headerMediaNote ? `${label} - ${headerMediaNote}` : label}</div>`;
    }
    html += `<div>${escapeHtml(substituteTemplateParams(t.body || '', values))}</div>`;
    if (t.footer_text) {
      html += `<div class="template-preview-footer">${escapeHtml(t.footer_text)}</div>`;
    }
    if (Array.isArray(t.buttons) && t.buttons.length > 0) {
      const icon = { URL: '&#128279;', PHONE_NUMBER: '&#128222;', QUICK_REPLY: '&#8617;' };
      html += `<div class="template-preview-buttons">${t.buttons.map(b =>
        `<div class="template-preview-button">${icon[b.type] || ''} ${escapeHtml(b.text || '')}</div>`
      ).join('')}</div>`;
    }
    if (Array.isArray(t.cards) && t.cards.length > 0) {
      html += `<div class="template-preview-carousel">${t.cards.map((card) => `
        <div class="template-preview-card">
          <div class="template-preview-header">${card.headerType.charAt(0)}${card.headerType.slice(1).toLowerCase()} card</div>
          ${card.bodyText ? `<div>${escapeHtml(card.bodyText)}</div>` : ''}
          ${card.buttons?.length ? `<div class="template-preview-buttons"><div class="template-preview-button">&#128279; ${escapeHtml(card.buttons[0].text || '')}</div></div>` : ''}
        </div>
      `).join('')}</div>`;
    }
    return html;
  }

  function updateSendTemplatePreview() {
    const bubble = document.getElementById('send-chat-template-preview');
    if (!bubble || !sendTemplateTarget) return;
    const values = collectSendTemplateParamValues();
    const headerMediaNote = sendTemplateHeaderMediaAssetId
      ? 'will send with the file you chose above'
      : 'will send with the approval sample - choose a file above to send something else';
    bubble.innerHTML = renderTemplateBubbleMarkup(sendTemplateTarget, values, headerMediaNote);
  }

  // Read-only preview of an EXISTING template (Templates view's per-card
  // preview button) - no params to fill in, just the template's own saved
  // body_param_examples standing in for what a real send would fill.
  function openTemplateChatPreview(template) {
    document.getElementById('template-chat-preview-name').textContent = template.name;
    const bubble = document.getElementById('template-chat-preview-bubble');
    if (bubble) bubble.innerHTML = renderTemplateBubbleMarkup(template, template.body_param_examples || {});
    document.getElementById('modal-template-chat-preview')?.classList.add('open');
  }

  // Swap a carousel card's image/video without re-approval
  // (build-docs/features/carousel-templates.md) - a carousel can't be
  // edited otherwise at all, so this is the one post-approval change
  // Meta actually allows: the card's media is a send-time reference, not
  // baked into the approved template.
  async function openCarouselMediaModal(template) {
    document.getElementById('carousel-media-template-name').textContent = template.name;
    const container = document.getElementById('carousel-media-cards-list');
    container.innerHTML = '<div class="form-hint">Loading…</div>';
    document.getElementById('modal-carousel-media')?.classList.add('open');

    let assets = [];
    try {
      assets = await authFetch(`/api/templates/${template.id}/header-media`);
    } catch (err) {
      container.innerHTML = `<div class="form-hint text-danger">Could not load current images: ${escapeHtml(err.message)}</div>`;
      return;
    }

    function renderRows() {
      container.innerHTML = template.cards.map((card, i) => {
        const cardAssets = assets.filter((a) => a.cardIndex === i);
        const current = cardAssets.find((a) => a.isDefault);
        return `
          <div class="template-button-row stacked-row">
            <strong>Card ${i + 1}</strong>
            <div class="form-hint">Current: ${current ? escapeHtml(current.filename || 'uploaded ' + card.headerType.toLowerCase()) : 'approval-time sample (never replaced)'}</div>
            <input type="file" class="form-input" data-replace-card="${i}" accept="${card.headerType === 'VIDEO' ? '.mp4' : '.jpg,.jpeg,.png'}" />
            <span class="form-hint-inline" data-replace-card-status="${i}"></span>
          </div>
        `;
      }).join('');

      container.querySelectorAll('[data-replace-card]').forEach((input) => {
        input.addEventListener('change', async (e) => {
          const i = Number(e.target.dataset.replaceCard);
          const file = e.target.files[0];
          const statusEl = container.querySelector(`[data-replace-card-status="${i}"]`);
          if (!file) return;
          statusEl.textContent = 'Uploading…';
          setTone(statusEl, 'muted');
          try {
            const form = new FormData();
            form.append('file', file);
            form.append('cardIndex', String(i));
            const uploaded = await authFetch(`/api/templates/${template.id}/header-media`, { method: 'POST', body: form });
            // Uploading alone only adds a non-default asset (same as a
            // single-header template's own upload route) - promoting it
            // is the step that actually makes future sends use it, which
            // is the whole point of this screen (swap the DEFAULT, not
            // just add an alternative).
            await authFetch(`/api/templates/${template.id}/header-media/${uploaded.id}/default`, { method: 'POST' });
            assets.push({ ...uploaded, isDefault: true, cardIndex: i });
            assets.forEach((a) => { if (a.cardIndex === i && a.id !== uploaded.id) a.isDefault = false; });
            renderRows();
            showToast(`Card ${i + 1}'s image replaced - future sends use it immediately, no re-approval needed.`);
          } catch (err) {
            statusEl.textContent = `Failed: ${escapeHtml(extractApiErrorDetail(err) || err.message)}`;
            setTone(statusEl, 'danger');
          }
        });
      });
    }
    renderRows();
  }

  // Same split-by-component-type logic as
  // server/src/utils/templateParamMapping.js's buildTemplateComponents,
  // duplicated client-side for the same no-build-step reason as
  // extractTemplateParams - a template's body and header params share the
  // same {{name}} syntax but Meta sends them as separate component types.
  function buildSendTemplateComponents(template, values) {
    // Authentication templates: messagingService.js reads the code off
    // `finalComponents.find(c => c.type === 'body')?.parameters?.[0]?.text`
    // (positional, no parameter_name - that's a Marketing/Utility-only
    // concept) and re-emits it into both the body and the Copy Code button
    // itself server-side. This is the send-side half of requiredParamsFor's
    // fix above - without it, the 'code' value collected from that input
    // field had nowhere to go.
    if (template.category === 'Authentication') {
      return [{ type: 'body', parameters: [{ type: 'text', text: values.code || '' }] }];
    }
    const bodyNames = extractTemplateParams(template.body || '');
    const headerNames = template.header_type === 'TEXT' && template.header_content
      ? extractTemplateParams(template.header_content)
      : [];

    const components = [];
    if (headerNames.length) {
      components.push({
        type: 'header',
        parameters: headerNames.map(name => ({ type: 'text', parameter_name: name, text: values[name] || '' })),
      });
    }
    if (bodyNames.length) {
      components.push({
        type: 'body',
        parameters: bodyNames.map(name => ({ type: 'text', parameter_name: name, text: values[name] || '' })),
      });
    }
    return components;
  }

  // Uploaded immediately on choice (not deferred to submit) so a failed
  // upload - bad file type, WhatsApp not connected - surfaces right away,
  // not after the recipient/params are already filled in. Not picking a
  // file at all leaves sendTemplateHeaderMediaAssetId null, which sends
  // headerMediaAssetId as undefined - the backend's existing fallback to
  // the template's approval-time sample (see mediaHeaderService.js).
  document.getElementById('send-chat-template-media-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const status = document.getElementById('send-chat-template-media-status');
    sendTemplateHeaderMediaAssetId = null;
    if (!file || !sendTemplateTarget) { status.textContent = ''; updateSendTemplatePreview(); return; }
    status.textContent = 'Uploading…';
    try {
      const form = new FormData();
      form.append('file', file);
      const asset = await authFetch(`/api/templates/${sendTemplateTarget.id}/header-media`, { method: 'POST', body: form });
      sendTemplateHeaderMediaAssetId = asset.id;
      status.textContent = `Ready - will send with "${file.name}".`;
    } catch (err) {
      status.textContent = `Upload failed: ${extractApiErrorDetail(err) || err.message}`;
    }
    updateSendTemplatePreview();
  });

  document.getElementById('send-chat-template-submit-btn')?.addEventListener('click', async () => {
    if (!sendTemplateTarget || !state.activeChatId) return;
    setSendTemplateError(null);
    if (document.getElementById('send-chat-template-media-file').files.length && !sendTemplateHeaderMediaAssetId) {
      setSendTemplateError('The file you chose is not uploaded. Wait for it to finish, or choose another file.');
      return;
    }

    const values = collectSendTemplateParamValues();
    const missing = requiredParamsFor(sendTemplateTarget).filter(p => !values[p]);
    if (missing.length) {
      setSendTemplateError(`Fill in every parameter before sending - missing: ${missing.join(', ')}.`);
      return;
    }

    const btn = document.getElementById('send-chat-template-submit-btn');
    btn.disabled = true;
    try {
      await authFetch(`/api/chats/${state.activeChatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          type: 'template',
          templateName: sendTemplateTarget.name,
          templateLanguage: sendTemplateTarget.language,
          templateComponents: buildSendTemplateComponents(sendTemplateTarget, values),
          headerMediaAssetId: sendTemplateHeaderMediaAssetId || undefined,
          limitedTimeOfferExpirationMs: sendTemplateTarget.limited_time_offer?.hasExpiration
            ? Date.now() + Number(document.getElementById('send-chat-template-lto-hours').value) * 3600000
            : undefined,
        }),
      });
      document.getElementById('modal-send-chat-template')?.classList.remove('open');
      await refreshActiveChatMessages();
      showToast('Template sent.');
    } catch (err) {
      // Left open on failure, on purpose - assertConsentForTemplate's
      // "not opted in" message, a session/plan-limit error, or a real Meta
      // rejection all need to be seen and acted on, not flashed in a toast
      // and lost. This is the exact class of failure the window-status
      // banner and this whole picker exist to make visible instead of silent.
      setSendTemplateError(err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // --- Chat Filters Dropdown ---
  const chatFiltersBtn = document.getElementById('chat-filters-btn');
  const chatFiltersPanel = document.getElementById('chat-filters-panel');

  function setChatFiltersOpen(open) {
    chatFiltersPanel?.classList.toggle('open', !!open);
    chatFiltersBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  chatFiltersBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setChatFiltersOpen(!chatFiltersPanel.classList.contains('open'));
  });

  document.addEventListener('click', (e) => {
    if (chatFiltersPanel && !chatFiltersPanel.contains(e.target) && !chatFiltersBtn.contains(e.target)) {
      setChatFiltersOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chatFiltersPanel?.classList.contains('open')) {
      setChatFiltersOpen(false);
      chatFiltersBtn?.focus();
    }
  });

  // Options are the account's real tags (state.tagsById, loaded app-wide and
  // refreshed on tag changes), not a hard-coded Lead/Customer/VIP list. A chat
  // row's tag is the tag NAME (adaptChat), so the filter value is the name.
  // Delegated, because the option list is rebuilt whenever the tag set changes.
  let chatFilterOptionsKey = null;
  function renderChatFilterOptions() {
    if (!chatFiltersPanel) return;
    const names = Object.values(state.tagsById || {}).map(t => t.name).filter(Boolean);
    const key = names.join('\u0001') + '|' + (state.chatTagFilter || 'all');
    if (key === chatFilterOptionsKey) return;
    chatFilterOptionsKey = key;
    const current = state.chatTagFilter || 'all';
    chatFiltersPanel.innerHTML =
      `<button type="button" class="filter-option${current === 'all' ? ' active' : ''}" data-tag-filter="all">All Chats</button>` +
      names.map(n => `<button type="button" class="filter-option${current === n ? ' active' : ''}" data-tag-filter="${esc(n)}">${esc(n)}</button>`).join('');
    chatFiltersBtn?.classList.toggle('has-filter', current !== 'all');
  }
  chatFiltersPanel?.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-option');
    if (!btn) return;
    renderChatList(btn.dataset.tagFilter);
    setChatFiltersOpen(false);
  });

  // Chat attachment button is disabled in index.html (no upload backend
  // exists) - used to insert a fake sent-message bubble here with no
  // network call at all. Removed along with it, not left as dead code.

  // item 2/5.5 - queue filter (status/assignedTo) is independent of, and
  // combines with, the pre-existing tag filter. Applied client-side against
  // the already-fetched state.chats (adaptChat now passes status/
  // assignedTeamMemberId through - see that function) rather than
  // refetching per filter change, matching this function's existing
  // client-side-tag-filter convention.
  function matchesQueueFilter(chat, queueFilter) {
    if (queueFilter === 'unassigned') return !chat.assignedTeamMemberId && chat.status !== 'resolved';
    if (queueFilter === 'mine') return chat.assignedTeamMemberId === state.actorId && chat.status !== 'resolved';
    if (queueFilter === 'resolved') return chat.status === 'resolved';
    if (queueFilter === 'needs-person') return Boolean(chat.aiHandoverReason) && chat.status !== 'resolved';
    return chat.status !== 'resolved'; // 'all' - matches the pre-5.5 behavior of showing every chat, minus resolved noise
  }

  function chatListEmptyHtml(hasAnyChats, filtersActive) {
    if (!hasAnyChats) {
      return `<div class="empty-state">
        <i data-lucide="message-square" class="empty-icon" aria-hidden="true"></i>
        <div class="empty-title">No conversations yet</div>
        <div>Conversations appear here once someone messages your WhatsApp number, or start one yourself.</div>
        <div class="empty-why">Answering here lets your whole team see and share every customer conversation.</div>
        <button type="button" class="btn-primary btn-auto" data-chat-list-action="new">Start a new conversation</button>
      </div>`;
    }
    return `<div class="empty-state">
      <i data-lucide="inbox" class="empty-icon" aria-hidden="true"></i>
      <div class="empty-title">No conversations match</div>
      <div>${filtersActive ? 'Nothing fits the current search, tag filter or queue.' : 'Nothing in this queue right now.'}</div>
      ${filtersActive ? '<button type="button" class="btn-secondary" data-chat-list-action="clear">Clear filters</button>' : ''}
    </div>`;
  }

  function renderChatList(tagFilter) {
    const inboxChatList = document.getElementById('inbox-chat-list');
    if (!inboxChatList) return;

    let filter = tagFilter || state.chatTagFilter || 'all';
    // A previously chosen tag that no longer exists falls back to All.
    if (filter !== 'all' && !Object.values(state.tagsById || {}).some(t => t.name === filter)) filter = 'all';
    state.chatTagFilter = filter;
    const queueFilter = state.chatQueueFilter || 'all';
    const searchTerm = (state.chatSearch || '').trim().toLowerCase();
    renderChatFilterOptions();
    chatFiltersBtn?.classList.toggle('has-filter', filter !== 'all');

    document.querySelectorAll('.queue-tab-btn').forEach((btn) => {
      const active = btn.dataset.queueFilter === queueFilter;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    inboxChatList.setAttribute('aria-busy', 'false');

    if (state.chatListError && !state.chats.length) {
      inboxChatList.innerHTML = `<div class="error-state" role="alert">
        <div>We couldn't load your conversations.</div>
        <button type="button" class="btn-secondary" data-chat-list-action="retry">Try again</button>
      </div>`;
      refreshIcons();
      return;
    }

    const visible = state.chats
      .filter(c => filter === 'all' || c.tag === filter)
      .filter(c => matchesQueueFilter(c, queueFilter))
      .filter(c => !searchTerm || (c.name || '').toLowerCase().includes(searchTerm) || (c.phone || '').toLowerCase().includes(searchTerm));

    // Search only ever matched state.chats (existing conversation threads),
    // so a stored contact nobody has messaged yet was indistinguishable from
    // "no results" even though they're right there in Contacts. Only surface
    // this when actively searching - otherwise every contact with no chat
    // would clutter the default inbox view.
    const chatPhones = new Set(state.chats.map(c => (c.phone || '').toLowerCase()).filter(Boolean));
    const matchingContacts = searchTerm
      ? (state.contacts || []).filter(c =>
          !chatPhones.has((c.phone || '').toLowerCase()) &&
          ((c.name || '').toLowerCase().includes(searchTerm) || (c.phone || '').toLowerCase().includes(searchTerm)))
      : [];

    const contactsHtml = matchingContacts.length
      ? `<div class="chat-list-contacts-section">
          <div class="chat-list-contacts-heading">Contacts (no conversation yet)</div>
          ${matchingContacts.map(c => `
            <div class="chat-item chat-item-contact" data-contact-id="${esc(c.id)}" role="button" tabindex="0" aria-label="Start a conversation with ${esc(c.name)}">
              <div class="chat-avatar" aria-hidden="true">${esc(initialsFor(c.name))}</div>
              <div class="chat-item-main">
                <div class="chat-item-name">${esc(c.name)}</div>
                <div class="chat-item-sub"><span>${esc(phoneLabel(c.phone))}</span></div>
              </div>
            </div>
          `).join('')}
        </div>`
      : '';

    if (!visible.length) {
      const filtersActive = filter !== 'all' || queueFilter !== 'all' || !!searchTerm;
      inboxChatList.innerHTML = contactsHtml || chatListEmptyHtml(state.chats.length > 0, filtersActive);
      refreshIcons();
      return;
    }

    inboxChatList.innerHTML = visible.map(chat => {
      const assignee = state.teamMembers.find(m => m.id === chat.assignedTeamMemberId);
      const assignBadge = chat.status === 'resolved'
        ? '<span class="chat-assign-pill is-resolved">Resolved</span>'
        : (assignee ? `<span class="chat-assign-pill is-assigned">${esc(assignee.name)}</span>` : '');
      const needsPerson = chat.aiHandoverReason && chat.status !== 'resolved'
        ? `<span class="chat-assign-pill is-needs-person" title="${esc(chat.aiHandoverReason)}">Needs a person</span>` : '';
      const unread = Number(chat.count) > 0;
      const isActive = state.activeChatId === chat.id;
      return `
        <div class="chat-item${isActive ? ' active' : ''}${unread ? ' has-unread' : ''}" data-chat-id="${esc(chat.id)}" role="button" tabindex="0">
          <div class="chat-avatar" aria-hidden="true">${esc(initialsFor(chat.name))}</div>
          <div class="chat-item-main">
            <div class="chat-item-name">${esc(chat.name)}</div>
            <div class="chat-item-sub"><span>WhatsApp</span>${assignBadge}${needsPerson}</div>
          </div>
          <div class="chat-item-side">
            <span class="chat-item-time">${esc(chatListTimeLabel(chat.time))}</span>
            ${unread ? `<span class="chat-unread-badge">${esc(chat.count)}<span class="sr-only"> unread</span></span>` : ''}
          </div>
        </div>
      `;
    }).join('') + contactsHtml;

    refreshIcons();
  }

  // Delegated once (the list is rebuilt via innerHTML on every render/poll).
  (function bindChatListEvents() {
    const list = document.getElementById('inbox-chat-list');
    if (!list) return;
    function openFromItem(item) {
      const selected = state.chats.find(c => String(c.id) === item.dataset.chatId);
      if (selected) openActiveChat(selected);
    }
    function startFromContactItem(item) {
      const contact = (state.contacts || []).find(c => String(c.id) === item.dataset.contactId);
      if (contact) proceedWithContact(contact);
    }
    list.addEventListener('click', (e) => {
      const contactItem = e.target.closest('.chat-item-contact');
      if (contactItem) { startFromContactItem(contactItem); return; }
      const action = e.target.closest('[data-chat-list-action]');
      if (action) {
        const kind = action.dataset.chatListAction;
        if (kind === 'new') openNewConversationModal();
        else if (kind === 'clear') {
          state.chatQueueFilter = 'all';
          state.chatSearch = '';
          const input = document.getElementById('chat-search-input');
          if (input) input.value = '';
          renderChatList('all');
        } else if (kind === 'retry') {
          authFetch('/api/chats').then(chats => {
            state.chats = chats.map(adaptChat);
            state.chatListError = false;
            renderChatList(state.chatTagFilter);
          }).catch(() => { state.chatListError = true; renderChatList(state.chatTagFilter); });
        }
        return;
      }
      const item = e.target.closest('.chat-item');
      if (item) openFromItem(item);
    });
    list.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const item = e.target.closest('.chat-item');
      if (!item || e.target !== item) return;
      e.preventDefault();
      if (item.classList.contains('chat-item-contact')) startFromContactItem(item);
      else openFromItem(item);
    });
  })();

  document.getElementById('chat-search-input')?.addEventListener('input', (e) => {
    state.chatSearch = e.target.value;
    renderChatList(state.chatTagFilter);
  });

  document.querySelectorAll('.queue-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chatQueueFilter = btn.dataset.queueFilter;
      renderChatList(state.chatTagFilter);
    });
  });

  // --- Contacts Table ---
  // UI redesign Stage 5 - filters/pagination are client-side over the already
  // loaded state.contacts (no API change). renderContacts() is the public
  // entry point (resets selection, as before); drawContacts() repaints the
  // current page without touching selection (used for paging).
  const CONTACTS_PAGE_SIZE = 25;
  const contactsView = { q: '', tag: '', consent: '', page: 1, loadState: 'ready' };

  const OPT_IN_BADGE = {
    opted_in: { label: 'Opted In', cls: 'badge-success' },
    opted_out: { label: 'Opted Out', cls: 'badge-danger' },
    unknown: { label: 'Unknown', cls: 'badge-neutral' }
  };

  function getFilteredContacts() {
    const q = contactsView.q.trim().toLowerCase();
    // Phones are stored as digits, so "73054 26819" or "+91-73054..." also
    // matches once spaces, dashes, brackets and + are taken out.
    const qDigits = q.replace(/[\s+\-().]/g, '');
    const phoneQuery = /^\d{3,}$/.test(qDigits) ? qDigits : '';
    return state.contacts.filter((c) => {
      if (contactsView.consent && c.optInStatus !== contactsView.consent) return false;
      if (contactsView.tag && !c.tags.includes(contactsView.tag)) return false;
      if (q) {
        const hay = `${c.name} ${c.phone} ${c.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q) && !(phoneQuery && String(c.phone).includes(phoneQuery))) return false;
      }
      return true;
    });
  }

  function contactInitials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }

  function populateContactsTagFilter() {
    const select = document.getElementById('contacts-tag-filter');
    if (!select) return;
    const names = Array.from(new Set(state.contacts.flatMap((c) => c.tags))).sort();
    if (contactsView.tag && !names.includes(contactsView.tag)) contactsView.tag = '';
    select.innerHTML = '<option value="">All tags</option>' +
      names.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
    select.value = contactsView.tag;
  }

  function renderContacts() {
    if (!document.getElementById('contacts-table-body')) return;

    // Consent hardening Phase 2 - a fresh contact list may not contain the
    // same ids the previous one did, so selection is cleared on every real
    // re-render rather than carried forward stale.
    state.selectedContactIds.clear();
    populateContactsTagFilter();
    drawContacts();
    updateContactsBulkToolbar();
  }

  function contactsStateRow(innerHtml) {
    return `<tr class="contacts-state-row"><td colspan="8">${innerHtml}</td></tr>`;
  }

  function drawContacts() {
    const body = document.getElementById('contacts-table-body');
    const pager = document.getElementById('contacts-pagination');
    if (!body) return;

    if (contactsView.loadState === 'loading') {
      if (pager) pager.hidden = true;
      body.innerHTML = [60, 45, 55, 40].map((w) =>
        `<tr class="contacts-skeleton-row"><td colspan="8"><span class="skeleton sk-title" style="width:${w}%;"></span></td></tr>`).join('');
      return;
    }
    if (contactsView.loadState === 'error') {
      if (pager) pager.hidden = true;
      body.innerHTML = contactsStateRow(`
        <div class="error-state">
          <div>Couldn't load your contacts.</div>
          <button type="button" class="btn-secondary" id="contacts-retry-btn">Try again</button>
        </div>`);
      return;
    }

    if (!state.contacts.length) {
      if (pager) pager.hidden = true;
      body.innerHTML = contactsStateRow(`
        <div class="empty-state">
          <i data-lucide="users" class="empty-icon"></i>
          <div class="empty-title">No contacts yet</div>
          <div>Add a contact, import an Excel or CSV file, or wait for someone to message your connected WhatsApp number.</div>
          <div class="empty-why">Contacts are who your campaigns go to, so this is the first list to fill.</div>
          <div class="contacts-empty-actions">
            <button type="button" class="btn-primary" id="contacts-empty-add">Add contact</button>
            <button type="button" class="btn-secondary" id="contacts-empty-import">Import contacts</button>
          </div>
        </div>`);
      refreshIcons();
      return;
    }

    const filtered = getFilteredContacts();
    if (!filtered.length) {
      if (pager) pager.hidden = true;
      body.innerHTML = contactsStateRow(`
        <div class="empty-state">
          <i data-lucide="search-x" class="empty-icon"></i>
          <div class="empty-title">No contacts match</div>
          <div>Try a different search or clear the filters.</div>
          <div class="contacts-empty-actions">
            <button type="button" class="btn-secondary" id="contacts-clear-filters">Clear filters</button>
          </div>
        </div>`);
      refreshIcons();
      return;
    }

    const pages = Math.max(1, Math.ceil(filtered.length / CONTACTS_PAGE_SIZE));
    if (contactsView.page > pages) contactsView.page = pages;
    if (contactsView.page < 1) contactsView.page = 1;
    const start = (contactsView.page - 1) * CONTACTS_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + CONTACTS_PAGE_SIZE);

    body.innerHTML = pageItems.map((c) => {
      const badge = OPT_IN_BADGE[c.optInStatus] || OPT_IN_BADGE.unknown;
      const detail = c.optInSource
        ? `${c.optInSource}${c.optInAt ? ' · ' + c.optInAt.slice(0, 10) : ''}`
        : '';
      const statusCls = String(c.status || '').toLowerCase() === 'active' ? 'badge-success' : 'badge-neutral';
      const checked = state.selectedContactIds.has(c.id) ? ' checked' : '';
      // PLAN.md item 8.5 - data-contact-id makes the whole row open the
      // contact detail panel (delegated click listener near
      // openContactDetailPanel, which ignores clicks on the checkbox so
      // selecting a row doesn't also open it).
      return `
        <tr data-contact-id="${esc(c.id)}" tabindex="0" class="contacts-row${checked ? ' is-selected' : ''}">
          <td class="contacts-col-check" data-label=""><input type="checkbox" class="contacts-row-checkbox" data-contact-id="${esc(c.id)}" aria-label="Select ${esc(c.name)}"${checked}></td>
          <td data-label="Name" class="contacts-name-td"><span class="contacts-name-cell"><span class="contacts-avatar" aria-hidden="true">${esc(contactInitials(c.name))}</span><span class="contacts-name">${esc(c.name)}</span></span></td>
          <td data-label="Phone" class="contacts-phone">${esc(phoneLabel(c.phone))}</td>
          <td data-label="Status"><span class="badge ${statusCls}">${esc(c.status)}</span></td>
          <td data-label="Tags">${c.tags.length ? c.tags.map((t) => `<span class="tag-badge">${esc(t)}</span>`).join(' ') : '<span class="contacts-muted">-</span>'}</td>
          <td data-label="Consent">
            <span class="contacts-consent"><span class="badge ${badge.cls}"${detail ? ` title="${esc(detail)}"` : ''}>${esc(badge.label)}</span>${detail ? `<span class="contacts-consent-detail">${esc(detail)}</span>` : ''}</span>
          </td>
          <td data-label="Added" class="contacts-muted">${esc(c.created)}</td>
          <td class="contacts-col-actions" data-label=""><button type="button" class="btn-ghost btn-sm" aria-label="View ${esc(c.name)}">View</button></td>
        </tr>`;
    }).join('');

    if (pager) {
      pager.hidden = filtered.length <= CONTACTS_PAGE_SIZE;
      const info = document.getElementById('contacts-page-info');
      if (info) info.textContent = `${start + 1}–${start + pageItems.length} of ${filtered.length}${filtered.length !== state.contacts.length ? ` (filtered from ${state.contacts.length})` : ''}`;
      const prev = document.getElementById('contacts-prev-page');
      const next = document.getElementById('contacts-next-page');
      if (prev) prev.disabled = contactsView.page <= 1;
      if (next) next.disabled = contactsView.page >= pages;
    }
  }

  async function reloadContactsWithState() {
    contactsView.loadState = 'loading';
    drawContacts();
    try {
      await refreshContacts();
      contactsView.loadState = 'ready';
    } catch (err) {
      contactsView.loadState = 'error';
    }
    renderContacts();
  }

  // Consent hardening Phase 2 - shows/hides the "N selected" + "Mark as
  // opted in" toolbar controls, and keeps the header select-all checkbox's
  // checked/indeterminate state honest against the actual per-row
  // selection. Owner/Admin/Manager only, matching the server's own
  // requireRole gate on POST /api/contacts/bulk-consent - an Agent never
  // sees this button at all, rather than seeing it and hitting a 403.
  function updateContactsBulkToolbar() {
    const count = state.selectedContactIds.size;
    const countEl = document.getElementById('contacts-selected-count');
    const btn = document.getElementById('contacts-bulk-opt-in-btn');
    const bar = document.getElementById('contacts-bulk-bar');
    const canBulkOptIn = state.actorRole !== 'Agent';
    if (bar) bar.hidden = count === 0;
    if (countEl) {
      countEl.hidden = count === 0;
      countEl.textContent = `${count} selected`;
    }
    if (btn) btn.hidden = count === 0 || !canBulkOptIn;
    const tagsBtn = document.getElementById('contacts-bulk-tags-btn');
    if (tagsBtn) tagsBtn.hidden = count === 0;
    const sequenceBtn = document.getElementById('contacts-bulk-sequence-btn');
    if (sequenceBtn) sequenceBtn.hidden = count === 0 || state.actorRole === 'Agent';
    const deleteBtn = document.getElementById('contacts-bulk-delete-btn');
    if (deleteBtn) deleteBtn.hidden = count === 0 || state.actorRole === 'Agent';

    const filtered = getFilteredContacts();
    const pageIds = Array.from(document.querySelectorAll('#contacts-table-body .contacts-row-checkbox')).map((cb) => cb.dataset.contactId);
    const selectedOnPage = pageIds.filter((id) => state.selectedContactIds.has(id)).length;
    const selectAll = document.getElementById('contacts-select-all');
    if (selectAll) {
      selectAll.checked = pageIds.length > 0 && selectedOnPage === pageIds.length;
      selectAll.indeterminate = selectedOnPage > 0 && selectedOnPage < pageIds.length;
    }
    // Offer "select all N matching" once the whole page is selected and
    // there are more matching contacts on other pages.
    const allMatching = document.getElementById('contacts-select-all-matching');
    if (allMatching) {
      const more = filtered.length > count && pageIds.length > 0 && selectedOnPage === pageIds.length && filtered.length > pageIds.length;
      allMatching.hidden = !more;
      allMatching.textContent = `Select all ${filtered.length} contacts`;
    }
  }

  document.getElementById('contacts-table-body')?.addEventListener('change', (e) => {
    const checkbox = e.target.closest('.contacts-row-checkbox');
    if (!checkbox) return;
    const id = checkbox.dataset.contactId;
    if (checkbox.checked) state.selectedContactIds.add(id);
    else state.selectedContactIds.delete(id);
    checkbox.closest('tr')?.classList.toggle('is-selected', checkbox.checked);
    updateContactsBulkToolbar();
  });

  document.getElementById('contacts-select-all')?.addEventListener('change', (e) => {
    const boxes = document.querySelectorAll('#contacts-table-body .contacts-row-checkbox');
    boxes.forEach((cb) => {
      cb.checked = e.target.checked;
      cb.closest('tr')?.classList.toggle('is-selected', cb.checked);
      if (e.target.checked) state.selectedContactIds.add(cb.dataset.contactId);
      else state.selectedContactIds.delete(cb.dataset.contactId);
    });
    updateContactsBulkToolbar();
  });

  document.getElementById('contacts-select-all-matching')?.addEventListener('click', () => {
    getFilteredContacts().forEach((c) => state.selectedContactIds.add(c.id));
    updateContactsBulkToolbar();
  });

  document.getElementById('contacts-clear-selection')?.addEventListener('click', () => {
    state.selectedContactIds.clear();
    document.querySelectorAll('#contacts-table-body .contacts-row-checkbox').forEach((cb) => { cb.checked = false; });
    updateContactsBulkToolbar();
  });

  document.getElementById('contacts-bulk-opt-in-btn')?.addEventListener('click', () => {
    if (state.selectedContactIds.size === 0) return;
    openOptInConfirmModal(Array.from(state.selectedContactIds));
  });

  document.getElementById('contacts-bulk-tags-btn')?.addEventListener('click', () => {
    if (state.selectedContactIds.size === 0) return;
    openBulkTagsModal();
  });

  // Delete contacts (build-docs/features/contacts-delete.md). Owner/Admin/
  // Manager only, like the server. Opted-out contacts are kept by the server.
  const DELETE_CONTACT_NOTE = 'Their tags, fields and list memberships are removed, and any running flow or sequence stops. Chat history stays in the inbox. Opted-out contacts are kept. This cannot be undone.';

  async function afterContactsDeleted(ids) {
    ids.forEach((id) => state.selectedContactIds.delete(id));
    if (ids.includes(state.activeContactDetailId)) {
      state.activeContactDetailId = null;
      document.getElementById('modal-contact-detail')?.classList.remove('open');
    }
    await refreshContacts();
    renderContacts();
    updateContactsBulkToolbar();
  }

  document.getElementById('contacts-bulk-delete-btn')?.addEventListener('click', () => {
    const ids = Array.from(state.selectedContactIds);
    if (ids.length === 0) return;
    const label = `${ids.length} contact${ids.length === 1 ? '' : 's'}`;
    showConfirm({
      title: `Delete ${label}?`,
      body: escapeHtml(DELETE_CONTACT_NOTE),
      confirmLabel: `Delete ${label}`,
      onConfirm: async () => {
        try {
          const r = await authFetch('/api/contacts/bulk-delete', { method: 'POST', body: JSON.stringify({ contactIds: ids }) });
          await afterContactsDeleted(ids);
          showToast(`Deleted ${r.deleted} contact${r.deleted === 1 ? '' : 's'}.`
            + (r.skippedOptedOut ? ` ${r.skippedOptedOut} opted-out kept.` : ''), r.skippedOptedOut ? 'warning' : 'success');
        } catch (err) {
          reportError(err);
        }
      },
    });
  });

  document.getElementById('contact-detail-delete-btn')?.addEventListener('click', () => {
    const contact = state.contacts.find((c) => c.id === state.activeContactDetailId);
    if (!contact) return;
    showConfirm({
      title: 'Delete this contact?',
      body: `<strong>${escapeHtml(contact.name)}</strong> (${escapeHtml(phoneLabel(contact.phone))}) will be deleted. ${escapeHtml(DELETE_CONTACT_NOTE)}`,
      confirmLabel: 'Delete contact',
      onConfirm: async () => {
        try {
          await authFetch(`/api/contacts/${contact.id}`, { method: 'DELETE' });
          await afterContactsDeleted([contact.id]);
          showToast('Contact deleted.', 'success');
        } catch (err) {
          reportError(err);
        }
      },
    });
  });

  // Bulk sequence (mc-5): add the selected contacts to a sequence, or remove them.
  document.getElementById('contacts-bulk-sequence-btn')?.addEventListener('click', async () => {
    if (state.selectedContactIds.size === 0) return;
    await refreshSequences();
    const count = state.selectedContactIds.size;
    document.getElementById('bulk-sequence-subtitle').textContent =
      `${count} contact${count === 1 ? '' : 's'} selected. Only sequences that are On take new contacts.`;
    const list = (state.sequences || []).filter((q) => q.status !== 'archived');
    document.getElementById('bulk-sequence-select').innerHTML = list.length
      ? list.map((q) => `<option value="${esc(q.id)}">${esc(q.name)}${q.status === 'active' ? '' : ` (${esc(SEQUENCE_STATUS[q.status]?.[0] || q.status)})`}</option>`).join('')
      : '<option value="">No sequences yet - create one in Automation &gt; Sequences</option>';
    document.getElementById('modal-bulk-sequence').classList.add('open');
  });
  document.querySelectorAll('#modal-bulk-sequence [data-bulk-sequence-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = document.getElementById('bulk-sequence-select').value;
      if (!id) return;
      const action = btn.dataset.bulkSequenceAction;
      btn.disabled = true;
      try {
        const result = await authFetch(`/api/sequences/${encodeURIComponent(id)}/${action}`, {
          method: 'POST', body: JSON.stringify({ contactIds: Array.from(state.selectedContactIds) }),
        });
        document.getElementById('modal-bulk-sequence').classList.remove('open');
        showToast(action === 'enrol'
          ? `${result.enrolled} added${result.alreadyIn ? ` (${result.alreadyIn} already in it)` : ''}.`
          : `${result.removed} removed.`, 'success');
      } catch (err) {
        reportError(err);
      } finally {
        btn.disabled = false;
      }
    });
  });

  // Bulk tag modal: pick an existing tag (or, for Owner/Admin/Manager, type
  // a new one), then Add to or Remove from every selected contact. The
  // selection is kept afterwards so a second tag can be applied straight away.
  function openBulkTagsModal() {
    const select = document.getElementById('bulk-tags-select');
    const count = state.selectedContactIds.size;
    document.getElementById('bulk-tags-subtitle').textContent =
      `${count} contact${count === 1 ? '' : 's'} selected.`;
    const tags = Object.values(state.tagsById || {}).sort((a, b) => a.name.localeCompare(b.name));
    select.innerHTML = '<option value="">Choose a tag…</option>' +
      tags.map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
    document.getElementById('bulk-tags-new').value = '';
    document.getElementById('bulk-tags-new-wrap').hidden = state.actorRole === 'Agent';
    document.getElementById('modal-bulk-tags').classList.add('open');
    select.focus();
  }

  async function submitBulkTags(action) {
    const select = document.getElementById('bulk-tags-select');
    const newName = document.getElementById('bulk-tags-new').value.trim();
    const buttons = document.querySelectorAll('#modal-bulk-tags [data-bulk-tag-action]');
    let tagId = select.value;
    if (!tagId && !newName) { showToast('Choose a tag or type a new tag name.', 'error'); return; }
    buttons.forEach((b) => { b.disabled = true; });
    try {
      if (!tagId) {
        const existing = Object.values(state.tagsById).find((t) => t.name.toLowerCase() === newName.toLowerCase());
        if (existing) {
          tagId = existing.id;
        } else if (action === 'remove') {
          showToast(`No tag named "${newName}" exists.`, 'error');
          return;
        } else {
          const created = await authFetch('/api/tags', { method: 'POST', body: JSON.stringify({ name: newName }) });
          state.tagsById[created.id] = created;
          tagId = created.id;
        }
      }
      const result = await authFetch('/api/contacts/bulk-tags', {
        method: 'POST',
        body: JSON.stringify({ contactIds: Array.from(state.selectedContactIds), tagId, action }),
      });
      document.getElementById('modal-bulk-tags').classList.remove('open');
      const kept = new Set(state.selectedContactIds);
      await refreshContacts();
      renderContacts();
      kept.forEach((id) => { if (state.contacts.some((c) => c.id === id)) state.selectedContactIds.add(id); });
      drawContacts();
      updateContactsBulkToolbar();
      const unchanged = result.selected - result.changed;
      const verb = action === 'add' ? 'added to' : 'removed from';
      const note = action === 'add' ? 'already had it' : 'did not have it';
      const rest = unchanged ? ` (${unchanged} ${note})` : '';
      showToast(`"${result.tag.name}" ${verb} ${result.changed} contact${result.changed === 1 ? '' : 's'}${rest}.`, 'success');
    } catch (err) {
      reportError(err);
    } finally {
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  document.querySelectorAll('#modal-bulk-tags [data-bulk-tag-action]').forEach((btn) => {
    btn.addEventListener('click', () => submitBulkTags(btn.dataset.bulkTagAction));
  });
  document.getElementById('bulk-tags-new')?.addEventListener('input', (e) => {
    if (e.target.value.trim()) document.getElementById('bulk-tags-select').value = '';
  });
  document.getElementById('bulk-tags-select')?.addEventListener('change', (e) => {
    if (e.target.value) document.getElementById('bulk-tags-new').value = '';
  });

  // Filters / search / paging all reset to page 1 (except paging itself) and
  // clear selection, since the selected ids may no longer be visible.
  function applyContactsFilterChange() {
    contactsView.page = 1;
    state.selectedContactIds.clear();
    drawContacts();
    updateContactsBulkToolbar();
  }
  document.getElementById('contact-search')?.addEventListener('input', (e) => {
    contactsView.q = e.target.value;
    applyContactsFilterChange();
  });
  document.getElementById('contacts-tag-filter')?.addEventListener('change', (e) => {
    contactsView.tag = e.target.value;
    applyContactsFilterChange();
  });
  document.getElementById('contacts-consent-filter')?.addEventListener('change', (e) => {
    contactsView.consent = e.target.value;
    applyContactsFilterChange();
  });
  document.getElementById('contacts-prev-page')?.addEventListener('click', () => {
    contactsView.page -= 1; drawContacts(); updateContactsBulkToolbar();
  });
  document.getElementById('contacts-next-page')?.addEventListener('click', () => {
    contactsView.page += 1; drawContacts(); updateContactsBulkToolbar();
  });

  // Delegated handlers for the state rows' CTAs (rebuilt on every draw).
  document.getElementById('contacts-table-body')?.addEventListener('click', (e) => {
    if (e.target.closest('#contacts-retry-btn')) { reloadContactsWithState(); return; }
    if (e.target.closest('#contacts-empty-add')) { document.getElementById('open-add-contact-modal')?.click(); return; }
    if (e.target.closest('#contacts-empty-import')) { document.getElementById('import-contacts-csv-btn')?.click(); return; }
    if (e.target.closest('#contacts-clear-filters')) {
      contactsView.q = ''; contactsView.tag = ''; contactsView.consent = '';
      const s = document.getElementById('contact-search'); if (s) s.value = '';
      const t = document.getElementById('contacts-tag-filter'); if (t) t.value = '';
      const c = document.getElementById('contacts-consent-filter'); if (c) c.value = '';
      applyContactsFilterChange();
    }
  });

  // --- Broadcasts Table ---
  // UI redesign Stage 6 - summary tiles, search/status filter and pagination
  // are all client-side over the already-loaded state.broadcasts (no API
  // change). Row markup keeps .broadcast-pause-btn/.broadcast-resume-btn/
  // .broadcast-view-btn and #broadcasts-table-body exactly as before.
  const CAMPAIGNS_PAGE_SIZE = 20;
  const campaignsView = { q: '', status: '', page: 1, loadState: 'ready' };
  const CAMPAIGN_STATUS_BADGE = {
    Completed: 'badge-success', Sending: 'badge-info', Paused: 'badge-warning',
    Scheduled: 'badge-neutral', Missed: 'badge-danger', Cancelled: 'badge-neutral',
  };

  // "Send later" (build-docs/features/campaign-scheduling.md). Always India
  // time, whatever zone the computer is set to: the input's value is read and
  // written as +05:30, never through the browser's own zone.
  const IST_OFFSET_MS = 330 * 60000;
  const toIstInput = (ms) => new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16);
  const fromIstInput = (value) => (value ? `${value.slice(0, 16)}:00+05:30` : '');
  const campaignTimeText = (iso) => `${new Date(iso).toLocaleString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
  })} India time`;

  // Same limits as the server (utils/campaignSchedule.js), which has the last word.
  function campaignTimeProblem(value) {
    const ahead = value ? new Date(fromIstInput(value)).getTime() - Date.now() : NaN;
    if (Number.isNaN(ahead)) return 'Choose a date and time.';
    if (ahead < 5 * 60000) return 'Choose a time at least 5 minutes from now.';
    if (ahead > 30 * 86400000) return 'Choose a time within the next 30 days.';
    return null;
  }

  function campaignNightNote(value) {
    const hour = value ? Number(value.slice(11, 13)) : 12;
    return hour >= 21 || hour < 9 ? 'This is between 9 pm and 9 am. People may be asleep, and more of them may block your number.' : '';
  }

  function setCampaignTimeInput(input, ms) {
    input.min = toIstInput(Date.now() + 5 * 60000);
    input.max = toIstInput(Date.now() + 30 * 86400000);
    input.value = toIstInput(ms);
  }

  // The next 10 am, a sensible first suggestion.
  function nextTenAm() {
    const tenToday = new Date(`${toIstInput(Date.now()).slice(0, 10)}T10:00:00+05:30`).getTime();
    return tenToday > Date.now() + 5 * 60000 ? tenToday : tenToday + 86400000;
  }

  function updateCampaignSummary() {
    const list = state.broadcasts;
    const count = (s) => list.filter((b) => b.status === s).length;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = String(v); };
    const show = campaignsView.loadState === 'loading' ? '–' : null;
    set('campaign-stat-total', show ?? list.length);
    set('campaign-stat-completed', show ?? count('Completed'));
    set('campaign-stat-sending', show ?? count('Sending'));
    set('campaign-stat-paused', show ?? (count('Paused') + count('Scheduled')));
  }

  function campaignsStateRow(innerHtml) {
    return `<tr class="campaigns-state-row"><td colspan="9">${innerHtml}</td></tr>`;
  }

  function getFilteredCampaigns() {
    const q = campaignsView.q.trim().toLowerCase();
    return state.broadcasts.filter((b) => {
      if (campaignsView.status && b.status !== campaignsView.status) return false;
      if (q && !String(b.title || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderBroadcasts() {
    const broadcastsTableBody = document.getElementById('broadcasts-table-body');
    if (!broadcastsTableBody) return;
    const pager = document.getElementById('campaigns-pagination');
    updateCampaignSummary();

    if (campaignsView.loadState === 'loading') {
      if (pager) pager.hidden = true;
      broadcastsTableBody.innerHTML = [60, 45, 55, 40].map((w) =>
        `<tr class="campaigns-skeleton-row"><td colspan="9"><span class="skeleton sk-title" style="width:${w}%;"></span></td></tr>`).join('');
      return;
    }
    if (campaignsView.loadState === 'error') {
      if (pager) pager.hidden = true;
      broadcastsTableBody.innerHTML = campaignsStateRow(`
        <div class="error-state">
          <div>Couldn't load your campaigns.</div>
          <button type="button" class="btn-secondary" id="campaigns-retry-btn">Try again</button>
        </div>`);
      return;
    }
    if (!state.broadcasts.length) {
      if (pager) pager.hidden = true;
      broadcastsTableBody.innerHTML = campaignsStateRow(`
        <div class="empty-state">
          <i data-lucide="send" class="empty-icon"></i>
          <div class="empty-title">No campaigns yet</div>
          <div>Send a WhatsApp template to a tag, contact list or segment in a few guided steps.</div>
          <div class="empty-why">One campaign can reach hundreds of customers, and you see exactly who saw it.</div>
          <button type="button" class="btn-primary btn-auto" id="campaigns-empty-create">Create your first campaign</button>
        </div>`);
      refreshIcons();
      return;
    }
    const filtered = getFilteredCampaigns();
    if (!filtered.length) {
      if (pager) pager.hidden = true;
      broadcastsTableBody.innerHTML = campaignsStateRow(`
        <div class="empty-state">
          <i data-lucide="search-x" class="empty-icon"></i>
          <div class="empty-title">No campaigns match</div>
          <div>Try a different search or clear the filter.</div>
          <button type="button" class="btn-secondary" id="campaigns-clear-filters">Clear filters</button>
        </div>`);
      refreshIcons();
      return;
    }

    const pages = Math.max(1, Math.ceil(filtered.length / CAMPAIGNS_PAGE_SIZE));
    if (campaignsView.page > pages) campaignsView.page = pages;
    if (campaignsView.page < 1) campaignsView.page = 1;
    const start = (campaignsView.page - 1) * CAMPAIGNS_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + CAMPAIGNS_PAGE_SIZE);

    broadcastsTableBody.innerHTML = pageItems.map(b => {
      // Real bug, fixed: this used to show ONE combined "N skipped" badge,
      // unconditionally labeled "not opted in for marketing" - wrong, not
      // just vague, whenever any of the N were actually item 12's Smart
      // Sending skips (a different, unrelated reason). Two separate
      // badges now, each shown only when its own count is nonzero, each
      // with an accurate reason.
      const badges = [];
      if (b.skippedConsent > 0) {
        badges.push(`<span class="badge badge-warning" title="Contacts skipped for marketing consent (opted out, or no recorded opt-in) - not sent">${esc(b.skippedConsent)} consent</span>`);
      }
      if (b.skippedSmartSending > 0) {
        badges.push(`<span class="badge badge-info" title="Contacts already messaged by another campaign within this broadcast's Smart Sending window - skipped, not sent">${esc(b.skippedSmartSending)} smart sending</span>`);
      }
      const skippedCell = badges.length ? `<span class="campaigns-skipped">${badges.join('')}</span>` : '<span class="contacts-muted">-</span>';
      // PLAN.md item 11 - pause/resume only makes sense for a broadcast
      // actively Sending or already Paused; any other status (Completed,
      // Scheduled) gets no button here rather than a disabled one, since
      // routes/broadcasts.js's own 400 message already explains why for
      // anyone who reaches this via the API directly.
      const actionBtn = b.status === 'Sending'
        ? `<button type="button" class="btn-secondary btn-sm broadcast-pause-btn" data-broadcast-id="${esc(b.id)}" aria-label="Pause ${esc(b.title)}">Pause</button>`
        : b.status === 'Paused'
          ? `<button type="button" class="btn-secondary btn-sm broadcast-resume-btn" data-broadcast-id="${esc(b.id)}" aria-label="Resume ${esc(b.title)}">Resume</button>`
          : b.scheduledAt && (b.status === 'Scheduled' || b.status === 'Missed')
            ? `<button type="button" class="btn-secondary btn-sm broadcast-time-btn" data-broadcast-id="${esc(b.id)}" aria-label="Change time of ${esc(b.title)}">Change time</button>
               <button type="button" class="btn-secondary btn-sm broadcast-send-now-btn" data-broadcast-id="${esc(b.id)}" aria-label="Send ${esc(b.title)} now">Send now</button>`
              + (b.status === 'Scheduled' ? `<button type="button" class="btn-ghost btn-sm broadcast-cancel-btn" data-broadcast-id="${esc(b.id)}" aria-label="Cancel ${esc(b.title)}">Cancel</button>` : '')
            : '';
      const when = b.status === 'Scheduled' && b.scheduledAt ? campaignTimeText(b.scheduledAt) : ['Missed', 'Paused'].includes(b.status) ? b.statusReason : '';
      // PLAN.md item 28 - the per-recipient detail view. Available for
      // every status (unlike pause/resume, which only make sense mid-send)
      // since a Completed/Scheduled campaign's recipient list is just as
      // real and worth drilling into.
      const viewBtn = `<button type="button" class="btn-ghost btn-sm broadcast-view-btn" data-broadcast-id="${esc(b.id)}" aria-label="View ${esc(b.title)} details">View</button>`;
      const badgeCls = CAMPAIGN_STATUS_BADGE[b.status] || 'badge-neutral';
      return `
        <tr>
          <td data-label="Campaign" class="campaigns-title-td"><span class="campaigns-title">${esc(b.title)}</span><span class="campaigns-template">${esc(b.templateName || '')}</span></td>
          <td data-label="Status"><span class="badge status-badge ${badgeCls}">${esc(b.status)}</span>${when ? `<span class="campaigns-when">${esc(when)}</span>` : ''}</td>
          <td data-label="Audience"><span class="tag-badge">${esc(b.audience)}</span> <span class="campaigns-count">${esc(Number(b.recipientCount).toLocaleString())}</span></td>
          <td data-label="Sent" class="campaigns-num">${esc(Number(b.delivered).toLocaleString())}</td>
          <td data-label="Delivered" class="campaigns-num">${esc(b.deliveredRate)}</td>
          <td data-label="Read rate" class="campaigns-num">${esc(b.readRate)}</td>
          <td data-label="Skipped">${skippedCell}</td>
          <td data-label="Date" class="contacts-muted">${esc(b.date)}</td>
          <td data-label="" class="campaigns-col-actions"><span class="campaigns-actions${b.scheduledAt && (b.status === 'Scheduled' || b.status === 'Missed') ? ' campaigns-actions-grid' : ''}">${viewBtn}${actionBtn}</span></td>
        </tr>
      `;
    }).join('');

    if (pager) {
      pager.hidden = pages <= 1;
      const info = document.getElementById('campaigns-page-info');
      if (info) info.textContent = `Showing ${start + 1}–${start + pageItems.length} of ${filtered.length}`;
      const prev = document.getElementById('campaigns-prev-page');
      const next = document.getElementById('campaigns-next-page');
      if (prev) prev.disabled = campaignsView.page <= 1;
      if (next) next.disabled = campaignsView.page >= pages;
    }
  }

  async function reloadCampaignsWithState() {
    campaignsView.loadState = 'loading';
    renderBroadcasts();
    try {
      await refreshBroadcasts();
      campaignsView.loadState = 'ready';
    } catch (err) {
      campaignsView.loadState = 'error';
    }
    renderBroadcasts();
  }

  function applyCampaignsFilterChange() { campaignsView.page = 1; renderBroadcasts(); }
  document.getElementById('campaign-search')?.addEventListener('input', (e) => { campaignsView.q = e.target.value; applyCampaignsFilterChange(); });
  document.getElementById('campaign-status-filter')?.addEventListener('change', (e) => { campaignsView.status = e.target.value; applyCampaignsFilterChange(); });
  document.getElementById('campaigns-prev-page')?.addEventListener('click', () => { campaignsView.page -= 1; renderBroadcasts(); });
  document.getElementById('campaigns-next-page')?.addEventListener('click', () => { campaignsView.page += 1; renderBroadcasts(); });

  document.getElementById('broadcasts-table-body')?.addEventListener('click', async (e) => {
    if (e.target.closest('#campaigns-retry-btn')) { reloadCampaignsWithState(); return; }
    if (e.target.closest('#campaigns-empty-create')) { document.getElementById('open-create-broadcast-modal')?.click(); return; }
    if (e.target.closest('#campaigns-clear-filters')) {
      campaignsView.q = ''; campaignsView.status = '';
      const s = document.getElementById('campaign-search'); if (s) s.value = '';
      const f = document.getElementById('campaign-status-filter'); if (f) f.value = '';
      applyCampaignsFilterChange();
      return;
    }
    const pauseBtn = e.target.closest('.broadcast-pause-btn');
    const resumeBtn = e.target.closest('.broadcast-resume-btn');
    const viewBtn = e.target.closest('.broadcast-view-btn');
    if (viewBtn) {
      openBroadcastDetail(viewBtn.dataset.broadcastId);
      return;
    }
    const timeBtn = e.target.closest('.broadcast-time-btn');
    if (timeBtn) { openCampaignTime(timeBtn.dataset.broadcastId); return; }
    const sendNowBtn = e.target.closest('.broadcast-send-now-btn');
    const cancelBtn = e.target.closest('.broadcast-cancel-btn');
    if (sendNowBtn || cancelBtn) {
      const b = state.broadcasts.find((x) => x.id === (sendNowBtn || cancelBtn).dataset.broadcastId);
      if (!b) return;
      const people = `${Number(b.recipientCount).toLocaleString('en-IN')} ${Number(b.recipientCount) === 1 ? 'contact' : 'contacts'}`;
      showConfirm(sendNowBtn ? {
        title: 'Send this campaign now?', confirmLabel: 'Send now', danger: false,
        body: `<p>"${esc(b.title)}" starts sending to ${people} right away.</p>`,
        onConfirm: () => campaignScheduleAction(`${b.id}/send-now`, { method: 'POST' }, 'Campaign started.').catch(reportError),
      } : {
        title: 'Cancel this campaign?', confirmLabel: 'Cancel campaign',
        body: `<p>"${esc(b.title)}" will not be sent. To send it later you need to create it again.</p>`,
        onConfirm: () => campaignScheduleAction(`${b.id}/cancel`, { method: 'POST' }, 'Campaign cancelled. Nothing was sent.').catch(reportError),
      });
      return;
    }
    const btn = pauseBtn || resumeBtn;
    if (!btn) return;
    const action = pauseBtn ? 'pause' : 'resume';
    try {
      await authFetch(`/api/broadcasts/${btn.dataset.broadcastId}/${action}`, { method: 'POST' });
      await refreshBroadcasts();
      renderBroadcasts();
    } catch (err) {
      reportError(err);
    }
  });

  // Refreshes the list either way: after a 409 it shows what really happened.
  async function campaignScheduleAction(path, options, done) {
    try {
      await authFetch(`/api/broadcasts/${path}`, options);
      showToast(done, 'success');
    } finally {
      await refreshBroadcasts().then(renderBroadcasts).catch(() => {});
    }
  }

  let campaignTimeId = null;
  function openCampaignTime(id) {
    const b = state.broadcasts.find((x) => x.id === id);
    if (!b) return;
    campaignTimeId = id;
    const input = document.getElementById('campaign-time-input');
    setCampaignTimeInput(input, b.status === 'Scheduled' ? new Date(b.scheduledAt).getTime() : nextTenAm());
    document.getElementById('campaign-time-night').textContent = campaignNightNote(input.value);
    document.getElementById('campaign-time-error').textContent = '';
    document.getElementById('modal-campaign-time').classList.add('open');
  }
  document.getElementById('campaign-time-input')?.addEventListener('input', (e) => {
    document.getElementById('campaign-time-night').textContent = campaignNightNote(e.target.value);
    document.getElementById('campaign-time-error').textContent = '';
  });
  document.getElementById('campaign-time-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = document.getElementById('campaign-time-input').value;
    const errorEl = document.getElementById('campaign-time-error');
    errorEl.textContent = campaignTimeProblem(value) || '';
    if (errorEl.textContent) return;
    const restore = withSubmitLoading(e.target, 'Saving…');
    try {
      const scheduledAt = fromIstInput(value);
      await campaignScheduleAction(`${campaignTimeId}/schedule`, { method: 'PATCH', body: JSON.stringify({ scheduledAt }) }, `Now sends ${campaignTimeText(scheduledAt)}.`);
      document.getElementById('modal-campaign-time').classList.remove('open');
    } catch (err) {
      errorEl.textContent = err.message;
    } finally {
      restore();
    }
  });

  // --- Broadcast detail (PLAN.md item 28) ---
  // "Delivered" only ever means Meta reported it delivered - WhatsApp only
  // sends a read receipt when the recipient has read receipts turned on, so
  // "delivered, not read" genuinely means "we don't know if they've read it,"
  // not "they haven't." Labels below say so explicitly rather than implying
  // delivered-but-unread is a known state.
  const BROADCAST_STATUS_LABELS = {
    pending: 'Pending', sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed', skipped: 'Skipped',
  };
  const BROADCAST_STATUS_BADGES = {
    pending: 'badge-neutral', sent: 'badge-info', delivered: 'badge-info',
    read: 'badge-success', failed: 'badge-danger', skipped: 'badge-warning',
  };

  let broadcastDetailState = null; // { id, meta, recipients } - set on open, cleared on close.

  async function openBroadcastDetail(broadcastId) {
    const modal = document.getElementById('modal-broadcast-detail');
    if (!modal) return;
    document.getElementById('broadcast-detail-title').textContent = 'Loading…';
    document.getElementById('broadcast-detail-strip').innerHTML = '';
    document.getElementById('broadcast-detail-recipients-body').innerHTML = '';
    document.getElementById('broadcast-detail-status-filter').value = '';
    document.getElementById('broadcast-detail-search').value = '';
    modal.classList.add('open');
    try {
      const [meta, recipients] = await Promise.all([
        authFetch(`/api/broadcasts/${broadcastId}`),
        authFetch(`/api/broadcasts/${broadcastId}/recipients`),
      ]);
      broadcastDetailState = { id: broadcastId, meta, recipients };
      renderBroadcastDetail();
      loadFollowUp(broadcastId);
    } catch (err) {
      modal.classList.remove('open');
      reportError(err);
    }
  }

  // Follow-up groups (campaign-follow-up.md). The server makes a contact list
  // of the chosen group; New Campaign opens with it selected.
  const FOLLOW_UP_GROUPS = [
    ['read_no_reply', 'Read it, no reply'], ['not_seen', 'Delivered, not seen'], ['replied', 'Replied'],
    ['tapped', 'Tapped a button'], ['failed', 'Not reached'],
  ];

  async function loadFollowUp(broadcastId) {
    const row = document.getElementById('broadcast-follow-up');
    row.hidden = true;
    try {
      const { counts, hasButtons } = await authFetch(`/api/broadcasts/${broadcastId}/follow-up`);
      if (broadcastDetailState?.id !== broadcastId) return; // another campaign was opened meanwhile
      const groups = FOLLOW_UP_GROUPS.filter(([key]) => key !== 'tapped' || hasButtons);
      const select = document.getElementById('broadcast-follow-up-group');
      select.innerHTML = groups.map(([key, label]) => `<option value="${key}"${counts[key] ? '' : ' disabled'}>${label} (${counts[key].toLocaleString('en-IN')})</option>`).join('');
      const first = groups.find(([key]) => counts[key]);
      if (first) select.value = first[0];
      row.hidden = !first; // nobody to follow up with yet
    } catch (err) {
      reportError(err);
    }
  }

  document.getElementById('broadcast-follow-up-btn')?.addEventListener('click', async (e) => {
    if (!broadcastDetailState) return;
    const btn = e.currentTarget;
    const { id, meta } = broadcastDetailState;
    btn.disabled = true;
    try {
      const { list } = await authFetch(`/api/broadcasts/${id}/follow-up`, {
        method: 'POST', body: JSON.stringify({ outcome: document.getElementById('broadcast-follow-up-group').value }),
      });
      document.getElementById('modal-broadcast-detail').classList.remove('open');
      broadcastDetailState = null;
      await openNewCampaign({ listId: list.id, name: `Follow-up: ${meta.title}` });
    } catch (err) {
      reportError(err);
    } finally {
      btn.disabled = false;
    }
  });

  function renderBroadcastDetail() {
    if (!broadcastDetailState) return;
    const { meta } = broadcastDetailState;
    document.getElementById('broadcast-detail-title').textContent = meta.title;

    const audience = meta.contact_list_id ? 'Contact list' : meta.segment_id ? 'Segment' : (state.tagsById[meta.tag_id]?.name || 'Everyone');
    const metaItems = [
      { label: 'Template', value: meta.template_name || '-' },
      { label: 'Audience', value: `${audience} (${meta.recipient_count.toLocaleString()})` },
      { label: 'Status', value: meta.status_reason ? `${meta.status}: ${meta.status_reason}` : meta.status },
      ...(meta.scheduled_at ? [{ label: 'Send time', value: campaignTimeText(meta.scheduled_at) }] : []),
      { label: 'Created', value: (meta.created_at || '').toString().slice(0, 16).replace('T', ' ') || '-' },
    ];
    document.getElementById('broadcast-detail-meta').innerHTML = metaItems.map((item) => `
      <div class="broadcast-meta-item">
        <div class="broadcast-meta-label">${esc(item.label)}</div>
        <div class="broadcast-meta-value" title="${esc(item.value)}">${esc(item.value)}</div>
      </div>
    `).join('');

    // One-line answer + outcome bar (chart-placement.md, Campaign detail).
    // Counts are exclusive (each recipient at their furthest stage), so the
    // parts add up; opted-out skips are said in a note, not drawn.
    {
      const reached = meta.recipient_count - (meta.skipped_count || 0);
      const answerEl = document.getElementById('broadcast-detail-answer');
      const noteEl = document.getElementById('broadcast-detail-outcome-note');
      // The API's counts are running totals (sent includes delivered, which
      // includes read), so each part of the bar is the difference.
      const notSeen = Math.max(0, (meta.delivered_count || 0) - (meta.read_count || 0));
      const onTheWay = Math.max(0, reached - (meta.delivered_count || 0) - (meta.failed_count || 0));
      if (answerEl) {
        answerEl.textContent = !reached ? 'Nobody has been sent this campaign yet.'
          : reached < 20 ? `Sent to ${reached.toLocaleString('en-IN')} ${reached === 1 ? 'person' : 'people'} - too few to judge.`
            : `${window.WasiCharts ? window.WasiCharts.share(meta.read_count, reached) : ''} people saw it.`;
      }
      if (noteEl) {
        noteEl.hidden = !meta.skipped_count;
        noteEl.textContent = meta.skipped_count ? `${meta.skipped_count.toLocaleString('en-IN')} ${meta.skipped_count === 1 ? 'person was' : 'people were'} skipped (opted out or recently messaged).` : '';
      }
      const outcomeEl = document.getElementById('broadcast-detail-outcome');
      if (outcomeEl && !reached) outcomeEl.innerHTML = '';
      if (outcomeEl && reached && window.WasiCharts) {
        window.WasiCharts.mount(outcomeEl, 'segmented', {
          title: `${meta.title}: what happened`, unit: 'People',
          parts: [
            { name: 'Saw it', value: meta.read_count || 0, color: '--chart-ord-3' },
            { name: 'Delivered, not seen yet', value: notSeen, color: '--chart-ord-2' },
            { name: 'On the way', value: onTheWay, color: '--chart-ord-1', ink: '--text' },
            { name: 'Did not reach', value: meta.failed_count || 0, color: '--chart-fail' },
          ].filter((part) => part.value > 0),
        });
      }
    }

    // Layout/spacing only follows the AiSensy reference (large percentage,
    // count beneath, a plain horizontal row) - colors stay this app's own
    // neutral card style (--color-heading/--text-muted/--border-light),
    // never the reference's own palette.
    const total = meta.recipient_count || 0;
    const pct = (n) => (total > 0 ? `${Math.round((n / total) * 1000) / 10}%` : '0%');
    const buckets = [
      { key: 'sent', label: 'Sent', count: meta.sent_count },
      { key: 'delivered', label: 'Delivered', count: meta.delivered_count, note: 'Only counts a real delivery receipt from Meta. A contact with read receipts off can still be "Delivered" forever - that\'s expected, not a failure to read.' },
      { key: 'read', label: 'Read', count: meta.read_count, note: 'Only reported when the recipient has read receipts turned on - "Delivered but not Read" means unknown, not unread.' },
      { key: 'failed', label: 'Failed', count: meta.failed_count },
      { key: 'skipped', label: 'Skipped', count: meta.skipped_count },
    ];
    if (meta.pending_count > 0) {
      buckets.unshift({ key: 'pending', label: 'Pending', count: meta.pending_count });
    }
    document.getElementById('broadcast-detail-strip').innerHTML = buckets.map((b) => {
      const title = b.note ? ` title="${esc(b.note)}"` : '';
      return `
        <div class="broadcast-stat-block"${title}>
          <div class="broadcast-stat-label">${esc(b.label)}</div>
          <div class="broadcast-stat-value">${pct(b.count)}</div>
          <div class="broadcast-stat-count">${b.count.toLocaleString()}</div>
        </div>
      `;
    }).join('');

    renderBroadcastDetailRecipients();
  }

  function renderBroadcastDetailRecipients() {
    if (!broadcastDetailState) return;
    const statusFilter = document.getElementById('broadcast-detail-status-filter').value;
    const search = document.getElementById('broadcast-detail-search').value.trim().toLowerCase();
    const rows = broadcastDetailState.recipients.filter((r) => {
      if (statusFilter && r.status !== statusFilter) return false;
      if (search && !((r.name || '').toLowerCase().includes(search) || (r.phone || '').toLowerCase().includes(search))) return false;
      return true;
    });

    const tbody = document.getElementById('broadcast-detail-recipients-body');
    const emptyEl = document.getElementById('broadcast-detail-empty');
    const card = document.querySelector('.broadcast-recipients-card .modal-inner-scroll');
    if (rows.length === 0) {
      tbody.innerHTML = '';
      if (card) card.style.display = 'none';
      emptyEl.style.display = 'block';
      return;
    }
    if (card) card.style.display = '';
    emptyEl.style.display = 'none';
    tbody.innerHTML = rows.map((r) => {
      const badgeCls = BROADCAST_STATUS_BADGES[r.status] || 'badge-neutral';
      const label = BROADCAST_STATUS_LABELS[r.status] || r.status;
      const when = r.at ? new Date(r.at).toLocaleString() : '-';
      const reason = r.reason ? `<span title="${esc(r.reason)}">${esc(r.reason)}</span>` : '-';
      return `
        <tr>
          <td data-label="Name">${esc(r.name || '-')}</td>
          <td data-label="Phone">${esc(phoneLabel(r.phone) || '-')}</td>
          <td data-label="Status"><span class="badge ${badgeCls}">${esc(label)}</span></td>
          <td data-label="When">${esc(when)}</td>
          <td data-label="Reason" class="broadcast-recipient-reason">${reason}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('broadcast-detail-status-filter')?.addEventListener('change', renderBroadcastDetailRecipients);
  document.getElementById('broadcast-detail-search')?.addEventListener('input', renderBroadcastDetailRecipients);
  document.getElementById('broadcast-detail-export-btn')?.addEventListener('click', async () => {
    if (!broadcastDetailState) return;
    // Not a plain window.open/link - this app authenticates with a Bearer
    // token from localStorage (authFetch), not a cookie, so a bare
    // navigation to this URL would carry no auth and 401. authFetch itself
    // can't be reused as-is either (it always calls res.json()), so this
    // fetches the CSV directly with the same Authorization header, then
    // saves it via a throwaway object URL + <a download> - the standard way
    // to turn a fetched blob into a real file save with no server-side
    // signed-URL mechanism needed just for this one button.
    const statusFilter = document.getElementById('broadcast-detail-status-filter').value || 'failed';
    const token = localStorage.getItem('client_token');
    try {
      const res = await fetch(`${API_BASE}/api/broadcasts/${broadcastDetailState.id}/recipients/export?status=${encodeURIComponent(statusFilter)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${broadcastDetailState.meta.title.replace(/[^a-z0-9]+/gi, '_').toLowerCase() || 'broadcast'}_${statusFilter}_recipients.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      reportError(err);
    }
  });
  document.querySelector('#modal-broadcast-detail [data-close-modal]')?.addEventListener('click', () => {
    broadcastDetailState = null;
  });

  // --- Automation Rules ---
  // Rules | Flows tabs share one header. Only fields the API already returns
  // are shown (rule: title/trigger/action/flow_id/status/created_at;
  // flow: name/status/updated_at). A flow's "trigger" is derived from the
  // rule(s) that start it - a flow has no trigger column of its own.
  const automationView = { tab: 'rules', loadState: 'ready' };

  function formatAutomationDate(iso) {
    if (!iso) return '-';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '-' : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function automationStateRow(colspan, inner) {
    return `<tr class="automation-state-row"><td colspan="${colspan}">${inner}</td></tr>`;
  }

  function automationLoadingRows(colspan) {
    return [60, 45, 55].map((w) =>
      `<tr class="automation-skeleton-row"><td colspan="${colspan}"><span class="skeleton sk-title" style="width:${w}%;"></span></td></tr>`).join('');
  }

  function automationErrorRow(colspan, what) {
    return automationStateRow(colspan, `
      <div class="error-state">
        <div>Couldn't load your ${what}.</div>
        <button type="button" class="btn-secondary" id="automation-retry-btn">Try again</button>
      </div>`);
  }

  function setAutomationTab(tab) {
    automationView.tab = ['flows', 'sequences'].includes(tab) ? tab : 'rules';
    document.querySelectorAll('.automation-tab').forEach((btn) => {
      const active = btn.dataset.automationTab === automationView.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    const rulesPanel = document.getElementById('automation-panel-rules');
    const flowsPanel = document.getElementById('automation-panel-flows');
    if (rulesPanel) rulesPanel.hidden = automationView.tab !== 'rules';
    if (flowsPanel) flowsPanel.hidden = automationView.tab !== 'flows';
    const sequencesPanel = document.getElementById('automation-panel-sequences');
    if (sequencesPanel) sequencesPanel.hidden = automationView.tab !== 'sequences';
    const sequenceBtn = document.getElementById('open-create-sequence-btn');
    if (sequenceBtn) sequenceBtn.hidden = automationView.tab !== 'sequences';
    if (automationView.tab === 'sequences') refreshSequences().then(renderSequencesList);
    // One primary action in the header at a time, matching the active tab.
    const ruleBtn = document.getElementById('open-create-rule-modal');
    const flowBtn = document.getElementById('open-create-bot-flow-btn');
    if (ruleBtn) ruleBtn.hidden = automationView.tab !== 'rules';
    if (flowBtn) flowBtn.hidden = automationView.tab !== 'flows';
    const aiBtn = document.getElementById('open-ai-flow-builder-btn');
    if (aiBtn) aiBtn.hidden = automationView.tab !== 'flows' || !state.aiFlowBuilder?.enabled || !hasWhatsapp();
    if (automationView.tab === 'flows' && !state.aiFlowBuilder) loadAiFlowBuilderStatus();
  }

  document.querySelectorAll('.automation-tab').forEach((btn) => {
    btn.addEventListener('click', () => setAutomationTab(btn.dataset.automationTab));
  });
  document.querySelector('.automation-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const tabs = [...document.querySelectorAll('.automation-tab:not([hidden])')];
    const next = tabs[(tabs.indexOf(document.activeElement) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    if (!next) return;
    next.focus();
    setAutomationTab(next.dataset.automationTab);
  });

  function reloadAutomationWithState() {
    if (!state.automationRules.length && !state.flows.length) {
      automationView.loadState = 'loading';
      renderAutomation();
      renderFlowsList();
    }
    return Promise.all([refreshAutomationRules(), refreshFlows(), refreshSequences()]).then(() => {
      automationView.loadState = 'ready';
    }).catch(() => {
      if (!state.automationRules.length && !state.flows.length) automationView.loadState = 'error';
    }).then(() => {
      if (state.currentView === 'automation') { renderAutomation(); renderFlowsList(); }
    });
  }

  document.getElementById('view-automation')?.addEventListener('click', (e) => {
    if (e.target.closest('#automation-retry-btn')) { reloadAutomationWithState(); return; }
    if (e.target.closest('#automation-empty-create-rule')) { document.getElementById('open-create-rule-modal')?.click(); return; }
    if (e.target.closest('#automation-empty-create-flow')) { document.getElementById('open-create-bot-flow-btn')?.click(); }
  });

  // ---- Sequences (mc-5, build-docs/features/mc-5-sequences.md) ----
  // A failed load keeps what we had; the tab shows it and saving still works.
  async function refreshSequences() {
    try { state.sequences = await authFetch('/api/sequences'); } catch { state.sequences = state.sequences || []; }
  }

  const SEQUENCE_STATUS = {
    draft: ['Draft', 'badge-neutral'], active: ['On', 'badge-success'],
    paused: ['Paused', 'badge-warning'], archived: ['Archived', 'badge-neutral'],
  };
  const sequenceBadge = (status) => {
    const [label, cls] = SEQUENCE_STATUS[status] || [status, 'badge-neutral'];
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  };

  function renderSequencesList() {
    const body = document.getElementById('sequences-grid');
    if (!body) return;
    const list = state.sequences || [];
    if (!list.length) {
      body.innerHTML = automationStateRow(5, `
        <div class="empty-state">
          <i data-lucide="calendar-clock" class="empty-icon"></i>
          <div class="empty-title">No sequences yet</div>
          <div>Send a series of approved templates over days, for example day 1, day 3 and day 7 after someone joins.</div>
          <div class="empty-why">Follow-ups go out on time for every contact, without a campaign each day.</div>
          <button type="button" class="btn-primary btn-auto" id="sequence-empty-create">Create your first sequence</button>
        </div>`);
      document.getElementById('sequence-empty-create')?.addEventListener('click', () => openSequenceEditor(null));
      refreshIcons();
      return;
    }
    body.innerHTML = list.map((q) => `
      <tr class="automation-rule-row" data-sequence-id="${esc(q.id)}" tabindex="0" aria-label="Open sequence ${esc(q.name)}">
        <td data-label="Sequence"><span class="automation-name">${esc(q.name)}</span></td>
        <td data-label="Steps">${Number(q.step_count) || 0}</td>
        <td data-label="In progress">${Number(q.active_count) || 0}</td>
        <td data-label="Completed">${Number(q.completed_count) || 0}</td>
        <td data-label="Status">${sequenceBadge(q.status)}</td>
      </tr>`).join('');
    body.querySelectorAll('[data-sequence-id]').forEach((row) => {
      row.addEventListener('click', () => openSequenceEditor(row.dataset.sequenceId));
      row.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); }
      });
    });
    refreshIcons();
  }

  let editingSequence = null;

  function sequenceTemplateParams(template) {
    if (!template) return [];
    const params = extractTemplateParams(template.body || '');
    if (template.header_type === 'TEXT' && template.header_content) {
      extractTemplateParams(template.header_content).forEach((p) => { if (!params.includes(p)) params.push(p); });
    }
    return params;
  }

  // One {{param}} row: contact name / phone, a contact field, or a fixed value.
  function sequenceParamRowHtml(param, mapping) {
    const value = !mapping ? 'contact_field:name'
      : mapping.source === 'static' ? 'static'
      : mapping.source === 'contact_attribute' ? `attribute:${mapping.attributeId}`
      : `contact_field:${mapping.field}`;
    const attrOptions = (state.contactAttributes || []).map((a) =>
      `<option value="attribute:${esc(a.id)}" ${value === `attribute:${a.id}` ? 'selected' : ''}>Field: ${esc(a.name)}</option>`).join('');
    return `
      <div class="form-group param-map-row" data-param="${esc(param)}">
        <label class="form-label">{{${esc(param)}}}</label>
        <select class="form-input param-map-source" aria-label="Value for {{${esc(param)}}}">
          <option value="contact_field:name" ${value === 'contact_field:name' ? 'selected' : ''}>Contact Name</option>
          <option value="contact_field:phone" ${value === 'contact_field:phone' ? 'selected' : ''}>Contact Phone</option>
          ${attrOptions}
          <option value="static" ${value === 'static' ? 'selected' : ''}>Static Value</option>
        </select>
        <input type="text" class="form-input param-map-static-value mt-2" aria-label="Fixed value for {{${esc(param)}}}" placeholder="Value" value="${esc(mapping?.source === 'static' ? mapping.value || '' : '')}" ${value === 'static' ? '' : 'hidden'} />
      </div>`;
  }

  function sequenceStepHtml(step, index) {
    const minutes = Number(step.delay_minutes) || 0;
    const templates = state.templates.filter((t) => t.status === 'approved' || t.name === step.template_name);
    const hours = (sel) => Array.from({ length: 25 }, (_, h) => h).filter((h) => (sel === 'start' ? h < 24 : h > 0))
      .map((h) => `<option value="${h}" ${Number(step[sel === 'start' ? 'window_start_hour' : 'window_end_hour']) === h && step.window_start_hour != null ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('');
    return `
      <div class="sequence-step" data-step-index="${index}">
        <div class="sequence-step-head"><strong>Step ${index + 1}</strong>
          <button type="button" class="link-btn link-danger sequence-step-remove" aria-label="Remove step ${index + 1}">Remove</button></div>
        <div class="sequence-step-delay">
          <span>Wait</span>
          <input type="number" class="form-input sequence-delay-days" min="0" max="365" value="${Math.floor(minutes / 1440)}" aria-label="Step ${index + 1} wait days" />
          <span>days</span>
          <input type="number" class="form-input sequence-delay-hours" min="0" max="23" value="${Math.floor((minutes % 1440) / 60)}" aria-label="Step ${index + 1} wait hours" />
          <span>hours ${index === 0 ? 'after joining' : 'after the previous step'}</span>
        </div>
        <div class="form-group">
          <label class="form-label" for="sequence-template-${index}">Template</label>
          <select id="sequence-template-${index}" class="form-input sequence-template">
            <option value="">Choose an approved template…</option>
            ${templates.map((t) => `<option value="${esc(t.name)}" ${t.name === step.template_name ? 'selected' : ''}>${esc(t.name)}${t.status === 'approved' ? '' : ` (${esc(t.status)})`}</option>`).join('')}
          </select>
        </div>
        <div class="sequence-params"></div>
        <div class="sequence-step-delay">
          <label class="form-label" for="sequence-window-start-${index}">Send</label>
          <select id="sequence-window-start-${index}" class="form-input sequence-window-start">
            <option value="" ${step.window_start_hour == null ? 'selected' : ''}>Any time</option>${hours('start')}
          </select>
          <span>to</span>
          <select class="form-input sequence-window-end" aria-label="Step ${index + 1} send window end" ${step.window_start_hour == null ? 'disabled' : ''}>${hours('end')}</select>
          <span>India time</span>
        </div>
      </div>`;
  }

  function renderSequenceStepParams(stepEl, mappings) {
    const template = state.templates.find((t) => t.name === stepEl.querySelector('.sequence-template').value);
    const params = sequenceTemplateParams(template);
    const box = stepEl.querySelector('.sequence-params');
    box.innerHTML = params.map((p) => sequenceParamRowHtml(p, mappings?.[p])).join('');
    box.querySelectorAll('.param-map-source').forEach((sel) => sel.addEventListener('change', () => {
      sel.closest('.param-map-row').querySelector('.param-map-static-value').hidden = sel.value !== 'static';
    }));
  }

  function collectSequenceSteps() {
    return [...document.querySelectorAll('#sequence-steps .sequence-step')].map((el) => {
      const days = Math.max(0, parseInt(el.querySelector('.sequence-delay-days').value, 10) || 0);
      const hrs = Math.max(0, parseInt(el.querySelector('.sequence-delay-hours').value, 10) || 0);
      const param_mappings = {};
      el.querySelectorAll('.param-map-row').forEach((row) => {
        const v = row.querySelector('.param-map-source').value;
        if (v === 'static') param_mappings[row.dataset.param] = { source: 'static', value: row.querySelector('.param-map-static-value').value.trim() };
        else if (v.startsWith('attribute:')) param_mappings[row.dataset.param] = { source: 'contact_attribute', attributeId: v.slice(10) };
        else param_mappings[row.dataset.param] = { source: 'contact_field', field: v.split(':')[1] };
      });
      const start = el.querySelector('.sequence-window-start').value;
      return {
        delay_minutes: days * 1440 + hrs * 60,
        template_name: el.querySelector('.sequence-template').value,
        param_mappings,
        window_start_hour: start === '' ? null : Number(start),
        window_end_hour: start === '' ? null : Number(el.querySelector('.sequence-window-end').value),
      };
    });
  }

  function drawSequenceSteps(steps) {
    const box = document.getElementById('sequence-steps');
    box.innerHTML = steps.length ? steps.map(sequenceStepHtml).join('') : '<p class="form-hint">No steps yet. Add the first message.</p>';
    box.querySelectorAll('.sequence-step').forEach((el, i) => {
      renderSequenceStepParams(el, steps[i].param_mappings);
      el.querySelector('.sequence-template').addEventListener('change', () => renderSequenceStepParams(el, null));
      el.querySelector('.sequence-window-start').addEventListener('change', (e) => {
        const end = el.querySelector('.sequence-window-end');
        end.disabled = e.target.value === '';
        if (!end.disabled && Number(end.value) <= Number(e.target.value)) end.value = String(Math.min(24, Number(e.target.value) + 1));
      });
      el.querySelector('.sequence-step-remove').addEventListener('click', () => {
        const current = collectSequenceSteps();
        current.splice(i, 1);
        drawSequenceSteps(current);
      });
    });
    refreshIcons();
  }

  const ENROLMENT_STATUS = { active: 'In progress', paused: 'Paused', completed: 'Completed', stopped: 'Stopped' };

  async function loadSequenceEnrolments(sequenceId) {
    const wrap = document.getElementById('sequence-enrolments-wrap');
    const box = document.getElementById('sequence-enrolments');
    wrap.hidden = false;
    box.innerHTML = '<p class="form-hint">Loading…</p>';
    let rows;
    try { rows = await authFetch(`/api/sequences/${encodeURIComponent(sequenceId)}/enrolments`); } catch (err) {
      box.innerHTML = `<p class="form-hint form-hint-warning">Couldn't load contacts: ${esc(err.message)}</p>`;
      return;
    }
    if (!rows.length) { box.innerHTML = '<p class="form-hint">No one has joined yet. Add contacts from a flow step or the Contacts page.</p>'; return; }
    box.innerHTML = `<table class="data-table stack-mobile"><thead><tr><th>Contact</th><th>Status</th><th>Progress</th><th>Next</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${rows.map((r) => `
      <tr data-enrolment-id="${esc(r.id)}" data-contact-id="${esc(r.contact_id)}">
        <td data-label="Contact">${esc(r.contact_name || phoneLabel(r.contact_phone))}<div class="text-muted">${esc(phoneLabel(r.contact_phone))}</div></td>
        <td data-label="Status">${esc(ENROLMENT_STATUS[r.status] || r.status)}${r.reason ? `<div class="text-muted">${esc(r.reason)}</div>` : ''}</td>
        <td data-label="Progress">${Number(r.sent_count) || 0} of ${Number(r.step_count) || 0} sent</td>
        <td data-label="Next">${r.status === 'active' && r.next_due_at ? esc(new Date(r.next_due_at).toLocaleString()) : '-'}</td>
        <td data-label="Actions">${r.status === 'paused' ? '<button type="button" class="link-btn" data-enrolment-resume>Resume</button> ' : ''}${['active', 'paused'].includes(r.status) ? '<button type="button" class="link-btn link-danger" data-enrolment-remove>Remove</button>' : ''}</td>
      </tr>`).join('')}</tbody></table>`;
    box.querySelectorAll('[data-enrolment-resume]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await authFetch(`/api/sequences/enrolments/${encodeURIComponent(btn.closest('tr').dataset.enrolmentId)}/resume`, { method: 'POST' });
        showToast('Resumed - the step will be tried again shortly.', 'success');
        loadSequenceEnrolments(sequenceId);
      } catch (err) { reportError(err); }
    }));
    box.querySelectorAll('[data-enrolment-remove]').forEach((btn) => btn.addEventListener('click', async () => {
      try {
        await authFetch(`/api/sequences/${encodeURIComponent(sequenceId)}/unenrol`, {
          method: 'POST', body: JSON.stringify({ contactIds: [btn.closest('tr').dataset.contactId] }),
        });
        loadSequenceEnrolments(sequenceId);
      } catch (err) { reportError(err); }
    }));
  }

  async function openSequenceEditor(id) {
    document.getElementById('sequence-form').reset();
    if (!state.templates.length) await refreshTemplates().catch(() => {});
    try {
      editingSequence = id ? await authFetch(`/api/sequences/${encodeURIComponent(id)}`) : { id: null, name: '', status: 'draft', steps: [] };
    } catch (err) { reportError(err); return; }
    document.getElementById('sequence-modal-title').textContent = id ? editingSequence.name : 'New Sequence';
    document.getElementById('sequence-name').value = editingSequence.name || '';
    document.getElementById('sequence-status').value = editingSequence.status;
    document.getElementById('sequence-delete-btn').hidden = !id;
    drawSequenceSteps(editingSequence.steps);
    if (id) loadSequenceEnrolments(id); else document.getElementById('sequence-enrolments-wrap').hidden = true;
    document.getElementById('modal-sequence').classList.add('open');
  }

  document.getElementById('open-create-sequence-btn')?.addEventListener('click', () => openSequenceEditor(null));
  document.getElementById('sequence-add-step')?.addEventListener('click', () => {
    const steps = collectSequenceSteps();
    steps.push({ delay_minutes: steps.length ? 2 * 1440 : 0, template_name: '', param_mappings: {}, window_start_hour: null, window_end_hour: null });
    drawSequenceSteps(steps);
  });
  document.getElementById('sequence-delete-btn')?.addEventListener('click', () => {
    if (!editingSequence?.id) return;
    showConfirm({
      title: `Delete "${editingSequence.name}"?`,
      body: 'Everyone in it stops getting its messages, and its history is removed. To stop it but keep the history, set it to Archived.',
      confirmLabel: 'Delete sequence',
      onConfirm: async () => {
        try {
          await authFetch(`/api/sequences/${encodeURIComponent(editingSequence.id)}`, { method: 'DELETE' });
          document.getElementById('modal-sequence').classList.remove('open');
          await refreshSequences();
          renderSequencesList();
          showToast('Sequence deleted', 'success');
        } catch (err) { reportError(err); }
      },
    });
  });
  document.getElementById('sequence-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('sequence-name').value.trim();
    const status = document.getElementById('sequence-status').value;
    const steps = collectSequenceSteps();
    if (!name) return;
    if (steps.some((st) => !st.template_name)) { showToast('Choose a template for every step.', 'error'); return; }
    const restore = withSubmitLoading(e.target, 'Saving…');
    try {
      let id = editingSequence?.id;
      if (!id) id = (await authFetch('/api/sequences', { method: 'POST', body: JSON.stringify({ name }) })).id;
      editingSequence = { ...(editingSequence || {}), id };
      if (status !== 'archived') {
        await authFetch(`/api/sequences/${encodeURIComponent(id)}/steps`, { method: 'PUT', body: JSON.stringify({ steps }) });
      }
      // Status last, so turning it on is checked against the saved steps.
      await authFetch(`/api/sequences/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name, status }) });
      document.getElementById('modal-sequence').classList.remove('open');
      await refreshSequences();
      renderSequencesList();
      showToast('Sequence saved', 'success');
    } catch (err) {
      reportError(err, { title: "Couldn't save the sequence" });
      await refreshSequences();
      renderSequencesList();
    } finally {
      restore();
    }
  });

  function renderAutomation() {
    const body = document.getElementById('automation-rules-grid');
    if (!body) return;

    if (automationView.loadState === 'loading') { body.innerHTML = automationLoadingRows(5); return; }
    if (automationView.loadState === 'error') { body.innerHTML = automationErrorRow(5, 'rules'); return; }
    if (!state.automationRules.length) {
      body.innerHTML = automationStateRow(5, `
        <div class="empty-state">
          <i data-lucide="zap" class="empty-icon"></i>
          <div class="empty-title">No rules yet</div>
          <div>Create a keyword rule to auto-reply, or start a flow when someone messages you.</div>
          <div class="empty-why">Customers get an answer straight away, even when nobody is online.</div>
          <button type="button" class="btn-primary btn-auto" id="automation-empty-create-rule">Create your first rule</button>
        </div>`);
      refreshIcons();
      return;
    }

    body.innerHTML = state.automationRules.map((rule) => {
      const flow = rule.flow_id ? state.flows.find((f) => f.id === rule.flow_id) : null;
      const flowName = rule.flow_id ? (flow?.name || 'Unknown flow') : null;
      const flowWarning = rule.flow_id ? ruleFlowWarning(flow) : '';
      const responds = rule.flow_id
        ? `<span class="automation-target"><i data-lucide="workflow" class="icon-14"></i> Starts flow: <strong>${esc(flowName)}</strong></span>${flowWarning ? `<span class="badge badge-warning automation-flow-warning">${esc(flowWarning)}</span>` : ''}`
        : `<span class="automation-reply" title="${esc(rule.action || '')}">${esc(rule.action || '')}</span>`;
      // automationEngine runs only rules whose status is exactly 'Enabled'.
      const isEnabled = rule.status === 'Enabled';
      return `
        <tr class="automation-rule-row" data-rule-id="${esc(rule.id)}" tabindex="0" aria-label="Open rule ${esc(rule.title)}">
          <td data-label="Rule"><span class="automation-name" title="${esc(rule.title)}">${esc(rule.title)}</span></td>
          <td data-label="Trigger">${ruleTriggerCell(rule)}</td>
          <td data-label="Responds with">${responds}</td>
          <td data-label="Status">
            <label class="wasi-toggle" title="${isEnabled ? 'Disable' : 'Enable'} this rule">
              <input type="checkbox" data-rule-toggle="${esc(rule.id)}" ${isEnabled ? 'checked' : ''} aria-label="${esc(rule.title)} enabled" />
              <span class="wasi-toggle-label">${isEnabled ? 'Enabled' : 'Disabled'}</span>
            </label>
          </td>
          <td data-label="Created" class="automation-date">${esc(formatAutomationDate(rule.created_at))}</td>
        </tr>`;
    }).join('');
    body.querySelectorAll('[data-rule-id]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('.wasi-toggle')) return;
        openRuleDrawer(state.automationRules.find((r) => r.id === row.dataset.ruleId));
      });
      row.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); }
      });
    });
    body.querySelectorAll('[data-rule-toggle]').forEach((input) => {
      input.addEventListener('change', () => setRuleStatus(input.dataset.ruleToggle, input.checked, input));
    });
    refreshIcons();
  }

  // A rule that starts a flow only does anything if that flow is active
  // (automationEngine checks flow.status === 'active'). Returns '' when fine.
  // MC-4: how a rule starts, as shown in the Automation list.
  const RULE_MATCH_LABELS = { exact: 'exact message', contains: 'anywhere' };
  function ruleTriggerCell(rule) {
    const type = rule.trigger_type || 'keyword';
    if (type === 'new_chat') return '<span class="automation-trigger"><i data-lucide="message-circle-plus" class="icon-14"></i> New chat</span>';
    if (type === 'intent') return `<span class="automation-trigger" title="${esc((rule.intent_examples || []).join(' / '))}"><i data-lucide="sparkles" class="icon-14"></i> Means: ${esc(rule.trigger || '')}</span>`;
    if (type === 'ad') return `<span class="automation-trigger" title="${esc(rule.ad_id ? `Ad ID ${rule.ad_id}` : 'Any Click-to-WhatsApp ad')}"><i data-lucide="megaphone" class="icon-14"></i> ${esc(rule.ad_id ? `Ad ${rule.ad_id}` : 'Any ad')}</span>`;
    if (type === 'qr_code') {
      return rule.qr_code_id
        ? `<span class="automation-trigger" title="${esc(rule.qr_message || '')}"><i data-lucide="qr-code" class="icon-14"></i> QR: ${esc(rule.qr_message || rule.qr_code || '')}</span>`
        : '<span class="badge badge-warning">QR code deleted</span>';
    }
    if (String(rule.trigger || '').trim() === '*') return '<span class="automation-trigger" title="Replies at most once per conversation every 24 hours, after keyword rules">* Any message</span>';
    const mode = RULE_MATCH_LABELS[rule.match_mode];
    return `<span class="automation-trigger">${esc(rule.trigger)}</span>${mode ? ` <span class="text-muted">(${esc(mode)})</span>` : ''}`;
  }

  function ruleFlowWarning(flow) {
    if (!flow) return 'Flow not found - this rule does nothing';
    if (flow.status !== 'active') return `Flow is ${flow.status} - this rule does nothing until it is activated`;
    return '';
  }

  // Enable/disable straight from the table. The switch is locked while the
  // PATCH is in flight and reverted if it fails, so it never shows a state
  // the server did not accept.
  async function setRuleStatus(ruleId, enabled, input) {
    input.disabled = true;
    try {
      const updated = await authFetch(`/api/automation-rules/${encodeURIComponent(ruleId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: enabled ? 'Enabled' : 'Disabled' }),
      });
      state.automationRules = state.automationRules.map((r) => (r.id === ruleId ? updated : r));
      showToast(`Rule ${enabled ? 'enabled' : 'disabled'}`, 'success');
      renderAutomation();
    } catch (err) {
      input.checked = !enabled;
      input.disabled = false;
      reportError(err);
    }
  }

  // --- Flows (step-list editor) ---
  // Client-side mirror of flowEngine.js's LEGAL_EDGE_TYPES_BY_NODE_TYPE -
  // same duplication reasoning as extractTemplateParams above (no-build-step
  // page, can't require() the server module). The server re-validates on
  // POST .../edges regardless; this only drives which options the "When"
  // dropdown offers, so a legal-but-wrong-looking option is never even shown.
  const FLOW_EDGE_TYPES_BY_NODE_TYPE = {
    send_interactive_buttons: ['button_id', 'keyword', 'default', 'timeout'],
    delay: ['always'],
    send_text: ['always'],
    send_template: ['always'],
    action: ['always'],
    end: [],
    capture_reply: ['always', 'timeout'],
    send_form: ['always', 'timeout'],
    condition: ['true', 'false'],
    send_media: ['always'],
    notify_team: ['always'],
    send_list: ['button_id', 'keyword', 'default', 'timeout'],
    randomizer: ['path'],
    go_to_flow: [],
    http_request: ['success', 'failure'],
    ask_whatsapp_number: ['always', 'timeout'],
    ai_step: ['path', 'default', 'always', 'failure'],
  };
  // mc-7a: an AI step's branches depend on its mode.
  const flowEdgeTypesFor = (node) => (node?.type === 'ai_step'
    ? (node.config?.mode === 'classify' ? ['path', 'default', 'failure'] : ['always', 'failure'])
    : FLOW_EDGE_TYPES_BY_NODE_TYPE[node?.type] || []);
  // WhatsApp-only steps, not offered in an Instagram flow (mc-6; the server's
  // flowValidation NOT_ON_INSTAGRAM is the real check), and the Instagram-only
  // step, not offered in a WhatsApp flow (mc-6b).
  const IG_HIDDEN_NODE_TYPES = new Set(['send_template', 'send_form', 'send_list', 'ai_step']);
  const WA_HIDDEN_NODE_TYPES = new Set(['ask_whatsapp_number']);
  const FLOW_EDGE_TYPE_LABELS = {
    always: 'Always (continues automatically)',
    button_id: 'A specific button is tapped',
    keyword: 'The reply matches a keyword',
    default: "Nothing else matched (fallback)",
    timeout: 'No reply arrives in time',
    true: 'Yes - the checks pass',
    false: 'No - the checks fail',
    path: 'A randomizer path is picked',
    success: 'The call succeeded',
    failure: 'The call failed',
  };
  const FLOW_NODE_TYPE_LABELS = {
    send_text: 'Send Text', send_interactive_buttons: 'Send Buttons', send_template: 'Send Template',
    delay: 'Delay', action: 'Action', end: 'End', capture_reply: 'Capture Reply', send_form: 'Send Form',
    condition: 'Condition', send_media: 'Send Media', send_list: 'Send List', randomizer: 'Randomizer',
    go_to_flow: 'Go to Flow', notify_team: 'Notify Team', http_request: 'Webhook',
    ask_whatsapp_number: 'Ask for WhatsApp number', ai_step: 'AI step',
  };
  // The same step can ask for an email (config.collect).
  const flowNodeLabel = (n) => (n?.config?.collect === 'email' ? 'Ask for email' : FLOW_NODE_TYPE_LABELS[n?.type] || n?.type);
  // mc-3: repeatable rows for list options and randomizer paths.
  function stepRowHtml(kind, row = {}) {
    if (kind === 'header') {
      return `<div class="step-row header-row row-gap mb-2">
        <input class="form-input header-row-name" maxlength="64" placeholder="Header name, e.g. Authorization" aria-label="Header name" value="${escapeHtml(row.name || '')}" />
        <input class="form-input header-row-value" type="password" autocomplete="off" maxlength="1000" placeholder="Value (stored encrypted)" aria-label="Header value" />
        <button type="button" class="link-btn link-danger step-row-remove" aria-label="Remove header"><i class="icon-14" data-lucide="x"></i></button></div>`;
    }
    if (kind === 'save') {
      const options = state.contactAttributes.map(a => `<option value="${a.id}">${escapeHtml(a.name)} (${escapeHtml(a.type)})</option>`).join('');
      return `<div class="step-row save-row row-gap mb-2">
        <input class="form-input save-row-path" maxlength="200" placeholder="Answer path, e.g. order.status" aria-label="Answer path" />
        <select class="form-input save-row-attr" aria-label="Save into contact field">${options}</select>
        <button type="button" class="link-btn link-danger step-row-remove" aria-label="Remove"><i class="icon-14" data-lucide="x"></i></button></div>`;
    }
    if (kind === 'outcome') {
      return `<div class="step-row outcome-row row-gap mb-2">
        <input class="form-input outcome-row-label" maxlength="40" placeholder="Outcome, e.g. Fees question" aria-label="Outcome name" value="${escapeHtml(row.label || '')}" />
        <button type="button" class="link-btn link-danger step-row-remove" aria-label="Remove outcome"><i class="icon-14" data-lucide="x"></i></button></div>`;
    }
    if (kind === 'list') {
      return `<div class="step-row list-row row-gap mb-2">
        <input class="form-input list-row-title" maxlength="24" placeholder="Option (max 24)" aria-label="Option title" value="${escapeHtml(row.title || '')}" />
        <input class="form-input list-row-desc" maxlength="72" placeholder="Description (optional)" aria-label="Option description" value="${escapeHtml(row.description || '')}" />
        <button type="button" class="link-btn link-danger step-row-remove" aria-label="Remove option"><i class="icon-14" data-lucide="x"></i></button></div>`;
    }
    return `<div class="step-row path-row row-gap-xs mb-2">
      <input class="form-input path-row-label" maxlength="40" placeholder="Path name" aria-label="Path name" value="${escapeHtml(row.label || '')}" />
      <input type="number" class="form-input path-row-weight" min="0" max="100" step="1" aria-label="Share (%)" value="${row.weight ?? ''}" />
      <span class="fs-caption text-muted">%</span>
      <button type="button" class="link-btn link-danger step-row-remove" aria-label="Remove path"><i class="icon-14" data-lucide="x"></i></button></div>`;
  }
  function wireStepRows(container, kind, max) {
    const rows = container.querySelector(`.step-rows[data-kind="${kind}"]`);
    container.querySelector(`.step-row-add[data-kind="${kind}"]`)?.addEventListener('click', () => {
      if (rows.children.length >= max) { showToast(`At most ${max}.`); return; }
      rows.insertAdjacentHTML('beforeend', stepRowHtml(kind));
      refreshIcons();
    });
    rows.addEventListener('click', (e) => { if (e.target.closest('.step-row-remove')) e.target.closest('.step-row').remove(); });
  }
  // Condition step (mc-2): the checks a contact is tested against.
  const CONDITION_OPS = {
    tag: [['has', 'has the tag'], ['has_not', "doesn't have the tag"]],
    field: [['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'], ['gt', 'is greater than'], ['lt', 'is less than'], ['is_set', 'has a value'], ['is_empty', 'is empty']],
    opt_in: [['is', 'is'], ['is_not', 'is not']],
    time: [['inside', 'is inside'], ['outside', 'is outside']],
  };
  const CONDITION_SUBJECTS = [['tag', 'Tag'], ['field', 'Contact field'], ['opt_in', 'Opt-in status'], ['time', 'Time (India)']];
  const OPT_IN_LABELS = { opted_in: 'Opted in', opted_out: 'Opted out', unknown: 'Unknown' };
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function describeConditionRule(r) {
    const op = (CONDITION_OPS[r.subject] || []).find(([k]) => k === r.op)?.[1] || r.op;
    if (r.subject === 'tag') return `${op} ${state.tagsById[r.ref]?.name || 'a deleted tag'}`;
    if (r.subject === 'field') {
      const name = state.contactAttributes.find(a => a.id === r.ref)?.name || 'a deleted field';
      return ['is_set', 'is_empty'].includes(r.op) ? `${name} ${op}` : `${name} ${op} "${r.value || ''}"`;
    }
    if (r.subject === 'opt_in') return `opt-in ${op} ${OPT_IN_LABELS[r.value] || r.value}`;
    if (r.subject === 'time') return `time ${op} ${(r.days || []).map(d => WEEKDAYS[d]).join(', ')} ${r.start}-${r.end}`;
    return r.subject;
  }
  function conditionRuleRowHtml(rule = { subject: 'tag', op: 'has' }) {
    const opts = (pairs, cur) => pairs.map(([v, l]) => `<option value="${escapeHtml(v)}"${v === cur ? ' selected' : ''}>${escapeHtml(l)}</option>`).join('');
    let valueHtml = '';
    if (rule.subject === 'tag') {
      valueHtml = `<select class="form-input cond-ref" aria-label="Tag">${opts(Object.values(state.tagsById).map(t => [t.id, t.name]), rule.ref)}</select>`;
    } else if (rule.subject === 'field') {
      valueHtml = `<select class="form-input cond-ref" aria-label="Contact field">${opts(state.contactAttributes.map(a => [a.id, `${a.name} (${a.type})`]), rule.ref)}</select>`
        + (['is_set', 'is_empty'].includes(rule.op) ? '' : `<input class="form-input cond-value" aria-label="Value" maxlength="200" value="${escapeHtml(rule.value || '')}" />`);
    } else if (rule.subject === 'opt_in') {
      valueHtml = `<select class="form-input cond-value" aria-label="Opt-in status">${opts(Object.entries(OPT_IN_LABELS), rule.value)}</select>`;
    } else if (rule.subject === 'time') {
      const days = rule.days || [1, 2, 3, 4, 5, 6];
      valueHtml = `<span class="cond-days">${WEEKDAYS.map((d, i) => `<label class="fs-caption"><input type="checkbox" class="cond-day" value="${i}"${days.includes(i) ? ' checked' : ''} /> ${d}</label>`).join(' ')}</span>
        <input type="time" class="form-input cond-start" aria-label="From" value="${escapeHtml(rule.start || '09:00')}" />
        <input type="time" class="form-input cond-end" aria-label="To" value="${escapeHtml(rule.end || '18:00')}" />`;
    }
    return `<div class="cond-rule row-gap mb-2">
      <select class="form-input cond-subject" aria-label="What to check">${opts(CONDITION_SUBJECTS, rule.subject)}</select>
      <select class="form-input cond-op" aria-label="Comparison">${opts(CONDITION_OPS[rule.subject], rule.op)}</select>
      ${valueHtml}
      <button type="button" class="link-btn link-danger cond-remove" aria-label="Remove check"><i class="icon-14" data-lucide="x"></i></button>
    </div>`;
  }
  function readConditionRule(row) {
    const subject = row.querySelector('.cond-subject').value;
    const op = row.querySelector('.cond-op').value;
    if (subject === 'time') {
      return { subject, op, days: [...row.querySelectorAll('.cond-day:checked')].map(c => Number(c.value)), start: row.querySelector('.cond-start').value, end: row.querySelector('.cond-end').value };
    }
    const rule = { subject, op };
    const ref = row.querySelector('.cond-ref'); if (ref) rule.ref = ref.value;
    const value = row.querySelector('.cond-value'); if (value) rule.value = value.value.trim();
    return rule;
  }
  function wireConditionBuilder(container) {
    const rows = container.querySelector('.cond-rules');
    const rerender = (row, rule) => { row.outerHTML = conditionRuleRowHtml(rule); refreshIcons(); };
    container.querySelector('.cond-add').addEventListener('click', () => { rows.insertAdjacentHTML('beforeend', conditionRuleRowHtml()); refreshIcons(); });
    rows.addEventListener('change', (e) => {
      const row = e.target.closest('.cond-rule');
      if (e.target.classList.contains('cond-subject')) rerender(row, { subject: e.target.value, op: CONDITION_OPS[e.target.value][0][0] });
      else if (e.target.classList.contains('cond-op')) rerender(row, readConditionRule(row));
    });
    rows.addEventListener('click', (e) => { if (e.target.closest('.cond-remove')) e.target.closest('.cond-rule').remove(); });
  }
  // A Send Form step continues when the form is submitted, not on any reply.
  function flowEdgeTypeLabel(nodeType, t) {
    if (nodeType === 'send_form') return { always: 'The form is submitted', timeout: 'Not submitted in time' }[t] || t;
    if (nodeType === 'condition') return { true: 'Yes - the checks pass', false: 'No - the checks fail' }[t] || t;
    if (nodeType === 'send_list' && t === 'button_id') return 'A specific option is picked';
    if (nodeType === 'http_request') return { success: 'Succeeded (2xx answer)', failure: 'Failed (error, timeout or non-2xx)' }[t] || t;
    if (nodeType === 'ai_step') return { path: 'The AI picks this outcome', default: 'No outcome fits', always: 'The AI step worked', failure: 'The AI could not run or answer' }[t] || t;
    return FLOW_EDGE_TYPE_LABELS[t] || t;
  }
  // Forms (WhatsApp Flows) a Send Form step can use; loaded on demand.
  async function loadFlowForms() {
    try { state.flowForms = await authFetch('/api/whatsapp-flows'); } catch { state.flowForms = state.flowForms || []; }
    return state.flowForms;
  }

  async function refreshFlows() {
    state.flows = await authFetch('/api/automation-flows');
  }

  // When an Instagram rule starts its flow, in a few words.
  function igRuleStarts(r) {
    const words = ['story_mention', 'link', 'ad'].includes(r.applies_to) ? '' : `: ${r.keywords.includes('*') ? 'any text' : r.keywords.join(', ')}`;
    return `${IG_APPLIES_LABEL[r.applies_to]}${words}${r.enabled ? '' : ' (off)'}`;
  }

  const FLOW_STATUS_BADGE = { active: 'badge-success', draft: 'badge-neutral', archived: 'badge-warning' };

  function renderFlowsList() {
    const body = document.getElementById('bot-flows-grid');
    if (!body) return;

    if (automationView.loadState === 'loading') { body.innerHTML = automationLoadingRows(5); return; }
    if (automationView.loadState === 'error') { body.innerHTML = automationErrorRow(5, 'flows'); return; }
    if (!state.flows.length) {
      body.innerHTML = automationStateRow(5, `
        <div class="empty-state">
          <i data-lucide="workflow" class="empty-icon"></i>
          <div class="empty-title">No flows yet</div>
          <div>Build a multi-step conversation with buttons, delays and actions.</div>
          <div class="empty-why">Good for anything with several steps, like taking a booking or collecting details.</div>
          <button type="button" class="btn-primary btn-auto" id="automation-empty-create-flow">Create your first flow</button>
        </div>`);
      refreshIcons();
      return;
    }

    body.innerHTML = state.flows.map((f) => {
      const triggers = state.automationRules.filter((r) => r.flow_id === f.id).map((r) => r.trigger).filter(Boolean);
      const igRulesOfFlow = f.instagram_rules || [];
      const triggerCell = triggers.length || igRulesOfFlow.length
        ? [...triggers.map((t) => `<span class="automation-trigger">${esc(t)}</span>`),
          ...igRulesOfFlow.map((r) => `<span class="automation-trigger" title="${esc(`Instagram rule: ${r.name}`)}">${esc(igRuleStarts(r))}</span>`)].join(' ')
        : '<span class="contacts-muted" title="No rule starts this flow">-</span>';
      const status = String(f.status || '');
      return `
        <tr class="flow-card" data-flow-id="${esc(f.id)}" tabindex="0" aria-label="Open flow ${esc(f.name)}">
          <td data-label="Flow"><span class="automation-name" title="${esc(f.name)}">${esc(f.name)}</span>${f.channel === 'instagram' ? ' <span class="badge badge-neutral">Instagram</span>' : ''}</td>
          <td data-label="Trigger">${triggerCell}</td>
          <td data-label="Status"><span class="badge ${FLOW_STATUS_BADGE[status] || 'badge-neutral'}">${esc(status ? status.charAt(0).toUpperCase() + status.slice(1) : '-')}</span></td>
          <td data-label="Updated" class="automation-date">${esc(formatAutomationDate(f.updated_at))}</td>
          <td class="automation-col-actions" data-label="">
            <span class="automation-actions">
              <button type="button" class="btn-ghost btn-sm edit-flow-card-btn" data-edit-flow="${esc(f.id)}" aria-label="Edit ${esc(f.name)}"><i data-lucide="pencil" class="icon-14"></i><span class="automation-edit-label"> Edit</span></button>
              <button type="button" class="btn-ghost btn-sm tpl-action-danger delete-flow-card-btn" data-delete-flow="${esc(f.id)}" title="Delete flow" aria-label="Delete ${esc(f.name)}"><i data-lucide="trash-2" class="icon-14"></i></button>
            </span>
          </td>
        </tr>`;
    }).join('');
    body.querySelectorAll('[data-flow-id]').forEach((row) => {
      row.addEventListener('click', () => openFlowEditor(row.getAttribute('data-flow-id')));
      row.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); }
      });
    });
    body.querySelectorAll('[data-delete-flow]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        confirmAndDeleteFlow(btn.dataset.deleteFlow, () => {
          refreshFlows().then(renderFlowsList);
        });
      });
    });
    refreshIcons();
  }

  // Shared by the flows-grid card delete button and the flow-editor modal's
  // own Delete Flow button - same confirm copy, same endpoint, same
  // "contacts currently in this flow exit it" warning either way.
  async function confirmAndDeleteFlow(flowId, onDeleted) {
    const flow = state.flows.find(f => f.id === flowId) || (state.currentFlowGraph?.id === flowId ? state.currentFlowGraph : null);
    // The server deletes rules that start this flow along with it (a rule
    // can't exist with neither a reply nor a flow), and its Instagram rules, so
    // name them here, read now: a rule may be newer than the loaded lists.
    let rules;
    try {
      const [graph, waRules] = await Promise.all([authFetch(`/api/automation-flows/${flowId}`), authFetch(`/api/automation-rules?flow_id=${flowId}`)]);
      rules = [...waRules.map((r) => r.title), ...graph.instagram_rules.map((r) => `${r.name} (Instagram)`)];
    } catch (err) { reportError(err); return; }
    const rulesNote = rules.length
      ? ` <strong>${rules.length === 1 ? 'This rule starts it and will also be deleted' : `These ${rules.length} rules start it and will also be deleted`}:</strong> ${rules.map((name) => esc(name)).join(', ')}.`
      : '';
    showConfirm({
      title: `Delete "${flow?.name || 'this flow'}"?`,
      body: `This permanently deletes the flow and all its nodes and branches. Any contact currently in this flow will exit it.${rulesNote} This cannot be undone.`,
      confirmLabel: 'Delete',
      onConfirm: async () => {
        try {
          await authFetch(`/api/automation-flows/${flowId}`, { method: 'DELETE' });
          state.automationRules = state.automationRules.filter((r) => r.flow_id !== flowId);
          renderAutomation();
          showToast('Flow deleted');
          onDeleted();
        } catch (err) {
          reportError(err);
        }
      },
    });
  }

  function nodeConfigSummary(node) {
    const fallback = node.config?.window_template?.templateName;
    return stepSummary(node) + (fallback ? ` - after 24 h: template ${escapeHtml(fallback)}` : '');
  }

  function stepSummary(node) {
    const c = node.config || {};
    if (node.type === 'send_text') return escapeHtml(c.body || '');
    if (node.type === 'send_interactive_buttons') return `${escapeHtml(c.body || '')} - buttons: ${(c.buttons || []).map(b => escapeHtml(b.title)).join(', ')}`;
    if (node.type === 'send_template') return `Template: ${escapeHtml(c.templateName || '')}`;
    if (node.type === 'delay') return `${escapeHtml(String(c.duration_minutes ?? '?'))} minute(s)`;
    if (node.type === 'action') {
      const tagName = escapeHtml(state.tagsById[c.tag_id]?.name || c.tag_id || '');
      const fieldName = escapeHtml(state.contactAttributes.find(a => a.id === c.attribute_id)?.name || 'a field');
      if (c.kind === 'add_tag' || c.kind === 'assign_tag') return `Add tag: ${tagName}`;
      if (c.kind === 'remove_tag') return `Remove tag: ${tagName}`;
      if (c.kind === 'set_field') return `Set ${fieldName} to "${escapeHtml(c.value || '')}"`;
      if (c.kind === 'clear_field') return `Clear ${fieldName}`;
      if (c.kind === 'set_opt_in') return `Set opt-in: ${escapeHtml(c.opt_in_event || '')}`;
      if (c.kind === 'human_handoff') return `Hand off to a human${c.reason ? `: ${escapeHtml(c.reason)}` : ''}`;
      if (c.kind === 'subscribe_sequence' || c.kind === 'unsubscribe_sequence') {
        const seqName = escapeHtml((state.sequences || []).find(q => q.id === c.sequence_id)?.name || 'a sequence');
        return `${c.kind === 'subscribe_sequence' ? 'Add to' : 'Remove from'} sequence: ${seqName}`;
      }
      return escapeHtml(c.kind || '');
    }
    if (node.type === 'condition') {
      const rules = (c.rules || []).map(describeConditionRule);
      return rules.length ? `If ${c.match === 'any' ? 'any' : 'all'}: ${escapeHtml(rules.join(c.match === 'any' ? ' OR ' : ' AND '))}` : 'No checks yet';
    }
    if (node.type === 'send_media') return `${escapeHtml(c.media_type || '')}: ${escapeHtml(c.file_id ? c.file_name || 'uploaded file' : c.media_url || '')}${c.caption ? ` - ${escapeHtml(c.caption)}` : ''}`;
    if (node.type === 'send_list') return `${escapeHtml(c.body || '')} - options: ${(c.rows || []).map(r => escapeHtml(r.title)).join(', ')}`;
    if (node.type === 'randomizer') return (c.paths || []).map(p => `${escapeHtml(p.label)} ${escapeHtml(String(p.weight))}%`).join(' / ');
    if (node.type === 'go_to_flow') return `Go to: ${escapeHtml((state.flows || []).find(f => f.id === c.flow_id)?.name || 'a deleted flow')}`;
    if (node.type === 'http_request') {
      let host = '';
      try { host = new URL(c.url).host; } catch { host = c.url || ''; }
      const saved = (c.save || []).length;
      return `${escapeHtml(c.method || 'GET')} ${escapeHtml(host)}${saved ? ` - saves ${saved} value${saved === 1 ? '' : 's'}` : ''}`;
    }
    if (node.type === 'notify_team') {
      const who = c.team_member_id ? (state.teamMembers || []).find(m => m.id === c.team_member_id)?.name || 'a removed team member' : 'the account owner';
      return `Notify ${escapeHtml(who)}: ${escapeHtml(c.message || '')}`;
    }
    if (node.type === 'send_form') {
      const form = (state.flowForms || []).find(f => f.id === c.form_id);
      return `Form: ${escapeHtml(form?.name || (c.form_id ? 'a form' : 'no form selected'))}${c.body ? ` - ${escapeHtml(c.body)}` : ''}`;
    }
    if (node.type === 'ask_whatsapp_number') return `${escapeHtml(c.body || '')} - ${c.collect === 'email' ? 'saves the email' : 'links the WhatsApp contact'}`;
    if (node.type === 'ai_step') {
      if (c.mode === 'classify') return `AI sorts the message: ${(c.paths || []).map(p => escapeHtml(p.label)).join(' / ')}`;
      if (c.mode === 'extract') return `AI fills: ${(c.attribute_ids || []).map(id => escapeHtml(state.contactAttributes.find(a => a.id === id)?.name || 'a deleted field')).join(', ')}`;
      return c.mode === 'answer' ? 'AI answers from the AI Assistant knowledge' : 'AI step (no mode chosen)';
    }
    if (node.type === 'capture_reply') {
      const attr = state.contactAttributes.find(a => a.id === c.attribute_id);
      return `${escapeHtml(c.body || '')} - saves reply as: ${escapeHtml(attr?.name || 'no attribute selected')}`;
    }
    return '';
  }

  function findNode(id) {
    return (state.currentFlowGraph?.nodes || []).find(n => n.id === id);
  }

  async function openFlowEditor(flowId) {
    const aiNote = document.getElementById('bot-flow-editor-ai-note');
    if (aiNote) { aiNote.hidden = true; aiNote.innerHTML = ''; }
    state.currentFlowGraph = await authFetch(`/api/automation-flows/${flowId}`);
    document.getElementById('bot-flow-editor-title').textContent = state.currentFlowGraph.name;
    const aiChangeBtn = document.getElementById('bot-flow-editor-ai-change-btn');
    if (aiChangeBtn) aiChangeBtn.hidden = !state.aiFlowBuilder?.enabled;
    document.getElementById('modal-bot-flow-editor')?.classList.add('open');
    // A stale src from a previously-opened flow must never show through
    // before loadFlowIframe() below gets a chance to point it at this one.
    const iframe = document.getElementById('bot-flow-editor-iframe');
    if (iframe) { iframe.removeAttribute('src'); delete iframe.dataset.flowId; }
    state.flowView = 'list';
    renderFlowEditor();
    applyFlowView();
  }

  // Re-fetches the graph after a List-view mutation (add/delete node,
  // add/delete/reorder edge, set entry) and re-renders the list in place -
  // unlike openFlowEditor(), it never touches state.flowView or the
  // embedded Visual Editor iframe. These mutations are only ever
  // fired from controls that live inside the List view (hidden while the
  // Visual Editor tab is active), but their own await chain can still be
  // in flight after the user switches tabs - calling openFlowEditor() from
  // here used to snap the modal back to List (and reset the iframe)
  // out from under a tab switch made in that window, a real race caught by
  // this session's own Playwright pass.
  async function refreshCurrentFlowGraph() {
    if (!state.currentFlowGraph) return;
    state.currentFlowGraph = await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}`);
    renderFlowEditor();
  }

  // Shared by both the list and the canvas - a node's issues need to look
  // identical (same text, same nodes flagged) in both places. The whole
  // point of putting issues on the canvas at all is that a graph which
  // hides the one real bug the spike found (an unrouted button) is worse
  // than the list, not better - see the spike report.
  function issuesByNodeMap(graph) {
    const map = {};
    (graph.issues || []).forEach(issue => {
      if (!issue.nodeId) return;
      (map[issue.nodeId] = map[issue.nodeId] || []).push(issue);
    });
    return map;
  }

  function renderFlowEditor() {
    const graph = state.currentFlowGraph;
    if (!graph) return;

    const issues = graph.issues || [];
    const issuesByNode = issuesByNodeMap(graph);

    const statusBadge = document.getElementById('bot-flow-editor-status-badge');
    statusBadge.textContent = graph.status;
    statusBadge.className = `badge ${FLOW_STATUS_BADGE[graph.status] || 'badge-neutral'}`;
    const toggleBtn = document.getElementById('bot-flow-editor-toggle-status-btn');
    toggleBtn.textContent = graph.status === 'active' ? 'Archive Flow' : 'Activate Flow';
    toggleBtn.className = graph.status === 'active' ? 'btn-secondary btn-sm btn-auto' : 'btn-primary btn-sm btn-auto';
    // Only gate the draft/archived -> active direction - archiving an
    // already-active flow never fails validation, so it's never blocked
    // here. The server re-checks regardless (routes/automationFlows.js's
    // PATCH /:id) since this is a convenience, not the real enforcement.
    const blocksActivation = graph.status !== 'active' && issues.length > 0;
    toggleBtn.disabled = blocksActivation;
    toggleBtn.title = blocksActivation ? `Fix ${issues.length} issue${issues.length === 1 ? '' : 's'} before activating this flow.` : '';
    document.getElementById('bot-flow-editor-entry-label').textContent = graph.entry_node_id
      ? `Entry node: ${findNode(graph.entry_node_id)?.type ? flowNodeLabel(findNode(graph.entry_node_id)) : '-'}`
      : 'No entry node yet - the first node you add becomes the entry point.';

    const banner = document.getElementById('bot-flow-editor-issues-banner');
    if (banner) {
      banner.innerHTML = issues.length
        ? `<div class="alert alert-danger flow-editor-issues" role="alert"><div>
            <strong>${issues.length} issue${issues.length === 1 ? '' : 's'} found</strong> - these would fail or misbehave at runtime and block activating this flow.
            <ul class="flow-editor-issues-list">
              ${issues.map(i => `<li>${escapeHtml(i.message)}</li>`).join('')}
            </ul>
          </div></div>`
        : '';
    }

    const container = document.getElementById('bot-flow-editor-nodes');
    if (!graph.nodes.length) {
      container.innerHTML = '<div class="empty-state"><i data-lucide="workflow" class="empty-icon"></i><div class="empty-title">No nodes yet</div><div>Add a node to get started.</div></div>';
      refreshIcons();
      return;
    }

    container.innerHTML = graph.nodes.map(node => {
      const edges = graph.edges.filter(e => e.from_node_id === node.id);
      const isEntry = node.id === graph.entry_node_id;
      const nodeIssues = issuesByNode[node.id] || [];
      // Reordering only makes sense among non-'default' siblings - a
      // default edge always sorts last regardless of priority
      // (flowEdgesRepo.listForNode), so moving it up/down would be a no-op
      // control that does nothing, which is worse than not offering it.
      const reorderableEdges = edges.filter(e => e.condition_type !== 'default');
      const edgeRows = edges.map(e => {
        const idxInReorderable = reorderableEdges.findIndex(r => r.id === e.id);
        const canReorder = idxInReorderable !== -1;
        const moveButtons = canReorder ? `
          <button type="button" class="move-flow-edge-btn" data-edge-id="${e.id}" data-direction="up" ${idxInReorderable === 0 ? 'disabled' : ''} title="Move up">&uarr;</button>
          <button type="button" class="move-flow-edge-btn" data-edge-id="${e.id}" data-direction="down" ${idxInReorderable === reorderableEdges.length - 1 ? 'disabled' : ''} title="Move down">&darr;</button>
        ` : '';
        return `
        <div class="edge-row">
          <span>${escapeHtml(flowEdgeTypeLabel(findNode(e.from_node_id)?.type, e.condition_type))}${e.condition_value ? ` "${escapeHtml(e.condition_value)}"` : ''} &rarr; ${escapeHtml(findNode(e.to_node_id) ? flowNodeLabel(findNode(e.to_node_id)) : '-')}</span>
          <span class="row-gap-xs">
            ${moveButtons}
            <button type="button" class="delete-flow-edge-btn link-btn link-danger fs-caption" data-edge-id="${e.id}">Remove</button>
          </span>
        </div>
      `;
      }).join('');
      const canAddEdge = flowEdgeTypesFor(node).length > 0;
      const issueRows = nodeIssues.length ? `
        <div class="issue-box">
          ${nodeIssues.map(i => `<div>${escapeHtml(i.message)}</div>`).join('')}
        </div>
      ` : '';
      return `
        <div class="flow-node-card${nodeIssues.length ? ' has-issues' : ''}" data-node-id="${node.id}">
          <div class="row-between">
            <div>
              <span class="fw-700">${flowNodeLabel(node)}</span>
              ${isEntry ? '<span class="status-badge active ml-2 fs-caption">Entry</span>' : ''}
            </div>
            <div class="row-gap">
              ${!isEntry ? `<button type="button" class="set-entry-node-btn btn-secondary btn-auto btn-xs" data-node-id="${node.id}">Set as Entry</button>` : ''}
              <button type="button" class="delete-flow-node-btn link-btn link-danger fs-label" data-node-id="${node.id}"><i class="icon-14" data-lucide="trash-2"></i></button>
            </div>
          </div>
          <div class="fs-label text-muted my-2 pre-line">${nodeConfigSummary(node)}</div>
          ${issueRows}
          ${edgeRows}
          ${canAddEdge ? `<button type="button" class="add-flow-edge-btn btn-secondary btn-auto btn-xs mt-2" data-node-id="${node.id}"><i class="icon-12" data-lucide="plus"></i> Add Branch</button>` : ''}
        </div>
      `;
    }).join('');
    refreshIcons();
  }

  // The Visual Editor tab embeds the real, fully-editable React Flow app
  // (flow-editor/, same automation-flows API, same localStorage token -
  // same origin, so no cross-origin auth issue) directly in this modal
  // instead of sending the user to a separate browser tab. Only (re)points
  // the iframe at a flow it isn't already showing, so switching tabs back
  // and forth doesn't discard in-progress edits inside it.
  function loadFlowIframe() {
    const iframe = document.getElementById('bot-flow-editor-iframe');
    const flow = state.currentFlowGraph;
    if (!iframe || !flow) return;
    if (iframe.dataset.flowId !== flow.id) {
      iframe.src = `/flow-editor/?flow=${flow.id}`;
      iframe.dataset.flowId = flow.id;
    }
  }

  // The List view can go stale the moment the Visual Editor tab is used -
  // both read/write the same nodes/edges, but only through separate round
  // trips, so switching back to List needs a fresh fetch rather than
  // re-rendering whatever was in state.currentFlowGraph before the switch.
  async function refreshFlowEditorFromServer() {
    if (!state.currentFlowGraph) return;
    try {
      state.currentFlowGraph = await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}`);
      renderFlowEditor();
    } catch (err) {
      // Most likely the flow was just deleted from inside the embedded
      // editor - the postMessage handler below is already closing this
      // modal, so there's nothing useful to show here.
    }
  }

  function applyFlowView() {
    const listEl = document.getElementById('bot-flow-editor-nodes');
    const canvasWrapEl = document.getElementById('bot-flow-editor-canvas-wrap');
    const addNodeBtn = document.getElementById('bot-flow-editor-add-node-btn');
    if (!listEl || !canvasWrapEl) return;
    document.querySelectorAll('.flow-view-btn').forEach(btn => {
      const on = btn.dataset.flowView === state.flowView;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelector('#modal-bot-flow-editor .flow-editor-shell')?.classList.toggle('is-canvas', state.flowView === 'canvas');
    if (state.flowView === 'canvas') {
      listEl.style.display = 'none';
      canvasWrapEl.style.display = '';
      if (addNodeBtn) addNodeBtn.style.display = 'none'; // the embedded editor has its own "Add a node" palette
      loadFlowIframe();
    } else {
      listEl.style.display = '';
      canvasWrapEl.style.display = 'none';
      if (addNodeBtn) addNodeBtn.style.display = '';
      refreshFlowEditorFromServer();
    }
  }

  document.querySelectorAll('.flow-view-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.flowView = btn.dataset.flowView;
      applyFlowView();
    });
  });

  // The embedded editor posts back on its own deletions (of the whole
  // flow) so this modal/list can react without polling - same-origin
  // check since flow-editor/ is always served by this same Express app.
  window.addEventListener('message', (e) => {
    if (e.origin !== window.location.origin) return;
    if (e.data?.type === 'wasi-flow-deleted' && e.data.flowId === state.currentFlowGraph?.id) {
      document.getElementById('modal-bot-flow-editor')?.classList.remove('open');
      state.currentFlowGraph = null;
      showToast('Flow deleted');
      refreshFlows().then(renderFlowsList);
    }
    // The canvas trigger box of an Instagram flow: its rules live in Instagram > Rules.
    if (e.data?.type === 'wasi-open-instagram-rules') {
      document.getElementById('modal-bot-flow-editor')?.classList.remove('open');
      igView.tab = 'rules';
      switchView('instagram');
    }
  });

  document.getElementById('bot-flow-editor-delete-btn')?.addEventListener('click', () => {
    const flow = state.currentFlowGraph;
    if (!flow) return;
    confirmAndDeleteFlow(flow.id, () => {
      document.getElementById('modal-bot-flow-editor')?.classList.remove('open');
      state.currentFlowGraph = null;
      refreshFlows().then(renderFlowsList);
    });
  });

  // Send Media's upload (flow-media-upload.md): stored at once, so a bad file
  // says so here. The input remembers the stored file for collectNewNodeConfig.
  async function uploadNewNodeFile(e) {
    const input = e.target;
    const status = document.getElementById('new-bot-flow-node-file-status');
    const link = document.getElementById('new-bot-flow-node-media-url');
    const type = document.getElementById('new-bot-flow-node-media-type');
    const submit = document.querySelector('#add-bot-flow-node-form button[type="submit"]');
    delete input.dataset.fileId;
    link.disabled = false;
    type.disabled = false;
    if (!input.files[0]) return;
    const form = new FormData();
    form.append('file', input.files[0]);
    status.textContent = 'Uploading…';
    submit.disabled = true;
    try {
      const saved = await authFetch('/api/automation-flows/files', { method: 'POST', body: form, timeoutMs: 120_000 });
      input.dataset.fileId = saved.id;
      input.dataset.fileName = saved.name;
      type.value = saved.mediaType;
      link.disabled = true; // the uploaded file wins over a link
      type.disabled = true;
      if (saved.mediaType === 'document') document.getElementById('new-bot-flow-node-filename').value = saved.name;
      status.textContent = `Uploaded: ${saved.name}`;
    } catch (err) {
      input.value = '';
      status.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  }

  // B4 (automation-fix-plan.md): a WhatsApp free-form step can send an
  // approved template instead once the 24-hour window has closed. Only
  // templates without variables or a media header, so nothing needs mapping.
  const WINDOW_FALLBACK_TYPES = new Set(['send_text', 'send_media', 'send_interactive_buttons', 'send_list', 'capture_reply', 'send_form']);
  function renderNodeFields(type) {
    renderNewNodeConfigFields(type);
    if (!WINDOW_FALLBACK_TYPES.has(type) || state.currentFlowGraph?.channel === 'instagram') return;
    const plain = state.templates.filter(t => t.status === 'approved' && !MEDIA_HEADER_TYPES.includes(t.header_type) && !`${t.body || ''} ${t.header_content || ''}`.includes('{{'));
    const options = plain.map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');
    document.getElementById('new-bot-flow-node-config-fields').insertAdjacentHTML('beforeend', `
      <div class="form-group"><label class="form-label" for="new-bot-flow-node-window-template">If the 24-hour window has closed, send this template instead (optional)</label>
        <select id="new-bot-flow-node-window-template" class="form-input"><option value="">None: stop and tell your team</option>${options}</select>
        <p class="form-hint">WhatsApp only allows free messages within 24 hours of the customer's last message. The flow ends after the template; their reply starts fresh.</p></div>
    `);
  }

  function renderNewNodeConfigFields(type) {
    const container = document.getElementById('new-bot-flow-node-config-fields');
    if (type === 'send_text') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Message</label><textarea id="new-bot-flow-node-body" class="form-input" rows="3" required></textarea></div>
      `;
    } else if (type === 'send_interactive_buttons') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Message</label><textarea id="new-bot-flow-node-body" class="form-input" rows="3" required></textarea></div>
        <div class="form-group"><label class="form-label">Button 1</label><input type="text" id="new-bot-flow-node-btn-1" class="form-input" maxlength="20" required /></div>
        <div class="form-group"><label class="form-label">Button 2 (optional)</label><input type="text" id="new-bot-flow-node-btn-2" class="form-input" maxlength="20" /></div>
        <div class="form-group"><label class="form-label">Button 3 (optional)</label><input type="text" id="new-bot-flow-node-btn-3" class="form-input" maxlength="20" /></div>
        <div class="form-group"><label class="form-label">Timeout, minutes (optional - only used if a "no reply" branch is added)</label><input type="number" id="new-bot-flow-node-timeout" class="form-input" min="1" step="any" /></div>
      `;
    } else if (type === 'send_template') {
      const options = state.templates.filter(t => t.status === 'approved').map(t => `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)}</option>`).join('');
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Template</label><select id="new-bot-flow-node-template" class="form-input">${options}</select></div>
        <div id="new-bot-flow-node-template-params"></div>
      `;
      document.getElementById('new-bot-flow-node-template')?.addEventListener('change', renderNewNodeTemplateParams);
      renderNewNodeTemplateParams();
    } else if (type === 'delay') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Duration (minutes)</label><input type="number" id="new-bot-flow-node-duration" class="form-input" min="0" step="any" required /></div>
      `;
    } else if (type === 'action') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Action Kind</label>
          <select id="new-bot-flow-node-action-kind" class="form-input">
            <option value="add_tag">Add Tag</option>
            <option value="remove_tag">Remove Tag</option>
            <option value="set_field">Set Contact Field</option>
            <option value="clear_field">Clear Contact Field</option>
            <option value="set_opt_in">Set Opt-In Status</option>
            <option value="human_handoff">Hand Off to a Human</option>
            <option value="subscribe_sequence">Add to Sequence</option>
            <option value="unsubscribe_sequence">Remove from Sequence</option>
          </select>
        </div>
        <div id="new-bot-flow-node-action-fields"></div>
      `;
      if (state.currentFlowGraph?.channel === 'instagram') document.querySelector('#new-bot-flow-node-action-kind option[value="set_opt_in"]')?.remove();
      document.getElementById('new-bot-flow-node-action-kind')?.addEventListener('change', renderNewNodeActionFields);
      renderNewNodeActionFields();
    } else if (type === 'condition') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-cond-match">Continue on "Yes" when</label>
          <select id="new-bot-flow-node-cond-match" class="form-input"><option value="all">All checks are true</option><option value="any">Any check is true</option></select>
        </div>
        <div class="cond-rules">${conditionRuleRowHtml()}</div>
        <button type="button" class="btn-secondary btn-auto btn-xs cond-add"><i class="icon-12" data-lucide="plus"></i> Add check</button>
        <p class="fs-caption text-muted mt-2">Add a "Yes" and a "No" branch after saving. Nothing is sent to the customer.</p>
      `;
      wireConditionBuilder(container);
      refreshIcons();
    } else if (type === 'send_media') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-file">Upload a file</label><input id="new-bot-flow-node-file" class="form-input" type="file" accept=".pdf,.jpg,.jpeg,.png,.mp4" /><p class="fs-caption text-muted" id="new-bot-flow-node-file-status" role="status">PDF up to 25 MB, JPG or PNG 5 MB, MP4 16 MB.</p></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-media-type">Type</label>
          <select id="new-bot-flow-node-media-type" class="form-input"><option value="image">Image</option><option value="video">Video</option><option value="document">Document (PDF etc.)</option></select></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-media-url">Or a file link</label><input id="new-bot-flow-node-media-url" class="form-input" type="url" placeholder="https://..." required /></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-caption">Caption (optional)</label><textarea id="new-bot-flow-node-caption" class="form-input" rows="2" maxlength="1024" placeholder="Hi {{customer_name}}, here is our brochure"></textarea></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-filename">File name shown (documents, optional)</label><input id="new-bot-flow-node-filename" class="form-input" maxlength="240" placeholder="brochure.pdf" /></div>
        <p class="fs-caption text-muted">A link must open the file itself, without a login.</p>`;
      document.getElementById('new-bot-flow-node-file').addEventListener('change', uploadNewNodeFile);
    } else if (type === 'send_list') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-body">Message</label><textarea id="new-bot-flow-node-body" class="form-input" rows="2" maxlength="1024" required placeholder="Which batch suits you?"></textarea></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-list-button">List button text</label><input id="new-bot-flow-node-list-button" class="form-input" maxlength="20" required placeholder="See options" /></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-section-title">Section title (optional)</label><input id="new-bot-flow-node-section-title" class="form-input" maxlength="24" /></div>
        <div class="step-rows" data-kind="list">${stepRowHtml('list')}${stepRowHtml('list')}</div>
        <button type="button" class="btn-secondary btn-auto btn-xs step-row-add" data-kind="list"><i class="icon-12" data-lucide="plus"></i> Add option</button>
        <div class="form-group mt-2"><label class="form-label" for="new-bot-flow-node-timeout">Timeout, minutes (optional - only used if a "no reply" branch is added)</label><input type="number" id="new-bot-flow-node-timeout" class="form-input" min="1" step="any" /></div>
        <p class="fs-caption text-muted">Up to 10 options. Add a branch for each option after saving.</p>`;
      wireStepRows(container, 'list', 10);
      refreshIcons();
    } else if (type === 'randomizer') {
      container.innerHTML = `
        <div class="step-rows" data-kind="path">${stepRowHtml('path', { label: 'A', weight: 50 })}${stepRowHtml('path', { label: 'B', weight: 50 })}</div>
        <button type="button" class="btn-secondary btn-auto btn-xs step-row-add" data-kind="path"><i class="icon-12" data-lucide="plus"></i> Add path</button>
        <p class="fs-caption text-muted mt-2">2 to 5 paths; the shares must add up to 100%. Each contact is sent down one path at random. Add a branch for each path after saving.</p>`;
      wireStepRows(container, 'path', 5);
      refreshIcons();
    } else if (type === 'go_to_flow') {
      const current = state.currentFlowGraph?.id;
      const channel = state.currentFlowGraph?.channel || 'whatsapp';
      const options = (state.flows || []).filter(f => f.id !== current && f.status !== 'archived' && (f.channel || 'whatsapp') === channel)
        .map(f => `<option value="${f.id}">${escapeHtml(f.name)}${f.status === 'active' ? '' : ' (draft)'}</option>`).join('');
      container.innerHTML = options
        ? `<div class="form-group"><label class="form-label" for="new-bot-flow-node-go-flow">Continue in flow</label><select id="new-bot-flow-node-go-flow" class="form-input">${options}</select></div>
           <p class="fs-caption text-muted">The contact leaves this flow and starts the chosen one. A draft flow must be activated first, or contacts stop here.</p>`
        : '<div class="form-hint">No other flow to go to yet. Create one first.</div>';
    } else if (type === 'http_request') {
      container.innerHTML = `
        <div class="row-gap"><div class="form-group"><label class="form-label" for="new-bot-flow-node-http-method">Method</label>
          <select id="new-bot-flow-node-http-method" class="form-input"><option value="POST">POST</option><option value="GET">GET</option></select></div>
        <div class="form-group flex-1"><label class="form-label" for="new-bot-flow-node-http-url">Address</label><input id="new-bot-flow-node-http-url" class="form-input" type="url" placeholder="https://api.example.com/leads" required /></div></div>
        <div class="form-group"><label class="form-label">Headers (optional, values are stored encrypted)</label>
          <div class="step-rows" data-kind="header"></div>
          <button type="button" class="btn-secondary btn-auto btn-xs step-row-add" data-kind="header"><i class="icon-12" data-lucide="plus"></i> Add header</button></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-http-body">JSON body (POST only)</label>
          <textarea id="new-bot-flow-node-http-body" class="form-input" rows="3" maxlength="10000" placeholder='{"name": "{{customer_name}}", "phone": "{{customer_phone}}"}'></textarea></div>
        <div class="form-group"><label class="form-label">Save values from the answer (optional)</label>
          <div class="step-rows" data-kind="save"></div>
          <button type="button" class="btn-secondary btn-auto btn-xs step-row-add" data-kind="save"><i class="icon-12" data-lucide="plus"></i> Add value to save</button></div>
        <p class="fs-caption text-muted">Public https addresses only; redirects are not followed; 10 second limit. Add a "Succeeded" and a "Failed" branch after saving.</p>`;
      wireStepRows(container, 'header', 10);
      wireStepRows(container, 'save', 10);
      refreshIcons();
    } else if (type === 'notify_team') {
      const members = (state.teamMembers || []).map(m => `<option value="${m.id}">${escapeHtml(m.name)} (${escapeHtml(m.role)})</option>`).join('');
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-notify-message">Message for your team</label><textarea id="new-bot-flow-node-notify-message" class="form-input" rows="2" maxlength="1000" required placeholder="{{customer_name}} wants a call back"></textarea></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-notify-member">Notify</label>
          <select id="new-bot-flow-node-notify-member" class="form-input"><option value="">Account owner</option>${members}</select></div>
        <p class="fs-caption text-muted">Adds a note in the chat and sends an email. Nothing is sent to the customer.</p>`;
    } else if (type === 'ai_step') {
      const fieldBoxes = state.contactAttributes.map(a => `<label class="ai-step-field-row"><input type="checkbox" class="ai-step-field" value="${a.id}" /> ${escapeHtml(a.name)} <span class="text-muted">(${escapeHtml(a.type)})</span></label>`).join('');
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-ai-mode">The AI should</label>
          <select id="new-bot-flow-node-ai-mode" class="form-input">
            <option value="classify">Sort the message into outcomes</option>
            <option value="extract">Pick out details into contact fields</option>
            <option value="answer">Answer from the AI Assistant's knowledge</option>
          </select></div>
        <div class="form-group" id="ai-step-instruction-group"><label class="form-label" for="new-bot-flow-node-ai-instruction">Instruction (optional)</label><textarea id="new-bot-flow-node-ai-instruction" class="form-input" rows="2" maxlength="500" placeholder="Is the customer asking about fees, timings or something else?"></textarea></div>
        <div id="ai-step-classify">
          <div class="step-rows" data-kind="outcome">${stepRowHtml('outcome', { label: '' })}${stepRowHtml('outcome', { label: '' })}</div>
          <button type="button" class="btn-secondary btn-auto btn-xs step-row-add" data-kind="outcome"><i class="icon-12" data-lucide="plus"></i> Add outcome</button>
          <p class="fs-caption text-muted mt-2">2 to 6 outcomes. Add a branch for each outcome, one for "No outcome fits", and one for "Failed" after saving.</p>
        </div>
        <div id="ai-step-extract" hidden>
          ${fieldBoxes ? `<fieldset class="form-group"><legend class="form-label">Fill these contact fields (up to 5)</legend>${fieldBoxes}</fieldset>` : '<div class="form-hint">No contact fields yet - create one in Settings &gt; Contact Attributes first.</div>'}
        </div>
        <p class="fs-caption text-muted" id="ai-step-answer-note" hidden>Uses the same knowledge, rules and "hand over" behaviour as the AI Assistant. Add an "always" branch and a "Failed" branch after saving.</p>
        <p class="fs-caption text-muted">Reads the customer's latest message. Runs only for numbers allowed in the AI pilot, after AI consent in Settings &gt; AI Assistant; each run counts toward the assistant's monthly limit. When the AI can't run or can't answer, the flow takes the "Failed" branch.</p>`;
      wireStepRows(container, 'outcome', 6);
      const modeSel = document.getElementById('new-bot-flow-node-ai-mode');
      const syncMode = () => {
        document.getElementById('ai-step-classify').hidden = modeSel.value !== 'classify';
        document.getElementById('ai-step-extract').hidden = modeSel.value !== 'extract';
        document.getElementById('ai-step-answer-note').hidden = modeSel.value !== 'answer';
        document.getElementById('ai-step-instruction-group').hidden = modeSel.value === 'answer';
      };
      modeSel.addEventListener('change', syncMode);
      syncMode();
      refreshIcons();
    } else if (type === 'ask_whatsapp_number') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-collect">Ask for</label><select id="new-bot-flow-node-collect" class="form-input"><option value="">WhatsApp number</option><option value="email">Email</option></select></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-body">Question</label><textarea id="new-bot-flow-node-body" class="form-input" rows="3" maxlength="900" required>What's your WhatsApp number? Please include the country code, for example +91 98765 43210.</textarea></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-retry">If the reply isn't a number, ask again with (optional)</label><textarea id="new-bot-flow-node-retry" class="form-input" rows="2" maxlength="900" placeholder="That doesn't look like a WhatsApp number. Please send it with your country code, for example +91 98765 43210."></textarea></div>
        <div class="form-group"><label class="form-label" for="new-bot-flow-node-timeout">Timeout, minutes (optional - only used if a "no reply" branch is added)</label><input type="number" id="new-bot-flow-node-timeout" class="form-input" min="1" step="any" /></div>
        <p class="fs-caption text-muted">A new number creates a WhatsApp contact and links this Instagram chat to it, so later tag, field and sequence steps act on that contact. A number that already belongs to a contact is not linked automatically: the Instagram inbox offers the link for someone to confirm. Asked again once if the reply isn't a number, then the "no reply" branch runs. An email is kept on the Instagram chat; without one the flow goes on.</p>`;
      const NUMBER_TEXT = document.getElementById('new-bot-flow-node-body').value;
      const EMAIL_TEXT = 'What is your email address? I will send the details right after.';
      document.getElementById('new-bot-flow-node-collect').addEventListener('change', (e) => {
        const email = e.target.value === 'email'; const question = document.getElementById('new-bot-flow-node-body');
        if ([NUMBER_TEXT, EMAIL_TEXT].includes(question.value)) question.value = email ? EMAIL_TEXT : NUMBER_TEXT; // not edited yet
        document.getElementById('new-bot-flow-node-retry').placeholder = email ? "That doesn't look like an email address. Please send it like name@example.com." : "That doesn't look like a WhatsApp number. Please send it with your country code, for example +91 98765 43210.";
      });
    } else if (type === 'capture_reply') {
      const attrOptions = state.contactAttributes.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join('');
      container.innerHTML = `
        <div class="form-group"><label class="form-label">Question</label><textarea id="new-bot-flow-node-body" class="form-input" rows="3" placeholder="What's your full name?" required></textarea></div>
        <div class="form-group">
          <label class="form-label">Save the reply as</label>
          ${state.contactAttributes.length
            ? `<select id="new-bot-flow-node-attribute-id" class="form-input" required><option value="">Choose an attribute…</option>${attrOptions}</select>`
            : `<div class="fs-label text-muted">No contact attributes exist yet - create one in Settings &gt; Contact Attributes first.</div>`}
        </div>
        <div class="form-group"><label class="form-label">Timeout, minutes (optional - only used if a "no reply" branch is added)</label><input type="number" id="new-bot-flow-node-timeout" class="form-input" min="1" step="any" /></div>
      `;
    } else if (type === 'send_form') {
      container.innerHTML = '<div class="form-hint">Loading your forms…</div>';
      loadFlowForms().then((forms) => {
        if (document.getElementById('new-bot-flow-node-type')?.value !== 'send_form') return;
        const usable = forms.filter(f => f.meta_flow_id && ['draft', 'published'].includes(f.status));
        container.innerHTML = usable.length ? `
          <div class="form-group"><label class="form-label" for="new-bot-flow-node-form-id">Form</label>
            <select id="new-bot-flow-node-form-id" class="form-input" required>${usable.map(f => `<option value="${f.id}">${escapeHtml(f.name)}${f.status === 'draft' ? ' (draft)' : ''}</option>`).join('')}</select></div>
          <div class="form-group"><label class="form-label" for="new-bot-flow-node-body">Message</label><textarea id="new-bot-flow-node-body" class="form-input" rows="2" maxlength="1024" required>Please fill in this short form.</textarea></div>
          <div class="form-group"><label class="form-label" for="new-bot-flow-node-cta">Button text</label><input id="new-bot-flow-node-cta" class="form-input" maxlength="30" value="Open form" required /></div>
          <div class="form-group"><label class="form-label" for="new-bot-flow-node-timeout">Timeout, minutes (optional - only used if a "not submitted in time" branch is added)</label><input type="number" id="new-bot-flow-node-timeout" class="form-input" min="1" step="any" /></div>
          <div class="form-hint">The flow waits here until the customer submits this form. Outside the 24-hour window the form's approved "Send anytime" template is used.</div>`
          : '<div class="form-hint">No form is ready to send yet. Create one on the Forms page first.</div>';
      });
    } else {
      container.innerHTML = '<div class="fs-label text-muted">Ends the flow - nothing further to configure.</div>';
    }
  }

  function renderNewNodeTemplateParams() {
    const container = document.getElementById('new-bot-flow-node-template-params');
    const name = document.getElementById('new-bot-flow-node-template')?.value;
    const template = state.templates.find(t => t.name === name);
    if (!container || !template) { if (container) container.innerHTML = ''; return; }
    const params = extractTemplateParams(template.body || '');
    if (template.header_type === 'TEXT' && template.header_content) {
      extractTemplateParams(template.header_content).forEach(p => { if (!params.includes(p)) params.push(p); });
    }
    // A URL button ending in {{1}} needs a value too (fix plan A4).
    const buttons = Array.isArray(template.buttons) ? template.buttons : [];
    const rows = params.map(p => ({ param: p, label: `{{${p}}}` }));
    buttons.forEach((btn, i) => {
      if (String(btn?.type).toUpperCase() === 'URL' && /\{\{.*?\}\}/.test(btn.url || '')) rows.push({ param: `button_${i}`, label: `Link button "${btn.text || i + 1}"` });
    });
    if (!rows.length) { container.innerHTML = '<div class="fs-label text-muted">This template has no parameters.</div>'; return; }
    container.innerHTML = rows.map(({ param: p, label }) => `
      <div class="form-group param-map-row" data-param="${escapeHtml(p)}">
        <label class="form-label">${escapeHtml(label)}</label>
        <select class="form-input param-map-source">
          <option value="contact_field:name">Contact Name</option>
          <option value="contact_field:phone">Contact Phone</option>
          ${(state.contactAttributes || []).map(a => `<option value="contact_attribute:${escapeHtml(a.id)}">Field: ${escapeHtml(a.name)}</option>`).join('')}
          <option value="static">Static Value</option>
        </select>
        <input type="text" class="form-input param-map-static-value mt-2" placeholder="Value" style="display: none;" />
      </div>
    `).join('');
    container.querySelectorAll('.param-map-source').forEach(sel => {
      sel.addEventListener('change', (e) => {
        const staticInput = e.target.closest('.param-map-row').querySelector('.param-map-static-value');
        staticInput.style.display = e.target.value === 'static' ? '' : 'none';
      });
    });
  }

  function renderNewNodeActionFields() {
    const container = document.getElementById('new-bot-flow-node-action-fields');
    const kind = document.getElementById('new-bot-flow-node-action-kind')?.value;
    if (!container) return;
    if (kind === 'add_tag' || kind === 'remove_tag') {
      const options = Object.values(state.tagsById).map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
      container.innerHTML = `<div class="form-group"><label class="form-label" for="new-bot-flow-node-tag-id">Tag</label><select id="new-bot-flow-node-tag-id" class="form-input">${options}</select></div>`;
    } else if (kind === 'set_field' || kind === 'clear_field') {
      const options = state.contactAttributes.map(a => `<option value="${a.id}">${escapeHtml(a.name)} (${escapeHtml(a.type)})</option>`).join('');
      container.innerHTML = `<div class="form-group"><label class="form-label" for="new-bot-flow-node-attribute-id">Contact field</label><select id="new-bot-flow-node-attribute-id" class="form-input">${options}</select></div>`
        + (kind === 'set_field' ? `<div class="form-group"><label class="form-label" for="new-bot-flow-node-field-value">Value</label><input id="new-bot-flow-node-field-value" class="form-input" maxlength="500" placeholder="e.g. Chennai or {{customer_name}}" /></div>` : '');
    } else if (kind === 'set_opt_in') {
      container.innerHTML = `
        <div class="form-group"><label class="form-label">New Status</label>
          <select id="new-bot-flow-node-opt-in-event" class="form-input">
            <option value="opted_in">Opted In</option>
            <option value="opted_out">Opted Out</option>
          </select>
        </div>
      `;
    } else if (kind === 'subscribe_sequence' || kind === 'unsubscribe_sequence') {
      const seqs = (state.sequences || []).filter(q => q.status !== 'archived');
      const options = seqs.map(q => `<option value="${q.id}">${escapeHtml(q.name)}${q.status === 'active' ? '' : ` (${escapeHtml(q.status)})`}</option>`).join('');
      container.innerHTML = `<div class="form-group"><label class="form-label" for="new-bot-flow-node-sequence-id">Sequence</label><select id="new-bot-flow-node-sequence-id" class="form-input">${options || '<option value="">No sequences yet - create one in Automation > Sequences</option>'}</select></div>`;
    } else if (kind === 'human_handoff') {
      container.innerHTML = `<div class="form-group"><label class="form-label" for="new-bot-flow-node-handoff-reason">Reason shown in the inbox (optional)</label><input id="new-bot-flow-node-handoff-reason" class="form-input" maxlength="200" placeholder="Wants to talk about a refund" /></div>`;
    } else {
      container.innerHTML = '';
    }
  }

  function collectNewNodeConfig(type) {
    if (type === 'send_text') {
      return { body: document.getElementById('new-bot-flow-node-body').value.trim() };
    }
    if (type === 'send_interactive_buttons') {
      const buttons = [];
      [1, 2, 3].forEach(i => {
        const title = document.getElementById(`new-bot-flow-node-btn-${i}`)?.value.trim();
        if (title) buttons.push({ id: `btn_${i}`, title });
      });
      const timeoutVal = document.getElementById('new-bot-flow-node-timeout').value;
      return {
        body: document.getElementById('new-bot-flow-node-body').value.trim(),
        buttons,
        ...(timeoutVal ? { timeout_minutes: Number(timeoutVal) } : {}),
      };
    }
    if (type === 'send_template') {
      const templateName = document.getElementById('new-bot-flow-node-template').value;
      const paramMappings = {};
      document.querySelectorAll('#new-bot-flow-node-template-params .param-map-row').forEach(row => {
        const param = row.dataset.param;
        const sourceVal = row.querySelector('.param-map-source').value;
        if (sourceVal === 'static') {
          paramMappings[param] = { source: 'static', value: row.querySelector('.param-map-static-value').value.trim() };
        } else if (sourceVal.startsWith('contact_attribute:')) {
          paramMappings[param] = { source: 'contact_attribute', attributeId: sourceVal.split(':')[1] };
        } else {
          const [, field] = sourceVal.split(':');
          paramMappings[param] = { source: 'contact_field', field };
        }
      });
      // Real bug, fixed: this config never included templateLanguage, so
      // flowEngine.js's executeSendTemplate always fell through to a
      // hardcoded 'en_US' default - flowEngine.js now reads the template's
      // real language from its own stored record directly instead of
      // trusting this config field, so this is no longer load-bearing for
      // correctness there, but it's included anyway so the flow's saved
      // config accurately reflects what the node will actually send,
      // matching the Chat send-template modal's own established pattern
      // (app.js's sendTemplateTarget.language) of always carrying the
      // real language alongside a template selection.
      const selectedTemplate = state.templates.find(t => t.name === templateName);
      return { templateName, paramMappings, templateLanguage: selectedTemplate?.language };
    }
    if (type === 'delay') {
      return { duration_minutes: Number(document.getElementById('new-bot-flow-node-duration').value) };
    }
    if (type === 'action') {
      const kind = document.getElementById('new-bot-flow-node-action-kind').value;
      if (kind === 'add_tag' || kind === 'remove_tag') return { kind, tag_id: document.getElementById('new-bot-flow-node-tag-id').value };
      if (kind === 'clear_field') return { kind, attribute_id: document.getElementById('new-bot-flow-node-attribute-id').value };
      if (kind === 'set_field') return { kind, attribute_id: document.getElementById('new-bot-flow-node-attribute-id').value, value: document.getElementById('new-bot-flow-node-field-value').value.trim() };
      if (kind === 'set_opt_in') return { kind, opt_in_event: document.getElementById('new-bot-flow-node-opt-in-event').value };
      if (kind === 'subscribe_sequence' || kind === 'unsubscribe_sequence') return { kind, sequence_id: document.getElementById('new-bot-flow-node-sequence-id').value };
      if (kind === 'human_handoff') {
        const reason = document.getElementById('new-bot-flow-node-handoff-reason')?.value.trim();
        return reason ? { kind, reason } : { kind };
      }
      return { kind };
    }
    if (type === 'condition') {
      return {
        match: document.getElementById('new-bot-flow-node-cond-match').value,
        rules: [...document.querySelectorAll('#new-bot-flow-node-config-fields .cond-rule')].map(readConditionRule),
      };
    }
    const fields = document.getElementById('new-bot-flow-node-config-fields');
    if (type === 'send_media') {
      const uploaded = document.getElementById('new-bot-flow-node-file').dataset;
      const filename = document.getElementById('new-bot-flow-node-filename').value.trim();
      const caption = document.getElementById('new-bot-flow-node-caption').value.trim();
      return {
        media_type: document.getElementById('new-bot-flow-node-media-type').value,
        ...(uploaded.fileId ? { file_id: uploaded.fileId, file_name: uploaded.fileName } : { media_url: document.getElementById('new-bot-flow-node-media-url').value.trim() }),
        ...(caption ? { caption } : {}), ...(filename ? { filename } : {}),
      };
    }
    if (type === 'send_list') {
      const timeoutVal = document.getElementById('new-bot-flow-node-timeout').value;
      const sectionTitle = document.getElementById('new-bot-flow-node-section-title').value.trim();
      const rows = [...fields.querySelectorAll('.list-row')]
        .map(r => ({ title: r.querySelector('.list-row-title').value.trim(), description: r.querySelector('.list-row-desc').value.trim() }))
        .filter(r => r.title)
        .map((r, i) => ({ id: `row_${i + 1}`, title: r.title, ...(r.description ? { description: r.description } : {}) }));
      return {
        body: document.getElementById('new-bot-flow-node-body').value.trim(),
        button: document.getElementById('new-bot-flow-node-list-button').value.trim(),
        ...(sectionTitle ? { section_title: sectionTitle } : {}),
        rows,
        ...(timeoutVal ? { timeout_minutes: Number(timeoutVal) } : {}),
      };
    }
    if (type === 'randomizer') {
      return {
        paths: [...fields.querySelectorAll('.path-row')].map((r, i) => ({
          id: `path_${i + 1}`,
          label: r.querySelector('.path-row-label').value.trim(),
          weight: Number(r.querySelector('.path-row-weight').value),
        })),
      };
    }
    if (type === 'http_request') {
      const method = document.getElementById('new-bot-flow-node-http-method').value;
      const body = document.getElementById('new-bot-flow-node-http-body').value.trim();
      return {
        method,
        url: document.getElementById('new-bot-flow-node-http-url').value.trim(),
        headers: [...fields.querySelectorAll('.header-row')].map(r => ({ name: r.querySelector('.header-row-name').value.trim(), value: r.querySelector('.header-row-value').value }))
          .filter(h => h.name),
        ...(method === 'POST' && body ? { body } : {}),
        save: [...fields.querySelectorAll('.save-row')].map(r => ({ path: r.querySelector('.save-row-path').value.trim(), attribute_id: r.querySelector('.save-row-attr').value }))
          .filter(x => x.path),
      };
    }
    if (type === 'go_to_flow') return { flow_id: document.getElementById('new-bot-flow-node-go-flow')?.value || null };
    if (type === 'notify_team') {
      const member = document.getElementById('new-bot-flow-node-notify-member').value;
      return { message: document.getElementById('new-bot-flow-node-notify-message').value.trim(), ...(member ? { team_member_id: member } : {}) };
    }
    if (type === 'send_form') {
      const timeoutVal = document.getElementById('new-bot-flow-node-timeout')?.value;
      return {
        form_id: document.getElementById('new-bot-flow-node-form-id')?.value || null,
        body: document.getElementById('new-bot-flow-node-body')?.value.trim() || '',
        cta: document.getElementById('new-bot-flow-node-cta')?.value.trim() || 'Open form',
        ...(timeoutVal ? { timeout_minutes: Number(timeoutVal) } : {}),
      };
    }
    if (type === 'ai_step') {
      const mode = document.getElementById('new-bot-flow-node-ai-mode').value;
      const instruction = document.getElementById('new-bot-flow-node-ai-instruction').value.trim();
      if (mode === 'classify') {
        return {
          mode, ...(instruction ? { instruction } : {}),
          paths: [...fields.querySelectorAll('.outcome-row')].map((r, i) => ({ id: `outcome_${i + 1}`, label: r.querySelector('.outcome-row-label').value.trim() })),
        };
      }
      if (mode === 'extract') {
        return { mode, ...(instruction ? { instruction } : {}), attribute_ids: [...fields.querySelectorAll('.ai-step-field:checked')].map(b => b.value).slice(0, 5) };
      }
      return { mode };
    }
    if (type === 'ask_whatsapp_number') {
      const timeoutVal = document.getElementById('new-bot-flow-node-timeout').value;
      const retry = document.getElementById('new-bot-flow-node-retry').value.trim();
      return {
        body: document.getElementById('new-bot-flow-node-body').value.trim(),
        ...(document.getElementById('new-bot-flow-node-collect').value === 'email' ? { collect: 'email' } : {}),
        ...(retry ? { retry_body: retry } : {}),
        ...(timeoutVal ? { timeout_minutes: Number(timeoutVal) } : {}),
      };
    }
    if (type === 'capture_reply') {
      const timeoutVal = document.getElementById('new-bot-flow-node-timeout').value;
      return {
        body: document.getElementById('new-bot-flow-node-body').value.trim(),
        attribute_id: document.getElementById('new-bot-flow-node-attribute-id')?.value || null,
        ...(timeoutVal ? { timeout_minutes: Number(timeoutVal) } : {}),
      };
    }
    return {};
  }

  // --- Support Tickets ---
  const TICKET_STATUS_TONE = {
    open: 'warning',
    in_progress: 'info',
    resolved: 'success',
    closed: 'neutral',
  };

  function renderTickets() {
    const ticketsList = document.getElementById('tickets-list');
    if (!ticketsList) return;

    if (!state.tickets.length) {
      ticketsList.innerHTML = `<div class="empty-state">
        <i data-lucide="life-buoy" class="empty-icon"></i>
        <div class="empty-title">No support tickets yet</div>
        <div>Stuck on something? Tell the Wasi team and we will help.</div>
        <div class="empty-why">Your tickets and our replies stay here, so nothing gets lost.</div>
        <button type="button" class="btn-primary btn-auto" id="tickets-empty-create">Ask the Wasi team</button>
      </div>`;
      refreshIcons();
      document.getElementById('tickets-empty-create')?.addEventListener('click', () => document.getElementById('open-create-ticket-modal')?.click());
      return;
    }

    ticketsList.innerHTML = state.tickets.map(t => {
      const tone = TICKET_STATUS_TONE[t.status] || 'warning';
      return `
        <div class="support-ticket-card">
          <div class="support-ticket-main">
            <span class="support-ticket-subject">${esc(t.subject)}</span>
            <span class="support-ticket-date">Created ${new Date(t.created_at).toLocaleDateString()}</span>
          </div>
          <span class="badge badge-${tone}">${esc(t.status.replace('_', ' '))}</span>
        </div>
      `;
    }).join('');
  }

  // --- Templates Grid ---
  const TEMPLATE_STATUS_LABELS = {
    approved: 'Approved',
    pending: 'Pending',
    rejected: 'Rejected',
    paused: 'Paused',
    disabled: 'Disabled',
    pending_deletion: 'Pending Deletion',
    in_appeal: 'In Appeal',
  };

  // Search/status/category are client-side filters over the already-loaded
  // list (no new endpoint), same as Campaigns/Contacts. loadState drives the
  // skeleton/error states: only 'loading' when there's nothing to show yet.
  const templatesView = { q: '', status: '', category: '', loadState: 'ready' };
  const TEMPLATE_STATUS_BADGE = {
    approved: 'badge-success', pending: 'badge-warning', rejected: 'badge-danger',
    disabled: 'badge-danger', paused: 'badge-neutral', pending_deletion: 'badge-neutral',
    in_appeal: 'badge-info',
  };

  // Meta moved the template to another category (migration 109): either
  // at approval (submitted as Utility, approved as Marketing) or later.
  function templateCategoryChanged(t) {
    return Boolean(t.previous_category && t.previous_category !== t.category);
  }

  function templateCategoryNote(t) {
    const when = (d) => (d ? new Date(d).toLocaleDateString() : '');
    if (templateCategoryChanged(t)) {
      const cost = t.category === 'Marketing' ? ' Marketing messages cost more and only go to contacts who opted in.' : '';
      return `<p class="template-category-change" role="note"><i data-lucide="alert-triangle" class="icon-14" aria-hidden="true"></i> Meta changed the category from ${esc(t.previous_category)} to ${esc(t.category)}${t.category_changed_at ? ' (' + esc(when(t.category_changed_at)) + ')' : ''}.${cost}</p>`;
    }
    if (t.upcoming_category) {
      return `<p class="template-category-change" role="note"><i data-lucide="alert-triangle" class="icon-14" aria-hidden="true"></i> Meta ${t.upcoming_category_at && new Date(t.upcoming_category_at) < new Date() ? 'planned to' : 'will'} change the category to ${esc(t.upcoming_category)}${t.upcoming_category_at ? ' on ' + esc(when(t.upcoming_category_at)) : ''}.</p>`;
    }
    return '';
  }

  function getFilteredTemplates() {
    const q = templatesView.q.trim().toLowerCase();
    return state.templates.filter((t) =>
      (!templatesView.status || (t.status || 'pending') === templatesView.status) &&
      (!templatesView.category
        || (templatesView.category === 'changed' ? templateCategoryChanged(t) || Boolean(t.upcoming_category) : t.category === templatesView.category)) &&
      (!q || (t.name || '').toLowerCase().includes(q) || (t.body || '').toLowerCase().includes(q))
    );
  }

  function renderTemplates() {
    const templatesGrid = document.getElementById('templates-grid');
    if (!templatesGrid) return;

    if (templatesView.loadState === 'loading') {
      templatesGrid.className = 'templates-grid';
      templatesGrid.innerHTML = [55, 45, 60].map((w) =>
        `<div class="template-card template-skeleton"><span class="skeleton sk-title" style="width:${w}%;"></span><span class="skeleton sk-line w-90"></span><span class="skeleton sk-line w-65"></span></div>`).join('');
      return;
    }
    if (templatesView.loadState === 'error') {
      templatesGrid.className = 'templates-grid templates-grid-state';
      templatesGrid.innerHTML = `
        <div class="error-state">
          <div>Couldn't load your templates.</div>
          <button type="button" class="btn-secondary" id="templates-retry-btn">Try again</button>
        </div>`;
      return;
    }
    if (!state.templates.length) {
      templatesGrid.className = 'templates-grid templates-grid-state';
      templatesGrid.innerHTML = `
        <div class="empty-state">
          <i data-lucide="file-text" class="empty-icon"></i>
          <div class="empty-title">No templates yet</div>
          <div>Create a template, or connect a WhatsApp number to sync your approved templates from Meta.</div>
          <div class="empty-why">WhatsApp only lets you start a conversation or send a campaign with an approved template.</div>
          <button type="button" class="btn-primary btn-auto" id="templates-empty-create">Create your first template</button>
        </div>`;
      refreshIcons();
      return;
    }
    const filtered = getFilteredTemplates();
    if (!filtered.length) {
      templatesGrid.className = 'templates-grid templates-grid-state';
      templatesGrid.innerHTML = `
        <div class="empty-state">
          <i data-lucide="search-x" class="empty-icon"></i>
          <div class="empty-title">No templates match</div>
          <div>Try a different search or clear the filters.</div>
          <button type="button" class="btn-secondary" id="templates-clear-filters">Clear filters</button>
        </div>`;
      refreshIcons();
      return;
    }

    templatesGrid.className = 'templates-grid';
    templatesGrid.innerHTML = filtered.map((t) => {
      const status = t.status || 'pending';
      const statusLabel = TEMPLATE_STATUS_LABELS[status] || status;
      const badgeCls = TEMPLATE_STATUS_BADGE[status] || 'badge-neutral';
      // Authentication templates have no author-written body - Meta
      // generates that text itself (see metaClient.js's
      // buildAuthenticationPayload) - so t.body is null for these, not a
      // display bug to work around with a fallback string.
      const bodyPreview = t.category === 'Authentication'
        ? 'Meta-generated verification message (code delivery, expiration notice, security disclaimer).'
        : esc(t.body || '');
      const rejectionNote = status === 'rejected' && t.rejection_reason
        ? `<p class="template-rejection-reason">${esc(t.rejection_reason)}</p>`
        : '';
      // orphaned_at: this row was previously confirmed to exist on Meta
      // (has a meta_template_id) but the last sync didn't find it there
      // anymore - most likely deleted directly in Business Manager. Never
      // deleted locally (see templateSyncService.js) - surfaced instead,
      // so it doesn't just silently vanish from view with no explanation.
      const orphanedNote = t.orphaned_at
        ? `<p class="template-rejection-reason">Not found on Meta as of the last sync - may have been deleted in WhatsApp Manager.</p>`
        : '';

      return `
        <div class="template-card">
          <div class="template-card-main">
            <div class="template-card-head">
              <span class="template-card-name">${esc(t.name)}</span>
              <span class="badge ${badgeCls}">${esc(statusLabel)}</span>
            </div>
            <p class="template-card-body">${bodyPreview}</p>
            ${rejectionNote}
            ${orphanedNote}
            ${templateCategoryNote(t)}
          </div>
          <div class="template-card-foot">
            <span class="template-card-meta">${esc(t.category)}${templateCategoryChanged(t) ? ' (was ' + esc(t.previous_category) + ')' : ''}${t.language ? ' · ' + esc(t.language) : ''}</span>
            <div class="template-card-actions">
              <button type="button" class="btn-ghost btn-sm tpl-action preview-template-btn" data-preview-template="${esc(t.id)}" title="Preview in chat" aria-label="Preview ${esc(t.name)}"><i data-lucide="eye" class="icon-14"></i></button>
              <button type="button" class="btn-ghost btn-sm tpl-action edit-template-btn" data-edit-template="${esc(t.id)}" title="${t.cards ? 'Meta does not support editing a carousel template - delete and recreate instead' : 'Edit template'}" aria-label="Edit ${esc(t.name)}" ${t.cards ? 'disabled' : ''}><i data-lucide="pencil" class="icon-14"></i></button>
              ${t.cards ? `<button type="button" class="btn-ghost btn-sm tpl-action manage-carousel-media-btn" data-manage-carousel-media="${esc(t.id)}" title="Replace a card's image/video - no re-approval needed" aria-label="Manage images for ${esc(t.name)}"><i data-lucide="image" class="icon-14"></i></button>` : ''}
              <button type="button" class="btn-ghost btn-sm tpl-action tpl-action-danger delete-template-btn" data-delete-template="${esc(t.id)}" title="Delete template" aria-label="Delete ${esc(t.name)}"><i data-lucide="trash-2" class="icon-14"></i></button>
            </div>
          </div>
        </div>
      `;
    }).join('');
    refreshIcons();
  }

  function reloadTemplatesWithState() {
    if (!state.templates.length) { templatesView.loadState = 'loading'; renderTemplates(); }
    return authFetch('/api/templates').then((templates) => {
      state.templates = templates;
      templatesView.loadState = 'ready';
      if (state.currentView === 'template') renderTemplates();
    }).catch(() => {
      // Keep showing whatever is already loaded; surface the error state
      // only when there is nothing to show.
      if (!state.templates.length) templatesView.loadState = 'error';
      if (state.currentView === 'template') renderTemplates();
    });
  }

  document.getElementById('template-search')?.addEventListener('input', (e) => {
    templatesView.q = e.target.value;
    renderTemplates();
  });
  document.getElementById('template-status-filter')?.addEventListener('change', (e) => {
    templatesView.status = e.target.value;
    renderTemplates();
  });
  document.getElementById('template-category-filter')?.addEventListener('change', (e) => {
    templatesView.category = e.target.value;
    renderTemplates();
  });

  // --- Template Library (wasi-master-plan.md §2) ---
  // "Use this Template" reuses the EXISTING Create Template modal/submit
  // path entirely (open-create-template-modal's own handler, above) - this
  // section only ever populates that form's fields and opens it; it never
  // POSTs to /api/templates itself. GET /api/template-library and
  // POST /api/template-library/:id/use (usage logging only) are the only
  // new endpoints this feature touches.

  // Meta template names must be lowercase/underscore only
  // (messageTemplateCreateSchema's regex) and unique per client+language -
  // this is a starting suggestion, not a guaranteed-unique final value; the
  // name field stays fully editable and a real collision surfaces the
  // existing 409 error same as any manually-typed name would.
  function slugifyTemplateName(title) {
    const slug = (title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60);
    return slug || 'template';
  }

  function populateLibraryFilterOptions() {
    const useCases = [...new Set(state.libraryEntries.map((t) => t.use_case))].sort();

    const useCaseSelect = document.getElementById('library-filter-use-case');
    if (useCaseSelect) {
      const current = useCaseSelect.value;
      useCaseSelect.innerHTML = '<option value="">All Use Cases</option>' +
        useCases.map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(u.replace(/_/g, ' '))}</option>`).join('');
      useCaseSelect.value = current;
    }
  }

  function filteredLibraryEntries() {
    const category = document.getElementById('library-filter-category')?.value || '';
    const useCase = document.getElementById('library-filter-use-case')?.value || '';
    return state.libraryEntries.filter((t) =>
      (!category || t.category === category) &&
      (!useCase || t.use_case === useCase)
    );
  }

  function libraryTemplateCardHtml(t) {
    const preview = t.category === 'Authentication'
      ? 'Meta-generated verification message (code delivery, expiration notice).'
      : escapeHtml((t.body || '').length > 90 ? `${t.body.slice(0, 90)}…` : (t.body || ''));
    const selected = state.librarySelectedEntry?.id === t.id ? ' selected' : '';
    return `
      <div class="template-card library-template-card${selected}" data-library-id="${esc(t.id)}" role="button" tabindex="0" aria-pressed="${selected ? 'true' : 'false'}">
        <div class="template-card-main">
          <div class="template-card-head">
            <span class="template-card-name">${esc(t.title)}</span>
            <span class="badge badge-neutral template-badge">${esc(t.category)}</span>
          </div>
          <p class="template-card-body">${preview}</p>
        </div>
        <div class="template-card-meta">${esc(t.use_case.replace(/_/g, ' '))}</div>
      </div>
    `;
  }

  // One section per industry, always visible (not gated behind a filter) -
  // each section names its industry and lists its own templates below it,
  // same layout for every industry. Category/use-case dropdowns still narrow
  // which cards show up within each section.
  function renderLibraryGrid() {
    const grid = document.getElementById('library-grid');
    if (!grid) return;
    const entries = filteredLibraryEntries();

    if (!entries.length) {
      grid.innerHTML = `<div class="empty-state"><i data-lucide="search-x" class="empty-icon"></i><div class="empty-title">No templates match</div><div>Try a different category or use case.</div></div>`;
      refreshIcons();
      return;
    }

    const industries = [...new Set(state.libraryEntries.map((t) => t.industry))];
    const sections = industries
      .map((industry) => ({ industry, items: entries.filter((t) => t.industry === industry) }))
      .filter((section) => section.items.length > 0);

    grid.innerHTML = sections.map(({ industry, items }) => `
      <div class="library-industry-section" data-industry="${esc(industry)}">
        <h3 class="library-section-title">
          ${esc(industry)}
          <span class="library-section-count">${items.length} template${items.length === 1 ? '' : 's'}</span>
        </h3>
        <div class="templates-grid">
          ${items.map(libraryTemplateCardHtml).join('')}
        </div>
      </div>
    `).join('');

    grid.querySelectorAll('[data-library-id]').forEach((card) => {
      card.addEventListener('click', () => selectLibraryEntry(card.dataset.libraryId));
      card.addEventListener('keydown', onLibraryCardKeydown);
    });
  }

  // Below the tablet breakpoint the preview stacks under the list, off-screen
  // after a card tap - bring it into view.
  function revealPreviewOnNarrow(panelId) {
    if (!window.matchMedia('(max-width: 900px)').matches) return;
    document.getElementById(panelId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // Cards are role=button divs - Enter/Space must select like a click.
  function onLibraryCardKeydown(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.currentTarget.click();
  }

  function selectLibraryEntry(id) {
    const entry = state.libraryEntries.find((t) => t.id === id);
    if (!entry) return;
    state.librarySelectedEntry = entry;
    renderLibraryGrid();
    renderLibraryPreview(entry);
    revealPreviewOnNarrow('library-preview-panel');
  }

  // Same WhatsApp-bubble preview markup/CSS as the Create Template modal's
  // own preview (template-preview-frame/-bubble/-header/-footer/-buttons) -
  // reused as-is, not reimplemented, so a library preview and the modal's
  // preview of the same content always look identical.
  function renderLibraryPreview(entry) {
    const panel = document.getElementById('library-preview-panel');
    if (!panel) return;

    let bubbleHtml;
    if (entry.category === 'Authentication') {
      bubbleHtml = `
        <div>Your verification code is *123456*. For your security, do not share this code with anyone.</div>
        <div class="template-preview-buttons"><div class="template-preview-button">&#128203; Copy Code</div></div>
      `;
    } else {
      const samples = entry.sample_values_json || {};
      let html = '';
      if (entry.header_type === 'TEXT' && entry.header_content) {
        html += `<div class="template-preview-header">${escapeHtml(substituteTemplateParams(entry.header_content, samples))}</div>`;
      }
      html += `<div>${escapeHtml(substituteTemplateParams(entry.body, samples))}</div>`;
      if (entry.footer) {
        html += `<div class="template-preview-footer">${escapeHtml(entry.footer)}</div>`;
      }
      const buttons = entry.buttons_json || [];
      if (buttons.length) {
        const icon = { URL: '&#128279;', PHONE_NUMBER: '&#128222;', QUICK_REPLY: '&#8617;' };
        html += `<div class="template-preview-buttons">${buttons.map((b) =>
          `<div class="template-preview-button">${icon[b.type] || ''} ${escapeHtml(b.text || '')}</div>`
        ).join('')}</div>`;
      }
      bubbleHtml = html;
    }

    panel.innerHTML = `
      <div class="library-preview-meta">${escapeHtml(entry.industry)} &middot; ${escapeHtml(entry.use_case.replace(/_/g, ' '))} &middot; ${escapeHtml(entry.category)}</div>
      <h3 class="library-preview-title">${esc(entry.title)}</h3>
      <div class="template-preview-frame">
        <div class="msg-bubble msg-out template-preview-bubble" id="library-preview-bubble"></div>
      </div>
      <p class="library-preview-note">Pre-vetted against Meta's policy - first-attempt approval rates are higher, but this is not a guarantee of approval. Review and customize before submitting.</p>
      <button type="button" class="btn-primary btn-block" id="use-library-template-btn">Use This Template</button>
    `;
    const bubble = document.getElementById('library-preview-bubble');
    if (bubble) bubble.innerHTML = bubbleHtml;
    document.getElementById('use-library-template-btn')?.addEventListener('click', () => useTemplateFromLibrary(entry));
  }

  async function loadTemplateLibrary() {
    const grid = document.getElementById('library-grid');
    try {
      const entries = await authFetch('/api/template-library');
      state.libraryEntries = entries;
      populateLibraryFilterOptions();
      renderLibraryGrid();
    } catch (err) {
      if (grid) {
        grid.innerHTML = '<div class="error-state"><div>Couldn\'t load the template library.</div><button type="button" class="btn-secondary" id="library-retry-btn">Try again</button></div>';
        document.getElementById('library-retry-btn')?.addEventListener('click', () => {
          grid.innerHTML = '<div class="templates-grid"><div class="template-card template-skeleton"><span class="skeleton sk-title w-55"></span><span class="skeleton sk-line w-90"></span></div></div>';
          loadTemplateLibrary();
        });
      }
    }
  }

  // --- Meta Official Template Library (wasi-master-plan.md §2b) ---
  // A second, clearly separate source from state.libraryEntries above -
  // never merged into the same array/grid (Phase 0 decision: conflating the
  // two would mislead a client about which templates still need to wait for
  // Meta's review). GET /api/template-library/meta already only returns
  // zero-variable entries (server-side filter, routes/templateLibrary.js) -
  // this UI doesn't need to re-check that itself.
  const LIBRARY_SOURCE_SUBTITLES = {
    wasi: 'Pre-vetted, ready-to-customize WhatsApp templates by industry - checked against Meta\'s real policy, first-attempt approval rates are higher, but nothing here is guaranteed approved. Pick one, adjust it, and submit it as your own.',
    meta: 'Meta\'s own official template catalog - fixed content, Utility category only, written and pre-approved by Meta itself. Using one skips the normal review wait entirely; you can only fill in a name and any button destinations, not the wording.',
  };

  function switchLibrarySource(source) {
    document.getElementById('library-source-subtitle').textContent = LIBRARY_SOURCE_SUBTITLES[source];
    document.getElementById('library-source-wasi').style.display = source === 'wasi' ? '' : 'none';
    document.getElementById('library-source-meta').style.display = source === 'meta' ? '' : 'none';
    document.querySelectorAll('.library-source-tab').forEach((btn) => {
      const active = btn.dataset.librarySource === source;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
  }

  document.querySelectorAll('.library-source-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchLibrarySource(btn.dataset.librarySource));
  });
  // Arrow keys move between the two tabs (WAI-ARIA tablist pattern).
  document.querySelector('.library-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const tabs = [...document.querySelectorAll('.library-source-tab')];
    const next = tabs[(tabs.indexOf(document.activeElement) + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    if (!next) return;
    next.focus();
    switchLibrarySource(next.dataset.librarySource);
  });

  async function loadMetaTemplateLibrary() {
    const grid = document.getElementById('meta-library-grid');
    try {
      const entries = await authFetch('/api/template-library/meta');
      state.metaLibraryEntries = entries;
      const useCaseSelect = document.getElementById('meta-library-filter-usecase');
      if (useCaseSelect) {
        const useCases = [...new Set(entries.map((e) => e.usecase).filter(Boolean))].sort();
        const current = useCaseSelect.value;
        useCaseSelect.innerHTML = '<option value="">All Use Cases</option>' +
          useCases.map((u) => `<option value="${escapeHtml(u)}">${escapeHtml(u.replace(/_/g, ' '))}</option>`).join('');
        useCaseSelect.value = current;
      }
      renderMetaLibraryGrid();
    } catch (err) {
      if (grid) {
        grid.innerHTML = '<div class="error-state"><div>Couldn\'t load Meta\'s template library.</div><button type="button" class="btn-secondary" id="meta-library-retry-btn">Try again</button></div>';
        document.getElementById('meta-library-retry-btn')?.addEventListener('click', loadMetaTemplateLibrary);
      }
    }
  }

  function filteredMetaLibraryEntries() {
    const useCase = document.getElementById('meta-library-filter-usecase')?.value || '';
    const search = (document.getElementById('meta-library-search')?.value || '').trim().toLowerCase();
    return state.metaLibraryEntries.filter((e) =>
      (!useCase || e.usecase === useCase) &&
      (!search || e.name.toLowerCase().includes(search) || (e.body || '').toLowerCase().includes(search))
    );
  }

  function renderMetaLibraryGrid() {
    const grid = document.getElementById('meta-library-grid');
    if (!grid) return;
    const entries = filteredMetaLibraryEntries();

    if (!entries.length) {
      grid.innerHTML = `<div class="empty-state"><i data-lucide="search-x" class="empty-icon"></i><div class="empty-title">No templates match</div><div>Try a different search or use case.</div></div>`;
      refreshIcons();
      return;
    }

    grid.innerHTML = entries.map((e) => {
      const selected = state.metaLibrarySelectedEntry?.id === e.id ? ' selected' : '';
      const preview = escapeHtml((e.body || '').length > 90 ? `${e.body.slice(0, 90)}…` : (e.body || ''));
      return `
        <div class="template-card library-template-card${selected}" data-meta-library-id="${esc(e.id)}" role="button" tabindex="0" aria-pressed="${selected ? 'true' : 'false'}">
          <div class="template-card-main">
            <div class="template-card-head">
              <span class="template-card-name">${esc(e.name)}</span>
              <span class="badge badge-success template-badge">Meta Official</span>
            </div>
            <p class="template-card-body">${preview}</p>
          </div>
          <div class="template-card-meta">${esc((e.usecase || '').replace(/_/g, ' ') || 'General')}</div>
        </div>
      `;
    }).join('');

    grid.querySelectorAll('[data-meta-library-id]').forEach((card) => {
      card.addEventListener('click', () => selectMetaLibraryEntry(card.dataset.metaLibraryId));
      card.addEventListener('keydown', onLibraryCardKeydown);
    });
  }

  function selectMetaLibraryEntry(id) {
    const entry = state.metaLibraryEntries.find((e) => e.id === id);
    if (!entry) return;
    state.metaLibrarySelectedEntry = entry;
    renderMetaLibraryGrid();
    renderMetaLibraryPreview(entry);
    revealPreviewOnNarrow('meta-library-preview-panel');
  }

  // Same template-preview-bubble markup as everything else in this app
  // (renderTemplateBubbleMarkup, shared with the Create Template modal and
  // the read-only per-card preview) - a small field-name adapter since this
  // entry comes from meta_template_library_cache's own column names
  // (header_text/buttons_json), not message_templates'.
  function renderMetaLibraryPreview(entry) {
    const panel = document.getElementById('meta-library-preview-panel');
    if (!panel) return;

    const bubbleShim = {
      header_type: entry.header_text ? 'TEXT' : 'NONE',
      header_content: entry.header_text,
      body: entry.body,
      footer_text: entry.footer_text,
      buttons: entry.buttons_json || [],
    };

    panel.innerHTML = `
      <div class="library-preview-meta">${escapeHtml((entry.usecase || '').replace(/_/g, ' ') || 'General')} &middot; Meta Official &middot; Utility</div>
      <h3 class="library-preview-title">${esc(entry.name)}</h3>
      <div class="template-preview-frame">
        <div class="msg-bubble msg-out template-preview-bubble" id="meta-library-preview-bubble"></div>
      </div>
      <p class="library-preview-note">Written and pre-approved by Meta - skips the normal review wait entirely. Content can't be edited; only the name and button destinations below.</p>
      <button type="button" class="btn-primary btn-block" id="use-meta-library-template-btn">Use This Template</button>
    `;
    const bubble = document.getElementById('meta-library-preview-bubble');
    if (bubble) bubble.innerHTML = renderTemplateBubbleMarkup(bubbleShim, {});
    document.getElementById('use-meta-library-template-btn')?.addEventListener('click', () => openUseMetaLibraryTemplateModal(entry));
  }

  // Opens the narrow "Use Meta Official Template" modal (Phase 0 decision -
  // NOT the rich Create Template modal, since this content can't be edited).
  // One button-destination input per URL/PHONE_NUMBER button the entry has;
  // other button types (e.g. QUICK_REPLY) need no input, their text is fixed.
  function openUseMetaLibraryTemplateModal(entry) {
    document.getElementById('meta-use-preview-bubble').innerHTML = renderTemplateBubbleMarkup({
      header_type: entry.header_text ? 'TEXT' : 'NONE',
      header_content: entry.header_text,
      body: entry.body,
      footer_text: entry.footer_text,
      buttons: entry.buttons_json || [],
    }, {});
    document.getElementById('meta-use-template-name').value = slugifyTemplateName(entry.name);

    const inputsContainer = document.getElementById('meta-use-button-inputs');
    const editableButtons = (entry.buttons_json || []).filter((b) => b.type === 'URL' || b.type === 'PHONE_NUMBER');
    inputsContainer.innerHTML = editableButtons.map((b, i) => {
      if (b.type === 'URL') {
        return `
          <div class="form-group mt-3">
            <label class="form-label">Button "${escapeHtml(b.text || 'Link')}" - your website URL</label>
            <input type="text" class="form-input meta-use-button-input" data-button-index="${i}" data-button-type="URL" placeholder="https://your-site.example.com">
          </div>
        `;
      }
      return `
        <div class="form-group mt-3">
          <label class="form-label">Button "${escapeHtml(b.text || 'Call')}" - your phone number</label>
          <input type="text" class="form-input meta-use-button-input" data-button-index="${i}" data-button-type="PHONE_NUMBER" placeholder="+919876543210">
        </div>
      `;
    }).join('');

    document.getElementById('meta-use-error').style.display = 'none';
    document.getElementById('meta-use-submit-btn').onclick = () => submitUseMetaLibraryTemplate(entry);
    document.getElementById('modal-use-meta-library-template')?.classList.add('open');
  }

  async function submitUseMetaLibraryTemplate(entry) {
    const errorEl = document.getElementById('meta-use-error');
    errorEl.style.display = 'none';
    const name = document.getElementById('meta-use-template-name').value.trim();
    if (!name) {
      errorEl.textContent = 'Template name is required.';
      errorEl.style.display = 'block';
      return;
    }

    const buttonInputs = [];
    let missingInput = false;
    document.querySelectorAll('.meta-use-button-input').forEach((input) => {
      const type = input.dataset.buttonType;
      const value = input.value.trim();
      if (!value) { missingInput = true; return; }
      buttonInputs.push(type === 'URL'
        ? { type: 'URL', base_url: value }
        : { type: 'PHONE_NUMBER', phone_number: value });
    });
    if (missingInput) {
      errorEl.textContent = 'Every button above needs a value before this can be submitted.';
      errorEl.style.display = 'block';
      return;
    }

    try {
      await authFetch(`/api/template-library/meta/${entry.id}/use`, {
        method: 'POST',
        body: JSON.stringify({ name, buttonInputs: buttonInputs.length ? buttonInputs : undefined }),
      });
      document.getElementById('modal-use-meta-library-template')?.classList.remove('open');
      showToast('Submitted to Meta');
      switchView('template');
      refreshTemplates();
    } catch (err) {
      errorEl.textContent = err.message;
      errorEl.style.display = 'block';
    }
  }

  // Opens the EXISTING Create Template modal pre-filled from a library
  // entry - mirrors open-create-template-modal's own reset/WABA-status/
  // gating sequence exactly, then fills in the fields a manual author would
  // have typed. Everything stays editable before submit; nothing here
  // bypasses messageTemplateCreateSchema or validateTemplateText - the
  // actual POST /api/templates on submit is completely unchanged.
  async function useTemplateFromLibrary(entry) {
    document.getElementById('create-template-form')?.reset();
    templateButtons = [];
    templateCards = [];
    renderTemplateCardsList();
    // Without this, a category select left disabled by a previous
    // Carousel/LTO/Authentication type-picker visit (setTemplateType
    // locks it for 3 of the 4 types) would stay stuck disabled here too -
    // this entry point bypasses the picker entirely and needs every
    // field re-enabled itself, same as open-create-template-modal's own
    // resetTemplateModalToCreateMode call.
    resetTemplateModalToCreateMode();

    try {
      const status = await authFetch('/api/onboarding/whatsapp/status');
      state.wabaConnected = Boolean(status.connected);
      state.marketingMessagesOn = status.waba?.mm_api_enabled === true;
    } catch (err) {
      state.wabaConnected = false;
    }
    applyMediaHeaderGating();

    document.getElementById('new-template-name').value = slugifyTemplateName(entry.title);
    document.getElementById('new-template-category').value = entry.category;
    const languageSelect = document.getElementById('new-template-language');
    if (languageSelect && entry.language && [...languageSelect.options].some((o) => o.value === entry.language)) {
      languageSelect.value = entry.language;
    }

    if (entry.category !== 'Authentication') {
      document.getElementById('new-template-header-type').value = entry.header_type || 'NONE';
      document.getElementById('new-template-header-text').value = entry.header_content || '';
      document.getElementById('new-template-body').value = entry.body || '';
      document.getElementById('new-template-footer').value = entry.footer || '';
      templateButtons = (entry.buttons_json || []).map((b) => ({
        type: b.type, text: b.text || '', url: b.url || '', phone_number: b.phone_number || '',
      }));
    } else if (entry.auth_options) {
      // The library's suggested defaults for this Authentication entry
      // (e.g. a shorter code-expiration window for a login OTP vs. account
      // verification) - same fields the modal's own Authentication UI
      // already has, updateTemplateCategoryFields (triggered by
      // syncTemplateFormUI below) just shows/hides them, it doesn't reset
      // their values.
      const expirationInput = document.getElementById('new-template-auth-expiration');
      if (expirationInput && entry.auth_options.codeExpirationMinutes) {
        expirationInput.value = entry.auth_options.codeExpirationMinutes;
      }
      const disclaimerCheckbox = document.getElementById('new-template-auth-disclaimer');
      if (disclaimerCheckbox && typeof entry.auth_options.addSecurityDisclaimer === 'boolean') {
        disclaimerCheckbox.checked = entry.auth_options.addSecurityDisclaimer;
      }
    }
    renderTemplateButtonsList();

    switchView('template');
    document.getElementById('modal-create-template')?.classList.add('open');
    syncTemplateFormUI();

    // syncTemplateFormUI (above) already rendered one sample-value input per
    // {{param}} detected in the body - fill them from the library's own
    // sample values now that those inputs exist in the DOM.
    if (entry.category !== 'Authentication') {
      const samples = entry.sample_values_json || {};
      Object.entries(samples).forEach(([name, value]) => {
        const input = document.querySelector(`#template-sample-values-list [data-param-name="${name}"]`);
        if (input) input.value = value;
      });
      updateTemplatePreview();
    }

    // Usage logging only - never blocks or fails opening the prefilled
    // modal if it errors (e.g. a network blip), same "don't let analytics
    // break the actual feature" reasoning as the backend route itself.
    if (entry.id) authFetch(`/api/template-library/${entry.id}/use`, { method: 'POST' }).catch(() => {});
  }

  // Opens the SAME Create Template modal pre-filled from an EXISTING
  // template (Templates view's per-card edit button) - same prefill
  // pattern as useTemplateFromLibrary above, but name/category/language get
  // disabled rather than left editable: routes/templates.js's PUT /:id
  // can't change any of the three (Meta's own edit endpoint doesn't accept
  // them either - the template id already identifies all three). A media
  // header (IMAGE/VIDEO/DOCUMENT) can't be changed via edit yet either
  // (that route's schema only accepts NONE/TEXT), so those options are
  // disabled here regardless of WhatsApp connection status - unlike
  // applyMediaHeaderGating's own gating, which is about connection, not
  // about edit-vs-create.
  async function openEditTemplateModal(template) {
    document.getElementById('create-template-form')?.reset();
    templateButtons = Array.isArray(template.buttons)
      ? template.buttons.map((b) => ({ type: b.type, text: b.text || '', url: b.url || '', phone_number: b.phone_number || '' }))
      : [];
    editingTemplateId = template.id;

    try {
      const status = await authFetch('/api/onboarding/whatsapp/status');
      state.wabaConnected = Boolean(status.connected);
      state.marketingMessagesOn = status.waba?.mm_api_enabled === true;
    } catch (err) {
      state.wabaConnected = false;
    }
    applyMediaHeaderGating();

    document.getElementById('new-template-name').value = template.name;
    document.getElementById('new-template-category').value = template.category;
    const languageSelect = document.getElementById('new-template-language');
    if (languageSelect) languageSelect.value = template.language || 'en_US';
    document.getElementById('new-template-name').disabled = true;
    document.getElementById('new-template-category').disabled = true;
    languageSelect.disabled = true;

    const headerSelect = document.getElementById('new-template-header-type');
    headerSelect.value = template.header_type || 'NONE';
    // Media-header edit (2026-11-23): the dropdown is no longer locked -
    // switching to, from, or between media types is allowed via PUT /:id
    // (server/src/routes/templates.js), same as any other field.

    if (template.category !== 'Authentication') {
      document.getElementById('new-template-header-text').value = template.header_type === 'TEXT' ? (template.header_content || '') : '';
      document.getElementById('new-template-body').value = template.body || '';
      document.getElementById('new-template-footer').value = template.footer_text || '';
    } else {
      const auth = template.auth_options || {};
      document.getElementById('new-template-auth-expiration').value = auth.codeExpirationMinutes || '';
      document.getElementById('new-template-auth-disclaimer').checked = Boolean(auth.addSecurityDisclaimer);
    }
    renderTemplateButtonsList();

    document.getElementById('modal-create-template')?.classList.add('open');
    syncTemplateFormUI();

    // Overrides syncTemplateFormUI's generic media-header hint - Meta's
    // edit endpoint needs a fresh upload handle on every save whenever the
    // header is a media type, so there is no way to "keep the current
    // picture" without re-selecting its file (routes/templates.js's own
    // comment explains why: an upload handle's lifetime past its one
    // session is undocumented by Meta).
    if (MEDIA_HEADER_TYPES.includes(template.header_type)) {
      const hint = document.getElementById('template-header-media-hint');
      if (hint) hint.textContent = `This template already has this header type (${headerTypeLabel(template.header_type)}) - re-select its file (or a new one) to save any change here, Meta requires a fresh upload on every edit.`;
    }

    if (template.category !== 'Authentication') {
      const examples = template.body_param_examples || {};
      Object.entries(examples).forEach(([name, value]) => {
        const input = document.querySelector(`#template-sample-values-list [data-param-name="${name}"]`);
        if (input) input.value = value;
      });
      // Re-checked after filling in the saved examples above, not just
      // relying on syncTemplateFormUI's earlier call - that ran before
      // these inputs had any value, so on its own it would have shown a
      // "missing sample value" warning for a template that actually has
      // one, and - since setting .value directly doesn't fire an input
      // event - nothing would ever have cleared it.
      updateTemplateSubmitGating();
      updateTemplatePreview();
    }

    const modalTitle = document.querySelector('#modal-create-template .modal-title');
    if (modalTitle) modalTitle.textContent = 'Edit Template';
    const submitBtn = document.querySelector('#create-template-form button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Save & Resubmit for Review';
  }

  document.getElementById('library-filter-category')?.addEventListener('change', renderLibraryGrid);
  document.getElementById('library-filter-use-case')?.addEventListener('change', renderLibraryGrid);
  document.getElementById('meta-library-filter-usecase')?.addEventListener('change', renderMetaLibraryGrid);
  document.getElementById('meta-library-search')?.addEventListener('input', renderMetaLibraryGrid);

  // --- Tag Manager ---
  function renderTagsManager() {
    const tagsManagerList = document.getElementById('tags-manager-list');
    if (!tagsManagerList) return;

    const tags = Object.values(state.tagsById);
    tagsManagerList.innerHTML = tags.length
      ? tags.map(tag => `
        <div class="list-row">
          <span class="tag-badge" style="background: ${esc(tag.bg)}; color: ${esc(tag.color)};">${esc(tag.name)}</span>
          <span class="list-row-main"></span>
          <span class="list-row-meta" data-tag-count="${esc(tag.id)}"></span>
        </div>`).join('')
      : `<div class="empty-state">
          <i data-lucide="tag" class="empty-icon"></i>
          <div class="empty-title">No tags yet</div>
          <div>Add your first tag above to start grouping contacts.</div>
          <div class="empty-why">Tags let you send a campaign to just one group, like VIP customers.</div>
        </div>`;
    if (window.lucide) lucide.createIcons();
    if (tags.length && state.actorRole !== 'Agent') fillTagContactCounts();
  }

  // Contact counts come from the existing Admin/Manager-only analytics
  // endpoint. Secondary data: a failure leaves the count blank and never
  // blocks the list.
  async function fillTagContactCounts() {
    try {
      const rows = await authFetch('/api/analytics/tags');
      rows.forEach((r) => {
        const el = document.querySelector(`[data-tag-count="${CSS.escape(r.id)}"]`);
        if (el) el.textContent = `${Number(r.contact_count).toLocaleString('en-IN')} contact${r.contact_count === 1 ? '' : 's'}`;
      });
    } catch { /* counts are optional */ }
  }

  const TAG_SWATCHES = ['#4AC959', '#1D4ED8', 'var(--warning)', 'var(--danger)', '#7C3AED', '#4B5563'];
  (function initTagSwatches() {
    const group = document.getElementById('tags-inline-colors');
    if (!group) return;
    group.insertAdjacentHTML('beforeend', TAG_SWATCHES.map((c, i) => `
      <input type="radio" name="tags-inline-color" id="tags-inline-color-${i}" value="${c}"${i === 0 ? ' checked' : ''}>
      <label for="tags-inline-color-${i}" style="background:${c}" title="${c}"><span class="sr-only">Colour ${i + 1}</span></label>`).join(''));
  })();

  async function createTag(name, color) {
    await authFetch('/api/tags', { method: 'POST', body: JSON.stringify({ name, bg: color + '22', color }) });
    await refreshTags();
    renderTagsManager();
  }

  document.getElementById('tags-inline-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('tags-inline-name');
    const name = input.value.trim();
    if (!name) return;
    const color = e.target.querySelector('input[name="tags-inline-color"]:checked')?.value || TAG_SWATCHES[0];
    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await createTag(name, color);
      input.value = '';
      showToast(`Tag "${name}" added`, 'success');
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
      input.focus();
    }
  });

  async function refreshTags() {
    const tags = await authFetch('/api/tags');
    state.tagsById = Object.fromEntries(tags.map(t => [t.id, t]));
  }

  function populateTagSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = Object.values(state.tagsById).map(t => `<option value="${t.id}">${t.name}</option>`).join('');
  }

  function populateTemplateSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = state.templates.map(t => `<option value="${t.name}">${t.name}</option>`).join('');
  }

  // --- New Campaign Modal ---
  let newCampaignHeaderMediaAssetId = null; // set once a header file/asset has been chosen for this campaign
  let campaignContactLists = []; // fetched fresh each time the modal opens
  let campaignSegments = []; // item 9 - same "fetched fresh each time the modal opens" pattern
  let newCampaignMediaAssets = []; // the selected template's uploaded media assets - refreshed on template change, after an upload, and after promoting one to default

  async function updateNewCampaignMediaField() {
    const templateName = document.getElementById('new-campaign-template').value;
    const template = state.templates.find(t => t.name === templateName);
    const mediaField = document.getElementById('new-campaign-media');
    const isMedia = template && MEDIA_HEADER_TYPES.includes(template.header_type);
    mediaField.style.display = isMedia ? '' : 'none';
    if (!isMedia) {
      newCampaignMediaAssets = [];
      return;
    }
    await refreshNewCampaignMediaAssets(template.id);
  }

  // A plain broadcast only ever resolves a template's DEFAULT media
  // (mediaHeaderService.resolveMediaId) - before this, the only way to give
  // it one was to upload a brand new file every time, even when the
  // template already had real usable assets (e.g. synced in from Meta, or
  // uploaded earlier but never promoted). This lists every existing asset
  // so one can be picked directly instead.
  async function refreshNewCampaignMediaAssets(templateId) {
    const select = document.getElementById('new-campaign-media-asset');
    try {
      newCampaignMediaAssets = await authFetch(`/api/templates/${templateId}/header-media`);
    } catch (err) {
      newCampaignMediaAssets = [];
    }
    select.innerHTML = ['<option value="">Use the template\'s default / upload a new file below…</option>']
      .concat(newCampaignMediaAssets.map(a =>
        `<option value="${a.id}">${escapeHtml(a.filename || a.id)}${a.isDefault ? ' (current default)' : ''}</option>`
      )).join('');
    select.value = '';
    updateNewCampaignMakeDefaultButton();
  }

  function updateNewCampaignMakeDefaultButton() {
    const select = document.getElementById('new-campaign-media-asset');
    const btn = document.getElementById('new-campaign-media-make-default-btn');
    const status = document.getElementById('new-campaign-media-asset-status');
    const asset = newCampaignMediaAssets.find(a => a.id === select.value);
    btn.style.display = (asset && !asset.isDefault) ? '' : 'none';
    status.textContent = asset?.isDefault ? 'This is the current default.' : '';
  }

  // One row per {{param}} in the selected template's body/TEXT header, same
  // shape/behavior as the Bot Flow Editor's Send Template node
  // (renderNewNodeTemplateParams/collectNewNodeConfig above) - ported here
  // rather than shared as one function since the two live in different
  // modals with different surrounding markup, plus a third source option
  // (contact_attribute) this campaign modal supports and the flow node
  // doesn't yet (broadcastParamMappingSchema/resolveParamValues only -
  // see server/src/utils/validate.js and templateParamMapping.js).
  // This is what routes/broadcasts.js's requiredParamNames check needs -
  // without it, any template with a variable 400s with "has parameters
  // with no value source" (confirmed live).
  let campaignWarningsConfirmed = false;
  function renderNewCampaignParamMappings() {
    const container = document.getElementById('new-campaign-param-mappings');
    const name = document.getElementById('new-campaign-template')?.value;
    const template = state.templates.find(t => t.name === name);
    if (!container || !template) { if (container) container.innerHTML = ''; return; }
    const params = extractTemplateParams(template.body || '');
    if (template.header_type === 'TEXT' && template.header_content) {
      extractTemplateParams(template.header_content).forEach(p => { if (!params.includes(p)) params.push(p); });
    }
    if (!params.length) { container.innerHTML = ''; return; }
    // Campaign variable check (build-docs/features/campaign-variable-check.md):
    // each variable starts on the source its name suggests (a same-named
    // contact field, phone, a person's name, else an empty Static Value),
    // never blindly on Contact Name.
    container.innerHTML = `
      <label class="form-label">Message Variables</label>
      ${params.map(p => {
        const guess = window.templateParams.guessParamSource(p, state.contactAttributes);
        const pick = guess.source === 'static' ? 'static'
          : guess.source === 'contact_attribute' ? `contact_attribute:${guess.attributeId}` : `contact_field:${guess.field}`;
        const opt = (value, label) => `<option value="${value}"${value === pick ? ' selected' : ''}>${label}</option>`;
        return `
        <div class="form-group param-map-row mb-2" data-param="${escapeHtml(p)}">
          <label class="form-label fs-label">{{${escapeHtml(p)}}}</label>
          <select class="form-input param-map-source">
            ${opt('contact_field:name', 'Contact Name')}
            ${opt('contact_field:phone', 'Contact Phone')}
            ${state.contactAttributes.map(a => opt(`contact_attribute:${a.id}`, `Attribute: ${escapeHtml(a.name)}`)).join('')}
            ${opt('static', 'Static Value')}
          </select>
          <input type="text" class="form-input param-map-static-value mt-2" placeholder="Value" style="display: none;" />
          <div class="form-hint param-map-warning" role="status" aria-live="polite"></div>
        </div>`;
      }).join('')}
    `;
    container.querySelectorAll('.param-map-row').forEach(updateParamMapRow);
    container.querySelectorAll('.param-map-source, .param-map-static-value').forEach(el => {
      el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', (e) => updateParamMapRow(e.target.closest('.param-map-row')));
    });
  }

  function paramMappingFromRow(row) {
    const v = row.querySelector('.param-map-source').value;
    if (v === 'static') return { source: 'static', value: row.querySelector('.param-map-static-value').value.trim() };
    if (v.startsWith('contact_attribute:')) return { source: 'contact_attribute', attributeId: v.split(':')[1] };
    return { source: 'contact_field', field: v.split(':')[1] };
  }

  function updateParamMapRow(row) {
    const mapping = paramMappingFromRow(row);
    row.querySelector('.param-map-static-value').style.display = mapping.source === 'static' ? '' : 'none';
    const warning = window.templateParams.paramMappingWarning(row.dataset.param, mapping) || '';
    const el = row.querySelector('.param-map-warning');
    el.textContent = warning;
    setTone(el, warning ? 'warning' : 'muted');
  }

  function campaignMappingWarnings() {
    return [...document.querySelectorAll('#new-campaign-param-mappings .param-map-row')]
      .map(row => window.templateParams.paramMappingWarning(row.dataset.param, paramMappingFromRow(row)))
      .filter(Boolean);
  }

  // The message as one contact would get it: the first contact with a real
  // name, else labelled placeholders. Attributes show as [Field name].
  function campaignExampleMessage(template) {
    const sample = (state.contacts || []).find(c => c.name && c.name !== c.phone && !isHiddenPhone(c.phone)) || null;
    const values = {};
    document.querySelectorAll('#new-campaign-param-mappings .param-map-row').forEach(row => {
      const m = paramMappingFromRow(row);
      const attr = m.source === 'contact_attribute' ? state.contactAttributes.find(a => a.id === m.attributeId) : null;
      values[row.dataset.param] = m.source === 'static' ? (m.value || '[empty]')
        : m.source === 'contact_attribute' ? `[${attr?.name || 'Contact field'}]`
        : m.field === 'phone' ? (sample?.phone || '[Contact phone]') : (sample?.name || '[Contact name]');
    });
    const fill = (text) => String(text || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_, p) => values[p] ?? `{{${p}}}`);
    const header = template.header_type === 'TEXT' && template.header_content ? [fill(template.header_content)] : [];
    return { lines: [...header, ...fill(template.body).split('\n')], who: sample?.name || null };
  }

  // Mirrors collectNewNodeConfig's send_template branch (app.js above) -
  // reads each .param-map-row back into broadcastParamMappingSchema's shape.
  // Returns null (with a toast) if a required static value is missing,
  // rather than letting an incomplete mapping reach the server as a 400.
  function collectNewCampaignParamMappings() {
    const paramMappings = {};
    for (const row of document.querySelectorAll('#new-campaign-param-mappings .param-map-row')) {
      const param = row.dataset.param;
      const sourceVal = row.querySelector('.param-map-source').value;
      if (sourceVal === 'static') {
        const value = row.querySelector('.param-map-static-value').value.trim();
        if (!value) {
          showToast(`Set a value for "{{${param}}}" before launching this campaign.`);
          return null;
        }
        paramMappings[param] = { source: 'static', value };
      } else if (sourceVal.startsWith('contact_attribute:')) {
        const [, attributeId] = sourceVal.split(':');
        paramMappings[param] = { source: 'contact_attribute', attributeId };
      } else {
        const [, field] = sourceVal.split(':');
        paramMappings[param] = { source: 'contact_field', field };
      }
    }
    return paramMappings;
  }

  function populateContactListSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = campaignContactLists.length
      ? campaignContactLists.map(l => `<option value="${l.id}">${escapeHtml(l.name)} (${l.member_count})</option>`).join('')
      : '<option value="">No contact lists yet - import one below</option>';
  }

  function populateSegmentSelect(selectEl) {
    if (!selectEl) return;
    selectEl.innerHTML = campaignSegments.length
      ? campaignSegments.map(s => `<option value="${s.id}">${escapeHtml(s.name)}</option>`).join('')
      : '<option value="">No segments yet - build one below</option>';
  }

  function updateCampaignAudienceModeUI() {
    const isList = document.getElementById('campaign-audience-mode-list').checked;
    const isSegment = document.getElementById('campaign-audience-mode-segment').checked;
    document.getElementById('new-campaign-tag').style.display = (isList || isSegment) ? 'none' : '';
    document.getElementById('campaign-audience-list-section').style.display = isList ? '' : 'none';
    document.getElementById('campaign-audience-segment-section').style.display = isSegment ? '' : 'none';
  }

  // WhatsApp daily sending limit card (Campaigns page + Settings > WhatsApp).
  // Meta caps how many unique people a number can message first in 24h;
  // before this the number only appeared inside the New Campaign wizard, so
  // clients sending through the API/n8n hit the cap blind. Same numbers as
  // the wizard (/api/broadcasts/tier-status). Hidden on any error, e.g. an
  // Agent (that route is Admin/Manager only) - never a misleading figure.
  const QUALITY_LABELS = {
    GREEN: ['High', 'badge-success'], YELLOW: ['Medium', 'badge-warning'], RED: ['Low', 'badge-danger'],
  };
  // Marketing message activity sharing (marketing-messages-api.md). Hidden
  // for roles the server refuses (Agents); only Owner/Admin may change it.
  async function renderMmSharingCard() {
    const card = document.getElementById('settings-mm-sharing-card');
    if (!card) return;
    let s;
    try {
      s = await authFetch('/api/whatsapp-tools/mm-activity-sharing');
    } catch {
      card.hidden = true;
      return;
    }
    if (!s.connected) { card.hidden = true; return; }
    const input = document.getElementById('mm-sharing-toggle');
    const canChange = state.actorRole === 'Owner' || state.actorRole === 'Admin';
    input.checked = s.enabled;
    input.disabled = !canChange;
    document.getElementById('mm-sharing-label').textContent = s.enabled ? 'On' : 'Off';
    const parts = [s.mmApiOn
      ? "Your Marketing messages are sent through Meta's Marketing Messages API, so this setting is in use."
      : "This applies once Wasi sends your Marketing messages through Meta's Marketing Messages API. That is off for your account right now."];
    if (s.changedAt) parts.push(`Last changed by ${s.changedBy} on ${new Date(s.changedAt).toLocaleString()}.`);
    if (!canChange) parts.push('Only the account owner or an Admin can change this.');
    document.getElementById('mm-sharing-note').textContent = parts.join(' ');
    card.hidden = false;
  }

  document.getElementById('mm-sharing-toggle')?.addEventListener('change', async (e) => {
    const input = e.target;
    const enabled = input.checked;
    input.disabled = true;
    try {
      await authFetch('/api/whatsapp-tools/mm-activity-sharing', { method: 'PUT', body: JSON.stringify({ enabled }) });
      showToast(enabled ? 'Sharing with Meta turned on' : 'Sharing with Meta turned off', 'success');
    } catch (err) {
      input.checked = !enabled;
      reportError(err);
    }
    renderMmSharingCard();
  });

  // ---------- WhatsApp calling (build-docs/features/whatsapp-calling.md) ----------
  // A customer calling the business number rings here on every page. Wasi
  // has no push channel, so each logged-in tab polls /api/calls/ringing every
  // 2 s, including in a background tab (a ring nobody hears is a missed
  // customer; browsers may slow a long-hidden tab's timer). Meta allows about
  // 30-60 s to answer. Answering runs WebRTC in this browser and the audio
  // goes straight to Meta; the server only relays the SDP.
  const CALL_POLL_MS = 2000;
  const CALL_CONNECT_TIMEOUT_MS = 15000;
  // Phase 2: an outgoing call that nobody picks up is cancelled after this.
  const CALL_NO_ANSWER_MS = 75000;
  const callState = { timer: null, ringing: [], active: null, busy: false, ringtone: null, seen: new Set(), baseTitle: null, permission: null, permissionError: null, lastPermissionReply: null };

  function callerLabel(c) {
    const phone = c.caller_phone && !isHiddenPhone(c.caller_phone) ? `+${c.caller_phone}` : '';
    if (c.caller_name && c.caller_name !== c.caller_phone) return phone ? `${c.caller_name} (${phone})` : c.caller_name;
    return phone || 'WhatsApp caller';
  }

  function formatCallDuration(seconds) {
    const s = Math.max(0, Math.round(seconds || 0));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  function announceCall(text) {
    const el = document.getElementById('call-announcer');
    if (el) el.textContent = text;
  }

  function setRingingTitle(on) {
    if (callState.baseTitle === null) callState.baseTitle = document.title;
    document.title = on ? `Incoming call · ${callState.baseTitle}` : callState.baseTitle;
  }

  // A soft two-tone ring made with Web Audio (no sound file). Browsers only
  // allow sound after the person has interacted with the page; until then
  // the bar and the tab title still show the call.
  function startRingtone() {
    if (callState.ringtone) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    let ctx;
    try { ctx = new Ctx(); } catch { return; }
    const beep = () => {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      [0, 0.25].forEach((offset, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = i ? 480 : 440;
        const t = ctx.currentTime + offset;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.12, t + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.22);
      });
    };
    beep();
    callState.ringtone = { ctx, timer: setInterval(beep, 2000) };
  }

  function stopRingtone() {
    const r = callState.ringtone;
    if (!r) return;
    clearInterval(r.timer);
    r.ctx.close().catch(() => {});
    callState.ringtone = null;
  }

  // Buttons are rebuilt only when the mode changes, never on the 1 s timer,
  // so a keyboard user's focus on "Hang up" is not thrown away every second.
  function renderCallBar() {
    const bar = document.getElementById('call-bar');
    if (!bar) return;
    const title = document.getElementById('call-bar-title');
    const sub = document.getElementById('call-bar-sub');
    const actions = document.getElementById('call-bar-actions');
    const setActions = (mode, html) => {
      if (actions.dataset.mode === mode) return;
      actions.dataset.mode = mode;
      actions.innerHTML = html;
      if (window.lucide) lucide.createIcons();
    };
    const a = callState.active;
    if (a) {
      bar.hidden = false;
      bar.classList.remove('is-ringing');
      bar.classList.toggle('is-outgoing', a.direction === 'outbound');
      stopRingtone();
      setRingingTitle(false);
      title.textContent = callerLabel(a.call);
      updateCallTimer();
      setActions(`call:${a.call.id}:${a.phase}:${a.muted}`, `
        ${a.call.chat_id ? '<button type="button" class="btn-ghost btn-auto" data-call-action="open">Open chat</button>' : ''}
        <button type="button" class="btn-secondary btn-auto" data-call-action="mute" aria-pressed="${a.muted}"><i data-lucide="${a.muted ? 'mic-off' : 'mic'}" aria-hidden="true"></i> ${a.muted ? 'Unmute' : 'Mute'}</button>
        <button type="button" class="btn-danger btn-auto" data-call-action="hangup"><i data-lucide="phone-off" aria-hidden="true"></i> Hang up</button>`);
      return;
    }
    const c = callState.ringing[0];
    if (!c) {
      bar.hidden = true;
      actions.dataset.mode = '';
      stopRingtone();
      setRingingTitle(false);
      return;
    }
    bar.hidden = false;
    bar.classList.remove('is-outgoing');
    bar.classList.add('is-ringing');
    // The caller is the title (it must never be the part cut off); what is
    // happening goes underneath.
    title.textContent = callerLabel(c);
    const more = callState.ringing.length - 1;
    sub.textContent = IS_ANDROID_APP
      ? 'Incoming call. Answer it on the Wasi website; the app cannot take calls yet.'
      : (more > 0 ? `Incoming WhatsApp call · ${more} more waiting` : 'Incoming WhatsApp call');
    setActions(`ring:${c.id}`, `
      ${c.chat_id ? `<button type="button" class="btn-ghost btn-auto" data-call-action="open" data-call-id="${escapeHtml(c.id)}">Open chat</button>` : ''}
      <button type="button" class="btn-secondary btn-auto" data-call-action="decline" data-call-id="${escapeHtml(c.id)}"><i data-lucide="phone-off" aria-hidden="true"></i> Decline</button>
      ${IS_ANDROID_APP ? '' : `<button type="button" class="btn-primary btn-auto" data-call-action="answer" data-call-id="${escapeHtml(c.id)}"><i data-lucide="phone" aria-hidden="true"></i> Answer</button>`}`);
    startRingtone();
    setRingingTitle(true);
  }

  function updateCallTimer() {
    const a = callState.active;
    const sub = document.getElementById('call-bar-sub');
    if (!a || !sub) return;
    sub.textContent = a.phase === 'in_call' ? `On call · ${formatCallDuration((Date.now() - a.startedAt) / 1000)}`
      : a.phase === 'dialing' ? 'Calling on WhatsApp…' : 'Connecting…';
  }

  async function pollCalls() {
    if (!state.user || appShell.style.display === 'none' || callState.busy) return;
    callState.busy = true;
    try {
      if (callState.active) {
        await checkActiveCall();
      } else {
        const list = await authFetch('/api/calls/ringing');
        const before = callState.ringing.map((c) => c.id).join(',');
        callState.ringing = list;
        const fresh = list.find((c) => !callState.seen.has(c.id));
        if (fresh) announceCall(`Incoming WhatsApp call from ${callerLabel(fresh)}`);
        list.forEach((c) => callState.seen.add(c.id));
        if (list.map((c) => c.id).join(',') !== before) {
          renderCallBar();
          loadActiveChatCalls();
        }
      }
    } catch (_err) {
      // Transient poll failure; a 401/402 is already handled by authFetch.
    } finally {
      callState.busy = false;
    }
  }

  function startCallPolling() {
    if (callState.timer) return;
    callState.timer = setInterval(pollCalls, CALL_POLL_MS);
    pollCalls();
  }

  function stopCallPolling() {
    clearInterval(callState.timer);
    callState.timer = null;
    if (callState.active) endActiveCall({ notifyServer: true, reason: 'hangup' });
    callState.ringing = [];
    renderCallBar();
  }

  // ---------- "Needs a person" alert (build-docs/features/needs-person-alert.md) ----------
  // Every logged-in tab polls the pending handovers (AI assistant, a flow's
  // Hand off step, Instagram) on every page. The first poll after login only
  // records what is already waiting; anything new after that pops up, plays a
  // short sound and, when allowed, shows a desktop notification.
  const NEEDS_PERSON_POLL_MS = 15000;
  const needsPerson = { timer: null, seen: null, busy: false, asked: false };

  function needsPersonKey(h) { return `${h.channel}:${h.id}:${h.at}`; }

  function needsPersonBeep() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      const ctx = new Ctx();
      [0, 0.18].forEach((offset, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = i ? 880 : 660;
        const t = ctx.currentTime + offset;
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.1, t + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      });
      setTimeout(() => ctx.close().catch(() => {}), 600);
    } catch { /* sound is optional */ }
  }

  function openNeedsPerson(h) {
    if (h.channel === 'instagram') {
      switchView('instagram');
      openIgConversation(h.id);
    } else {
      openChatById(h.id);
    }
  }

  function showNeedsPersonToast(h) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    // At most 3 pop-ups at once; the menu badge carries the full count.
    const open = container.querySelectorAll('.needs-person-toast');
    if (open.length >= 3) open[0].remove();
    const toast = document.createElement('div');
    toast.className = 'toast toast-warning needs-person-toast';
    toast.setAttribute('role', 'alert');
    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    const title = document.createElement('strong');
    title.textContent = `${h.name || 'A customer'} needs a person${h.channel === 'instagram' ? ' (Instagram)' : ''}`;
    msg.append(title, document.createTextNode(h.reason || ''));
    const dismiss = () => { toast.classList.remove('show'); setTimeout(() => toast.remove(), 200); };
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'toast-open';
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', () => { dismiss(); openNeedsPerson(h); });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss');
    close.textContent = '×';
    close.addEventListener('click', dismiss);
    toast.append(msg, openBtn, close);
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
  }

  function desktopNotifyNeedsPerson(h) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(`${h.name || 'A customer'} needs a person`, { body: h.reason || '', tag: needsPersonKey(h) });
      n.onclick = () => { window.focus(); openNeedsPerson(h); n.close(); };
    } catch { /* some browsers only allow notifications from a service worker */ }
  }

  // Browsers want a click before asking; ask once, on the first click after login.
  function askNotificationPermissionOnce() {
    if (needsPerson.asked || IS_ANDROID_APP || !('Notification' in window) || Notification.permission !== 'default') return;
    needsPerson.asked = true;
    document.addEventListener('click', () => { Notification.requestPermission().catch(() => {}); }, { once: true });
  }

  function renderNeedsPersonBadges(list) {
    const counts = { whatsapp: 0, instagram: 0 };
    list.forEach((h) => { counts[h.channel] = (counts[h.channel] || 0) + 1; });
    [['nav-needs-person-chat', counts.whatsapp], ['nav-needs-person-ig', counts.instagram]].forEach(([id, n]) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.hidden = !n;
      el.textContent = n > 49 ? '50+' : String(n);
      el.setAttribute('aria-label', `${n} need a person`);
    });
  }

  async function pollNeedsPerson() {
    if (!state.user || appShell.style.display === 'none' || needsPerson.busy) return;
    needsPerson.busy = true;
    try {
      const list = await authFetch('/api/chats/needs-person');
      renderNeedsPersonBadges(list);
      const first = needsPerson.seen === null;
      if (first) needsPerson.seen = new Set();
      const fresh = list.filter((h) => !needsPerson.seen.has(needsPersonKey(h)));
      list.forEach((h) => needsPerson.seen.add(needsPersonKey(h)));
      if (!first && fresh.length) {
        needsPersonBeep();
        fresh.slice(0, 3).forEach((h) => { showNeedsPersonToast(h); desktopNotifyNeedsPerson(h); });
      }
    } catch (_err) {
      // Transient poll failure; a 401/402 is already handled by authFetch.
    } finally {
      needsPerson.busy = false;
    }
  }

  function startNeedsPersonPolling() {
    if (needsPerson.timer) return;
    askNotificationPermissionOnce();
    needsPerson.timer = setInterval(pollNeedsPerson, NEEDS_PERSON_POLL_MS);
    pollNeedsPerson();
  }

  function stopNeedsPersonPolling() {
    clearInterval(needsPerson.timer);
    needsPerson.timer = null;
    needsPerson.seen = null;
    renderNeedsPersonBadges([]);
    document.querySelectorAll('.needs-person-toast').forEach((t) => t.remove());
  }

  // Meta needs the complete SDP (all ICE candidates), not trickle ICE.
  function waitForIceGathering(pc, ms) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { pc.removeEventListener('icegatheringstatechange', check); clearTimeout(t); resolve(); };
      const check = () => { if (pc.iceGatheringState === 'complete') done(); };
      const t = setTimeout(done, ms);
      pc.addEventListener('icegatheringstatechange', check);
    });
  }

  async function answerCall(call) {
    if (callState.active || !call) return;
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
      showToast('This browser cannot take calls. Use a current Chrome, Edge, Firefox or Safari.', 'error');
      return;
    }
    stopRingtone();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (_err) {
      // The call keeps ringing for the rest of the team.
      showErrorDialog({
        title: 'Microphone blocked',
        message: 'Wasi needs your microphone to answer calls. Allow it from the icon in your browser\'s address bar, then press Answer again. The call is still ringing for your team.',
      });
      renderCallBar();
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const active = { call, pc, stream, phase: 'connecting', startedAt: Date.now(), muted: false, claimed: false, accepted: false, ending: false, tick: null, connectTimer: null };
    callState.active = active;
    callState.ringing = callState.ringing.filter((c) => c.id !== call.id);
    renderCallBar();
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => {
      const audio = document.getElementById('call-remote-audio');
      if (!audio) return;
      audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      audio.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => onPeerState(active);
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: call.offer_sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await waitForIceGathering(pc, 4000);
      await authFetch(`/api/calls/${call.id}/answer`, { method: 'POST', body: JSON.stringify({ sdp: pc.localDescription.sdp }) });
      active.claimed = true;
    } catch (err) {
      // Nothing to release on the server: either the claim never happened or
      // the server already freed it when Meta refused.
      await endActiveCall({ notifyServer: false });
      reportError(err, { title: 'Could not answer the call' });
      pollCalls();
      return;
    }
    active.connectTimer = setTimeout(() => {
      if (callState.active === active && active.phase === 'connecting') {
        endActiveCall({ notifyServer: true, reason: 'connection_failed', message: 'The call could not connect. Your network may be blocking calls; try another network.' });
      }
    }, CALL_CONNECT_TIMEOUT_MS);
    onPeerState(active);
  }

  async function onPeerState(active) {
    if (callState.active !== active || active.ending) return;
    const s = active.pc.connectionState;
    if (s === 'connected' && active.claimed && !active.accepted) {
      active.accepted = true;
      try {
        await authFetch(`/api/calls/${active.call.id}/connected`, { method: 'POST' });
      } catch (err) {
        // The server already marked it failed and ended it on Meta.
        await endActiveCall({ notifyServer: false });
        reportError(err, { title: 'The call did not connect' });
        return;
      }
      clearTimeout(active.connectTimer);
      active.phase = 'in_call';
      active.startedAt = Date.now();
      active.tick = setInterval(updateCallTimer, 1000);
      announceCall(`Connected to ${callerLabel(active.call)}`);
      renderCallBar();
    } else if (s === 'failed') {
      endActiveCall({
        notifyServer: true,
        reason: active.phase === 'in_call' ? 'hangup' : 'connection_failed',
        message: active.phase === 'in_call' ? 'The call dropped.' : 'The call could not connect. Your network may be blocking calls; try another network.',
      });
    }
  }

  // The customer hanging up reaches us as Meta's terminate webhook; this
  // reads the call's state from the server.
  async function checkActiveCall() {
    const a = callState.active;
    if (!a || !a.claimed) return;
    const s = await authFetch(`/api/calls/${a.call.id}`);
    if (callState.active !== a) return;
    if (a.direction === 'outbound') return checkOutgoingCall(a, s);
    if (!['connecting', 'in_progress'].includes(s.status)) {
      endActiveCall({ notifyServer: false, message: 'Call ended.' });
    }
  }

  // ---------- phase 2: the business calls the customer (whatsapp-calling-phase2.md) ----------
  const OUTGOING_END_MESSAGES = {
    rejected: 'The customer declined the call.',
    missed: 'No answer.',
    failed: 'The call did not connect.',
    completed: 'Call ended.',
  };

  // Meta's SDP answer arrives (through the webhook) once the customer picks
  // up; the browser then finishes the connection.
  async function checkOutgoingCall(a, s) {
    if (!['ringing', 'connecting', 'in_progress'].includes(s.status)) {
      endActiveCall({ notifyServer: false, message: OUTGOING_END_MESSAGES[s.status] || 'Call ended.' });
      return;
    }
    if (s.answer_sdp && !a.remoteSet) {
      a.remoteSet = true;
      clearTimeout(a.noAnswerTimer);
      a.phase = 'connecting';
      renderCallBar();
      try {
        await a.pc.setRemoteDescription({ type: 'answer', sdp: s.answer_sdp });
      } catch (_err) {
        endActiveCall({ notifyServer: true, reason: 'connection_failed', message: 'The call could not connect.' });
        return;
      }
      a.connectTimer = setTimeout(() => {
        if (callState.active === a && a.phase !== 'in_call') {
          endActiveCall({ notifyServer: true, reason: 'connection_failed', message: 'The call could not connect. Your network may be blocking calls; try another network.' });
        }
      }, CALL_CONNECT_TIMEOUT_MS);
      onPeerState(a);
    }
  }

  async function placeCall(chat) {
    if (callState.active) { showToast('You are already on a call.', 'error'); return; }
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) {
      showToast('This browser cannot place calls. Use a current Chrome, Edge, Firefox or Safari.', 'error');
      return;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (_err) {
      // Nothing was placed, so nothing is charged.
      showErrorDialog({
        title: 'Microphone blocked',
        message: 'Wasi needs your microphone to place calls. Allow it from the icon in your browser\'s address bar, then press Call again.',
      });
      return;
    }
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const active = {
      direction: 'outbound',
      call: { id: null, chat_id: chat.id, caller_name: chat.name, caller_phone: chat.phone },
      pc, stream, phase: 'dialing', startedAt: Date.now(), muted: false,
      claimed: false, accepted: false, ending: false, remoteSet: false, tick: null, connectTimer: null, noAnswerTimer: null,
    };
    callState.active = active;
    renderCallBar();
    announceCall(`Calling ${callerLabel(active.call)}`);
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => {
      const audio = document.getElementById('call-remote-audio');
      if (!audio) return;
      audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      audio.play().catch(() => {});
    };
    pc.onconnectionstatechange = () => onPeerState(active);
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await waitForIceGathering(pc, 4000);
      const res = await authFetch('/api/calls/outbound', { method: 'POST', body: JSON.stringify({ chat_id: chat.id, sdp: pc.localDescription.sdp }) });
      active.call.id = res.id;
      active.claimed = true;
    } catch (err) {
      // Nothing to cancel on the server: the call was never placed, or the
      // server already ended it when WhatsApp refused.
      await endActiveCall({ notifyServer: false });
      reportError(err, { title: 'Could not place the call' });
      refreshCallPermission(chat.id);
      return;
    }
    if (callState.active !== active) {
      // Hung up while the call was being placed.
      authFetch(`/api/calls/${active.call.id}/hangup`, { method: 'POST', body: JSON.stringify({ reason: 'hangup' }) }).catch(() => {});
      return;
    }
    active.noAnswerTimer = setTimeout(() => {
      if (callState.active === active && active.phase === 'dialing') {
        endActiveCall({ notifyServer: true, reason: 'hangup', message: 'No answer.' });
      }
    }, CALL_NO_ANSWER_MS);
    loadActiveChatCalls();
  }

  function activeChatObject() {
    return (state.chats || []).find((c) => c.id === state.activeChatId) || null;
  }

  // The chat header's Call button: Call when the customer allows it, Ask to
  // call when we may ask, otherwise it says why on click. Read live from
  // Meta (the customer can withdraw at any time).
  async function refreshCallPermission(chatId) {
    const btn = document.getElementById('chat-call-btn');
    if (!btn) return;
    if (IS_ANDROID_APP || !chatId) { btn.hidden = true; return; }
    try {
      const p = await authFetch(`/api/calls/permission?chat_id=${encodeURIComponent(chatId)}`);
      if (state.activeChatId !== chatId) return;
      callState.permission = { chatId, ...p };
      callState.permissionError = null;
    } catch (err) {
      // No number connected, or WhatsApp could not be reached: no button,
      // but keep the reason for a "Call back" click.
      if (state.activeChatId === chatId) { callState.permission = null; callState.permissionError = err; btn.hidden = true; }
      return;
    }
    renderCallButton();
  }

  function renderCallButton() {
    const btn = document.getElementById('chat-call-btn');
    const p = callState.permission;
    if (!btn) return;
    if (!p || p.chatId !== state.activeChatId || !p.enabled) { btn.hidden = true; return; }
    const label = document.getElementById('chat-call-label');
    const ask = !p.call.allowed && p.request.allowed;
    label.textContent = ask ? 'Ask to call' : 'Call';
    const usable = p.call.allowed || p.request.allowed;
    btn.setAttribute('aria-disabled', usable ? 'false' : 'true');
    btn.classList.toggle('is-unavailable', !usable);
    const until = p.permission?.status === 'temporary' && p.permission.expiresAt
      ? ` (allowed until ${new Date(p.permission.expiresAt).toLocaleDateString([], { day: 'numeric', month: 'short' })})` : '';
    btn.title = p.call.allowed ? `Call this customer on WhatsApp${until}`
      : ask ? 'Ask the customer to allow calls' : p.call.reason || p.request.reason;
    btn.hidden = false;
  }

  // A customer's allow/decline reply arrived in the open chat: re-read the
  // permission. Opening a chat already reads it, so a reply that was there
  // when the chat opened is only remembered.
  function noteCallPermissionReply(messages) {
    const last = [...messages].reverse().find((m) => m.direction === 'in' && /^(Allowed calls from you|Declined calls from you|Can be called back)/.test(m.body || ''));
    const id = last?.id || null;
    const prev = callState.lastPermissionReply;
    callState.lastPermissionReply = { chatId: state.activeChatId, id };
    if (id && prev && prev.chatId === state.activeChatId && prev.id !== id) refreshCallPermission(state.activeChatId);
  }

  async function startCallFlow() {
    const chat = activeChatObject();
    if (!chat) return;
    await refreshCallPermission(chat.id);
    const p = callState.permission;
    if (!p || p.chatId !== chat.id) {
      reportError(callState.permissionError || new Error('Voice calls are not available for this chat.'), { title: 'Cannot call' });
      return;
    }
    if (!p.enabled) { showToast(p.call?.reason || 'Voice calls are off for your WhatsApp number.', 'error'); return; }
    if (p.call.allowed) { placeCall(chat); return; }
    if (!p.request.allowed) { showToast(p.call.reason === 'The customer has not allowed calls yet.' ? p.request.reason : (p.call.reason || p.request.reason), 'error'); return; }
    showConfirm({
      title: 'Ask to call this customer?',
      body: `<p>${esc(chat.name)} will get a WhatsApp message: <strong>"May we call you on WhatsApp about your enquiry?"</strong> with buttons to allow or decline.</p>
        <p>If they allow it, you can call them for 7 days. WhatsApp lets you ask once a day and twice a week.</p>`,
      confirmLabel: 'Send request',
      danger: false,
      onConfirm: async () => {
        try {
          await authFetch(`/api/chats/${chat.id}/call-permission-request`, { method: 'POST', body: JSON.stringify({}) });
          showToast('Request sent. You can call once they allow it.', 'success');
          await refreshActiveChatMessages();
        } catch (err) {
          reportError(err, { title: 'Could not send the request' });
        }
        refreshCallPermission(chat.id);
      },
    });
  }

  document.getElementById('chat-call-btn')?.addEventListener('click', startCallFlow);
  // "Call back" on a missed call in the timeline.
  document.getElementById('chat-messages-container')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-call-back]')) startCallFlow();
  });

  async function endActiveCall({ notifyServer, reason = 'hangup', message } = {}) {
    const a = callState.active;
    if (!a || a.ending) return;
    a.ending = true;
    clearTimeout(a.connectTimer);
    clearTimeout(a.noAnswerTimer);
    clearInterval(a.tick);
    try { a.pc.close(); } catch { /* already closed */ }
    a.stream.getTracks().forEach((t) => t.stop());
    const audio = document.getElementById('call-remote-audio');
    if (audio) audio.srcObject = null;
    callState.active = null;
    renderCallBar();
    if (notifyServer && a.claimed) {
      try {
        await authFetch(`/api/calls/${a.call.id}/hangup`, { method: 'POST', body: JSON.stringify({ reason }) });
      } catch (err) {
        reportError(err);
      }
    }
    if (message) showToast(message, reason === 'connection_failed' ? 'error' : 'info');
    loadActiveChatCalls();
    // Meta's terminate webhook (with the real duration) usually lands a few
    // seconds after our hang up; show its figure instead of our estimate.
    setTimeout(loadActiveChatCalls, 6000);
  }

  document.getElementById('call-bar-actions')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-call-action]');
    if (!btn) return;
    const action = btn.dataset.callAction;
    const ringing = callState.ringing.find((c) => c.id === btn.dataset.callId);
    if (action === 'answer') {
      btn.disabled = true;
      await answerCall(ringing);
    } else if (action === 'decline' && ringing) {
      btn.disabled = true;
      try {
        await authFetch(`/api/calls/${ringing.id}/reject`, { method: 'POST' });
        callState.ringing = callState.ringing.filter((c) => c.id !== ringing.id);
        renderCallBar();
        loadActiveChatCalls();
      } catch (err) {
        btn.disabled = false;
        reportError(err, { title: 'Could not decline the call' });
      }
    } else if (action === 'open') {
      const chatId = callState.active?.call.chat_id || ringing?.chat_id;
      if (chatId) openChatById(chatId);
    } else if (action === 'mute' && callState.active) {
      const a = callState.active;
      a.muted = !a.muted;
      a.stream.getAudioTracks().forEach((t) => { t.enabled = !a.muted; });
      renderCallBar();
    } else if (action === 'hangup') {
      btn.disabled = true;
      await endActiveCall({ notifyServer: true, reason: 'hangup' });
    }
  });

  // Closing the tab mid-call: tell the server (keepalive survives unload and,
  // unlike sendBeacon, can carry the Authorization header).
  window.addEventListener('pagehide', () => {
    const a = callState.active;
    if (!a?.claimed) return;
    const token = localStorage.getItem('client_token');
    fetch(`${API_BASE}/api/calls/${a.call.id}/hangup`, {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ reason: 'hangup' }),
    }).catch(() => {});
  });

  // Calls in the open chat's timeline, merged with the messages by time.
  async function loadActiveChatCalls() {
    const chatId = state.activeChatId;
    if (!chatId) return;
    try {
      const calls = await authFetch(`/api/calls?chat_id=${encodeURIComponent(chatId)}`);
      if (state.activeChatId !== chatId) return;
      const sig = JSON.stringify(calls.map((c) => [c.id, c.status, c.duration_seconds]));
      if (sig === state.activeChatCallsSig) return;
      state.activeChatCalls = calls;
      state.activeChatCallsSig = sig;
      renderMessages(state.activeChatMessages || []);
    } catch (_err) {
      // History is secondary; the messages still show.
    }
  }

  function withCallEvents(messages) {
    const calls = state.activeChatCalls || [];
    if (!calls.length) return messages;
    return messages
      .concat(calls.map((c) => ({ kind: 'call', id: `call-${c.id}`, sent_at: c.ringing_at, call: c })))
      .sort((a, b) => new Date(a.sent_at) - new Date(b.sent_at));
  }

  function renderOutgoingCallEvent(c, time) {
    const by = c.answered_by_name ? ` by ${c.answered_by_name}` : '';
    let text;
    let missed = false;
    if (c.status === 'completed') text = `Outgoing call, ${formatCallDuration(c.duration_seconds)}${by}`;
    else if (c.status === 'in_progress' || c.status === 'connecting' || c.status === 'ringing') text = `Outgoing call in progress${by}`;
    else if (c.status === 'rejected') { text = `Outgoing call declined by the customer${by ? ` (placed${by})` : ''}`; missed = true; }
    else if (c.status === 'missed') { text = /^Cancelled/.test(c.end_reason || '') ? `Outgoing call cancelled${by}` : `Outgoing call, no answer${by}`; missed = true; }
    else { text = `Outgoing call did not connect${by}`; missed = true; }
    return `<div class="chat-call-event${missed ? ' is-missed' : ''}"><span><i data-lucide="phone-outgoing" aria-hidden="true"></i>${escapeHtml(text)} · ${escapeHtml(time)}</span></div>`;
  }

  function renderCallEvent(c) {
    const time = new Date(c.ringing_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (c.direction === 'outbound') return renderOutgoingCallEvent(c, time);
    const by = c.answered_by_name ? `, answered by ${c.answered_by_name}` : '';
    let text;
    let icon = 'phone-incoming';
    let missed = false;
    if (c.status === 'completed') {
      text = `Voice call, ${formatCallDuration(c.duration_seconds)}${by}`;
    } else if (c.status === 'in_progress' || c.status === 'connecting') {
      text = `Voice call in progress${by}`;
      icon = 'phone-call';
    } else if (c.status === 'missed') {
      text = 'Missed voice call';
      icon = 'phone-missed';
      missed = true;
    } else if (c.status === 'rejected') {
      text = `Declined voice call${c.answered_by_name ? ` (${c.answered_by_name})` : ''}`;
      icon = 'phone-off';
      missed = true;
    } else if (c.status === 'failed') {
      text = 'Voice call did not connect';
      icon = 'phone-off';
      missed = true;
    } else {
      text = 'Incoming voice call';
    }
    // Phase 2: call back a missed customer call (the button checks
    // permission first, like the header's Call button).
    const back = c.status === 'missed' && !IS_ANDROID_APP && callState.permission?.enabled
      ? ' <button type="button" class="btn-link chat-call-back" data-call-back>Call back</button>' : '';
    return `<div class="chat-call-event${missed ? ' is-missed' : ''}"><span><i data-lucide="${icon}" aria-hidden="true"></i>${escapeHtml(text)} · ${escapeHtml(time)}</span>${back}</div>`;
  }

  // Settings > WhatsApp > Voice calls (Owner/Admin). Meta decides whether
  // the number can take calls; its refusal is shown as it gives it.
  // WhatsApp's last refusal, kept in the card (the toast fades).
  let callingRefusal = null;
  async function renderCallingCard() {
    const card = document.getElementById('settings-calling-card');
    if (!card) return;
    if (!['Owner', 'Admin'].includes(state.actorRole)) { card.hidden = true; return; }
    let s;
    try {
      s = await authFetch('/api/calls/settings');
    } catch (err) {
      // 409: no WhatsApp number connected yet.
      if (err.body?.error && err.message !== 'Connect your WhatsApp number first.') {
        document.getElementById('calling-toggle').disabled = true;
        document.getElementById('calling-note').textContent = `${err.message}${err.body.detail ? ` ${err.body.detail}` : ''}`;
        card.hidden = false;
      } else {
        card.hidden = true;
      }
      return;
    }
    const on = s.status === 'ENABLED';
    const input = document.getElementById('calling-toggle');
    input.checked = on;
    input.disabled = false;
    document.getElementById('calling-label').textContent = on ? 'On' : 'Off';
    const notes = [];
    if (callingRefusal) notes.push(callingRefusal);
    else if (s.coexistence) notes.push('Your number is also in the WhatsApp Business app. WhatsApp may not allow calling on it; if it refuses, its reason will show here.');
    if (s.restrictions?.length) notes.push(`WhatsApp has restricted calling on this number: ${s.restrictions.map((r) => r.reason || r.type).join('; ')}.`);
    if (IS_ANDROID_APP) notes.push('Calls can be answered on the Wasi website, not in this app yet.');
    document.getElementById('calling-note').textContent = notes.join(' ');
    // Phase 2 switches, only meaningful once calls are on.
    const outbound = document.getElementById('calling-outbound');
    if (outbound) {
      outbound.hidden = !on;
      const cb = document.getElementById('calling-callback-toggle');
      cb.checked = s.callback === 'ENABLED';
      cb.disabled = false;
      document.getElementById('calling-callback-label').textContent = cb.checked ? 'On' : 'Off';
      const ag = document.getElementById('calling-agents-toggle');
      ag.checked = s.agentsCanCall === true;
      ag.disabled = false;
      document.getElementById('calling-agents-label').textContent = ag.checked ? 'On' : 'Off';
    }
    card.hidden = false;
  }

  // One setting per request (routes/calls.js PUT /settings).
  [
    ['calling-callback-toggle', 'callback', 'Call back setting'],
    ['calling-agents-toggle', 'agentsCanCall', 'Agent calling setting'],
  ].forEach(([id, key, label]) => {
    document.getElementById(id)?.addEventListener('change', async (e) => {
      const input = e.target;
      const value = input.checked;
      input.disabled = true;
      try {
        await authFetch('/api/calls/settings', { method: 'PUT', body: JSON.stringify({ [key]: value }) });
        showToast(`${label} turned ${value ? 'on' : 'off'}`, 'success');
      } catch (err) {
        input.checked = !value;
        reportError(err, { title: `Could not change the ${label.toLowerCase()}` });
      }
      renderCallingCard();
    });
  });

  document.getElementById('calling-toggle')?.addEventListener('change', async (e) => {
    const input = e.target;
    const enabled = input.checked;
    input.disabled = true;
    try {
      await authFetch('/api/calls/settings', { method: 'PUT', body: JSON.stringify({ enabled }) });
      callingRefusal = null;
      showToast(enabled ? 'Voice calls turned on' : 'Voice calls turned off', 'success');
    } catch (err) {
      input.checked = !enabled;
      callingRefusal = err.body?.detail || err.message;
      reportError(err, { title: enabled ? 'Could not turn on voice calls' : 'Could not turn off voice calls' });
    }
    renderCallingCard();
  });

  async function renderMessagingLimitCard(el) {
    if (!el) return;
    let s;
    try {
      s = await authFetch('/api/broadcasts/tier-status');
    } catch {
      el.hidden = true;
      return;
    }
    if (!s.connected) { el.hidden = true; return; }

    const [qLabel, qClass] = QUALITY_LABELS[String(s.qualityRating || '').toUpperCase()] || ['Unknown', 'badge-neutral'];
    let headline;
    let meter = '';
    let tone = '';
    if (!s.tier) {
      headline = 'Not checked yet - Wasi reads it from Meta every hour.';
    } else if (s.unlimited) {
      headline = 'No daily limit on this number.';
    } else {
      const pctUsed = Math.min(100, Math.round((s.usedToday / s.capNumber) * 100));
      tone = s.remaining <= s.capNumber * 0.1 ? ' is-low' : '';
      headline = `<strong>~${s.remaining.toLocaleString()}</strong> of ${s.capNumber.toLocaleString()} people left today`;
      meter = `<div class="messaging-limit-meter" role="meter" aria-label="Daily limit used" aria-valuemin="0" aria-valuemax="${s.capNumber}" aria-valuenow="${s.usedToday}"><span style="width:${pctUsed}%"></span></div>`;
    }

    el.className = `messaging-limit-card${tone}`;
    el.innerHTML = `
      <div class="messaging-limit-head">
        <div>
          <div class="messaging-limit-title">Daily sending limit</div>
          <div class="messaging-limit-value">${headline}</div>
        </div>
        <span class="badge ${qClass}" title="Meta's quality rating for this number">Quality: ${esc(qLabel)}</span>
      </div>
      ${meter}
      <p class="messaging-limit-hint">Meta limits how many people this number can message first in any 24 hours. Replies to customers who wrote to you in the last 24 hours don't count. Sends over the limit are rejected by Meta. Wasi's estimate, from messages sent through Wasi.</p>
      <details class="messaging-limit-raise">
        <summary>How to raise the limit</summary>
        <ol>
          <li>Complete Meta Business Verification (Meta Business Manager &gt; Business Settings &gt; Security Centre).</li>
          <li>Make sure the display name is approved in WhatsApp Manager.</li>
          <li>Keep quality High: message only people who opted in, so few block or report you.</li>
          <li>Keep sending steadily. Meta raises the limit automatically (250 &rarr; 2,000 &rarr; 10,000 &rarr; 100,000 &rarr; unlimited); there is no request button.</li>
        </ol>
      </details>`;
    el.hidden = false;
  }

  // Real-time messaging-tier status (build plan: broadcast preflight
  // warning) - shown once when the modal opens, before any audience is even
  // picked, so a client sees "how much room is left today" up front rather
  // than only after Launch. Deliberately not a hard stop; see
  // routes/broadcasts.js's own comment on why this stays a warning only.
  async function loadCampaignTierStatus() {
    const el = document.getElementById('campaign-tier-status');
    if (!el) return;
    el.textContent = '';
    campaignTierStatus = null;
    try {
      const status = await authFetch('/api/broadcasts/tier-status');
      campaignTierStatus = status;
      if (!status.tier) {
        el.textContent = 'Messaging tier not checked yet - ask an admin to refresh it before a large campaign.';
        return;
      }
      if (status.unlimited) {
        el.textContent = `Messaging tier: ${status.tier} - no daily cap.`;
        return;
      }
      el.textContent = `Messaging tier: ${status.tier} (${status.capNumber.toLocaleString()} conversations/24h) - ~${status.remaining.toLocaleString()} remaining today. Estimate based on this app's own send history, not a live Meta count.`;
    } catch (err) {
      el.textContent = '';
    }
  }

  document.getElementById('open-create-broadcast-modal')?.addEventListener('click', () => openNewCampaign());

  // followUp: { listId, name } starts the campaign with that contact list chosen.
  async function openNewCampaign(followUp = null) {
    document.getElementById('new-campaign-name').value = followUp?.name || '';
    populateTagSelect(document.getElementById('new-campaign-tag'));
    populateCampaignTemplateSelect();
    setCampaignStep(1);
    newCampaignHeaderMediaAssetId = null;
    document.getElementById('new-campaign-media-file').value = '';
    document.getElementById('new-campaign-media-status').textContent = '';
    document.getElementById('new-campaign-list-name').value = '';
    document.getElementById('new-campaign-list-file').value = '';
    document.getElementById('campaign-list-import-status').textContent = '';
    document.getElementById('new-campaign-pace').value = '';
    document.getElementById('new-campaign-smart-sending').value = '';
    document.getElementById('campaign-when-now').checked = true;
    updateCampaignWhenUI();
    document.getElementById(followUp ? 'campaign-audience-mode-list' : 'campaign-audience-mode-tag').checked = true;
    document.getElementById('segment-builder').style.display = 'none';
    document.getElementById('segment-conditions-list').innerHTML = '';
    document.getElementById('segment-preview-status').textContent = '';
    document.getElementById('engaged-segment-status').textContent = '';
    document.getElementById('new-segment-name').value = '';
    campaignAudience = null; // a new campaign starts with a fresh recipient list
    updateCampaignAudienceModeUI();
    await updateNewCampaignMediaField();
    renderNewCampaignParamMappings();
    document.getElementById('modal-create-campaign')?.classList.add('open');
    loadCampaignTierStatus();
    refreshSendabilityBanner(); // the Review step warns about an open payment problem

    try {
      campaignContactLists = await authFetch('/api/contact-lists');
    } catch (err) {
      campaignContactLists = [];
    }
    populateContactListSelect(document.getElementById('new-campaign-contact-list'));
    if (followUp) document.getElementById('new-campaign-contact-list').value = followUp.listId;

    try {
      campaignSegments = await authFetch('/api/contact-segments');
    } catch (err) {
      campaignSegments = [];
    }
    populateSegmentSelect(document.getElementById('new-campaign-segment'));
  }

  document.getElementById('campaign-audience-mode-tag')?.addEventListener('change', updateCampaignAudienceModeUI);
  document.getElementById('campaign-audience-mode-list')?.addEventListener('change', updateCampaignAudienceModeUI);
  document.getElementById('campaign-audience-mode-segment')?.addEventListener('change', updateCampaignAudienceModeUI);

  // --- Segment builder (item 9) ---
  // Ops offered per field mirror utils/segmentFilter.js's server-side
  // validity exactly (tag/opt_in_status: eq only; attribute: depends on
  // its real type) - this is a UI convenience so most users never hit the
  // server's 400 in the first place, not a substitute for it (the server
  // re-validates independently, same "flag while typing, server is still
  // authoritative" precedent as the Template modal's live validation).
  const SEGMENT_ATTR_OPS = {
    text: [['eq', 'is exactly'], ['contains', 'contains']],
    number: [['eq', '='], ['gt', '>'], ['lt', '<']],
    date: [['eq', 'on'], ['gt', 'after'], ['lt', 'before']],
    boolean: [['eq', 'is']],
  };

  function segmentConditionTargetHtml(field) {
    if (field === 'tag') {
      const options = (state.tagsById ? Object.values(state.tagsById) : [])
        .map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
      return `<select class="form-input segment-cond-tag flex-2"><option value="">Choose a tag…</option>${options}</select>`;
    }
    if (field === 'last_reply') {
      return `<span class="form-hint">within</span>
        <input type="number" min="1" max="365" step="1" value="30" class="form-input segment-cond-days flex-1" aria-label="Days" />
        <span class="form-hint">days</span>`;
    }
    if (field === 'opt_in_status') {
      return `<select class="form-input segment-cond-value flex-2">
        <option value="opted_in">Opted in</option>
        <option value="opted_out">Opted out</option>
        <option value="unknown">Unknown</option>
      </select>`;
    }
    // attribute
    const attrOptions = state.contactAttributes.map(a => `<option value="${a.id}" data-type="${a.type}">${escapeHtml(a.name)}</option>`).join('');
    return `
      <select class="form-input segment-cond-attribute flex-1"><option value="">Choose an attribute…</option>${attrOptions}</select>
      <select class="form-input segment-cond-op flex-1"></select>
      <span class="segment-cond-value-wrap flex-1"></span>
    `;
  }

  function segmentAttrValueInputHtml(type) {
    if (type === 'boolean') {
      return `<select class="form-input segment-cond-value"><option value="true">True</option><option value="false">False</option></select>`;
    }
    if (type === 'date') return `<input type="date" class="form-input segment-cond-value" />`;
    if (type === 'number') return `<input type="number" class="form-input segment-cond-value" />`;
    return `<input type="text" class="form-input segment-cond-value" />`;
  }

  function updateSegmentConditionOps(row) {
    const attrSelect = row.querySelector('.segment-cond-attribute');
    const opSelect = row.querySelector('.segment-cond-op');
    const valueWrap = row.querySelector('.segment-cond-value-wrap');
    if (!attrSelect || !opSelect || !valueWrap) return;
    const type = attrSelect.selectedOptions[0]?.dataset.type;
    const ops = SEGMENT_ATTR_OPS[type] || [];
    opSelect.innerHTML = ops.map(([val, label]) => `<option value="${val}">${label}</option>`).join('');
    valueWrap.innerHTML = type ? segmentAttrValueInputHtml(type) : '';
  }

  function addSegmentConditionRow() {
    const list = document.getElementById('segment-conditions-list');
    const row = document.createElement('div');
    row.className = 'segment-condition-row';
    row.innerHTML = `
      <select class="form-input segment-cond-field flex-1">
        <option value="tag">Tag</option>
        <option value="attribute">Attribute</option>
        <option value="opt_in_status">Opt-in status</option>
        <option value="last_reply">Last reply</option>
      </select>
      <span class="segment-cond-target-wrap flex-2 row-gap-sm">${segmentConditionTargetHtml('tag')}</span>
      <button type="button" class="btn-secondary segment-cond-remove-btn btn-auto btn-tight">&times;</button>
    `;
    list.appendChild(row);
  }

  document.getElementById('toggle-new-segment-builder-btn')?.addEventListener('click', () => {
    const builder = document.getElementById('segment-builder');
    const opening = builder.style.display === 'none';
    builder.style.display = opening ? '' : 'none';
    if (opening && !document.getElementById('segment-conditions-list').children.length) {
      addSegmentConditionRow();
    }
  });

  document.getElementById('add-segment-condition-btn')?.addEventListener('click', addSegmentConditionRow);

  document.getElementById('segment-conditions-list')?.addEventListener('click', (e) => {
    if (e.target.closest('.segment-cond-remove-btn')) {
      e.target.closest('.segment-condition-row').remove();
      debouncedPreviewSegment();
    }
  });

  document.getElementById('segment-conditions-list')?.addEventListener('change', (e) => {
    if (e.target.classList.contains('segment-cond-field')) {
      const wrap = e.target.closest('.segment-condition-row').querySelector('.segment-cond-target-wrap');
      wrap.innerHTML = segmentConditionTargetHtml(e.target.value);
      if (e.target.value === 'attribute') updateSegmentConditionOps(e.target.closest('.segment-condition-row'));
    } else if (e.target.classList.contains('segment-cond-attribute')) {
      updateSegmentConditionOps(e.target.closest('.segment-condition-row'));
    }
    debouncedPreviewSegment();
  });
  document.getElementById('segment-combinator-and')?.addEventListener('change', debouncedPreviewSegment);
  document.getElementById('segment-combinator-or')?.addEventListener('change', debouncedPreviewSegment);

  // Reads the builder's current DOM state into { combinator, conditions } -
  // rows with no value chosen yet are simply skipped (not sent as
  // incomplete conditions), so a half-filled builder never 400s while
  // still being typed into.
  function collectSegmentFilterFromUI() {
    const combinator = document.getElementById('segment-combinator-or').checked ? 'OR' : 'AND';
    const conditions = [];
    document.querySelectorAll('#segment-conditions-list .segment-condition-row').forEach(row => {
      const field = row.querySelector('.segment-cond-field').value;
      if (field === 'tag') {
        const tagId = row.querySelector('.segment-cond-tag')?.value;
        if (tagId) conditions.push({ field: 'tag', op: 'eq', value: tagId });
      } else if (field === 'opt_in_status') {
        const value = row.querySelector('.segment-cond-value')?.value;
        if (value) conditions.push({ field: 'opt_in_status', op: 'eq', value });
      } else if (field === 'last_reply') {
        const days = Number(row.querySelector('.segment-cond-days')?.value);
        if (Number.isInteger(days) && days >= 1 && days <= 365) conditions.push({ field: 'last_reply', op: 'within_days', value: days });
      } else if (field === 'attribute') {
        const attributeId = row.querySelector('.segment-cond-attribute')?.value;
        const op = row.querySelector('.segment-cond-op')?.value;
        const value = row.querySelector('.segment-cond-value')?.value;
        if (attributeId && op && value) conditions.push({ field: 'attribute', attributeId, op, value });
      }
    });
    return { combinator, conditions };
  }

  let segmentPreviewDebounceTimer = null;
  function debouncedPreviewSegment() {
    clearTimeout(segmentPreviewDebounceTimer);
    const status = document.getElementById('segment-preview-status');
    segmentPreviewDebounceTimer = setTimeout(async () => {
      const filterJson = collectSegmentFilterFromUI();
      if (!filterJson.conditions.length) { status.textContent = ''; return; }
      setTone(status, 'muted');
      status.textContent = 'Checking…';
      try {
        const { matchingCount } = await authFetch('/api/contact-segments/preview', {
          method: 'POST', body: JSON.stringify({ filterJson }),
        });
        setTone(status, 'success');
        status.textContent = `Matches ${matchingCount} contact${matchingCount === 1 ? '' : 's'}.`;
      } catch (err) {
        setTone(status, 'danger');
        status.textContent = err.message;
      }
    }, 400);
  }

  document.getElementById('save-segment-btn')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('new-segment-name');
    const status = document.getElementById('segment-preview-status');
    const name = nameInput.value.trim();
    const filterJson = collectSegmentFilterFromUI();
    if (!name) { setTone(status, 'danger'); status.textContent = 'Give the segment a name first.'; return; }
    if (!filterJson.conditions.length) { setTone(status, 'danger'); status.textContent = 'Add at least one condition first.'; return; }
    try {
      const segment = await authFetch('/api/contact-segments', { method: 'POST', body: JSON.stringify({ name, filterJson }) });
      campaignSegments = await authFetch('/api/contact-segments');
      const select = document.getElementById('new-campaign-segment');
      populateSegmentSelect(select);
      select.value = segment.id;
      document.getElementById('segment-builder').style.display = 'none';
      setTone(status, 'success');
      status.textContent = `Saved "${escapeHtml(name)}".`;
      nameInput.value = '';
    } catch (err) {
      setTone(status, 'danger');
      status.textContent = err.message;
    }
  });

  // Recently engaged (build-docs/features/recently-engaged-segment.md): one
  // click creates the "Replied in last N days" segment, or reuses the one
  // with that exact name, selects it and shows how many contacts it reaches.
  document.getElementById('campaign-audience-segment-section')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.engaged-segment-btn');
    if (!btn) return;
    const days = Number(btn.dataset.engagedDays);
    const name = `Replied in last ${days} days`;
    const filterJson = { combinator: 'AND', conditions: [{ field: 'last_reply', op: 'within_days', value: days }] };
    const status = document.getElementById('engaged-segment-status');
    setTone(status, 'muted');
    status.textContent = 'Checking…';
    btn.disabled = true;
    try {
      let segment = campaignSegments.find(s => s.name === name);
      if (!segment) {
        segment = await authFetch('/api/contact-segments', { method: 'POST', body: JSON.stringify({ name, filterJson }) });
        campaignSegments = await authFetch('/api/contact-segments');
      }
      const select = document.getElementById('new-campaign-segment');
      populateSegmentSelect(select);
      select.value = segment.id;
      const { matchingCount } = await authFetch('/api/contact-segments/preview', {
        method: 'POST', body: JSON.stringify({ filterJson: segment.filter_json || filterJson }),
      });
      setTone(status, matchingCount ? 'success' : 'danger');
      status.textContent = `"${name}" selected - ${matchingCount} contact${matchingCount === 1 ? '' : 's'}.`;
    } catch (err) {
      setTone(status, 'danger');
      status.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('import-campaign-list-btn')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('new-campaign-list-name');
    const fileInput = document.getElementById('new-campaign-list-file');
    const status = document.getElementById('campaign-list-import-status');
    const name = nameInput.value.trim();
    const file = fileInput.files[0];
    if (!name) { status.textContent = 'Give the list a name first.'; setTone(status, 'danger'); return; }
    if (!file) { status.textContent = 'Choose an Excel or CSV file first.'; setTone(status, 'danger'); return; }

    status.textContent = 'Importing…';
    setTone(status, 'muted');
    try {
      const list = await authFetch('/api/contact-lists', { method: 'POST', body: JSON.stringify({ name }) });
      const form = new FormData();
      form.append('file', file);
      const report = await authFetch(`/api/contact-lists/${list.id}/import`, { method: 'POST', body: form });
      campaignContactLists = await authFetch('/api/contact-lists');
      const select = document.getElementById('new-campaign-contact-list');
      populateContactListSelect(select);
      select.value = list.id;
      nameInput.value = '';
      fileInput.value = '';
      // report.errors can be non-empty (e.g. an ignored "tags" column) even
      // when rejected is 0 - every row succeeded, but still worth showing.
      const summary = report.rejected > 0
        ? `Imported ${report.imported} of ${report.rows_in_file} rows - ${report.rejected} rejected`
        : `Imported all ${report.imported} contacts into "${escapeHtml(name)}"`;
      setTone(status, (report.rejected > 0 || report.errors.length) ? 'warning' : 'success');
      status.textContent = `${summary}.` + codeAddedNote(report.code_added);
      appendImportNotes(status, report.errors);
    } catch (err) {
      setTone(status, 'danger');
      status.textContent = `Import failed: ${err.message}`;
    }
  });

  document.getElementById('new-campaign-template')?.addEventListener('change', async () => {
    newCampaignHeaderMediaAssetId = null;
    document.getElementById('new-campaign-media-file').value = '';
    document.getElementById('new-campaign-media-status').textContent = '';
    await updateNewCampaignMediaField();
    renderNewCampaignParamMappings();
    updateCampaignTemplatePreview();
    updateCampaignContentStep();
    const templateName = document.getElementById('new-campaign-template').value;
    const template = state.templates.find(t => t.name === templateName);
    document.getElementById('new-campaign-lto').style.display = template?.limited_time_offer?.hasExpiration ? '' : 'none';
  });

  // Picking an existing asset instead of uploading a new one - either the
  // template's own default (blank option) or a specific non-default asset,
  // e.g. one a plain broadcast couldn't otherwise reach at all.
  document.getElementById('new-campaign-media-asset')?.addEventListener('change', (e) => {
    newCampaignHeaderMediaAssetId = e.target.value || null;
    document.getElementById('new-campaign-media-file').value = '';
    document.getElementById('new-campaign-media-status').textContent = '';
    updateNewCampaignMakeDefaultButton();
  });

  document.getElementById('new-campaign-media-make-default-btn')?.addEventListener('click', async () => {
    const templateName = document.getElementById('new-campaign-template').value;
    const template = state.templates.find(t => t.name === templateName);
    const select = document.getElementById('new-campaign-media-asset');
    const assetId = select.value;
    const status = document.getElementById('new-campaign-media-asset-status');
    if (!template || !assetId) return;
    status.textContent = 'Setting as default…';
    try {
      await authFetch(`/api/templates/${template.id}/header-media/${assetId}/default`, { method: 'POST' });
      await refreshNewCampaignMediaAssets(template.id);
      select.value = assetId;
      updateNewCampaignMakeDefaultButton();
    } catch (err) {
      status.textContent = `Could not set as default: ${extractApiErrorDetail(err) || err.message}`;
    }
  });

  // Same immediate-upload-on-choice pattern as the chat send-template modal
  // - a bad file surfaces before the campaign is launched, not after.
  document.getElementById('new-campaign-media-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    const status = document.getElementById('new-campaign-media-status');
    const templateName = document.getElementById('new-campaign-template').value;
    const template = state.templates.find(t => t.name === templateName);
    newCampaignHeaderMediaAssetId = null;
    if (!file || !template) { status.textContent = ''; return; }
    status.textContent = 'Uploading…';
    try {
      const form = new FormData();
      form.append('file', file);
      const asset = await authFetch(`/api/templates/${template.id}/header-media`, { method: 'POST', body: form });
      newCampaignHeaderMediaAssetId = asset.id;
      status.textContent = `Ready - will send with "${file.name}" instead of the approval sample.`;
      // Refresh the picker so the just-uploaded file is selectable (and
      // promotable to default) without re-opening the modal.
      await refreshNewCampaignMediaAssets(template.id);
      document.getElementById('new-campaign-media-asset').value = asset.id;
      updateNewCampaignMakeDefaultButton();
    } catch (err) {
      status.textContent = `Upload failed: ${extractApiErrorDetail(err) || err.message}`;
    }
  });

  // --- New Campaign wizard (UI redesign Stage 6) ---
  // The five steps are plain hide/show panels inside the one existing form,
  // so every input keeps its original id and value across steps. "Next" only
  // validates the current step; the submit handler below still runs ALL of
  // its original validation, so nothing here can weaken Launch.
  const CAMPAIGN_STEP_COUNT = 5;
  let campaignWizardStep = 1;
  let campaignTierStatus = null; // last /api/broadcasts/tier-status response, for the review step

  function approvedCampaignTemplates() {
    return (state.templates || []).filter((t) => t.status === 'approved');
  }

  // Only approved templates are offered - a campaign can only send an
  // approved template, so a pending/rejected one is never a valid pick.
  // When there is none, the blocker is shown up front (step 2) instead of the
  // user discovering it at Launch.
  function populateCampaignTemplateSelect() {
    const select = document.getElementById('new-campaign-template');
    if (!select) return;
    const approved = approvedCampaignTemplates();
    select.innerHTML = approved.map((t) => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');
    const blocker = document.getElementById('campaign-template-blocker');
    const group = document.getElementById('campaign-template-group');
    const none = approved.length === 0;
    if (blocker) blocker.hidden = !none;
    if (group) group.hidden = none;
    if (none) {
      const total = (state.templates || []).length;
      const detail = document.getElementById('campaign-template-blocker-detail');
      if (detail) {
        detail.textContent = total > 0
          ? ` You have ${total} template${total === 1 ? '' : 's'}, but none are approved yet. Wait for Meta's review or submit a new one - campaigns can only send an approved WhatsApp template.`
          : ' You have not created a template yet. Campaigns can only send an approved WhatsApp template.';
      }
    }
    updateCampaignTemplatePreview();
  }

  function updateCampaignTemplatePreview() {
    const el = document.getElementById('campaign-template-preview');
    if (!el) return;
    const name = document.getElementById('new-campaign-template')?.value;
    const t = (state.templates || []).find((x) => x.name === name);
    if (!t) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    el.innerHTML = `
      <div class="campaign-template-preview-meta"><span class="badge badge-neutral">${esc(t.category || 'Template')}</span><span class="badge badge-neutral">${esc(t.language || '')}</span></div>
      <div class="campaign-template-preview-body">${esc(t.body || '')}</div>`;
  }

  function updateCampaignContentStep() {
    const mediaVisible = document.getElementById('new-campaign-media')?.style.display !== 'none';
    const hasParams = !!document.querySelector('#new-campaign-param-mappings .param-map-row');
    const empty = document.getElementById('campaign-content-empty');
    if (empty) empty.hidden = mediaVisible || hasParams;
  }

  function campaignAudienceMode() {
    if (document.getElementById('campaign-audience-mode-list')?.checked) return 'list';
    if (document.getElementById('campaign-audience-mode-segment')?.checked) return 'segment';
    return 'tag';
  }

  function selectedOptionText(id) {
    const sel = document.getElementById(id);
    return sel && sel.selectedIndex >= 0 ? (sel.options[sel.selectedIndex]?.textContent || '').trim() : '';
  }

  // Chosen send time as ISO +05:30, or null for "Send now".
  function campaignSendTime() {
    return document.getElementById('campaign-when-later').checked ? fromIstInput(document.getElementById('new-campaign-time').value) : null;
  }

  function updateCampaignWhenUI() {
    const later = document.getElementById('campaign-when-later').checked;
    const input = document.getElementById('new-campaign-time');
    document.getElementById('campaign-when-later-fields').hidden = !later;
    document.getElementById('campaign-when-now-hint').hidden = later;
    if (later && !input.value) setCampaignTimeInput(input, nextTenAm());
    if (!later) input.value = '';
    document.getElementById('new-campaign-time-night').textContent = campaignNightNote(input.value);
  }
  document.querySelectorAll('input[name="campaign-when"]').forEach((el) => el.addEventListener('change', updateCampaignWhenUI));
  document.getElementById('new-campaign-time')?.addEventListener('input', (e) => {
    document.getElementById('new-campaign-time-night').textContent = campaignNightNote(e.target.value);
  });

  // Returns the first problem with step n, or null. Messages reuse the
  // submit handler's own wording where the same check exists there.
  function campaignStepProblem(n) {
    if (n === 1) {
      if (!document.getElementById('new-campaign-name').value.trim()) return { msg: 'Enter a campaign name.', focus: 'new-campaign-name' };
      const mode = campaignAudienceMode();
      if (mode === 'list' && !document.getElementById('new-campaign-contact-list').value) return { msg: 'Select a contact list, or import one, before continuing.', focus: 'new-campaign-contact-list' };
      if (mode === 'segment' && !document.getElementById('new-campaign-segment').value) return { msg: 'Select a segment, or build and save one, before continuing.', focus: 'new-campaign-segment' };
    }
    if (n === 2) {
      if (!document.getElementById('new-campaign-template').value) {
        return { msg: 'Campaigns send via an approved template - you have none yet. Use "Go to Templates" to create one.', focus: 'campaign-go-templates-btn' };
      }
    }
    // A refused (or still uploading) file must not fall back to the default picture.
    if (n === 3 && document.getElementById('new-campaign-media-file').files.length && !newCampaignHeaderMediaAssetId) {
      return { msg: 'The header file you chose is not uploaded. Wait for it to finish, choose another file, or pick one from the list.', focus: 'new-campaign-media-file' };
    }
    if (n === 4 && document.getElementById('campaign-when-later').checked) {
      const msg = campaignTimeProblem(document.getElementById('new-campaign-time').value);
      if (msg) return { msg, focus: 'new-campaign-time' };
    }
    return null;
  }

  function setCampaignStep(n) {
    campaignWizardStep = Math.min(CAMPAIGN_STEP_COUNT, Math.max(1, n));
    document.querySelectorAll('#create-campaign-form .wizard-panel').forEach((p) => {
      p.hidden = Number(p.dataset.step) !== campaignWizardStep;
    });
    document.querySelectorAll('#campaign-wizard-stepper .wizard-step-indicator').forEach((li) => {
      const s = Number(li.dataset.step);
      li.classList.toggle('active', s === campaignWizardStep);
      li.classList.toggle('done', s < campaignWizardStep);
      if (s === campaignWizardStep) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    const last = campaignWizardStep === CAMPAIGN_STEP_COUNT;
    document.getElementById('campaign-wizard-back').hidden = campaignWizardStep === 1;
    document.getElementById('campaign-wizard-next').hidden = last;
    document.getElementById('campaign-launch-btn').hidden = !last;
    document.getElementById('campaign-launch-btn').textContent = campaignSendTime() ? 'Schedule campaign' : 'Launch Campaign';
    if (campaignWizardStep === 3) updateCampaignContentStep();
    if (last) renderCampaignReview();
    refreshIcons();
    const box = document.querySelector('#modal-create-campaign .modal-box');
    if (box) box.scrollTop = 0;
  }

  function campaignParamSummary() {
    const rows = [];
    document.querySelectorAll('#new-campaign-param-mappings .param-map-row').forEach((row) => {
      const src = row.querySelector('.param-map-source');
      const label = src.options[src.selectedIndex]?.textContent || '';
      const val = src.value === 'static' ? `Static: "${row.querySelector('.param-map-static-value').value.trim()}"` : label;
      rows.push(`{{${row.dataset.param}}} → ${val}`);
    });
    return rows;
  }

  function renderCampaignReview() {
    const dl = document.getElementById('campaign-review');
    const warn = document.getElementById('campaign-review-warnings');
    if (!dl || !warn) return;
    const mode = campaignAudienceMode();
    let audience = '';
    let listCount = null;
    if (mode === 'list') {
      const list = campaignContactLists.find((l) => l.id === document.getElementById('new-campaign-contact-list').value);
      audience = list ? `Contact list: ${list.name} (${Number(list.member_count).toLocaleString()} contacts)` : 'Contact list';
      if (list) listCount = Number(list.member_count);
    } else if (mode === 'segment') {
      audience = `Segment: ${selectedOptionText('new-campaign-segment') || '-'}`;
    } else {
      audience = `Tag: ${selectedOptionText('new-campaign-tag') || 'Everyone (all contacts)'}`;
    }
    const templateName = document.getElementById('new-campaign-template').value;
    const template = (state.templates || []).find((t) => t.name === templateName);
    const mediaOn = document.getElementById('new-campaign-media')?.style.display !== 'none';
    const mediaSel = document.getElementById('new-campaign-media-asset');
    const header = !mediaOn ? null : (mediaSel && mediaSel.value ? selectedOptionText('new-campaign-media-asset') : "Template's default file");
    const params = campaignParamSummary();
    const pace = document.getElementById('new-campaign-pace').value;
    const smart = document.getElementById('new-campaign-smart-sending').value;
    const items = [
      ['Campaign', document.getElementById('new-campaign-name').value.trim()],
      ['Audience', audience],
      ['Template', `${templateName}${template?.category ? ` (${template.category})` : ''}`],
    ];
    if (header) items.push(['Header file', header]);
    if (params.length) items.push(['Variables', params]);
    if (params.length && template) {
      const example = campaignExampleMessage(template);
      items.push([`Example message${example.who ? ` (for ${example.who})` : ''}`, example.lines]);
    }
    items.push(['Sending pace', selectedOptionText('new-campaign-pace') || 'Normal']);
    items.push(['Smart Sending', smart ? selectedOptionText('new-campaign-smart-sending') : 'Off']);
    const sendTime = campaignSendTime();
    items.push(['Starts', sendTime ? campaignTimeText(sendTime) : 'Immediately after launch']);
    dl.innerHTML = items.map(([k, v]) => `
      <div class="campaign-review-row"><dt>${esc(k)}</dt><dd>${Array.isArray(v) ? v.map((x) => `<div>${esc(x)}</div>`).join('') : esc(v)}</dd></div>`).join('');

    const alerts = campaignMappingWarnings().map((text) => ({ cls: 'alert-warning', icon: 'alert-triangle', text }));
    if (state.paymentProblem) {
      alerts.unshift({ cls: 'alert-warning', icon: 'alert-triangle', text: `Meta can't take payment for your template messages: ${state.paymentProblem.failed.toLocaleString('en-IN')} failed in the last 48 hours. Fix the payment at Meta first, or this campaign will probably stop too.` });
    }
    const nightNote = campaignNightNote(document.getElementById('new-campaign-time').value);
    if (nightNote) alerts.push({ cls: 'alert-warning', icon: 'moon', text: nightNote });
    const tierText = (document.getElementById('campaign-tier-status')?.textContent || '').trim();
    if (tierText) alerts.push({ cls: 'alert-info', icon: 'gauge', text: tierText });
    if (listCount !== null && campaignTierStatus && campaignTierStatus.remaining !== null && campaignTierStatus.remaining !== undefined && listCount > campaignTierStatus.remaining) {
      alerts.push({ cls: 'alert-warning', icon: 'alert-triangle', text: `This list has ${listCount.toLocaleString()} contacts but roughly ${Number(campaignTierStatus.remaining).toLocaleString()} conversations remain in your daily messaging tier - some sends could be rejected by WhatsApp. (Estimate, not a live Meta count.)` });
    }
    if (template && template.category === 'Marketing') {
      alerts.push({ cls: 'alert-info', icon: 'shield-check', text: 'This is a Marketing template: contacts who opted out are skipped, not sent. Contacts with no recorded opt-in are skipped too, unless you have confirmed in Settings > Marketing consent that your business collects opt-in. You will see a warning after launch if most of the audience will be skipped.' });
    }
    warn.innerHTML = alerts.map((a) => `<div class="alert ${a.cls}"><i data-lucide="${a.icon}" class="icon-16"></i><div>${esc(a.text)}</div></div>`).join('');
    refreshIcons();
    loadCampaignRecipients();
  }

  // --- Review step: who gets it, and how likely (build-docs/features/campaign-recipient-review.md).
  // Red ("Unlikely") contacts start unticked; unticked ones are sent as
  // excludeContactIds. Choices survive Back/Next while the audience and
  // template stay the same, and reset when either changes.
  let campaignAudience = null;
  const RECIPIENT_PAGE = 100;
  const RECIPIENT_LEVELS = { green: ['badge-success', 'Likely'], yellow: ['badge-warning', 'Unsure'], red: ['badge-danger', 'Unlikely'] };

  function campaignAudienceRequest() {
    const body = { templateName: document.getElementById('new-campaign-template').value };
    const mode = campaignAudienceMode();
    if (mode === 'list') body.contact_list_id = document.getElementById('new-campaign-contact-list').value;
    else if (mode === 'segment') body.segment_id = document.getElementById('new-campaign-segment').value;
    else if (document.getElementById('new-campaign-tag').value) body.tag_id = document.getElementById('new-campaign-tag').value;
    return body;
  }

  async function loadCampaignRecipients() {
    const body = campaignAudienceRequest();
    const key = JSON.stringify(body);
    if (campaignAudience && campaignAudience.key === key && !campaignAudience.error) { renderCampaignRecipients(); return; }
    campaignAudience = { key, loading: true, contacts: [], excluded: new Set(), filter: '', shown: RECIPIENT_PAGE };
    document.getElementById('campaign-recipients-search').value = '';
    renderCampaignRecipients();
    try {
      const res = await authFetch('/api/broadcasts/audience-preview', { method: 'POST', body: JSON.stringify(body) });
      if (campaignAudience?.key !== key) return; // audience changed while loading
      Object.assign(campaignAudience, { loading: false, total: res.total, counts: res.counts, contacts: res.contacts, truncated: res.truncated });
      res.contacts.forEach((c) => { if (c.level === 'red') campaignAudience.excluded.add(c.id); });
    } catch (err) {
      if (campaignAudience?.key !== key) return;
      Object.assign(campaignAudience, { loading: false, error: extractApiErrorDetail(err) || err.message });
    }
    renderCampaignRecipients();
  }

  function campaignRecipientRowsShown() {
    const a = campaignAudience;
    const q = document.getElementById('campaign-recipients-search').value.trim().toLowerCase();
    return a.contacts.filter((c) => (!a.filter || c.level === a.filter)
      && (!q || (c.name || '').toLowerCase().includes(q) || (c.phone || '').includes(q)));
  }

  // Summary line, filter counts and the tick-all box. Kept apart from the
  // rows so ticking one box never redraws the table (keeps keyboard focus).
  function renderCampaignRecipientSummary() {
    const a = campaignAudience;
    const summary = document.getElementById('campaign-recipients-summary');
    const ready = !!a && !a.loading && !a.error && a.total > 0;
    document.getElementById('campaign-recipients-tools').hidden = !ready;
    document.getElementById('campaign-recipients-scroll').hidden = !ready;
    if (!a || a.loading) { summary.textContent = 'Loading recipients…'; return; }
    if (a.error) { summary.textContent = `Could not list the recipients: ${a.error} Nobody will be left out.`; return; }
    if (!a.total) { summary.textContent = 'No contacts match this audience.'; return; }
    const left = a.excluded.size;
    summary.textContent = `Sending to ${(a.total - left).toLocaleString()} of ${a.total.toLocaleString()} contacts`
      + (left ? `; ${left.toLocaleString()} left out.` : '.')
      + (a.truncated ? ` Only the first ${a.contacts.length.toLocaleString()} are listed; the rest are always included.` : '');
    document.querySelectorAll('[data-recipient-filter]').forEach((btn) => {
      const level = btn.dataset.recipientFilter;
      btn.textContent = level ? `${RECIPIENT_LEVELS[level][1]} (${a.counts[level].toLocaleString()})` : `All (${a.total.toLocaleString()})`;
      btn.setAttribute('aria-pressed', String(level === a.filter));
    });
    const shown = campaignRecipientRowsShown().slice(0, a.shown);
    const ticked = shown.filter((c) => !a.excluded.has(c.id)).length;
    const all = document.getElementById('campaign-recipients-all');
    all.checked = shown.length > 0 && ticked === shown.length;
    all.indeterminate = ticked > 0 && ticked < shown.length;
  }

  function renderCampaignRecipients() {
    renderCampaignRecipientSummary();
    const a = campaignAudience;
    const more = document.getElementById('campaign-recipients-more');
    const tbody = document.getElementById('campaign-recipients-body');
    if (!a || a.loading || a.error || !a.total) { tbody.innerHTML = ''; more.hidden = true; return; }
    const rows = campaignRecipientRowsShown();
    tbody.innerHTML = rows.length ? rows.slice(0, a.shown).map((c) => {
      const [cls, label] = RECIPIENT_LEVELS[c.level];
      const who = c.name || c.phone;
      return `<tr>
        <td><input type="checkbox" class="campaign-recipient-tick" data-id="${esc(c.id)}"${a.excluded.has(c.id) ? '' : ' checked'} aria-label="Send to ${esc(who)}" /></td>
        <td data-label="Delivery"><span class="badge ${cls}">${label}</span></td>
        <td data-label="Name">${esc(c.name || '-')}<span class="cell-sub recip-narrow-only">${esc(phoneLabel(c.phone))}</span><span class="cell-sub recip-narrow-only">${esc(c.reason)}</span></td>
        <td data-label="Phone" class="recip-wide-only">${esc(phoneLabel(c.phone) || '-')}</td>
        <td data-label="Why" class="broadcast-recipient-reason recip-wide-only">${esc(c.reason)}</td>
      </tr>`;
    }).join('') : '<tr><td colspan="5">No contacts match.</td></tr>';
    more.hidden = rows.length <= a.shown;
    more.textContent = `Show more (${(rows.length - a.shown).toLocaleString()} more)`;
  }

  document.getElementById('campaign-recipients-body')?.addEventListener('change', (e) => {
    const box = e.target.closest('.campaign-recipient-tick');
    if (!box || !campaignAudience) return;
    if (box.checked) campaignAudience.excluded.delete(box.dataset.id); else campaignAudience.excluded.add(box.dataset.id);
    renderCampaignRecipientSummary();
  });
  document.getElementById('campaign-recipients-all')?.addEventListener('change', (e) => {
    if (!campaignAudience) return;
    campaignRecipientRowsShown().slice(0, campaignAudience.shown).forEach((c) => {
      if (e.target.checked) campaignAudience.excluded.delete(c.id); else campaignAudience.excluded.add(c.id);
    });
    renderCampaignRecipients();
  });
  document.querySelectorAll('[data-recipient-filter]').forEach((btn) => btn.addEventListener('click', () => {
    if (!campaignAudience) return;
    campaignAudience.filter = btn.dataset.recipientFilter;
    campaignAudience.shown = RECIPIENT_PAGE;
    renderCampaignRecipients();
  }));
  document.getElementById('campaign-recipients-search')?.addEventListener('input', () => {
    if (!campaignAudience) return;
    campaignAudience.shown = RECIPIENT_PAGE;
    renderCampaignRecipients();
  });
  document.getElementById('campaign-recipients-more')?.addEventListener('click', () => {
    campaignAudience.shown += RECIPIENT_PAGE;
    renderCampaignRecipients();
  });

  function campaignWizardNext() {
    const problem = campaignStepProblem(campaignWizardStep);
    if (problem) {
      showToast(problem.msg, 'error');
      document.getElementById(problem.focus)?.focus?.();
      return;
    }
    // Step 3 reuses the submit handler's own mapping validation (toasts why).
    if (campaignWizardStep === 3 && collectNewCampaignParamMappings() === null) return;
    setCampaignStep(campaignWizardStep + 1);
  }

  document.getElementById('campaign-wizard-next')?.addEventListener('click', campaignWizardNext);
  document.getElementById('campaign-wizard-back')?.addEventListener('click', () => setCampaignStep(campaignWizardStep - 1));
  document.getElementById('campaign-go-templates-btn')?.addEventListener('click', () => {
    document.getElementById('modal-create-campaign')?.classList.remove('open');
    switchView('template');
  });

  document.getElementById('create-campaign-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    // Enter inside a field on steps 1-4 means "continue", never "launch".
    if (campaignWizardStep < CAMPAIGN_STEP_COUNT) { campaignWizardNext(); return; }
    const title = document.getElementById('new-campaign-name').value.trim();
    const isListMode = document.getElementById('campaign-audience-mode-list').checked;
    const isSegmentMode = document.getElementById('campaign-audience-mode-segment').checked;
    const tagId = (isListMode || isSegmentMode) ? null : document.getElementById('new-campaign-tag').value;
    const contactListId = isListMode ? document.getElementById('new-campaign-contact-list').value : null;
    const segmentId = isSegmentMode ? document.getElementById('new-campaign-segment').value : null;
    const templateName = document.getElementById('new-campaign-template').value;
    const paceValue = document.getElementById('new-campaign-pace').value;
    const smartSendingValue = document.getElementById('new-campaign-smart-sending').value;
    if (!title) return;
    if (!templateName) {
      showToast('Create a message template first - campaigns send via an approved template.');
      return;
    }
    if (isListMode && !contactListId) {
      showToast('Select a contact list, or import one, before launching.');
      return;
    }
    if (isSegmentMode && !segmentId) {
      showToast('Select a segment, or build and save one, before launching.');
      return;
    }
    const paramMappings = collectNewCampaignParamMappings();
    if (paramMappings === null) return; // collectNewCampaignParamMappings already toasted why
    // Recipient review: only apply choices made for this exact audience.
    const audience = campaignAudience && campaignAudience.key === JSON.stringify(campaignAudienceRequest()) ? campaignAudience : null;
    if (audience?.loading) {
      showToast('The recipient list is still loading - check it, then launch.', 'warning');
      return;
    }
    const excludeContactIds = audience && !audience.error ? [...audience.excluded] : [];
    if (audience && audience.total > 0 && excludeContactIds.length >= audience.total) {
      showToast('Every contact is unticked. Tick at least one contact to send to.', 'error');
      return;
    }
    const mappingWarnings = campaignMappingWarnings();
    if (mappingWarnings.length && !campaignWarningsConfirmed) {
      const form = e.target;
      showConfirm({
        title: 'Check the message variables',
        body: mappingWarnings.map((w) => `<p>${esc(w)}</p>`).join('') + '<p>See the example message on the Review step.</p>',
        confirmLabel: 'Send anyway',
        danger: false,
        onConfirm: () => { campaignWarningsConfirmed = true; form.requestSubmit(); },
      });
      return;
    }
    campaignWarningsConfirmed = false;

    const scheduledAt = campaignSendTime();
    const selectedTemplate = state.templates.find(t => t.name === templateName);
    const limitedTimeOfferExpirationMs = selectedTemplate?.limited_time_offer?.hasExpiration
      ? (scheduledAt ? new Date(scheduledAt).getTime() : Date.now()) + Number(document.getElementById('new-campaign-lto-hours').value) * 3600000
      : undefined;

    const restoreSubmit = withSubmitLoading(e.target, scheduledAt ? 'Scheduling…' : 'Launching…');
    try {
      const created = await authFetch('/api/broadcasts', {
        method: 'POST',
        body: JSON.stringify({
          title, tag_id: tagId || undefined, contact_list_id: contactListId || undefined, segment_id: segmentId || undefined, templateName,
          paramMappings: Object.keys(paramMappings).length ? paramMappings : undefined,
          headerMediaAssetId: newCampaignHeaderMediaAssetId || undefined,
          pacingConfig: paceValue ? { messages_per_minute: Number(paceValue) } : undefined,
          smartSendingHours: smartSendingValue ? Number(smartSendingValue) : undefined,
          excludeContactIds: excludeContactIds.length ? excludeContactIds : undefined,
          limitedTimeOfferExpirationMs,
          scheduledAt: scheduledAt || undefined,
        })
      });
      await refreshBroadcasts();
      renderBroadcasts();
      e.target.reset();
      newCampaignHeaderMediaAssetId = null;
      document.getElementById('new-campaign-media-status').textContent = '';
      document.getElementById('modal-create-campaign')?.classList.remove('open');
      if (scheduledAt) showToast(`Campaign scheduled for ${campaignTimeText(scheduledAt)}.`, 'success');
      if (created?.consentWarning) {
        showToast(created.consentWarning);
      }
      if (created?.tierWarning) {
        showToast(created.tierWarning);
      }
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Sync from Meta ---
  // Manual counterpart to the automatic sync that runs once right after
  // Embedded Signup (server/src/routes/onboarding.js) - for templates
  // approved/created on Meta's side after that point, or if the automatic
  // one failed silently (it's best-effort there so a Meta hiccup doesn't
  // fail the whole connect flow). Returns counts rather than a silent
  // refresh, so a client can actually see that something happened.
  document.getElementById('sync-templates-btn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = 'Syncing…';
    try {
      const result = await authFetch('/api/templates/sync', { method: 'POST' });
      await refreshTemplates();
      renderTemplates();
      const parts = [];
      if (result.inserted) parts.push(`${result.inserted} new`);
      if (result.updated) parts.push(`${result.updated} updated`);
      if (result.orphaned) parts.push(`${result.orphaned} no longer on Meta`);
      showToast(parts.length ? `Synced: ${parts.join(', ')}.` : 'Synced - no changes.');
    } catch (err) {
      reportError(err);
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
      refreshIcons();
    }
  });

  // Preview / Edit / Delete - all three delegated on the grid container
  // since renderTemplates() rebuilds the card markup wholesale on every
  // call, which would drop a listener bound to an individual button.
  document.getElementById('templates-grid')?.addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('[data-preview-template]');
    const editBtn = e.target.closest('[data-edit-template]');
    const deleteBtn = e.target.closest('[data-delete-template]');
    const manageMediaBtn = e.target.closest('[data-manage-carousel-media]');

    if (manageMediaBtn) {
      const template = state.templates.find((t) => t.id === manageMediaBtn.dataset.manageCarouselMedia);
      if (template) await openCarouselMediaModal(template);
      return;
    }

    if (e.target.closest('#templates-retry-btn')) { reloadTemplatesWithState(); return; }
    if (e.target.closest('#templates-empty-create')) { document.getElementById('open-create-template-modal')?.click(); return; }
    if (e.target.closest('#templates-clear-filters')) {
      templatesView.q = ''; templatesView.status = ''; templatesView.category = '';
      const search = document.getElementById('template-search');
      const statusSel = document.getElementById('template-status-filter');
      const catSel = document.getElementById('template-category-filter');
      if (search) search.value = '';
      if (statusSel) statusSel.value = '';
      if (catSel) catSel.value = '';
      renderTemplates();
      return;
    }

    if (previewBtn) {
      const template = state.templates.find((t) => t.id === previewBtn.dataset.previewTemplate);
      if (template) openTemplateChatPreview(template);
      return;
    }

    if (editBtn) {
      const template = state.templates.find((t) => t.id === editBtn.dataset.editTemplate);
      if (template) await openEditTemplateModal(template);
      return;
    }

    if (deleteBtn) {
      showConfirm({
        title: 'Delete this template?',
        body: 'If it was submitted to Meta, it will be removed there too and can no longer be sent. This cannot be undone.',
        confirmLabel: 'Delete',
        onConfirm: async () => {
          deleteBtn.disabled = true;
          try {
            await authFetch(`/api/templates/${deleteBtn.dataset.deleteTemplate}`, { method: 'DELETE' });
            await refreshTemplates();
            renderTemplates();
            showToast('Template deleted');
          } catch (err) {
            reportError(err);
            deleteBtn.disabled = false;
          }
        },
      });
    }
  });

  // --- Create Template Modal (category-driven) ---
  // Static reference list of Meta's documented WhatsApp template language
  // codes - not fetched from anywhere live, this codebase has no such
  // endpoint. English (US) is first/default, matching what the backend
  // already defaults to (validate.js's messageTemplateCreateSchema).
  const TEMPLATE_LANGUAGES = [
    ['en_US', 'English (US)'], ['en_GB', 'English (UK)'], ['en', 'English'],
    ['af', 'Afrikaans'], ['sq', 'Albanian'], ['ar', 'Arabic'], ['az', 'Azerbaijani'],
    ['bn', 'Bengali'], ['bg', 'Bulgarian'], ['ca', 'Catalan'], ['zh_CN', 'Chinese (CHN)'],
    ['zh_HK', 'Chinese (HKG)'], ['zh_TW', 'Chinese (TAI)'], ['hr', 'Croatian'], ['cs', 'Czech'],
    ['da', 'Danish'], ['nl', 'Dutch'], ['et', 'Estonian'], ['fil', 'Filipino'], ['fi', 'Finnish'],
    ['fr', 'French'], ['ka', 'Georgian'], ['de', 'German'], ['el', 'Greek'], ['gu', 'Gujarati'],
    ['ha', 'Hausa'], ['he', 'Hebrew'], ['hi', 'Hindi'], ['hu', 'Hungarian'], ['id', 'Indonesian'],
    ['ga', 'Irish'], ['it', 'Italian'], ['ja', 'Japanese'], ['kn', 'Kannada'], ['kk', 'Kazakh'],
    ['ko', 'Korean'], ['lo', 'Lao'], ['lv', 'Latvian'], ['lt', 'Lithuanian'], ['mk', 'Macedonian'],
    ['ms', 'Malay'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['nb', 'Norwegian'], ['fa', 'Persian'],
    ['pl', 'Polish'], ['pt_BR', 'Portuguese (BR)'], ['pt_PT', 'Portuguese (POR)'], ['pa', 'Punjabi'],
    ['ro', 'Romanian'], ['ru', 'Russian'], ['sr', 'Serbian'], ['sk', 'Slovak'], ['sl', 'Slovenian'],
    ['es', 'Spanish'], ['es_AR', 'Spanish (ARG)'], ['es_ES', 'Spanish (SPA)'], ['es_MX', 'Spanish (MEX)'],
    ['sw', 'Swahili'], ['sv', 'Swedish'], ['ta', 'Tamil'], ['te', 'Telugu'], ['th', 'Thai'],
    ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['ur', 'Urdu'], ['uz', 'Uzbek'], ['vi', 'Vietnamese'], ['zu', 'Zulu'],
  ];

  // Calls the REAL server/src/utils/templateParams.js - served raw as
  // /templateParams.js (server/src/app.js) and loaded before this file
  // (index.html), so this is the exact same function
  // routes/templates.js's validateStandardTemplateFields runs at submit
  // time, not a hand-duplicated copy that can drift from server truth
  // (which this file's own history already hit once: the malformed-
  // placeholder check below used to be duplicated by hand for exactly this
  // reason, before templateParams.js was made shareable).
  function extractTemplateParams(text) {
    return [...new Set(window.templateParams.extractPlaceholders(text).map((p) => p.name))];
  }

  // Live "flag while typing" template validation - runs the FULL rule set
  // (malformed placeholders, numbered/mixed parameters, a variable at the
  // very start/end, the words-to-parameters ratio, and missing sample
  // values), not just the one rule (malformed placeholders) this modal
  // used to check live. Previously every other rule only surfaced after a
  // failed submit, via the err.body.details toast - a client could type an
  // obviously-doomed template (e.g. "{{name}}" alone, or three variables in
  // six words) and get no feedback until Meta/the server rejected it.
  //
  // Returns { hasErrors } so callers (the input listeners, and
  // updateTemplateSubmitGating below) can react without re-deriving it.
  function updateTemplateBodyValidation() {
    const field = document.getElementById('new-template-body');
    const warning = document.getElementById('template-body-warning');
    if (!field || !warning) return { hasErrors: false };

    const result = window.templateParams.validateTemplateText(field.value, { label: 'Body' });
    const errors = [...result.errors];

    // The words-to-parameters ratio rule is shown like every other warning
    // here, but must never by itself block Submit/Save - unlike the other
    // rules, it's an explicitly unofficial heuristic (templateParams.js's
    // own comment: calibrated against a small, real accept/reject sample,
    // confirmed to over-flag real, already-Meta-approved content - 19 of
    // 36 Template Library seed entries per this codebase's own tracked
    // gaps). Confirmed live: opening Edit on a real existing template
    // (invoice_document) that trips only this rule would otherwise disable
    // Save for an edit that has nothing to do with the body at all.
    // validateTemplateText returns EARLY per rule (never mixes the ratio
    // message with a different rule's in one result), so checking for
    // Meta's own named error string is a reliable, non-fragile way to tell
    // "only the heuristic fired" apart from every unambiguous rule.
    const isRatioOnly = errors.length > 0 && errors.every((e) => e.includes('Params Words Ratio Exceeds Limit'));
    let hasBlockingError = errors.length > 0 && !isRatioOnly;

    // Mirrors validateStandardTemplateFields's own missing-sample-value
    // check exactly (server/src/routes/templates.js) - same wording, same
    // "only checked once the body text itself is otherwise valid" order,
    // so a client never sees this warning for a reason the body-text
    // errors above already explain. Always a real, unambiguous rejection -
    // no equivalent carve-out to the ratio rule's.
    if (result.valid && result.params.length > 0) {
      const samples = getTemplateSampleValues();
      const missing = result.params.filter((p) => !String(samples[p] || '').trim());
      if (missing.length > 0) {
        errors.push(`Sample value required for: ${missing.join(', ')} - Meta rejects templates without one.`);
        hasBlockingError = true;
      }
    }

    // A real, previously-rejected pattern (see templateParams.js's own
    // comment) - an OTP/verification-code message submitted under the
    // wrong category. Same non-blocking treatment as the ratio rule above:
    // this is a phrase-based heuristic, a false positive is possible (e.g.
    // a legitimate template mentioning an unrelated "code"), so it warns
    // and lets the author decide rather than refusing to let them submit.
    const category = document.getElementById('new-template-category')?.value;
    const categoryCheck = window.templateParams.checkCategoryContentMismatch(field.value, category);
    if (categoryCheck.mismatch) {
      errors.push(categoryCheck.warning);
    }

    warning.style.display = errors.length ? '' : 'none';
    warning.textContent = errors.join(' ');
    return { hasErrors: hasBlockingError };
  }

  // Meta rejects a URL-type button whose target is a whatsapp.com/wa.me
  // address - real rejection confirmed live ("Direct links to WhatsApp
  // aren't allowed for buttons"), independent of header type/category.
  // Previously nothing caught this until Meta itself did, at submit time -
  // someone could fill out the whole form and only find out after
  // clicking Submit. Checked live per keystroke, same as the body/header
  // warnings above.
  function isDisallowedWhatsAppButtonUrl(url) {
    try {
      const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
      return host === 'whatsapp.com' || host.endsWith('.whatsapp.com') || host === 'wa.me';
    } catch {
      return false; // not a parseable URL yet - the plain required-URL check handles that
    }
  }

  function updateTemplateButtonsValidation() {
    const warning = document.getElementById('template-buttons-warning');
    if (!warning) return { hasErrors: false };
    const badUrls = templateButtons.filter((b) => b.type === 'URL' && b.url && isDisallowedWhatsAppButtonUrl(b.url));
    const hasErrors = badUrls.length > 0;
    warning.style.display = hasErrors ? '' : 'none';
    warning.textContent = hasErrors
      ? 'A button can\'t link to whatsapp.com or wa.me - Meta blocks this on every template, regardless of header type. Use a different link, or put it in the body text instead.'
      : '';
    return { hasErrors };
  }

  function updateTemplateHeaderValidation() {
    const typeSelect = document.getElementById('new-template-header-type');
    const field = document.getElementById('new-template-header-text');
    const warning = document.getElementById('template-header-warning');
    if (!field || !warning) return { hasErrors: false };

    // Matches validateStandardTemplateFields's own gate exactly - a
    // NONE/media header has no text for this rule set to apply to.
    if (typeSelect?.value !== 'TEXT') {
      warning.style.display = 'none';
      warning.textContent = '';
      return { hasErrors: false };
    }

    const result = window.templateParams.validateHeaderText(field.value);
    warning.style.display = result.errors.length ? '' : 'none';
    warning.textContent = result.errors.join(' ');
    return { hasErrors: result.errors.length > 0 };
  }

  // Blocks submitting a template this modal's own live checks already know
  // Meta (or the server, before ever reaching Meta) would reject - the
  // direct fix for "the system doesn't flag anything until the template is
  // rejected." Authentication templates have no author-supplied body/header
  // at all (messageTemplateCreateSchema's own rule), so this never gates
  // them - matches validateStandardTemplateFields's identical
  // `data.category !== 'Authentication'` exemption server-side.
  function updateTemplateSubmitGating() {
    const submitBtn = document.querySelector('#create-template-form button[type="submit"]');
    if (!submitBtn) return;
    const category = document.getElementById('new-template-category')?.value;
    if (category === 'Authentication') {
      submitBtn.disabled = false;
      submitBtn.title = '';
      return;
    }
    const bodyState = updateTemplateBodyValidation();
    const headerState = updateTemplateHeaderValidation();
    const buttonsState = updateTemplateButtonsValidation();
    let hasErrors = bodyState.hasErrors || headerState.hasErrors || buttonsState.hasErrors;

    // Carousel (build-docs/features/carousel-templates.md) - client-side
    // pre-check of Meta's own real constraints, so a bad card set never
    // even reaches the server's superRefine. 2-10 cards, every card has a
    // file chosen, and a button's text/url are both-or-neither per card.
    if (document.getElementById('new-template-carousel-enabled')?.checked) {
      const validCardCount = templateCards.length >= 2 && templateCards.length <= 10;
      const everyCardHasFile = templateCards.every((c) => c.file);
      const buttonFieldsConsistent = templateCards.every((c) => Boolean(c.buttonText) === Boolean(c.buttonUrl));
      if (!validCardCount || !everyCardHasFile || !buttonFieldsConsistent) hasErrors = true;
    }

    submitBtn.disabled = hasErrors;
    submitBtn.title = hasErrors ? 'Fix the highlighted body/header/button/card issues above before submitting.' : '';
  }

  function substituteTemplateParams(text, samples) {
    return (text || '').replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (full, name) => {
      const val = samples[name];
      return val && val.trim() ? val : `[${name}]`;
    });
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Surfaces the most specific reason available in a thrown authFetch error
  // - prefers a structured `details` array of strings (this app's own
  // validation failures: numbered params, missing samples, malformed
  // header, ...) over the generic top-level message, then falls back to a
  // singular `detail` string. The singular case matters for real upstream
  // rejections that only ever carry one - e.g. routes/templates.js's
  // `{ error: 'Meta rejected this template', detail: err.message }` on a
  // real Meta-side 502 - which previously fell all the way through both
  // checks to the generic top-level `error` text, silently dropping the
  // actual reason Meta gave for the rejection.
  function extractApiErrorDetail(err) {
    if (err.body && Array.isArray(err.body.details) && err.body.details.every((d) => typeof d === 'string')) {
      return err.body.details.join(' ');
    }
    if (err.body && typeof err.body.detail === 'string' && err.body.detail) {
      return err.body.detail;
    }
    return null;
  }

  function getTemplateSampleValues() {
    const values = {};
    document.querySelectorAll('#template-sample-values-list [data-param-name]').forEach((input) => {
      values[input.dataset.paramName] = input.value;
    });
    return values;
  }

  function renderTemplateLanguageOptions() {
    const select = document.getElementById('new-template-language');
    if (!select || select.options.length) return;
    select.innerHTML = TEMPLATE_LANGUAGES.map(([code, label]) =>
      `<option value="${code}" ${code === 'en_US' ? 'selected' : ''}>${label} (${code})</option>`
    ).join('');
  }

  function renderTemplateSampleInputs() {
    const body = document.getElementById('new-template-body').value;
    const params = extractTemplateParams(body);
    const wrapper = document.getElementById('template-sample-values');
    const container = document.getElementById('template-sample-values-list');
    const existing = getTemplateSampleValues();

    if (params.length === 0) {
      wrapper.style.display = 'none';
      container.innerHTML = '';
      return;
    }
    wrapper.style.display = '';
    container.innerHTML = params.map((name) => `
      <div class="template-sample-row">
        <span class="template-sample-row-label">{{${escapeHtml(name)}}}</span>
        <input type="text" class="form-input" data-param-name="${escapeHtml(name)}" placeholder="e.g. Riyaz" value="${escapeHtml(existing[name] || '')}" />
      </div>
    `).join('');
    container.querySelectorAll('[data-param-name]').forEach((input) => {
      input.addEventListener('input', () => {
        updateTemplateSubmitGating(); // clears/raises the "missing sample value" warning live
        updateTemplatePreview();
      });
    });
  }

  // Button state lives in this array, not read back from the DOM each
  // time - dynamically added/removed rows make DOM-as-source-of-truth
  // fiddly, and this mirrors what actually gets submitted directly.
  let templateButtons = [];
  // Carousel templates (build-docs/features/carousel-templates.md) - one
  // entry per card: { headerType: 'IMAGE'|'VIDEO', file: File|null,
  // bodyText: string, buttonText: string, buttonUrl: string }. Deliberately
  // a simpler per-card editor than the top-level button list above (one
  // optional URL button per card, not the full QUICK_REPLY/PHONE_NUMBER
  // mix Meta allows) - matches the common "image + text + link" card
  // pattern from the reference screenshot without building two full
  // button editors; every card still gets the exact same button shape,
  // satisfying Meta's "all cards must have the same components" rule by
  // construction.
  let templateCards = [];

  // The Create Template modal doubles as the Edit Template modal - set
  // whenever openEditTemplateModal opens it, cleared whenever the modal
  // opens fresh for a new template (open-create-template-modal's handler,
  // below) or a submit succeeds. The submit handler branches on this to
  // PUT instead of POST, and to send only the editable content fields
  // (name/category/language are locked in edit mode - see
  // openEditTemplateModal's own comment for why).
  let editingTemplateId = null;

  function templateButtonCounts() {
    return {
      url: templateButtons.filter((b) => b.type === 'URL').length,
      phone: templateButtons.filter((b) => b.type === 'PHONE_NUMBER').length,
    };
  }

  function updateTemplateAddButtonState() {
    const counts = templateButtonCounts();
    const urlBtn = document.querySelector('[data-add-button="URL"]');
    const phoneBtn = document.querySelector('[data-add-button="PHONE_NUMBER"]');
    const quickBtn = document.querySelector('[data-add-button="QUICK_REPLY"]');
    if (urlBtn) urlBtn.disabled = counts.url >= 2;
    if (phoneBtn) phoneBtn.disabled = counts.phone >= 1;
    if (quickBtn) quickBtn.disabled = templateButtons.length >= 10;
  }

  function renderTemplateButtonsList() {
    const container = document.getElementById('template-buttons-list');
    const typeLabel = { URL: 'URL', PHONE_NUMBER: 'Phone', QUICK_REPLY: 'Quick Reply' };
    container.innerHTML = templateButtons.map((b, i) => `
      <div class="template-button-row">
        <span class="template-button-row-type">${typeLabel[b.type]}</span>
        <input type="text" class="form-input flex-1" data-button-field="text" data-index="${i}" placeholder="Button text" maxlength="25" value="${escapeHtml(b.text)}" />
        ${b.type === 'URL' ? `<input type="text" class="form-input flex-1" data-button-field="url" data-index="${i}" placeholder="https://..." value="${escapeHtml(b.url || '')}" />` : ''}
        ${b.type === 'PHONE_NUMBER' ? `<input type="text" class="form-input flex-1" data-button-field="phone_number" data-index="${i}" placeholder="+919092766740" value="${escapeHtml(b.phone_number || '')}" />` : ''}
        <button type="button" class="template-row-remove-btn" data-remove-button="${i}"><i data-lucide="x"></i></button>
      </div>
    `).join('');
    refreshIcons();

    container.querySelectorAll('[data-button-field]').forEach((input) => {
      input.addEventListener('input', (e) => {
        const i = Number(e.target.dataset.index);
        templateButtons[i][e.target.dataset.buttonField] = e.target.value;
        updateTemplatePreview();
        updateTemplateSubmitGating();
      });
    });
    container.querySelectorAll('[data-remove-button]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const i = Number(e.currentTarget.dataset.removeButton);
        templateButtons.splice(i, 1);
        renderTemplateButtonsList();
        updateTemplatePreview();
        updateTemplateSubmitGating();
      });
    });
    updateTemplateAddButtonState();
  }

  function addTemplateButton(type) {
    const counts = templateButtonCounts();
    if (type === 'URL' && counts.url >= 2) return;
    if (type === 'PHONE_NUMBER' && counts.phone >= 1) return;
    if (type === 'QUICK_REPLY' && templateButtons.length >= 10) return;
    templateButtons.push({ type, text: '', url: '', phone_number: '' });
    renderTemplateButtonsList();
    updateTemplatePreview();
    updateTemplateSubmitGating();
  }

  // Shared by the LTO shop-link field and every carousel card's button-url
  // field - a cheap format+liveness pre-check (GET /api/templates/verify-url)
  // so a bad URL is caught in seconds on blur, not after the full Meta
  // submission round trip. Non-blocking signal only (never disables
  // Submit) - a real site can legitimately reject a bot's check (anti-
  // scraping, auth walls) while still being a perfectly valid destination
  // for a human tapping the button in WhatsApp.
  let urlVerifyRequestId = 0;
  async function verifyUrlField(url, statusEl) {
    if (!statusEl) return;
    const trimmed = (url || '').trim();
    if (!trimmed) { statusEl.textContent = ''; return; }
    const requestId = ++urlVerifyRequestId;
    statusEl.textContent = 'Checking link…';
    setTone(statusEl, 'muted');
    try {
      const result = await authFetch(`/api/templates/verify-url?url=${encodeURIComponent(trimmed)}`);
      if (requestId !== urlVerifyRequestId) return; // a newer check superseded this one
      if (result.reachable) {
        statusEl.textContent = '✓ Link reachable';
        setTone(statusEl, 'success');
      } else {
        statusEl.textContent = `⚠ ${result.error || 'Link did not respond'}`;
        setTone(statusEl, 'warning');
      }
    } catch (err) {
      if (requestId !== urlVerifyRequestId) return;
      statusEl.textContent = '';
    }
  }

  function renderTemplateCardsList() {
    const container = document.getElementById('template-cards-list');
    if (!container) return;
    container.innerHTML = templateCards.map((card, i) => `
      <div class="template-button-row stacked-row">
        <div class="row-between">
          <strong>Card ${i + 1}</strong>
          <button type="button" class="template-row-remove-btn" data-remove-card="${i}"><i data-lucide="x"></i></button>
        </div>
        <select class="form-input" data-card-field="headerType" data-index="${i}">
          <option value="IMAGE" ${card.headerType === 'IMAGE' ? 'selected' : ''}>Image</option>
          <option value="VIDEO" ${card.headerType === 'VIDEO' ? 'selected' : ''}>Video</option>
        </select>
        <input type="file" class="form-input" data-card-field="file" data-index="${i}" accept="${card.headerType === 'VIDEO' ? '.mp4' : '.jpg,.jpeg,.png'}" />
        <span class="form-hint">${card.file ? escapeHtml(card.file.name) : 'No file chosen yet'}</span>
        <input type="text" class="form-input" data-card-field="bodyText" data-index="${i}" placeholder="Card text (optional, max 160 chars)" maxlength="160" value="${escapeHtml(card.bodyText || '')}" />
        <input type="text" class="form-input" data-card-field="buttonText" data-index="${i}" placeholder="Button text (optional, e.g. Read more)" maxlength="25" value="${escapeHtml(card.buttonText || '')}" />
        <input type="text" class="form-input" data-card-field="buttonUrl" data-index="${i}" placeholder="https://... (required if button text is set)" value="${escapeHtml(card.buttonUrl || '')}" />
        <span class="form-hint-inline" data-card-url-status="${i}"></span>
      </div>
    `).join('');
    refreshIcons();

    container.querySelectorAll('[data-card-field]').forEach((input) => {
      input.addEventListener(input.type === 'file' ? 'change' : 'input', (e) => {
        const i = Number(e.target.dataset.index);
        const field = e.target.dataset.cardField;
        templateCards[i][field] = field === 'file' ? (e.target.files[0] || null) : e.target.value;
        if (field === 'headerType') renderTemplateCardsList(); // file accept attr depends on this
        updateTemplatePreview();
        updateTemplateSubmitGating();
      });
      // Live reachability check on blur, not every keystroke - a full
      // submission to Meta previously took the full round trip (minutes)
      // just to discover a dead/malformed link; this catches it in
      // seconds, before the author ever hits Submit.
      if (input.dataset.cardField === 'buttonUrl') {
        input.addEventListener('blur', (e) => {
          const i = Number(e.target.dataset.index);
          verifyUrlField(e.target.value, container.querySelector(`[data-card-url-status="${i}"]`));
        });
      }
    });
    container.querySelectorAll('[data-remove-card]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const i = Number(e.currentTarget.dataset.removeCard);
        templateCards.splice(i, 1);
        renderTemplateCardsList();
        updateTemplatePreview();
        updateTemplateSubmitGating();
      });
    });
    const addBtn = document.getElementById('template-add-card-btn');
    if (addBtn) addBtn.disabled = templateCards.length >= 10;
  }

  function addTemplateCard() {
    if (templateCards.length >= 10) return;
    templateCards.push({ headerType: 'IMAGE', file: null, bodyText: '', buttonText: '', buttonUrl: '' });
    renderTemplateCardsList();
    updateTemplatePreview();
    updateTemplateSubmitGating();
  }

  function updateTemplateCategoryFields() {
    applyMediaHeaderGating();
    const category = document.getElementById('new-template-category').value;
    const isAuth = category === 'Authentication';
    document.getElementById('template-fields-standard').style.display = isAuth ? 'none' : '';
    document.getElementById('template-fields-auth').style.display = isAuth ? '' : 'none';
    // Limited-Time-Offer is Marketing-only (build-docs/features/
    // limited-time-offer-templates.md) - leaving the group visible for
    // Utility/Authentication would let someone check it and then hit a
    // server-side rejection with no local hint why.
    const ltoGroup = document.getElementById('template-lto-group');
    if (ltoGroup) ltoGroup.style.display = category === 'Marketing' ? '' : 'none';
    if (category !== 'Marketing') {
      document.getElementById('new-template-lto-enabled').checked = false;
      updateTemplateLtoFields();
    }
    // Carousel is Marketing-only too (build-docs/features/
    // carousel-templates.md) - same reasoning as LTO above.
    const carouselGroup = document.getElementById('template-carousel-group');
    if (carouselGroup) carouselGroup.style.display = category === 'Marketing' ? '' : 'none';
    if (category !== 'Marketing') {
      document.getElementById('new-template-carousel-enabled').checked = false;
      updateTemplateCarouselFields();
    }
    updateTemplatePreview();
  }

  // Mutually exclusive with the header AND footer fields - enabling the
  // offer strip disables (and resets) both rather than letting either be
  // submitted, matching the server's own superRefine rule in validate.js
  // (confirmed live against Meta: a footer isn't supported on an LTO
  // template at all).
  function updateTemplateLtoFields() {
    const enabled = document.getElementById('new-template-lto-enabled').checked;
    document.getElementById('template-lto-fields').style.display = enabled ? '' : 'none';
    const headerSelect = document.getElementById('new-template-header-type');
    headerSelect.disabled = enabled;
    if (enabled) {
      headerSelect.value = 'NONE';
      updateTemplateHeaderField();
    }
    const footerInput = document.getElementById('new-template-footer');
    footerInput.disabled = enabled;
    if (enabled) footerInput.value = '';
    // Also mutually exclusive with carousel (build-docs/features/
    // carousel-templates.md) - no documented interaction, not attempted.
    const carouselCheckbox = document.getElementById('new-template-carousel-enabled');
    if (carouselCheckbox) {
      carouselCheckbox.disabled = enabled;
      if (enabled && carouselCheckbox.checked) {
        carouselCheckbox.checked = false;
        updateTemplateCarouselFields();
      }
    }
    updateTemplatePreview();
  }

  // Mutually exclusive with header, footer, AND limited-time-offer - a
  // carousel template takes the header's visual slot (same reasoning as
  // LTO) and Meta's own examples never show a footer alongside one.
  function updateTemplateCarouselFields() {
    const enabled = document.getElementById('new-template-carousel-enabled').checked;
    document.getElementById('template-carousel-fields').style.display = enabled ? '' : 'none';
    const headerSelect = document.getElementById('new-template-header-type');
    headerSelect.disabled = enabled;
    if (enabled) {
      headerSelect.value = 'NONE';
      updateTemplateHeaderField();
    }
    const footerInput = document.getElementById('new-template-footer');
    footerInput.disabled = enabled;
    if (enabled) footerInput.value = '';
    const ltoCheckbox = document.getElementById('new-template-lto-enabled');
    if (ltoCheckbox) {
      ltoCheckbox.disabled = enabled;
      if (enabled && ltoCheckbox.checked) {
        ltoCheckbox.checked = false;
        updateTemplateLtoFields();
      }
    }
    if (enabled && templateCards.length === 0) {
      addTemplateCard();
      addTemplateCard();
    } else if (!enabled) {
      templateCards = [];
      renderTemplateCardsList();
    }
    updateTemplatePreview();
  }

  const MEDIA_HEADER_TYPES = ['IMAGE', 'VIDEO', 'GIF', 'DOCUMENT'];
  const headerTypeLabel = (type) => (type === 'GIF' ? 'GIF' : `${type.charAt(0)}${type.slice(1).toLowerCase()}`);
  const MEDIA_HEADER_ACCEPT = { IMAGE: '.jpg,.jpeg,.png', VIDEO: '.mp4', GIF: '.mp4', DOCUMENT: '.pdf' };
  const MEDIA_HEADER_HINT = { IMAGE: 'Max 5MB - JPEG or PNG. WhatsApp crops tall images in the chat bubble (customers tap to see the whole picture); a landscape image around 1.91:1, e.g. 800x418, shows in full.', VIDEO: 'Max 16MB - MP4.', GIF: 'Max 3.5MB - MP4. Convert a .gif file to MP4 first. It plays by itself in the chat.', DOCUMENT: 'Max 100MB - PDF.' };

  // Mirrors routes/templates.js's own gate ("Connect WhatsApp first" - a
  // media header has to upload to Meta immediately, both for the
  // creation-time example handle and the send-time media-id cache, so
  // there's nowhere to hold the file for later without a WABA). Previously
  // the dropdown offered IMAGE/VIDEO/DOCUMENT unconditionally and only the
  // server enforced this, at actual submit time - a client without
  // WhatsApp connected could fill out the whole form, pick a file, and
  // only then discover it was never going to work.
  function applyMediaHeaderGating() {
    const select = document.getElementById('new-template-header-type');
    const hint = document.getElementById('template-header-connect-hint');
    if (!select) return;
    MEDIA_HEADER_TYPES.forEach(type => {
      const option = select.querySelector(`option[value="${type}"]`);
      if (option) option.disabled = !state.wabaConnected;
    });
    if (hint) hint.style.display = state.wabaConnected ? 'none' : '';

    // GIF: Marketing templates only, with Marketing Messages switched on. The
    // server refuses the rest too (mediaHeaderService.gifProblem).
    const gifOption = select.querySelector('option[value="GIF"]');
    const marketing = document.getElementById('new-template-category').value === 'Marketing';
    const reason = !state.wabaConnected ? '' : !marketing ? 'GIF headers work only on Marketing templates.'
      : !state.marketingMessagesOn ? 'GIF headers need Marketing Messages. Ask the Wasi team to switch it on for your account.' : '';
    gifOption.disabled = !state.wabaConnected || Boolean(reason);
    const gifHint = document.getElementById('template-header-gif-hint');
    gifHint.textContent = reason;
    gifHint.style.display = reason ? '' : 'none';
    if (select.value === 'GIF' && reason && !marketing) {
      select.value = 'NONE';
      updateTemplateHeaderField();
    }
  }

  function updateTemplateHeaderField() {
    const type = document.getElementById('new-template-header-type').value;
    const isMedia = MEDIA_HEADER_TYPES.includes(type);
    document.getElementById('new-template-header-text').style.display = type === 'TEXT' ? '' : 'none';
    const fileInput = document.getElementById('new-template-header-file');
    fileInput.style.display = isMedia ? '' : 'none';
    if (isMedia) fileInput.setAttribute('accept', MEDIA_HEADER_ACCEPT[type]);
    const hint = document.getElementById('template-header-media-hint');
    hint.textContent = isMedia ? MEDIA_HEADER_HINT[type] : '';
    hint.style.display = isMedia ? '' : 'none';
    updateTemplatePreview();
  }

  // Keyed by File object, not re-created per render - updateTemplatePreview
  // runs on every keystroke, and createObjectURL-per-render would mint a
  // new blob: URL (and leak it) each time. The same File input value keeps
  // the same File object until the user re-picks a file, so this caches
  // correctly without ever needing to revoke (modal-scoped memory, freed
  // when the File itself is garbage collected).
  const filePreviewUrls = new WeakMap();
  function filePreviewUrl(file) {
    if (!filePreviewUrls.has(file)) filePreviewUrls.set(file, URL.createObjectURL(file));
    return filePreviewUrls.get(file);
  }

  // Shows an actual thumbnail for IMAGE/VIDEO headers - matching what
  // WhatsApp itself renders - instead of the filename as plain text, which
  // told the user nothing about what they were about to submit. DOCUMENT
  // headers keep the filename label since that's what WhatsApp actually
  // shows for a document attachment (no inline preview there either).
  function headerMediaPreviewHtml(headerType, file, noFileLabel) {
    if (!file) return `<div class="template-preview-header">${escapeHtml(noFileLabel)}</div>`;
    if (headerType === 'IMAGE') return `<img class="template-preview-media-thumb" src="${filePreviewUrl(file)}" alt="">`;
    if (headerType === 'VIDEO') return `<video class="template-preview-media-thumb" src="${filePreviewUrl(file)}" controls></video>`;
    if (headerType === 'GIF') {
      // Loops like WhatsApp does; a still with controls for reduced motion.
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      return `<video class="template-preview-media-thumb" src="${filePreviewUrl(file)}" aria-label="GIF preview" muted loop playsinline ${still ? 'controls' : 'autoplay'}></video>`;
    }
    return `<div class="template-preview-header">${escapeHtml(file.name)}</div>`;
  }

  // Authentication's body isn't author-written - Meta generates it (see
  // metaClient.js's buildAuthenticationPayload) - so this preview shows
  // representative wording, not a live substitution of anything editable.
  function updateTemplatePreview() {
    const bubble = document.getElementById('template-preview-bubble');
    if (!bubble) return;
    const category = document.getElementById('new-template-category').value;

    if (category === 'Authentication') {
      const disclaimer = document.getElementById('new-template-auth-disclaimer').checked;
      bubble.innerHTML = `
        <div>Your verification code is *123456*.${disclaimer ? ' For your security, do not share this code.' : ''}</div>
        <div class="template-preview-buttons"><div class="template-preview-button">&#128203; Copy Code</div></div>
      `;
      return;
    }

    const samples = getTemplateSampleValues();
    const headerType = document.getElementById('new-template-header-type').value;
    const headerText = document.getElementById('new-template-header-text').value;
    const body = document.getElementById('new-template-body').value;
    const footer = document.getElementById('new-template-footer').value;

    let html = '';
    if (headerType === 'TEXT' && headerText.trim()) {
      html += `<div class="template-preview-header">${escapeHtml(substituteTemplateParams(headerText, samples))}</div>`;
    } else if (MEDIA_HEADER_TYPES.includes(headerType)) {
      const file = document.getElementById('new-template-header-file').files[0];
      const noFileLabel = `${headerTypeLabel(headerType)} header - no file chosen yet`;
      html += headerMediaPreviewHtml(headerType, file, noFileLabel);
    }
    const bodyPreview = substituteTemplateParams(body, samples).trim();
    html += `<div>${bodyPreview ? escapeHtml(bodyPreview) : '<span class="text-muted">Body preview appears here</span>'}</div>`;
    if (footer.trim()) {
      html += `<div class="template-preview-footer">${escapeHtml(footer)}</div>`;
    }
    if (templateButtons.length > 0) {
      const icon = { URL: '&#128279;', PHONE_NUMBER: '&#128222;', QUICK_REPLY: '&#8617;' };
      html += `<div class="template-preview-buttons">${templateButtons.map((b) =>
        `<div class="template-preview-button">${icon[b.type]} ${escapeHtml(b.text || '(button text)')}</div>`
      ).join('')}</div>`;
    }
    if (document.getElementById('new-template-lto-enabled')?.checked) {
      const offerText = document.getElementById('new-template-lto-text').value.trim();
      const hasExpiration = document.getElementById('new-template-lto-expiration').checked;
      html += `<div class="template-preview-lto">&#127873; ${escapeHtml(offerText || '(offer text)')}${hasExpiration ? ' &middot; expires in...' : ''}</div>
        <div class="template-preview-buttons"><div class="template-preview-button">&#128203; Copy Code</div><div class="template-preview-button">&#128279; Shop Now</div></div>`;
    }
    if (document.getElementById('new-template-carousel-enabled')?.checked) {
      html += `<div class="template-preview-carousel">${templateCards.map((card) => `
        <div class="template-preview-card">
          ${headerMediaPreviewHtml(card.headerType, card.file, `${card.headerType.charAt(0)}${card.headerType.slice(1).toLowerCase()} - no file chosen yet`)}
          ${card.bodyText ? `<div>${escapeHtml(card.bodyText)}</div>` : ''}
          ${card.buttonText ? `<div class="template-preview-buttons"><div class="template-preview-button">&#128279; ${escapeHtml(card.buttonText)}</div></div>` : ''}
        </div>
      `).join('')}</div>`;
    }
    bubble.innerHTML = html;
  }

  function syncTemplateFormUI() {
    updateTemplateCategoryFields();
    updateTemplateLtoFields();
    updateTemplateCarouselFields();
    updateTemplateHeaderField();
    renderTemplateSampleInputs();
    const body = document.getElementById('new-template-body').value;
    document.getElementById('template-body-charcount').textContent = body ? `${body.length}/1024` : '';
    const footer = document.getElementById('new-template-footer').value;
    document.getElementById('template-footer-charcount').textContent = footer ? `${footer.length}/60` : '';
    updateTemplateSubmitGating();
    updateTemplatePreview();
  }

  // Undoes openEditTemplateModal's lock-fields-and-relabel treatment -
  // called whenever the modal opens fresh for a brand-new template, and
  // after any submit (success or failure of a DIFFERENT kind than the ones
  // that keep the modal open), so a previous edit's disabled/relabeled
  // state never leaks into the next "Create Template" click.
  function resetTemplateModalToCreateMode() {
    editingTemplateId = null;
    document.getElementById('new-template-name').disabled = false;
    document.getElementById('new-template-category').disabled = false;
    document.getElementById('new-template-language').disabled = false;
    document.getElementById('new-template-header-type').disabled = false;
    document.getElementById('new-template-footer').disabled = false;
    const ltoCheckbox = document.getElementById('new-template-lto-enabled');
    if (ltoCheckbox) ltoCheckbox.disabled = false;
    const carouselCheckbox = document.getElementById('new-template-carousel-enabled');
    if (carouselCheckbox) carouselCheckbox.disabled = false;
    const modalTitle = document.querySelector('#modal-create-template .modal-title');
    if (modalTitle) modalTitle.textContent = 'Create Template';
    const submitBtn = document.querySelector('#create-template-form button[type="submit"]');
    if (submitBtn) submitBtn.textContent = 'Submit for Approval';
  }

  // Sets everything the type picker already decided, so the form that
  // opens next shows only what that type needs - no "This is a..."
  // checkboxes left for the user to also notice and toggle. 'standard'
  // leaves category open (Marketing vs Utility is still a real choice for
  // a plain template); the other three lock it, since Meta ties each of
  // them to exactly one category anyway.
  function setTemplateType(type) {
    const categorySelect = document.getElementById('new-template-category');
    const ltoCheckbox = document.getElementById('new-template-lto-enabled');
    const carouselCheckbox = document.getElementById('new-template-carousel-enabled');
    const titleByType = {
      standard: 'Create Template',
      carousel: 'Create Carousel Template',
      limited_time_offer: 'Create Limited-Time-Offer Template',
      authentication: 'Create Authentication Template',
    };

    if (type === 'authentication') {
      categorySelect.value = 'Authentication';
      categorySelect.disabled = true;
    } else if (type === 'carousel' || type === 'limited_time_offer') {
      categorySelect.value = 'Marketing';
      categorySelect.disabled = true;
    } else {
      categorySelect.value = 'Utility';
      categorySelect.disabled = false;
    }
    updateTemplateCategoryFields();

    if (ltoCheckbox) {
      ltoCheckbox.checked = type === 'limited_time_offer';
      updateTemplateLtoFields();
    }
    if (carouselCheckbox) {
      carouselCheckbox.checked = type === 'carousel';
      updateTemplateCarouselFields();
    }

    const modalTitle = document.querySelector('#modal-create-template .modal-title');
    if (modalTitle) modalTitle.textContent = titleByType[type] || 'Create Template';
  }

  async function openCreateTemplateModal(type) {
    // Reset unconditionally on open, not just after a successful submit.
    // templateButtons/header-type/etc. previously only got cleared by
    // e.target.reset() in the submit success path - so Cancel, closing the
    // modal, or a FAILED submission all left stale state (a half-added
    // button, a header type with no text) sitting there for next time.
    // A later, otherwise-clean attempt would then fail against fields the
    // user never even looked at, with no way to tell why - exactly what
    // "trying to submit and it just says Validation failed" looks like
    // from the outside.
    document.getElementById('create-template-form')?.reset();
    templateButtons = [];
    renderTemplateButtonsList();
    templateCards = [];
    renderTemplateCardsList();
    resetTemplateModalToCreateMode();
    // form.reset() clears input values but not a plain <span>'s text -
    // without this, a stale "✓ Link reachable" from a previous template's
    // URL would still show for the new, blank one.
    const ltoUrlStatus = document.getElementById('new-template-lto-url-status');
    if (ltoUrlStatus) ltoUrlStatus.textContent = '';

    // Checked fresh on every open rather than cached in state long-term -
    // connecting/disconnecting WhatsApp is rare, but this keeps the gate
    // honest against whatever the client's actual current status is
    // instead of whatever it was the last time any part of the app asked.
    try {
      const status = await authFetch('/api/onboarding/whatsapp/status');
      state.wabaConnected = Boolean(status.connected);
      state.marketingMessagesOn = status.waba?.mm_api_enabled === true;
    } catch (err) {
      state.wabaConnected = false;
    }
    applyMediaHeaderGating();

    setTemplateType(type);
    document.getElementById('modal-template-type-picker')?.classList.remove('open');
    document.getElementById('modal-create-template')?.classList.add('open');
    syncTemplateFormUI();
  }

  document.getElementById('open-create-template-modal')?.addEventListener('click', () => {
    document.getElementById('modal-template-type-picker')?.classList.add('open');
  });
  document.querySelectorAll('.template-type-card').forEach((card) => {
    card.addEventListener('click', () => openCreateTemplateModal(card.dataset.templateType));
  });

  renderTemplateLanguageOptions();
  document.getElementById('new-template-category')?.addEventListener('change', () => {
    updateTemplateCategoryFields();
    updateTemplateSubmitGating();
  });
  document.getElementById('new-template-header-type')?.addEventListener('change', () => {
    updateTemplateHeaderField();
    updateTemplateSubmitGating();
    updateTemplatePreview();
  });
  document.getElementById('new-template-header-file')?.addEventListener('change', updateTemplatePreview);
  document.getElementById('new-template-lto-enabled')?.addEventListener('change', updateTemplateLtoFields);
  document.getElementById('new-template-lto-text')?.addEventListener('input', updateTemplatePreview);
  document.getElementById('new-template-lto-code')?.addEventListener('input', updateTemplatePreview);
  document.getElementById('new-template-lto-url')?.addEventListener('input', updateTemplatePreview);
  document.getElementById('new-template-lto-url')?.addEventListener('blur', (e) => {
    verifyUrlField(e.target.value, document.getElementById('new-template-lto-url-status'));
  });
  document.getElementById('new-template-carousel-enabled')?.addEventListener('change', updateTemplateCarouselFields);
  document.getElementById('template-add-card-btn')?.addEventListener('click', addTemplateCard);
  document.getElementById('new-template-header-text')?.addEventListener('input', () => {
    updateTemplateSubmitGating();
    updateTemplatePreview();
  });
  document.getElementById('new-template-footer')?.addEventListener('input', () => {
    const footer = document.getElementById('new-template-footer').value;
    document.getElementById('template-footer-charcount').textContent = footer ? `${footer.length}/60` : '';
    updateTemplatePreview();
  });
  document.getElementById('new-template-auth-disclaimer')?.addEventListener('change', updateTemplatePreview);
  document.getElementById('new-template-body')?.addEventListener('input', () => {
    const body = document.getElementById('new-template-body').value;
    document.getElementById('template-body-charcount').textContent = `${body.length}/1024`;
    renderTemplateSampleInputs();
    updateTemplateSubmitGating();
    updateTemplatePreview();
  });
  document.querySelectorAll('.template-add-button-btn').forEach((btn) => {
    btn.addEventListener('click', () => addTemplateButton(btn.dataset.addButton));
  });
  syncTemplateFormUI();

  document.getElementById('create-template-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const category = document.getElementById('new-template-category').value;

    // Edit mode (openEditTemplateModal set this) - a mostly separate path
    // from create below: no name/category/language (fixed once a template
    // exists - see routes/templates.js's PUT /:id). Media-header edit
    // (2026-11-23) reuses the same FormData/headerFile shape create's path
    // below builds - Meta's edit endpoint needs a fresh upload handle on
    // every save whenever the header is a media type, so a file is
    // required even if the picture isn't changing (routes/templates.js's
    // own comment explains why: a handle's lifetime past its one upload
    // session is undocumented).
    if (editingTemplateId) {
      const payload = {};
      let headerFile = null;
      if (category === 'Authentication') {
        const expiration = document.getElementById('new-template-auth-expiration').value;
        if (expiration) payload.codeExpirationMinutes = Number(expiration);
        payload.addSecurityDisclaimer = document.getElementById('new-template-auth-disclaimer').checked;
        payload.otpButtonType = 'COPY_CODE';
      } else {
        const body = document.getElementById('new-template-body').value.trim();
        if (!body) return;
        payload.body = body;
        payload.bodyParamExamples = getTemplateSampleValues();
        const headerType = document.getElementById('new-template-header-type').value;
        if (headerType === 'TEXT') {
          payload.header = { type: headerType, text: document.getElementById('new-template-header-text').value.trim() };
        } else if (MEDIA_HEADER_TYPES.includes(headerType)) {
          headerFile = document.getElementById('new-template-header-file').files[0] || null;
          if (!headerFile) {
            showToast(`Choose a file for the ${headerType.toLowerCase()} header - Meta's edit endpoint needs a fresh upload every time, even if the picture isn't changing.`);
            return;
          }
          payload.header = { type: headerType };
        } else {
          payload.header = { type: 'NONE' };
        }
        const footer = document.getElementById('new-template-footer').value.trim();
        if (footer) payload.footer = footer;
        if (templateButtons.length > 0) {
          payload.buttons = templateButtons.map((b) => {
            if (b.type === 'URL') return { type: 'URL', text: b.text, url: b.url };
            if (b.type === 'PHONE_NUMBER') return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone_number };
            return { type: 'QUICK_REPLY', text: b.text };
          });
        }
      }

      const restoreSubmit = withSubmitLoading(e.target, headerFile ? 'Uploading & submitting…' : 'Submitting…');
      try {
        const requestBody = headerFile
          ? (() => {
              const form = new FormData();
              form.append('data', JSON.stringify(payload));
              form.append('headerFile', headerFile);
              return form;
            })()
          : JSON.stringify(payload);
        const result = await authFetch(`/api/templates/${editingTemplateId}`, {
          method: 'PUT',
          body: requestBody,
          // Same reasoning as create's own media-header timeout override -
          // the upload session/bytes/media dance is several sequential Meta
          // calls before the edit call even starts.
          ...(headerFile ? { timeoutMs: 90_000 } : {}),
        });
        await refreshTemplates();
        renderTemplates();
        e.target.reset();
        templateButtons = [];
        renderTemplateButtonsList();
        resetTemplateModalToCreateMode();
        syncTemplateFormUI();
        document.getElementById('modal-create-template')?.classList.remove('open');
        // Same category/content-mismatch signal the live warning above
        // already showed - surfaced again here for whoever submitted
        // despite it (or via a path that skipped the live check).
        showToast(result?.warnings?.[0] || 'Template updated and resubmitted to Meta for review.');
      } catch (err) {
        reportError(err);
      } finally {
        restoreSubmit();
      }
      return;
    }

    const name = document.getElementById('new-template-name').value.trim();
    const language = document.getElementById('new-template-language').value;
    if (!name) return;

    const payload = { name, category, language };
    let headerFile = null;
    let cardFiles = [];

    if (category === 'Authentication') {
      const expiration = document.getElementById('new-template-auth-expiration').value;
      if (expiration) payload.codeExpirationMinutes = Number(expiration);
      payload.addSecurityDisclaimer = document.getElementById('new-template-auth-disclaimer').checked;
      payload.otpButtonType = 'COPY_CODE';
    } else {
      const body = document.getElementById('new-template-body').value.trim();
      if (!body) return;
      payload.body = body;
      payload.bodyParamExamples = getTemplateSampleValues();

      const headerType = document.getElementById('new-template-header-type').value;
      if (headerType === 'TEXT') {
        payload.header = { type: headerType, text: document.getElementById('new-template-header-text').value.trim() };
      } else if (MEDIA_HEADER_TYPES.includes(headerType)) {
        headerFile = document.getElementById('new-template-header-file').files[0] || null;
        if (!headerFile) {
          showToast(`Choose a file for the ${headerType.toLowerCase()} header.`);
          return;
        }
        payload.header = { type: headerType };
      }
      const footer = document.getElementById('new-template-footer').value.trim();
      if (footer) payload.footer = footer;
      if (templateButtons.length > 0) {
        // Only the field relevant to each button's type - templateButtonSchema's
        // url/phone_number are optional but, if present, non-empty (.min(1)),
        // so sending an empty '' placeholder for the irrelevant field on every
        // row (every button object here always carries all three properties)
        // fails validation instead of being harmlessly ignored.
        payload.buttons = templateButtons.map((b) => {
          if (b.type === 'URL') return { type: 'URL', text: b.text, url: b.url };
          if (b.type === 'PHONE_NUMBER') return { type: 'PHONE_NUMBER', text: b.text, phone_number: b.phone_number };
          return { type: 'QUICK_REPLY', text: b.text };
        });
      }
      if (category === 'Marketing' && document.getElementById('new-template-lto-enabled').checked) {
        const offerText = document.getElementById('new-template-lto-text').value.trim();
        const offerCode = document.getElementById('new-template-lto-code').value.trim();
        const offerUrl = document.getElementById('new-template-lto-url').value.trim();
        if (!offerText || !offerCode || !offerUrl) {
          showToast('Enter the offer text, coupon code, and shop link before submitting.');
          return;
        }
        payload.limitedTimeOffer = {
          text: offerText,
          code: offerCode,
          url: offerUrl,
          hasExpiration: document.getElementById('new-template-lto-expiration').checked,
        };
        payload.header = { type: 'NONE' };
      }
      if (category === 'Marketing' && document.getElementById('new-template-carousel-enabled').checked) {
        if (templateCards.length < 2 || templateCards.length > 10) {
          showToast('A carousel needs 2-10 cards.');
          return;
        }
        if (templateCards.some((c) => !c.file)) {
          showToast('Choose a file for every card before submitting.');
          return;
        }
        if (templateCards.some((c) => Boolean(c.buttonText) !== Boolean(c.buttonUrl))) {
          showToast('Every card with a button needs both button text and a URL (or neither).');
          return;
        }
        payload.cards = templateCards.map((c) => ({
          headerType: c.headerType,
          bodyText: c.bodyText || undefined,
          buttons: c.buttonText ? [{ type: 'URL', text: c.buttonText, url: c.buttonUrl }] : undefined,
        }));
        cardFiles = templateCards.map((c) => c.file);
        payload.header = { type: 'NONE' };
      }
    }

    const hasFiles = Boolean(headerFile) || cardFiles.length > 0;
    const restoreSubmit = withSubmitLoading(e.target, hasFiles ? 'Uploading & submitting…' : 'Submitting…');
    try {
      // A media header (or carousel cards) sends the file(s) as multipart,
      // with the rest of the payload as a 'data' field (JSON-stringified -
      // buttons/samples don't fit as flat form fields) - see
      // routes/templates.js. authFetch skips its default JSON Content-Type
      // for a FormData body so the browser can set its own multipart
      // boundary, same as the profile-picture upload already relies on.
      const requestBody = hasFiles
        ? (() => {
            const form = new FormData();
            form.append('data', JSON.stringify(payload));
            if (headerFile) form.append('headerFile', headerFile);
            cardFiles.forEach((f) => form.append('cardFiles', f));
            return form;
          })()
        : JSON.stringify(payload);
      const result = await authFetch('/api/templates', {
        method: 'POST',
        body: requestBody,
        // A media header (or carousel cards) makes several sequential
        // Meta calls - createUploadSession/uploadFileBytes/uploadMedia,
        // once per file - before template creation even starts, same
        // reasoning as the embedded signup's 90s override elsewhere. The
        // default 45s (authFetch) was timing out on a DOCUMENT header's
        // upload mid-flight, and a multi-card carousel is slower still.
        ...(hasFiles ? { timeoutMs: 90_000 } : {}),
      });
      await refreshTemplates();
      renderTemplates();
      e.target.reset();
      templateButtons = [];
      renderTemplateButtonsList();
      templateCards = [];
      renderTemplateCardsList();
      syncTemplateFormUI();
      document.getElementById('modal-create-template')?.classList.remove('open');
      // Same category/content-mismatch signal the live warning above
      // already showed - surfaced again here for whoever submitted
      // despite it (or via a path that skipped the live check).
      // Meta's own category change at approval (e.g. submitted as Utility,
      // approved as Marketing) is too important for a 2-second toast.
      if (result?.warnings?.length) {
        showErrorDialog({ title: 'Template submitted - please check', details: result.warnings });
      }
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Create Ticket Modal ---
  // The page a ticket is raised from goes with it, so the Wasi team sees
  // where the client was stuck (admin Tickets shows it under the subject).
  function currentPageName() {
    const help = window.WasiHelp && window.WasiHelp.HELP[state.currentView];
    return help ? help.title : String(state.currentView || '');
  }
  // question: what they asked the help bot, so they do not type it again.
  function openTicketForm(question = '') {
    const message = document.getElementById('new-ticket-message');
    const subject = document.getElementById('new-ticket-subject');
    if (question && (!message.value || message.value === helpBot.prefill)) {
      message.value = question;
      if (!subject.value || subject.value === helpBot.prefill.slice(0, 150)) subject.value = question.slice(0, 150);
      helpBot.prefill = question;
    }
    document.getElementById('new-ticket-page').textContent = `Sent with the page you are on: ${currentPageName()}.`;
    document.getElementById('new-ticket-error').hidden = true;
    document.getElementById('modal-create-ticket')?.classList.add('open');
  }
  document.getElementById('open-create-ticket-modal')?.addEventListener('click', () => openTicketForm());

  document.getElementById('create-ticket-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const subject = document.getElementById('new-ticket-subject').value.trim();
    const message = document.getElementById('new-ticket-message').value.trim();
    if (!subject || !message) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Submitting…');
    const errorEl = document.getElementById('new-ticket-error');
    errorEl.hidden = true;
    try {
      await authFetch('/api/support-tickets', {
        method: 'POST',
        body: JSON.stringify({ subject, message, page: currentPageName() })
      });
      e.target.reset();
      document.getElementById('modal-create-ticket')?.classList.remove('open');
      showToast('Support ticket submitted.', 'success');
      // The ticket is saved; a failed list refresh must not read as a failed send.
      try { await refreshTickets(); renderTickets(); renderSupportTickets(); } catch { /* next load shows it */ }
    } catch (err) {
      // Keep what they typed (offline, server error) and say why, in the form.
      errorEl.textContent = `Not sent: ${err.message || 'please try again'}. Your message is still here.`;
      errorEl.hidden = false;
    } finally {
      restoreSubmit();
    }
  });

  // --- Add Tag Modal ---
  // Tags are added inline on the Tags page; the header button just jumps
  // there. The modal stays as the fallback if the inline row isn't shown.
  document.getElementById('open-add-tag-modal')?.addEventListener('click', () => {
    const inline = document.getElementById('tags-inline-name');
    if (inline && inline.offsetParent !== null) { inline.focus(); return; }
    document.getElementById('modal-add-tag')?.classList.add('open');
  });

  document.getElementById('add-tag-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-tag-name').value.trim();
    const color = document.getElementById('new-tag-color').value;
    if (!name) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await createTag(name, color);
    } catch (err) {
      reportError(err);
      return;
    } finally {
      restoreSubmit();
    }

    e.target.reset();
    document.getElementById('modal-add-tag')?.classList.remove('open');
  });

  // --- Team ---
  async function renderTeamTable() {
    const tbody = document.getElementById('team-table-body');
    if (!tbody) return;
    try {
      // Keeps state.teamMembers (the assign-picker/@mention-picker source
      // of truth in Chat) in sync with this table's own render, same fix
      // as canned responses below - otherwise a newly-invited member never
      // shows up in either picker until the next full session refresh.
      state.teamMembers = await authFetch('/api/team-members');
    } catch (err) {
      tbody.innerHTML = `<div class="error-state"><div>${esc(err.message || 'Couldn’t load your team.')}</div><button type="button" class="btn-secondary btn-sm" id="team-load-retry">Try again</button></div>`;
      document.getElementById('team-load-retry')?.addEventListener('click', renderTeamTable);
      return;
    }
    const members = state.teamMembers;
    const active = members.filter((m) => m.status === 'active').length;
    const statsEl = document.getElementById('team-stats');
    if (statsEl) statsEl.innerHTML = [
      statTile('users', 'Members', String(members.length)),
      statTile('user-check', 'Active', String(active)),
      statTile('mail', 'Invites pending', String(members.length - active), members.length - active ? 'Waiting for them to set a password' : ''),
    ].join('');
    const canManage = state.actorRole !== 'Agent';
    tbody.innerHTML = members.length ? members.map((m) => `
      <div class="list-row">
        <span class="avatar-initials" aria-hidden="true">${esc(initials(m.name))}</span>
        <div class="list-row-main">
          <div class="list-row-title">${esc(m.name)}</div>
          <div class="list-row-sub">${esc(m.email)}</div>
        </div>
        <span class="badge badge-neutral">${esc(m.role)}</span>
        <span class="badge ${m.status === 'active' ? 'badge-success' : 'badge-warning'}">${m.status === 'active' ? 'Active' : 'Invited'}</span>
        ${canManage && m.id !== state.actorId ? `
          ${m.status !== 'active' ? `<button type="button" class="btn-ghost btn-sm" data-team-resend="${esc(m.id)}" aria-label="Resend invite to ${esc(m.name)}"><i data-lucide="send" class="icon-14"></i> Resend invite</button>` : ''}
          <button type="button" class="btn-ghost btn-sm tpl-action-danger" data-team-remove="${esc(m.id)}" aria-label="Remove ${esc(m.name)}"><i data-lucide="user-minus" class="icon-14"></i> Remove</button>` : ''}
      </div>
    `).join('') : `<div class="empty-state">
        <i data-lucide="users" class="empty-icon"></i>
        <div class="empty-title">It's just you for now</div>
        <div>Invite teammates so you can share the inbox and assign chats.</div>
        ${state.actorRole !== 'Agent' ? '<button type="button" class="btn-primary btn-auto" id="team-empty-invite">Invite a teammate</button>' : ''}
      </div>`;
    if (window.lucide) lucide.createIcons();
    document.getElementById('team-empty-invite')?.addEventListener('click', () => document.getElementById('open-invite-member-modal')?.click());
  }

  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  // When the server could not email the invite it returns the link instead,
  // so the inviter can send it themselves (never a false "Invite sent").
  // The message the inviter sends on WhatsApp. wa.me opens their own
  // WhatsApp with it typed in; they pick the contact and press send.
  function inviteWhatsAppUrl(invite, name) {
    const text = [
      `Hi ${name || ''}, you've been invited to join ${invite.clientName || 'our team'} on Wasi.`.replace('Hi ,', 'Hi,'),
      `Set your password here (works once, expires in 7 days): ${invite.inviteUrl}`,
      invite.tenantSlug ? `Organization ID for logging in: ${invite.tenantSlug}` : '',
    ].filter(Boolean).join('\n\n');
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  function showInviteResult(invite, email, name) {
    if (invite?.emailSent !== false) { showToast('Invite sent to ' + email, 'success'); return; }
    showConfirm({
      title: 'Invite email not sent',
      body: `<p>${esc(invite.reason || 'The email could not be sent.')} Send the invite to ${esc(name || email)} yourself. The link works once and expires in 7 days.</p>
        <p><a class="btn-secondary btn-auto" id="invite-whatsapp-btn" href="${esc(inviteWhatsAppUrl(invite, name))}" target="_blank" rel="noopener noreferrer">Send on WhatsApp</a></p>
        <label class="form-label" for="invite-link-field">Invite link</label>
        <input id="invite-link-field" class="form-input" readonly value="${esc(invite.inviteUrl)}" />
        <p class="form-hint">Organization ID for logging in: <strong>${esc(invite.tenantSlug || '')}</strong></p>`,
      confirmLabel: 'Copy link',
      danger: false,
      onConfirm: async () => {
        try {
          await navigator.clipboard.writeText(invite.inviteUrl);
          showToast('Invite link copied', 'success');
        } catch {
          showToast('Copy failed - select the link and copy it', 'error');
        }
      },
    });
  }

  document.getElementById('team-table-body')?.addEventListener('click', (e) => {
    const resendBtn = e.target.closest('[data-team-resend]');
    const removeBtn = e.target.closest('[data-team-remove]');
    const id = resendBtn?.dataset.teamResend || removeBtn?.dataset.teamRemove;
    const member = (state.teamMembers || []).find((m) => m.id === id);
    if (!member) return;
    if (resendBtn) {
      resendBtn.disabled = true;
      authFetch(`/api/team-members/${member.id}/invite`, { method: 'POST' })
        .then((invite) => showInviteResult(invite, member.email, member.name))
        .catch(reportError)
        .finally(() => { resendBtn.disabled = false; });
      return;
    }
    showConfirm({
      title: `Remove ${member.name}?`,
      body: `<p>${esc(member.email)} loses access straight away and is signed out. Any invite link already sent stops working. Chats assigned to them become unassigned.</p>`,
      confirmLabel: 'Remove',
      onConfirm: async () => {
        try {
          await authFetch(`/api/team-members/${member.id}`, { method: 'DELETE' });
          showToast(`${member.name} removed`, 'success');
          await renderTeamTable();
        } catch (err) {
          reportError(err);
        }
      },
    });
  });

  document.getElementById('open-invite-member-modal')?.addEventListener('click', () => {
    document.getElementById('modal-invite-member')?.classList.add('open');
  });

  document.getElementById('invite-member-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-member-name').value.trim();
    const email = document.getElementById('new-member-email').value.trim();
    const role = e.target.querySelector('input[name="new-member-role"]:checked')?.value || 'Manager';
    if (!name || !email) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Inviting…');
    try {
      // item 5.5 - found while building this: this used to only create the
      // roster row (POST /api/team-members) and show "Invite sent to..."
      // without ever actually sending anything. The real invite endpoint
      // (POST /api/team-members/:id/invite, item 1) needs the row's id
      // first, so it's a real second call, not something the create route
      // itself does.
      const created = await authFetch('/api/team-members', { method: 'POST', body: JSON.stringify({ name, email, role }) });
      const invite = await authFetch(`/api/team-members/${created.id}/invite`, { method: 'POST' });
      await renderTeamTable();
      e.target.reset();
      document.getElementById('modal-invite-member')?.classList.remove('open');
      showInviteResult(invite, email, name);
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Canned Responses (item 4/5.5) ---
  async function renderCannedResponsesTable() {
    const tbody = document.getElementById('canned-responses-table-body');
    if (!tbody) return;
    try {
      state.cannedResponses = await authFetch('/api/canned-responses');
    } catch (err) {
      tbody.innerHTML = `<div class="error-state"><div>${esc(err.message || 'Couldn’t load canned responses.')}</div><button type="button" class="btn-secondary btn-sm" id="canned-load-retry">Try again</button></div>`;
      document.getElementById('canned-load-retry')?.addEventListener('click', renderCannedResponsesTable);
      return;
    }
    const canManage = state.actorRole !== 'Agent';
    tbody.innerHTML = state.cannedResponses.length ? state.cannedResponses.map(c => `
      <div class="list-row canned-row">
        <div class="list-row-main">
          <div class="list-row-title"><code class="inline-code">/${esc(String(c.shortcut).replace(/^\//, ''))}</code></div>
          <div class="wa-preview canned-row-preview"><div class="wa-bubble out">${esc(c.body || '')}</div></div>
        </div>
        ${canManage ? `<button type="button" class="btn-secondary btn-sm btn-auto delete-canned-response-btn" data-canned-id="${esc(c.id)}" aria-label="Delete canned response ${esc(c.shortcut)}"><i data-lucide="trash-2" class="icon-14"></i></button>` : ''}
      </div>
    `).join('') : `<div class="empty-state">
        <i data-lucide="message-square-text" class="empty-icon"></i>
        <div class="empty-title">No canned responses yet</div>
        <div>Save the answers you type most often - refunds, timings, payment details.</div>
        ${canManage ? '<button type="button" class="btn-primary btn-auto" id="canned-empty-add">Add your first response</button>' : ''}
        <div class="empty-example">Example: <code>/hours</code> → "We're open 9 AM - 7 PM, Monday to Saturday."</div>
      </div>`;
    if (window.lucide) lucide.createIcons();
    document.getElementById('canned-empty-add')?.addEventListener('click', () => document.getElementById('open-add-canned-response-modal')?.click());

    tbody.querySelectorAll('.delete-canned-response-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        showConfirm({
          title: 'Delete this canned response?',
          body: 'This cannot be undone.',
          confirmLabel: 'Delete',
          onConfirm: async () => {
            try {
              await authFetch(`/api/canned-responses/${btn.dataset.cannedId}`, { method: 'DELETE' });
              await renderCannedResponsesTable();
            } catch (err) {
              reportError(err);
            }
          },
        });
      });
    });
  }

  document.getElementById('open-add-canned-response-modal')?.addEventListener('click', () => {
    document.getElementById('modal-add-canned-response')?.classList.add('open');
  });

  // Live WhatsApp-bubble preview + character count while typing.
  function updateCannedPreview() {
    const body = document.getElementById('new-canned-body');
    const preview = document.getElementById('new-canned-preview');
    const count = document.getElementById('new-canned-body-count');
    if (!body || !preview) return;
    const text = body.value;
    preview.textContent = text.trim() ? text : 'Your message will appear here.';
    preview.classList.toggle('placeholder', !text.trim());
    if (count) count.textContent = `${text.length} character${text.length === 1 ? '' : 's'}`;
  }
  document.getElementById('new-canned-body')?.addEventListener('input', updateCannedPreview);
  document.getElementById('add-canned-response-form')?.addEventListener('reset', () => setTimeout(updateCannedPreview));

  document.getElementById('add-canned-response-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const shortcut = document.getElementById('new-canned-shortcut').value.trim();
    const body = document.getElementById('new-canned-body').value.trim();
    if (!shortcut || !body) return;
    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await authFetch('/api/canned-responses', { method: 'POST', body: JSON.stringify({ shortcut, body }) });
      await renderCannedResponsesTable();
    } catch (err) {
      reportError(err);
      return;
    } finally {
      restoreSubmit();
    }
    e.target.reset();
    document.getElementById('modal-add-canned-response')?.classList.remove('open');
  });

  // --- Custom Contact Attributes ---
  async function renderAttributesTable() {
    const tbody = document.getElementById('attributes-table-body');
    if (!tbody) return;
    try {
      // Same fix as renderTeamTable above - state.contactAttributes (the
      // Chat drawer's Attributes section, item 7) needs to see a
      // newly-defined attribute without waiting for a full session refresh.
      state.contactAttributes = await authFetch('/api/contact-attributes');
      tbody.innerHTML = state.contactAttributes.length ? state.contactAttributes.map(a => {
        const t = ATTRIBUTE_TYPES[a.type] || { icon: 'type', label: a.type };
        return `
        <div class="list-row">
          <span class="list-row-icon" aria-hidden="true"><i data-lucide="${t.icon}"></i></span>
          <div class="list-row-main">
            <div class="list-row-title">${esc(a.name)}</div>
            <div class="list-row-sub">${esc(t.label)} field</div>
          </div>
        </div>`;
      }).join('') : `<div class="empty-state">
          <i data-lucide="sliders-horizontal" class="empty-icon"></i>
          <div class="empty-title">No custom attributes yet</div>
          <div>Store details your team needs on every contact, like city, budget or renewal date.</div>
          ${state.actorRole !== 'Agent' ? '<button type="button" class="btn-primary btn-auto" id="attributes-empty-add">Add an attribute</button>' : ''}
        </div>`;
      if (window.lucide) lucide.createIcons();
      document.getElementById('attributes-empty-add')?.addEventListener('click', () => document.getElementById('open-add-attribute-modal')?.click());
    } catch (err) {
      tbody.innerHTML = `<div class="error-state"><div>${esc(err.message || 'Couldn’t load attributes.')}</div><button type="button" class="btn-secondary btn-sm" id="attributes-load-retry">Try again</button></div>`;
      document.getElementById('attributes-load-retry')?.addEventListener('click', renderAttributesTable);
    }
  }

  // Matches contactAttributeCreateSchema's enum (server/src/utils/validate.js).
  const ATTRIBUTE_TYPES = {
    text: { icon: 'type', label: 'Text' },
    number: { icon: 'hash', label: 'Number' },
    date: { icon: 'calendar', label: 'Date' },
    boolean: { icon: 'toggle-left', label: 'Yes / No' },
  };

  document.getElementById('open-add-attribute-modal')?.addEventListener('click', () => {
    document.getElementById('modal-add-attribute')?.classList.add('open');
  });

  document.getElementById('add-attribute-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-attribute-name').value.trim();
    // Lowercase radio values: the old <select> sent "Text"/"Number"/"Date",
    // which the server's lowercase enum rejected with a 400 on every save.
    const type = e.target.querySelector('input[name="new-attribute-type"]:checked')?.value || 'text';
    if (!name) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await authFetch('/api/contact-attributes', { method: 'POST', body: JSON.stringify({ name, type }) });
      await renderAttributesTable();
      e.target.reset();
      document.getElementById('modal-add-attribute')?.classList.remove('open');
      showToast('Attribute added');
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Payment Links ---
  async function renderPaymentsTable() {
    const tbody = document.getElementById('payments-table-body');
    if (!tbody) return;
    try {
      const links = await authFetch('/api/payment-links');
      tbody.innerHTML = links.length ? links.map(p => `
        <tr><td data-label="Transaction ID">${esc(p.razorpay_payment_link_id || p.id.slice(0, 8))}</td><td data-label="Customer">${esc(p.title)}</td><td data-label="Amount">₹${esc(p.amount_inr.toFixed ? p.amount_inr.toFixed(2) : p.amount_inr)}</td><td data-label="Gateway">Razorpay</td><td data-label="Status"><span class="status-badge ${p.status === 'paid' ? 'active' : ''}">${esc(p.status)}</span></td></tr>
      `).join('') : analyticsEmptyRow(5, 'No payment links yet', 'Create a Razorpay link and send it in a chat so a customer can pay by UPI or card.',
        { icon: 'indian-rupee', action: { id: 'payments-empty-new', label: 'Create Payment Link' } });
      document.getElementById('payments-empty-new')?.addEventListener('click', () => document.getElementById('open-create-payment-modal')?.click());
      refreshIcons();
    } catch (err) {
      reportError(err);
    }
  }

  document.getElementById('open-create-payment-modal')?.addEventListener('click', () => {
    document.getElementById('modal-create-payment')?.classList.add('open');
  });

  document.getElementById('create-payment-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const customer = document.getElementById('new-payment-customer').value.trim();
    const amount = Math.round(parseFloat(document.getElementById('new-payment-amount').value));
    if (!customer || !amount) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Creating…');
    try {
      const link = await authFetch('/api/payment-links', {
        method: 'POST',
        body: JSON.stringify({ title: `Payment from ${customer}`, amount_inr: amount })
      });
      await renderPaymentsTable();
      e.target.reset();
      document.getElementById('modal-create-payment')?.classList.remove('open');
      showToast(link.url ? `Payment link created: ${link.url}` : 'Payment link created');
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Billing helpers ---
  function loadScriptOnce(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) return resolve();
      const script = document.createElement('script');
      script.src = src;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Failed to load ${src}`));
      document.head.appendChild(script);
    });
  }

  const formatInr = (n) => '₹ ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatShortDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  function statTile(icon, label, value, hint = '') {
    return `<div class="stat-tile"><div class="stat-tile-label"><i data-lucide="${icon}"></i> ${esc(label)}</div><div class="stat-tile-value">${esc(value)}</div>${hint ? `<div class="stat-tile-hint">${esc(hint)}</div>` : ''}</div>`;
  }



  // Real GET /api/billing/subscription - was hardcoded fake "Pro Business
  // Plan" / Active regardless of whether the client had ever subscribed.
  const SUBSCRIPTION_STATUS_STYLE = {
    active: { cls: 'badge-success', label: 'Active' },
    pending_payment: { cls: 'badge-warning', label: 'Pending Payment' },
    cancelled: { cls: 'badge-neutral', label: 'Cancelled' },
    failed: { cls: 'badge-danger', label: 'Failed' },
  };

  const planTotal = (p) => Number(p.price_inr) + Number(p.gst_inr || 0);
  const gstText = (p) => `+ ₹${p.gst_inr} GST (18% of ₹800 for Instagram) = ₹${planTotal(p).toLocaleString('en-IN')} a month`;
  // What a plan includes, one line each (instagram-plans.md).
  function planFeatures(p) {
    if (!p) return [];
    const out = [];
    if (p.whatsapp !== false) out.push(p.conversation_limit == null ? 'Unlimited WhatsApp conversations a month' : `${Number(p.conversation_limit).toLocaleString('en-IN')} WhatsApp conversations a month`);
    if (p.instagram) out.push('Instagram comments and DMs: inbox, rules and bot flows');
    return out;
  }

  async function renderSubscriptionTab() {
    const container = document.getElementById('subscription-content');
    if (!container) return;
    container.innerHTML = '<div class="settings-loading"><span class="skeleton settings-skeleton-line"></span><span class="skeleton settings-skeleton-line short"></span></div>';
    try {
      const [subscription, plans] = await Promise.all([
        authFetch('/api/billing/subscription'),
        authFetch('/api/billing/plans'),
      ]);

      const planName = (id) => String(id || '').replace(/^\w/, (c) => c.toUpperCase());
      const limitText = (p) => planFeatures(p).join(' · ');
      const current = subscription ? plans.find((p) => p.id === subscription.plan) : null;
      const style = subscription ? (SUBSCRIPTION_STATUS_STYLE[subscription.status] || { cls: 'badge-neutral', label: subscription.status }) : null;
      const summary = subscription ? `
        <div class="profile-form-card plan-summary">
          <div class="settings-plan-head">
            <div>
              <div class="channel-meta">Current plan</div>
              <div class="settings-plan-name">${escapeHtml(planName(subscription.plan))} Plan</div>
              <div class="channel-meta">${current ? `₹${esc(Number(current.price_inr).toLocaleString('en-IN'))}/month${current.gst_inr ? ` + ₹${esc(current.gst_inr)} GST` : ''} · ${esc(limitText(current))}` : ''}</div>
            </div>
            <span class="badge ${style.cls}">${escapeHtml(style.label)}</span>
          </div>
        </div>` : `
        <div class="alert alert-info plan-summary">You're not on a plan yet. Pick one below to start sending.</div>`;
      // Every plan side by side (the list was previously only reachable
      // behind "Change Plan"). Choosing one opens the existing checkout
      // modal with that plan pre-selected, so coupons + payment are unchanged.
      const cards = offeredPlans(plans).map((p) => {
        const isCurrent = subscription && p.id === subscription.plan && subscription.status === 'active';
        return `
        <div class="plan-card${isCurrent ? ' current' : ''}">
          <div class="plan-card-name">${escapeHtml(planName(p.id))}${isCurrent ? '<span class="badge badge-success">Your plan</span>' : ''}</div>
          <div class="plan-card-price">₹${esc(Number(p.price_inr).toLocaleString('en-IN'))}<small>/month</small></div>
          ${p.gst_inr ? `<div class="channel-meta">${esc(gstText(p))}</div>` : ''}
          <ul class="plan-card-features">${planFeatures(p).map((f) => `<li><i data-lucide="check"></i> ${esc(f)}</li>`).join('')}</ul>
          ${isCurrent
            ? '<button type="button" class="btn-secondary" disabled>Current plan</button>'
            : `<button type="button" class="btn-primary" data-choose-plan="${escapeHtml(p.id)}" aria-label="Choose plan: ${escapeHtml(planName(p.id))}">Choose plan</button>`}
        </div>`;
      }).join('');
      container.innerHTML = `${summary}
        <h3 class="settings-section-heading">${subscription ? 'Compare plans' : 'Plans'}</h3>
        <div class="plan-cards">${cards || '<div class="empty-state">No plans are available right now.</div>'}</div>`;
      if (window.lucide) lucide.createIcons();
      container.querySelectorAll('[data-choose-plan]').forEach((btn) => btn.addEventListener('click', () => {
        openChoosePlanModal(plans, subscription?.plan);
        document.querySelector(`#choose-plan-options .plan-option[data-plan-id="${CSS.escape(btn.dataset.choosePlan)}"]`)?.click();
      }));
    } catch (err) {
      container.innerHTML = `<div class="settings-error"><span>${escapeHtml(err.message)}</span><button type="button" class="btn-secondary btn-sm" id="subscription-load-retry">Try again</button></div>`;
      document.getElementById('subscription-load-retry')?.addEventListener('click', renderSubscriptionTab);
    }
  }

  // Choose a Plan modal - was previously just a stub toast
  // ("Redirecting to plan upgrade...") with no actual plan picker anywhere
  // in the app; POST /api/billing/checkout already existed and worked, it
  // just had no UI calling it. Uses the Razorpay Checkout.js widget.
  let selectedPlanId = null;
  let appliedCoupon = null; // the server's answer, never trust the input alone

  function renderPlanPrice(el, planRow) {
    const original = `₹${esc(planTotal(planRow).toLocaleString('en-IN'))}`;
    if (appliedCoupon && el.closest('.plan-option')?.dataset.planId === selectedPlanId) {
      el.innerHTML = `<span class="strike-price">${original}</span> ₹${esc(appliedCoupon.amountInr.toLocaleString('en-IN'))}<small> this payment</small>`;
    } else {
      el.innerHTML = `${original}<small>/mo</small>`;
    }
  }

  function resetCouponUi() {
    appliedCoupon = null;
    const status = document.getElementById('choose-plan-coupon-status');
    if (status) status.textContent = '';
    document.querySelectorAll('#choose-plan-options .plan-option-price').forEach(priceEl => {
      const plan = currentPlansForModal.find(p => p.id === priceEl.closest('.plan-option').dataset.planId);
      if (plan) renderPlanPrice(priceEl, plan);
    });
  }

  let currentPlansForModal = [];

  // Offered for new purchases: Growth, and the Instagram plans (instagram-plans.md). The server
  // still lists every plan, so a client on Starter/Scale keeps its own summary.
  const OFFERED_PLAN_IDS = ['Growth', 'Instagram', 'Growth + Instagram'];
  // A partner plan (e.g. Zeedra) only reaches the app for the client already on
  // it, so it can renew (GET /api/billing/plans, build-docs/features/partner-plan.md).
  const offeredPlans = (plans) => plans.filter((p) => OFFERED_PLAN_IDS.includes(p.id) || p.partner_app_id);

  function openChoosePlanModal(plans, currentPlanId) {
    if (IS_ANDROID_APP) return;
    plans = offeredPlans(plans);
    selectedPlanId = null;
    appliedCoupon = null;
    currentPlansForModal = plans;
    document.getElementById('choose-plan-title').textContent = 'Choose a Plan';
    showPlanQuote(null);
    planQuotes = authFetch('/api/billing/quotes').then((q) => q.quotes);
    planQuotes.catch(() => {}); // shown when a plan is chosen
    const optionsEl = document.getElementById('choose-plan-options');
    const confirmBtn = document.getElementById('choose-plan-confirm-btn');
    const couponInput = document.getElementById('choose-plan-coupon-input');
    const couponStatus = document.getElementById('choose-plan-coupon-status');
    confirmBtn.disabled = true;
    if (couponInput) couponInput.value = '';
    if (couponStatus) couponStatus.textContent = '';
    optionsEl.innerHTML = `<div class="plan-option-grid">${plans.map(p => {
      const limitText = [...planFeatures(p), ...(p.gst_inr ? [`₹${Number(p.price_inr).toLocaleString('en-IN')} + ₹${p.gst_inr} GST`] : [])].join(' · ');
      return `
        <label class="plan-option" data-plan-id="${escapeHtml(p.id)}">
          <div class="plan-option-main"><span class="radio"></span><div>
            <div class="plan-option-name">${escapeHtml(p.id)}${p.id === currentPlanId ? ' (current)' : ''}</div>
            <div class="plan-option-desc">${esc(limitText)}</div>
          </div></div>
          <div class="plan-option-price">₹${esc(planTotal(p).toLocaleString('en-IN'))}<small>/mo</small></div>
        </label>`;
    }).join('')}</div>`;
    optionsEl.querySelectorAll('.plan-option').forEach(el => {
      el.addEventListener('click', () => {
        optionsEl.querySelectorAll('.plan-option').forEach(o => o.classList.remove('selected'));
        el.classList.add('selected');
        selectedPlanId = el.dataset.planId;
        confirmBtn.disabled = true;
        planQuotes.then((q) => { if (selectedPlanId === el.dataset.planId) showPlanQuote(q[selectedPlanId]); }, reportError);
        resetCouponUi(); // a coupon applied for a different plan shouldn't silently carry over
      });
    });
    document.getElementById('modal-choose-plan')?.classList.add('open');
  }

  // What the chosen plan costs this client now. The server works it out
  // (planQuote.js) and charges the same.
  let planQuotes = null;
  let shownQuote = null;
  function showPlanQuote(quote) {
    shownQuote = quote;
    const payable = Boolean(quote) && quote.kind !== 'blocked';
    const btn = document.getElementById('choose-plan-confirm-btn');
    document.getElementById('choose-plan-reason').textContent = quote?.message || '';
    document.getElementById('choose-plan-coupon').hidden = quote?.kind === 'upgrade' || quote?.kind === 'blocked';
    btn.disabled = !payable;
    btn.textContent = payable ? `Pay ₹${quote.amountInr.toLocaleString('en-IN')}` : 'Pay';
  }

  // Coupon preview - validated server-side (POST /api/billing/coupon, the
  // same lookup checkout itself uses) so the price shown here can never
  // drift from what's actually charged. Must be applied before Pay &
  // Subscribe is clicked.
  document.getElementById('choose-plan-coupon-apply-btn')?.addEventListener('click', async () => {
    const input = document.getElementById('choose-plan-coupon-input');
    const status = document.getElementById('choose-plan-coupon-status');
    const code = input.value.trim();
    if (!selectedPlanId) { status.textContent = 'Select a plan first.'; return; }
    if (!code) return;
    try {
      const result = await authFetch('/api/billing/coupon', { method: 'POST', body: JSON.stringify({ plan: selectedPlanId, couponCode: code }) });
      appliedCoupon = result;
      document.getElementById('choose-plan-confirm-btn').textContent = `Pay ₹${result.amountInr.toLocaleString('en-IN')}`;
      status.innerHTML = `<span class="text-success">Coupon applied: ₹${esc(result.amountInr.toLocaleString('en-IN'))} for this payment. Later months are ₹${esc(result.originalAmountInr.toLocaleString('en-IN'))}.${result.extraInstagramDays ? ` Instagram is free for ${esc(result.extraInstagramDays)} days.` : ''}</span>`;
      const priceEl = document.querySelector(`.plan-option[data-plan-id="${CSS.escape(selectedPlanId)}"] .plan-option-price`);
      const plan = currentPlansForModal.find(p => p.id === selectedPlanId);
      if (priceEl && plan) renderPlanPrice(priceEl, plan);
    } catch (err) {
      resetCouponUi();
      showPlanQuote(shownQuote);
      status.innerHTML = `<span class="text-danger">${escapeHtml(err.message || 'Invalid coupon code.')}</span>`;
    }
  });

  document.getElementById('choose-plan-confirm-btn')?.addEventListener('click', async (e) => {
    if (!selectedPlanId) return;
    const btn = e.target;
    btn.disabled = true;
    try {
      const body = { plan: selectedPlanId };
      if (appliedCoupon) body.couponCode = appliedCoupon.couponApplied;
      const order = await authFetch('/api/billing/checkout', { method: 'POST', body: JSON.stringify(body) });
      document.getElementById('modal-choose-plan')?.classList.remove('open');

      if (!order.keyId) {
        showToast('Payment isn’t configured on this platform yet.');
        return;
      }

      await loadScriptOnce('https://checkout.razorpay.com/v1/checkout.js');
      const rzp = new window.Razorpay({
        key: order.keyId,
        order_id: order.razorpayOrderId,
        amount: order.amount,
        currency: order.currency,
        name: 'Wasi',
        image: 'https://wasi.sirahagents.com/img/wasi-mark-512.png',
        description: `${selectedPlanId} plan${order.couponApplied ? ` (coupon ${order.couponApplied})` : ''}`,
        prefill: { name: state.user.name, email: state.user.email, contact: state.user.contact_phone || undefined },
        theme: { color: '#143518' },
        handler: async (response) => {
          showToast('Payment received - confirming…');
          try {
            // Instant confirmation (signature checked server-side); the
            // webhook confirms the same payment again later, harmlessly.
            const result = await authFetch('/api/billing/verify-payment', { method: 'POST', body: JSON.stringify(response) });
            if (document.getElementById('suspended-view')?.style.display === 'flex' && result.status !== 'suspended' && result.status !== 'pending_setup') {
              window.location.reload(); // unblocked: load the app properly
              return;
            }
            if (!hasWhatsapp() || !state.socialEnabled) { window.location.reload(); return; } // the payment may switch a channel on
            renderSubscriptionTab();
          } catch (err) {
            reportError(err);
            setTimeout(renderSubscriptionTab, 2000); // the webhook will still confirm it
          }
        },
      });
      rzp.open();
    } catch (err) {
      reportError(err);
    } finally {
      btn.disabled = false;
    }
  });

  // Real GET /api/billing/invoices - was a single hardcoded fake "Paid"
  // invoice with a dead PDF link regardless of real billing history.
  const INVOICE_STATUS_STYLE = {
    paid: { cls: 'badge-success', label: 'Paid' },
    created: { cls: 'badge-warning', label: 'Pending' },
    failed: { cls: 'badge-danger', label: 'Failed' },
    refunded: { cls: 'badge-neutral', label: 'Refunded' },
  };

  async function renderBillingTab() {
    const tbody = document.getElementById('billing-invoices-body');
    if (!tbody) return;
    tbody.innerHTML = analyticsLoadingRow(5);
    try {
      const invoices = await authFetch('/api/billing/invoices');
      const statsEl = document.getElementById('billing-stats');
      if (statsEl) {
        const paid = invoices.filter((i) => i.status === 'paid');
        const lastPaid = paid[0]; // listByClientId returns newest first
        statsEl.innerHTML = [
          statTile('indian-rupee', 'Total paid', formatInr(paid.reduce((n, i) => n + Number(i.amount_inr), 0))),
          statTile('file-text', 'Invoices', String(invoices.length)),
          statTile('calendar-check', 'Last payment', lastPaid ? formatInr(lastPaid.amount_inr) : '—', lastPaid ? formatShortDate(lastPaid.created_at) : 'No payments yet'),
        ].join('');
        if (window.lucide) lucide.createIcons();
      }
      tbody.innerHTML = invoices.length ? invoices.map(inv => {
        const style = INVOICE_STATUS_STYLE[inv.status] || { cls: 'badge-neutral', label: inv.status };
        return `
          <tr>
            <td data-label="Invoice" class="analytics-name">${escapeHtml(inv.id.slice(0, 8))}</td>
            <td data-label="Date">${esc(formatShortDate(inv.created_at))}</td>
            <td data-label="Plan">${escapeHtml(inv.plan)}</td>
            <td data-label="Amount">₹ ${esc(Number(inv.amount_inr).toLocaleString('en-IN', { minimumFractionDigits: 2 }))}${inv.gst_inr ? `<div class="cell-secondary">includes ₹${esc(inv.gst_inr)} GST</div>` : ''}</td>
            <td data-label="Status"><span class="badge ${style.cls}">${escapeHtml(style.label)}</span></td>
          </tr>
        `;
      }).join('') : analyticsEmptyRow(5, 'No invoices yet', 'Invoices for plan payments will appear here.');
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(5, err.message || 'Couldn’t load invoices.', 'billing-load-retry');
      document.getElementById('billing-load-retry')?.addEventListener('click', renderBillingTab);
    }
  }

  // --- Create / View / Edit Automation Rule drawer ---
  // One drawer for both: editingRuleId null = create (POST), set = edit (PATCH).
  let editingRuleId = null;

  function syncRuleKind() {
    const isFlow = document.getElementById('new-rule-kind').value === 'flow';
    document.getElementById('new-rule-action-group').style.display = isFlow ? 'none' : '';
    document.getElementById('new-rule-flow-group').style.display = isFlow ? '' : 'none';
    updateRulePreview();
  }

  function updateRulePreview() {
    const isFlow = document.getElementById('new-rule-kind').value === 'flow';
    const text = document.getElementById('new-rule-action').value;
    const bubble = document.getElementById('rule-reply-preview');
    document.getElementById('rule-reply-preview-wrap').hidden = isFlow;
    bubble.textContent = text.trim() ? text : 'Your reply will appear here.';
    bubble.classList.toggle('placeholder', !text.trim());
    const flowId = document.getElementById('new-rule-flow-id').value;
    document.getElementById('rule-flow-preview').hidden = !isFlow;
    document.getElementById('rule-flow-preview-name').textContent = state.flows.find((f) => f.id === flowId)?.name || 'No flow selected';
    document.getElementById('rule-open-flow-btn').disabled = !flowId;
    const toggle = document.getElementById('rule-status-toggle');
    toggle.nextElementSibling.textContent = toggle.checked ? 'Enabled' : 'Disabled';

    const flowWarn = document.getElementById('new-rule-flow-warning');
    flowWarn.textContent = isFlow && flowId ? ruleFlowWarning(state.flows.find((f) => f.id === flowId)) : '';
    flowWarn.hidden = !flowWarn.textContent;
    updateRuleTriggerWarning();
  }

  let ruleSeenAds = [];
  let ruleQrCodes = [];

  function syncRuleTriggerType() {
    const type = document.getElementById('new-rule-trigger-type').value;
    document.getElementById('new-rule-keyword-group').hidden = type !== 'keyword';
    document.getElementById('new-rule-intent-group').hidden = type !== 'intent';
    document.getElementById('new-rule-ad-group').hidden = type !== 'ad';
    document.getElementById('new-rule-qr-group').hidden = type !== 'qr_code';
    document.getElementById('new-rule-source-hint').hidden = type === 'keyword' || type === 'intent';
    updateRuleTriggerWarning();
  }

  // Ads customers came from and the account's QR codes, for the pickers.
  // A failed load leaves the picker with what it has; saving still works.
  async function loadRuleTriggerOptions(rule) {
    const [ads, qrs] = await Promise.all([
      authFetch('/api/automation-rules/ads').catch(() => []),
      authFetch('/api/whatsapp-tools/qr-codes').catch(() => []),
    ]);
    ruleSeenAds = Array.isArray(ads) ? ads : [];
    ruleQrCodes = Array.isArray(qrs) ? qrs : [];
    const adSelect = document.getElementById('new-rule-ad-id');
    const adIds = new Set(ruleSeenAds.map((a) => a.ad_id));
    const keepAd = rule?.ad_id && !adIds.has(rule.ad_id) ? `<option value="${esc(rule.ad_id)}">Ad ${esc(rule.ad_id)}</option>` : '';
    adSelect.innerHTML = '<option value="">Any ad</option>' + keepAd + ruleSeenAds.map((a) =>
      `<option value="${esc(a.ad_id)}">${esc(a.headline || `Ad ${a.ad_id}`)} - ${a.chats} chat${a.chats === 1 ? '' : 's'}</option>`).join('');
    adSelect.value = rule?.ad_id || '';
    const qrSelect = document.getElementById('new-rule-qr-code-id');
    qrSelect.innerHTML = ruleQrCodes.length
      ? '<option value="">Choose a QR code</option>' + ruleQrCodes.map((q) => `<option value="${esc(q.id)}">${esc(q.prefilled_message)}</option>`).join('')
      : '<option value="">No QR codes yet - create one in Settings &gt; WhatsApp</option>';
    qrSelect.value = rule?.qr_code_id || '';
    updateRuleTriggerWarning();
  }

  // automationEngine fires only the first matching rule (newest first, "*"
  // after every keyword rule), so an enabled rule sharing this keyword with
  // another enabled rule means one of them never replies. Warn, don't block.
  // The server refuses a second rule for the same new chat / ad / QR code.
  function updateRuleTriggerWarning() {
    const warn = document.getElementById('new-rule-trigger-warning');
    const type = document.getElementById('new-rule-trigger-type').value;
    const enabled = document.getElementById('rule-status-toggle').checked;
    let text = '';
    if (type === 'keyword') {
      const trigger = document.getElementById('new-rule-trigger').value.trim().toLowerCase();
      const mode = document.getElementById('new-rule-match-mode').value;
      const other = trigger && enabled
        ? state.automationRules.find((r) => r.id !== editingRuleId && r.status === 'Enabled'
            && (r.trigger_type || 'keyword') === 'keyword' && String(r.trigger || '').trim().toLowerCase() === trigger)
        : null;
      if (other) text = `"${other.title}" already uses this ${trigger === '*' ? 'catch-all' : 'keyword'}. Only the newer of the two rules will ever reply.`;
      else if (mode === 'contains' && trigger && trigger !== '*' && [...trigger].length <= 2) text = `"${trigger}" is very short: with "anywhere" it will match almost every message.`;
    } else if (type === 'intent') {
      const n = state.automationRules.filter((r) => r.id !== editingRuleId && r.trigger_type === 'intent').length;
      if (n >= 10) text = 'This account already has 10 meaning (AI) rules, the most allowed. Saving will be refused.';
    } else {
      const adId = type === 'ad' ? document.getElementById('new-rule-ad-id').value || null : null;
      const qrId = type === 'qr_code' ? document.getElementById('new-rule-qr-code-id').value || null : null;
      const other = state.automationRules.find((r) => r.id !== editingRuleId && r.trigger_type === type
        && (r.ad_id || null) === adId && (r.qr_code_id || null) === qrId);
      if (other && (type !== 'qr_code' || qrId)) text = `"${other.title}" already starts this way. Edit that rule instead - saving will be refused.`;
      else if (type === 'ad' && !ruleSeenAds.length) text = 'No ad clicks seen yet. "Any ad" will start this rule for the first ad a customer comes from.';
      else if (type === 'qr_code' && !qrId && state.automationRules.some((r) => r.id === editingRuleId && r.trigger_type === 'qr_code' && !r.qr_code_id)) text = 'This rule\'s QR code was deleted. Choose another or delete the rule.';
    }
    warn.textContent = text;
    warn.hidden = !text;
  }

  // rule: a row from state.automationRules to view/edit, or null to create.
  function openRuleDrawer(rule) {
    if (rule === undefined) return; // clicked row is no longer in state
    document.getElementById('create-rule-form').reset();
    editingRuleId = rule ? rule.id : null;
    const flowSelect = document.getElementById('new-rule-flow-id');
    flowSelect.innerHTML = state.flows.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}${f.status === 'active' ? '' : ` (${esc(f.status)})`}</option>`).join('');
    document.getElementById('create-rule-title').textContent = rule ? 'Automation Rule' : 'Create Automation Rule';
    document.getElementById('rule-submit-btn').textContent = rule ? 'Save Changes' : 'Save Rule';
    document.getElementById('rule-delete-btn').hidden = !rule;
    if (rule) {
      document.getElementById('new-rule-title').value = rule.title || '';
      const type = rule.trigger_type || 'keyword';
      document.getElementById('new-rule-trigger-type').value = type;
      document.getElementById('new-rule-trigger').value = type === 'keyword' ? rule.trigger || '' : '';
      document.getElementById('new-rule-intent').value = type === 'intent' ? rule.trigger || '' : '';
      document.getElementById('new-rule-intent-examples').value = type === 'intent' ? (rule.intent_examples || []).join('\n') : '';
      document.getElementById('new-rule-match-mode').value = rule.match_mode || 'whole_word';
      document.getElementById('new-rule-kind').value = rule.flow_id ? 'flow' : 'text';
      document.getElementById('new-rule-action').value = rule.action || '';
      if (rule.flow_id) flowSelect.value = rule.flow_id;
      document.getElementById('rule-status-toggle').checked = rule.status === 'Enabled';
    }
    syncRuleKind();
    syncRuleTriggerType();
    loadRuleTriggerOptions(rule);
    document.getElementById('modal-create-rule')?.classList.add('open');
  }

  document.getElementById('open-create-rule-modal')?.addEventListener('click', () => openRuleDrawer(null));
  document.getElementById('new-rule-kind')?.addEventListener('change', syncRuleKind);
  document.getElementById('new-rule-action')?.addEventListener('input', updateRulePreview);
  document.getElementById('new-rule-trigger')?.addEventListener('input', updateRuleTriggerWarning);
  document.getElementById('new-rule-trigger-type')?.addEventListener('change', syncRuleTriggerType);
  ['new-rule-match-mode', 'new-rule-ad-id', 'new-rule-qr-code-id'].forEach((id) =>
    document.getElementById(id)?.addEventListener('change', updateRuleTriggerWarning));
  document.getElementById('rule-delete-btn')?.addEventListener('click', () => {
    const rule = state.automationRules.find((r) => r.id === editingRuleId);
    if (!rule) return;
    showConfirm({
      title: `Delete "${rule.title}"?`,
      body: 'The rule stops replying immediately and cannot be restored. To pause it instead, turn it off with the Enabled switch.',
      confirmLabel: 'Delete rule',
      onConfirm: async () => {
        try {
          await authFetch(`/api/automation-rules/${encodeURIComponent(rule.id)}`, { method: 'DELETE' });
          state.automationRules = state.automationRules.filter((r) => r.id !== rule.id);
          editingRuleId = null;
          document.getElementById('modal-create-rule')?.classList.remove('open');
          renderAutomation();
          showToast('Rule deleted', 'success');
        } catch (err) {
          reportError(err);
        }
      },
    });
  });
  document.getElementById('new-rule-flow-id')?.addEventListener('change', updateRulePreview);
  document.getElementById('rule-status-toggle')?.addEventListener('change', updateRulePreview);
  document.getElementById('rule-open-flow-btn')?.addEventListener('click', () => {
    const flowId = document.getElementById('new-rule-flow-id').value;
    if (!flowId) return;
    document.getElementById('modal-create-rule')?.classList.remove('open');
    openFlowEditor(flowId);
  });

  document.getElementById('create-rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = document.getElementById('new-rule-title').value.trim();
    const trigger = document.getElementById('new-rule-trigger').value.trim();
    const kind = document.getElementById('new-rule-kind').value;
    const triggerType = document.getElementById('new-rule-trigger-type').value;
    if (!title) return;
    if (triggerType === 'keyword' && !trigger) { showToast('Enter the keyword that starts this rule.'); return; }
    const qrCodeId = document.getElementById('new-rule-qr-code-id').value;
    if (triggerType === 'qr_code' && !qrCodeId) { showToast('Choose the QR code that starts this rule.'); return; }
    const meaning = document.getElementById('new-rule-intent').value.trim();
    const examples = document.getElementById('new-rule-intent-examples').value.split('\n').map((s) => s.trim()).filter(Boolean);
    if (triggerType === 'intent' && !meaning) { showToast('Describe what the customer means, e.g. "asking about fees or price".'); return; }
    if (triggerType === 'intent' && (examples.length < 3 || examples.length > 5)) { showToast('Give 3 to 5 example messages, one per line.'); return; }
    const triggerFields = { trigger_type: triggerType };
    if (triggerType === 'intent') Object.assign(triggerFields, { trigger: meaning, intent_examples: examples });
    if (triggerType === 'keyword') Object.assign(triggerFields, { trigger, match_mode: document.getElementById('new-rule-match-mode').value });
    if (triggerType === 'ad') triggerFields.ad_id = document.getElementById('new-rule-ad-id').value || null;
    if (triggerType === 'qr_code') triggerFields.qr_code_id = qrCodeId;

    const body = kind === 'flow'
      ? { title, ...triggerFields, flow_id: document.getElementById('new-rule-flow-id').value }
      : { title, ...triggerFields, action: document.getElementById('new-rule-action').value.trim() };
    if (kind === 'flow' && !body.flow_id) { showToast('Create a flow first, then pick it here.'); return; }
    if (kind !== 'flow' && !body.action) return;
    const status = document.getElementById('rule-status-toggle').checked ? 'Enabled' : 'Disabled';

    const restoreSubmit = withSubmitLoading(e.target, editingRuleId ? 'Saving…' : 'Creating…');
    try {
      if (editingRuleId) {
        await authFetch(`/api/automation-rules/${encodeURIComponent(editingRuleId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ ...body, status }),
        });
      } else {
        await authFetch('/api/automation-rules', {
          method: 'POST',
          body: JSON.stringify({ ...body, status }),
        });
      }
      showToast(editingRuleId ? 'Rule saved' : 'Rule created', 'success');
      await refreshAutomationRules();
      renderAutomation();
      e.target.reset();
      editingRuleId = null;
      syncRuleKind();
      syncRuleTriggerType();
      document.getElementById('modal-create-rule')?.classList.remove('open');
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Create Bot Flow Modal ---
  document.getElementById('open-create-bot-flow-btn')?.addEventListener('click', () => {
    document.getElementById('new-bot-flow-channel-group').hidden = !state.socialEnabled || !hasWhatsapp(); // Instagram flows (mc-6)
    document.getElementById('modal-create-bot-flow')?.classList.add('open');
  });

  document.getElementById('create-bot-flow-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-bot-flow-name').value.trim();
    if (!name) return;
    const channel = !hasWhatsapp() ? 'instagram' : state.socialEnabled ? document.getElementById('new-bot-flow-channel').value : 'whatsapp';
    const restoreSubmit = withSubmitLoading(e.target, 'Creating…');
    try {
      const flow = await authFetch('/api/automation-flows', { method: 'POST', body: JSON.stringify({ name, channel }) });
      await refreshFlows();
      renderFlowsList();
      e.target.reset();
      document.getElementById('modal-create-bot-flow')?.classList.remove('open');
      openFlowEditor(flow.id);
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- AI flow builder (build-docs/features/agentic-flow-builder.md) ---
  // The button shows only for accounts on the server's allowlist. The draft is
  // saved switched off and opened in the editor with a note saying so; a
  // keyword is only ever suggested, the rule is the person's click.
  async function loadAiFlowBuilderStatus() {
    try {
      state.aiFlowBuilder = await authFetch('/api/automation-flows/ai-builder');
    } catch {
      state.aiFlowBuilder = { enabled: false };
    }
    const aiBtn = document.getElementById('open-ai-flow-builder-btn');
    if (aiBtn) aiBtn.hidden = automationView.tab !== 'flows' || !state.aiFlowBuilder.enabled || !hasWhatsapp();
  }

  function renderAiFlowBuilderUsage() {
    const el = document.getElementById('ai-flow-builder-usage');
    const s = state.aiFlowBuilder;
    if (el) el.textContent = s && s.enabled ? `${s.used} of ${s.cap} drafts used this month.` : '';
  }

  // One modal, two modes: describe a new flow, or change the open one (the
  // change is saved as a new draft copy; the open flow is never edited).
  const AI_FLOW_MODES = {
    describe: {
      title: 'Describe a flow',
      label: 'What should the flow do?',
      hint: 'Name the templates, contact fields and tags you want used. The AI only uses ones that already exist in your account.',
      privacy: 'What you type is sent to your AI provider (Anthropic or OpenAI) to draft the flow. The draft is saved switched off; nothing is sent to customers until you activate it.',
      submit: 'Draft the flow',
    },
    change: {
      title: 'Change this flow with AI',
      label: 'What should change?',
      hint: 'For example: "Add a Location button that sends our address" or "Wait 1 hour instead of 2 before handing over".',
      privacy: "What you type and this flow's steps are sent to your AI provider (Anthropic or OpenAI). The change is saved as a new draft copy, switched off; this flow is not changed.",
      submit: 'Draft the change',
    },
  };

  function openAiFlowModal(changeFlowId) {
    const m = AI_FLOW_MODES[changeFlowId ? 'change' : 'describe'];
    const modal = document.getElementById('modal-ai-flow-builder');
    if (!modal) return;
    modal.dataset.changeFlowId = changeFlowId || '';
    document.getElementById('ai-flow-builder-title').textContent = m.title;
    document.getElementById('ai-flow-builder-label').textContent = m.label;
    document.getElementById('ai-flow-builder-hint').textContent = m.hint;
    document.getElementById('ai-flow-builder-privacy').textContent = m.privacy;
    document.getElementById('ai-flow-builder-submit').textContent = m.submit;
    document.getElementById('ai-flow-builder-examples').hidden = Boolean(changeFlowId);
    document.getElementById('ai-flow-builder-form').reset();
    renderAiFlowBuilderUsage();
    modal.classList.add('open');
    document.getElementById('ai-flow-builder-description')?.focus();
  }

  document.getElementById('open-ai-flow-builder-btn')?.addEventListener('click', () => openAiFlowModal(null));
  document.getElementById('bot-flow-editor-ai-change-btn')?.addEventListener('click', () => {
    if (state.currentFlowGraph?.id) openAiFlowModal(state.currentFlowGraph.id);
  });

  document.querySelectorAll('.ai-flow-example').forEach((btn) => {
    btn.addEventListener('click', () => {
      const box = document.getElementById('ai-flow-builder-description');
      box.value = btn.dataset.example;
      box.focus();
    });
  });

  function showAiDraftNote(result) {
    const note = document.getElementById('bot-flow-editor-ai-note');
    if (!note) return;
    const parts = ['<p><strong>Drafted by AI.</strong> Check every step before you activate it. It is saved switched off.</p>'];
    if (result.originalFlowId) {
      parts.push('<p>This is a changed copy. Your original flow has not been changed. What changed:</p>');
      parts.push(`<ul>${result.changes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
      if (result.rulesUsingOriginal.length) {
        const names = result.rulesUsingOriginal.map((r) => `"${esc(r.title || r.trigger)}"`).join(', ');
        parts.push(`<p>Rules that start the original: ${names}. To use this copy, activate it, then open the rule in Automation &gt; Rules and pick this flow.</p>`);
      }
    }
    if (result.notSupported.length) {
      parts.push('<p>Not built, because flows cannot do it or your account does not have what it needs:</p>');
      parts.push(`<ul>${result.notSupported.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
    }
    if (result.triggerKeyword && result.keywordInUse) {
      parts.push(`<p>A rule already uses the keyword "${esc(result.triggerKeyword)}", so no rule was suggested.</p>`);
    } else if (result.triggerKeyword) {
      parts.push(`<p><button type="button" class="btn-secondary btn-sm btn-auto" id="ai-draft-make-rule">Start this flow when someone sends "${esc(result.triggerKeyword)}"</button></p>`);
    }
    note.innerHTML = parts.join('');
    note.hidden = false;
    document.getElementById('ai-draft-make-rule')?.addEventListener('click', () => {
      openRuleDrawer(null);
      document.getElementById('new-rule-title').value = result.name;
      document.getElementById('new-rule-trigger').value = result.triggerKeyword;
      document.getElementById('new-rule-kind').value = 'flow';
      document.getElementById('new-rule-flow-id').value = result.flowId;
      syncRuleKind();
      updateRuleTriggerWarning();
    });
  }

  document.getElementById('ai-flow-builder-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const description = document.getElementById('ai-flow-builder-description').value.trim();
    if (description.length < 10) return;
    const changeFlowId = document.getElementById('modal-ai-flow-builder').dataset.changeFlowId;
    const restoreSubmit = withSubmitLoading(e.target, 'Drafting... (up to a minute)');
    try {
      const path = changeFlowId ? `/api/automation-flows/${changeFlowId}/ai-change` : '/api/automation-flows/generate';
      const result = await authFetch(path, { method: 'POST', body: JSON.stringify({ description }) });
      state.aiFlowBuilder = { enabled: true, ...result.usage };
      e.target.reset();
      document.getElementById('modal-ai-flow-builder')?.classList.remove('open');
      await refreshFlows();
      renderFlowsList();
      await openFlowEditor(result.flowId);
      showAiDraftNote(result);
    } catch (err) {
      reportError(err, { title: changeFlowId ? 'The change could not be drafted' : 'The flow could not be drafted' });
    } finally {
      restoreSubmit();
    }
  });

  // --- Setup assistant (build-docs/features/agentic-onboarding.md) ---
  // A chat in a drawer. The assistant only suggests: each suggestion is a card
  // the person applies, edits, opens or skips. Shown only to Owner/Admin/
  // Manager on accounts the server has switched on.
  const SA_KINDS = {
    tag: { label: 'Tag', go: ['settings', 'tags'], fields: { name: 'Name' } },
    contact_field: { label: 'Contact field', go: ['settings', 'attributes'], fields: { name: 'Name', type: 'Type' } },
    quick_reply: { label: 'Quick reply', go: ['settings', 'canned-responses'], fields: { shortcut: 'Shortcut', body: 'Reply' } },
    template: { label: 'Template', opens: 'Open in Templates', fields: { name: 'Name', category: 'Category', language: 'Language', body: 'Message' } },
    flow: { label: 'Bot flow', opens: 'Open in Flows', fields: { description: 'What it does' } },
    business_profile: { label: 'WhatsApp business profile', go: ['settings', 'whatsapp'], fields: { about: 'About', description: 'Description' } },
    ai_profile: { label: 'AI assistant profile', go: ['settings', 'ai-assistant'], fields: { business_name: 'Business name', business_type: 'Type of business', description: 'About', areas_served: 'Areas served', hours: 'Hours', languages: 'Languages', tone: 'Tone' } },
    knowledge_qa: { label: 'AI assistant answer', go: ['settings', 'ai-assistant'], fields: { question: 'Question', answer: 'Answer' } },
  };
  const SA_LONG = new Set(['body', 'answer', 'description']);
  const setupAssistant = { status: null, sessionId: null, messages: [], cards: [], editing: null, busy: false, profile: undefined };

  async function renderSetupAssistantCard() {
    const card = document.getElementById('home-setup-assistant');
    if (!card) return;
    card.hidden = true;
    if (state.actorRole === 'Agent') return;
    try { setupAssistant.status = await authFetch('/api/setup-agent'); } catch { return; }
    card.hidden = !setupAssistant.status.enabled;
  }

  function renderSetupAssistantUsage() {
    const s = setupAssistant.status;
    document.getElementById('setup-assistant-usage').textContent = s && s.cap ? `${s.used} of ${s.cap} messages used this month` : '';
  }

  function renderSetupAssistantLog() {
    const log = document.getElementById('setup-assistant-log');
    log.replaceChildren();
    const add = (role, text, cls = '') => {
      const el = document.createElement('div');
      el.className = `sa-msg is-${role}${cls}`;
      const sr = document.createElement('span'); sr.className = 'sr-only'; sr.textContent = role === 'user' ? 'You: ' : 'Assistant: ';
      el.append(sr, text);
      log.append(el);
    };
    if (!setupAssistant.messages.length) {
      add('assistant', 'Hi! Tell me about your business: what you sell, who your customers are and what they usually ask. I will suggest a setup, and you choose what to apply.');
    }
    setupAssistant.messages.forEach((m) => add(m.role, m.text, m.pending ? ' is-pending' : ''));
  }

  function saValue(v) { return Array.isArray(v) ? v.join(', ') : String(v ?? ''); }

  function saCardHtml(c) {
    const k = SA_KINDS[c.kind];
    if (!k) return '';
    const input = c.input || {};
    const editing = setupAssistant.editing === c.id;
    const rows = (obj) => Object.entries(k.fields).filter(([key]) => obj[key] !== undefined && obj[key] !== null && obj[key] !== '')
      .map(([key, label]) => `<dt>${esc(label)}</dt><dd>${esc(saValue(obj[key]))}</dd>`).join('');
    let body;
    if (editing) {
      body = `<div class="sa-card-edit">${Object.entries(k.fields).filter(([key]) => key in input).map(([key, label]) => {
        const id = `sa-edit-${c.id}-${key}`;
        const val = esc(saValue(input[key]));
        const field = c.kind === 'contact_field' && key === 'type'
          ? `<select id="${id}" class="form-input" data-key="${key}">${['text', 'number', 'date', 'boolean'].map((t) => `<option${t === input[key] ? ' selected' : ''}>${t}</option>`).join('')}</select>`
          : SA_LONG.has(key) ? `<textarea id="${id}" class="form-input" rows="3" data-key="${key}">${val}</textarea>`
            : `<input id="${id}" class="form-input" data-key="${key}"${Array.isArray(input[key]) ? ' data-list="1"' : ''} value="${val}">`;
        return `<label class="form-label" for="${id}">${esc(label)}</label>${field}`;
      }).join('')}</div>`;
    } else if (c.kind === 'business_profile') {
      const now = setupAssistant.profile;
      const before = (key) => (now === undefined ? 'Loading...' : now && now.connected ? (now[key] || '(empty)') : 'WhatsApp is not connected');
      body = `<dl>${Object.entries(k.fields).filter(([key]) => input[key]).map(([key, label]) => `<dt>${esc(label)} now</dt><dd>${esc(before(key))}</dd><dt>Suggested</dt><dd>${esc(input[key])}</dd>`).join('')}</dl>`;
    } else {
      body = `<dl>${rows(input)}</dl>`;
    }
    const status = c.status === 'applied' ? '<span class="badge badge-success">Applied</span>' : '';
    const notes = [];
    if (c.status === 'failed' && c.error) notes.push(`<p class="sa-card-error" role="alert">${esc(c.error)}</p>`);
    if (c.kind === 'business_profile' && c.status !== 'applied') {
      notes.push(`<p class="sa-card-note">${setupAssistant.status && setupAssistant.status.canApplyBusinessProfile ? 'Applying changes what customers see on WhatsApp.' : 'Only the account owner can apply this.'}</p>`);
    }
    if (c.kind === 'ai_profile' && c.status !== 'applied') notes.push('<p class="sa-card-note">This does not switch the assistant on. That stays in Settings &gt; AI Assistant.</p>');
    let actions = '';
    if (c.status === 'applied') {
      actions = k.go ? `<button type="button" class="btn-ghost btn-sm" data-sa-act="go" data-id="${c.id}">View</button>` : '';
    } else if (k.opens) {
      actions = `<button type="button" class="btn-primary btn-sm btn-auto" data-sa-act="open" data-id="${c.id}">${k.opens}</button>
        <button type="button" class="btn-ghost btn-sm" data-sa-act="skip" data-id="${c.id}">Skip</button>`;
    } else if (editing) {
      actions = `<button type="button" class="btn-primary btn-sm btn-auto" data-sa-act="apply-edit" data-id="${c.id}">Apply</button>
        <button type="button" class="btn-ghost btn-sm" data-sa-act="cancel-edit" data-id="${c.id}">Cancel</button>`;
    } else {
      const canApply = c.kind !== 'business_profile' || (setupAssistant.status && setupAssistant.status.canApplyBusinessProfile);
      actions = `${canApply ? `<button type="button" class="btn-primary btn-sm btn-auto" data-sa-act="apply" data-id="${c.id}">Apply</button>` : ''}
        <button type="button" class="btn-secondary btn-sm" data-sa-act="edit" data-id="${c.id}">Edit</button>
        <button type="button" class="btn-ghost btn-sm" data-sa-act="skip" data-id="${c.id}">Skip</button>`;
    }
    return `<li class="sa-card${c.status === 'applied' ? ' is-applied' : ''}" data-card="${c.id}">
      <div class="sa-card-head"><span class="sa-card-kind">${esc(k.label)}</span>${status}</div>
      ${body}${notes.join('')}
      <div class="sa-card-actions">${actions}</div>
    </li>`;
  }

  function renderSetupAssistantCards() {
    const cards = setupAssistant.cards.filter((c) => c.status !== 'dismissed');
    document.getElementById('setup-assistant-cards-wrap').hidden = !cards.length;
    document.getElementById('setup-assistant-cards').innerHTML = cards.map(saCardHtml).join('');
    if (setupAssistant.profile === undefined && cards.some((c) => c.kind === 'business_profile' && c.status !== 'applied')) {
      setupAssistant.profile = null;
      authFetch('/api/setup-agent/business-profile')
        .then((p) => { setupAssistant.profile = p; })
        .catch(() => { setupAssistant.profile = { connected: false }; })
        .finally(renderSetupAssistantCards);
    }
  }

  function setSetupAssistantSession(session) {
    setupAssistant.sessionId = session.id;
    setupAssistant.messages = session.transcript || [];
    setupAssistant.cards = session.proposals || [];
    setupAssistant.editing = null;
    setupAssistant.profile = undefined;
    renderSetupAssistantLog();
    renderSetupAssistantCards();
  }

  async function startSetupAssistantChat() {
    const s = await authFetch('/api/setup-agent/sessions', { method: 'POST', body: '{}' });
    setSetupAssistantSession({ id: s.id });
  }

  async function openSetupAssistant() {
    document.getElementById('modal-setup-assistant').classList.add('open');
    try {
      setupAssistant.status = await authFetch('/api/setup-agent');
      renderSetupAssistantUsage();
      if (setupAssistant.status.lastSessionId) {
        setSetupAssistantSession(await authFetch(`/api/setup-agent/sessions/${setupAssistant.status.lastSessionId}`));
      } else {
        await startSetupAssistantChat();
      }
      document.getElementById('setup-assistant-input').focus();
    } catch (err) {
      reportError(err, { title: 'The setup assistant could not open' });
    }
  }

  function scrollSetupAssistant() {
    const box = document.getElementById('setup-assistant-scroll');
    box.scrollTop = box.scrollHeight;
  }

  document.getElementById('open-setup-assistant')?.addEventListener('click', openSetupAssistant);
  document.getElementById('setup-assistant-new')?.addEventListener('click', async () => {
    if (setupAssistant.busy) return;
    try { await startSetupAssistantChat(); } catch (err) { reportError(err); }
  });

  document.getElementById('setup-assistant-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('setup-assistant-input');
    const message = input.value.trim();
    if (!message || setupAssistant.busy || !setupAssistant.sessionId) return;
    setupAssistant.busy = true;
    const sendBtn = document.getElementById('setup-assistant-send');
    sendBtn.disabled = true;
    sendBtn.setAttribute('aria-busy', 'true');
    setupAssistant.messages.push({ role: 'user', text: message }, { role: 'assistant', text: 'Thinking... (this can take up to a minute)', pending: true });
    input.value = '';
    renderSetupAssistantLog();
    scrollSetupAssistant();
    const finish = (text, proposals, usage) => {
      setupAssistant.messages = setupAssistant.messages.filter((m) => !m.pending);
      if (text) setupAssistant.messages.push({ role: 'assistant', text });
      if (proposals) setupAssistant.cards = proposals;
      if (usage && setupAssistant.status) Object.assign(setupAssistant.status, usage);
      renderSetupAssistantUsage();
      renderSetupAssistantLog();
      renderSetupAssistantCards();
      scrollSetupAssistant();
    };
    try {
      const r = await authFetch(`/api/setup-agent/sessions/${setupAssistant.sessionId}/messages`, { method: 'POST', body: JSON.stringify({ message }) });
      finish(r.reply, r.proposals, r.usage);
    } catch (err) {
      const b = err.body || {};
      // The message is kept on the server unless the request was refused outright.
      if (!b.reply && ['monthly_cap_reached', 'busy', 'session_full', 'no_ai_key', 'feature_not_enabled'].includes(b.code)) {
        setupAssistant.messages = setupAssistant.messages.filter((m) => !m.pending);
        setupAssistant.messages.pop();
        input.value = message;
      }
      finish(b.reply ? `${b.reply}\n\n${err.message}` : err.message, b.proposals, b.usage);
    } finally {
      setupAssistant.busy = false;
      sendBtn.disabled = false;
      sendBtn.removeAttribute('aria-busy');
    }
  });

  // Enter sends, Shift+Enter is a new line.
  document.getElementById('setup-assistant-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      document.getElementById('setup-assistant-form').requestSubmit();
    }
  });

  function openSetupSuggestionInScreen(c) {
    document.getElementById('modal-setup-assistant').classList.remove('open');
    if (c.kind === 'template') {
      const i = c.input;
      useTemplateFromLibrary({
        title: i.name, category: i.category, language: i.language, body: i.body, header_type: 'NONE',
        sample_values_json: Object.fromEntries((i.samples || []).map((x) => [x.param, x.value])),
      });
    } else if (c.kind === 'flow') {
      switchView('automation');
      setAutomationTab('flows');
      openAiFlowModal(null);
      document.getElementById('ai-flow-builder-description').value = c.input.description;
    }
  }

  async function applySetupSuggestion(c, input) {
    try {
      const updated = await authFetch(`/api/setup-agent/proposals/${c.id}/apply`, { method: 'POST', body: JSON.stringify(input ? { input } : {}) });
      Object.assign(c, updated);
      setupAssistant.editing = null;
      showToast(`${SA_KINDS[c.kind].label} applied.`, 'success');
    } catch (err) {
      // A failed card comes back with the reason, shown on the card itself.
      if (err.body && err.body.proposal) Object.assign(c, err.body.proposal);
      else reportError(err, { title: 'The suggestion could not be applied' });
    }
    renderSetupAssistantCards();
  }

  document.getElementById('setup-assistant-cards')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-sa-act]');
    if (!btn) return;
    const c = setupAssistant.cards.find((x) => x.id === btn.dataset.id);
    if (!c) return;
    const act = btn.dataset.saAct;
    if (act === 'edit') { setupAssistant.editing = c.id; renderSetupAssistantCards(); return; }
    if (act === 'cancel-edit') { setupAssistant.editing = null; renderSetupAssistantCards(); return; }
    if (act === 'open') { openSetupSuggestionInScreen(c); return; }
    if (act === 'go') {
      document.getElementById('modal-setup-assistant').classList.remove('open');
      goToSetupStep(SA_KINDS[c.kind].go);
      return;
    }
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    if (act === 'skip') {
      try { Object.assign(c, await authFetch(`/api/setup-agent/proposals/${c.id}/dismiss`, { method: 'POST', body: '{}' })); } catch (err) { reportError(err); }
      renderSetupAssistantCards();
    } else if (act === 'apply') {
      await applySetupSuggestion(c);
    } else if (act === 'apply-edit') {
      const input = { ...c.input };
      btn.closest('.sa-card').querySelectorAll('[data-key]').forEach((el) => {
        input[el.dataset.key] = el.dataset.list ? el.value.split(',').map((v) => v.trim()).filter(Boolean) : el.value;
      });
      await applySetupSuggestion(c, input);
    }
  });

  // --- Bot Flow Editor Modal ---
  document.getElementById('bot-flow-editor-toggle-status-btn')?.addEventListener('click', async () => {
    const graph = state.currentFlowGraph;
    if (!graph) return;
    const newStatus = graph.status === 'active' ? 'archived' : 'active';
    try {
      await authFetch(`/api/automation-flows/${graph.id}`, { method: 'PATCH', body: JSON.stringify({ status: newStatus }) });
      state.currentFlowGraph.status = newStatus;
      renderFlowEditor();
      await refreshFlows();
      renderFlowsList();
      showToast(`Flow ${newStatus === 'active' ? 'activated' : 'archived'}.`);
    } catch (err) {
      reportError(err);
    }
  });

  document.getElementById('bot-flow-editor-add-node-btn')?.addEventListener('click', () => {
    document.getElementById('add-bot-flow-node-form')?.reset();
    // An Instagram flow (mc-6) offers no WhatsApp-only steps.
    const ig = state.currentFlowGraph?.channel === 'instagram';
    document.querySelectorAll('#new-bot-flow-node-type option').forEach((o) => { o.hidden = (ig ? IG_HIDDEN_NODE_TYPES : WA_HIDDEN_NODE_TYPES).has(o.value); o.disabled = o.hidden; });
    document.getElementById('new-bot-flow-node-type').value = 'send_text';
    renderNodeFields('send_text');
    document.getElementById('modal-add-bot-flow-node')?.classList.add('open');
  });

  document.getElementById('new-bot-flow-node-type')?.addEventListener('change', (e) => renderNodeFields(e.target.value));

  document.getElementById('add-bot-flow-node-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = document.getElementById('new-bot-flow-node-type').value;
    const config = collectNewNodeConfig(type);
    const windowTemplate = document.getElementById('new-bot-flow-node-window-template')?.value;
    if (windowTemplate) config.window_template = { templateName: windowTemplate };
    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/nodes`, {
        method: 'POST',
        body: JSON.stringify({ type, config })
      });
      document.getElementById('modal-add-bot-flow-node')?.classList.remove('open');
      await refreshCurrentFlowGraph();
      await refreshFlows();
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // Delegated - nodes are re-rendered on every change, so listeners attached
  // directly to them would be lost each time (same reasoning as this
  // codebase's other dynamically-rendered lists, e.g. broadcasts/contacts).
  document.getElementById('bot-flow-editor-nodes')?.addEventListener('click', async (e) => {
    const deleteNodeBtn = e.target.closest('.delete-flow-node-btn');
    const setEntryBtn = e.target.closest('.set-entry-node-btn');
    const addEdgeBtn = e.target.closest('.add-flow-edge-btn');
    const deleteEdgeBtn = e.target.closest('.delete-flow-edge-btn');
    const moveEdgeBtn = e.target.closest('.move-flow-edge-btn:not([disabled])');

    try {
      if (moveEdgeBtn) {
        const edge = state.currentFlowGraph.edges.find(x => x.id === moveEdgeBtn.dataset.edgeId);
        // Same filter as renderFlowEditor's reorderableEdges - the array is
        // already in display/priority order (the API returns edges
        // pre-sorted per flowEdgesRepo's default-last/priority/created_at
        // ordering), so no client-side re-sort is needed here.
        const siblings = state.currentFlowGraph.edges.filter(x => x.from_node_id === edge.from_node_id && x.condition_type !== 'default');
        const idx = siblings.findIndex(x => x.id === edge.id);
        const swapIdx = moveEdgeBtn.dataset.direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= siblings.length) return;
        const other = siblings[swapIdx];
        await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/edges/${edge.id}`, { method: 'PATCH', body: JSON.stringify({ priority: other.priority }) });
        await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/edges/${other.id}`, { method: 'PATCH', body: JSON.stringify({ priority: edge.priority }) });
        await refreshCurrentFlowGraph();
      } else if (deleteNodeBtn) {
        await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/nodes/${deleteNodeBtn.dataset.nodeId}`, { method: 'DELETE' });
        await refreshCurrentFlowGraph();
      } else if (setEntryBtn) {
        await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}`, {
          method: 'PATCH', body: JSON.stringify({ entry_node_id: setEntryBtn.dataset.nodeId })
        });
        await refreshCurrentFlowGraph();
      } else if (addEdgeBtn) {
        const nodeId = addEdgeBtn.dataset.nodeId;
        const node = findNode(nodeId);
        const otherNodes = state.currentFlowGraph.nodes.filter(n => n.id !== nodeId);
        // A branch always needs a target - with only this one node in the
        // flow so far, "Go to node" would render as an empty <select> with
        // nothing to pick (reported live as a "checklist not showing up"
        // UI error). Catch it here with a clear message instead of opening
        // a modal with a broken-looking empty dropdown.
        if (otherNodes.length === 0) {
          showToast('Add another node first - a branch needs somewhere to go.');
          return;
        }
        const legalTypes = flowEdgeTypesFor(node);
        document.getElementById('add-bot-flow-edge-form').dataset.fromNodeId = nodeId;
        document.getElementById('new-bot-flow-edge-condition-type').innerHTML = legalTypes.map(t => `<option value="${t}">${escapeHtml(flowEdgeTypeLabel(node.type, t))}</option>`).join('');
        document.getElementById('new-bot-flow-edge-to-node').innerHTML = otherNodes
          .map(n => `<option value="${n.id}">${flowNodeLabel(n)}: ${nodeConfigSummary(n).slice(0, 40)}</option>`).join('');
        toggleEdgeValueField();
        document.getElementById('modal-add-bot-flow-edge')?.classList.add('open');
      } else if (deleteEdgeBtn) {
        await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/edges/${deleteEdgeBtn.dataset.edgeId}`, { method: 'DELETE' });
        await refreshCurrentFlowGraph();
      }
    } catch (err) {
      reportError(err);
    }
  });

  function toggleEdgeValueField() {
    const type = document.getElementById('new-bot-flow-edge-condition-type').value;
    const group = document.getElementById('new-bot-flow-edge-value-group');
    const label = document.getElementById('new-bot-flow-edge-value-label');
    const fromType = findNode(document.getElementById('add-bot-flow-edge-form').dataset.fromNodeId)?.type;
    if (type === 'button_id') {
      group.style.display = '';
      label.textContent = fromType === 'send_list' ? 'Option (type the exact option title)' : 'Button (pick the exact button title from the source node)';
    } else if (type === 'path') {
      group.style.display = '';
      label.textContent = fromType === 'ai_step' ? 'Outcome (type the outcome name)' : 'Path (type the path name)';
    } else if (type === 'keyword') {
      group.style.display = '';
      label.textContent = 'Keyword (exact match, not case-sensitive)';
    } else {
      group.style.display = 'none';
      // Hiding the field doesn't clear it - without this, a value typed for
      // a button_id/keyword edge earlier in the same modal session would
      // silently ride along on a later 'always'/'default'/'timeout' edge
      // (harmless functionally, since those condition_types never read
      // condition_value, but confusing in the edge list display).
      document.getElementById('new-bot-flow-edge-condition-value').value = '';
    }
  }
  document.getElementById('new-bot-flow-edge-condition-type')?.addEventListener('change', toggleEdgeValueField);

  document.getElementById('add-bot-flow-edge-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fromNodeId = e.target.dataset.fromNodeId;
    const conditionType = document.getElementById('new-bot-flow-edge-condition-type').value;
    const conditionValue = document.getElementById('new-bot-flow-edge-condition-value').value.trim();
    const toNodeId = document.getElementById('new-bot-flow-edge-to-node').value;

    // button_id edges must carry the button's stable id, not its title -
    // resolve the typed title back to the id from the source node's config
    // (see flow_edges.condition_value's schema comment for why).
    let value = conditionValue;
    if (conditionType === 'button_id') {
      const fromNode = findNode(fromNodeId);
      const isList = fromNode?.type === 'send_list';
      const match = ((isList ? fromNode.config.rows : fromNode?.config?.buttons) || []).find(b => b.title.toLowerCase() === conditionValue.toLowerCase());
      if (!match) { showToast(`No ${isList ? 'option' : 'button'} titled "${conditionValue}" on this node.`); return; }
      value = match.id;
    } else if (conditionType === 'path') {
      const match = (findNode(fromNodeId)?.config?.paths || []).find(p => p.label.toLowerCase() === conditionValue.toLowerCase());
      if (!match) { showToast(`No ${findNode(fromNodeId)?.type === 'ai_step' ? 'outcome' : 'path'} named "${conditionValue}" on this step.`); return; }
      value = match.id;
    }

    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await authFetch(`/api/automation-flows/${state.currentFlowGraph.id}/edges`, {
        method: 'POST',
        body: JSON.stringify({
          from_node_id: fromNodeId, to_node_id: toNodeId, condition_type: conditionType,
          ...(value ? { condition_value: value } : {}),
        })
      });
      document.getElementById('modal-add-bot-flow-edge')?.classList.remove('open');
      await refreshCurrentFlowGraph();
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

  // --- Website List Removal ---
  document.getElementById('website-list')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.remove-website-btn');
    if (btn) btn.closest('div[style*="display: flex"]')?.remove();
  });

  // --- WhatsApp Channel Inner Tabs ---
  const innerTabBtns = document.querySelectorAll('.inner-tab-btn');
  innerTabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      // Scoped to the button's own section: WhatsApp and Developer both use
      // inner tabs, and toggling every panel on the page used to blank the
      // other section's active panel.
      const scope = btn.closest('.sec-content-view') || document;
      scope.querySelectorAll('.inner-tab-btn').forEach(b => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
        b.tabIndex = on ? 0 : -1;
      });
      scope.querySelectorAll('.inner-tab-panel').forEach(panel => {
        panel.classList.toggle('active', panel.id === `inner-tab-${btn.dataset.innerTab}`);
      });
      refreshIcons();
    });
  });

  document.getElementById('refresh-reports-btn')?.addEventListener('click', async () => {
    const activeRepKey = document.querySelector('[data-rep-view].active')?.dataset.repView;
    if (activeRepKey === 'tags') await renderTagAnalytics();
    else if (activeRepKey === 'campaign') await renderCampaignAnalytics();
    else if (activeRepKey === 'sla') await renderSlaAnalytics();
    else if (activeRepKey === 'cost') await renderMetaCost();
    else if (activeRepKey === 'templates') await renderTemplateInsights();
    else await renderMessageAnalytics();
    showToast('Report data refreshed');
  });

  // --- Hub API Keys (Settings > Developer) ---
  // The raw key value is never retrievable after creation - api_keys.key_hash
  // is a one-way hash (server/src/repositories/apiKeysRepo.js) and the
  // plaintext key is only ever shown once, in the response to the request
  // that just created it (POST /api/api-keys, build plan Phase 4 - added
  // specifically so a client can self-serve a key named "Zapier" without
  // contacting support; see server/src/routes/apiKeys.js's module comment).
  function apiKeyStatusBadge(key) {
    return key.revoked_at
      ? '<span class="badge badge-neutral">Revoked</span>'
      : '<span class="badge badge-success">Active</span>';
  }

  // Connected partner apps (build-docs/features/partner-connect.md), shown in
  // Settings > Developer and on the API-only page. Owner/Admin may disconnect.
  async function renderConnectedApps(listEl, cardEl) {
    if (!listEl) return;
    let apps;
    try { apps = await authFetch('/api/partner/connections'); } catch { apps = []; }
    cardEl.hidden = !apps.length;
    const canDisconnect = state.actorRole === 'Owner' || state.actorRole === 'Admin';
    listEl.innerHTML = apps.map((a) => `
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">${escapeHtml(a.name)}</div>
          <div class="list-row-sub">Connected ${esc(new Date(a.connected_at).toLocaleDateString())}</div>
        </div>
        ${canDisconnect ? `<button type="button" class="btn-secondary btn-sm" data-disconnect-partner="${esc(a.partner)}" data-partner-name="${esc(a.name)}">Disconnect</button>` : ''}
      </div>`).join('');
    listEl.querySelectorAll('[data-disconnect-partner]').forEach((btn) => btn.addEventListener('click', () => {
      const name = btn.dataset.partnerName;
      showConfirm({
        title: `Disconnect ${name}?`,
        body: `${escapeHtml(name)} will stop sending WhatsApp messages and receiving your messages and leads straight away. You can connect again from ${escapeHtml(name)}.`,
        confirmLabel: 'Disconnect',
        onConfirm: async () => {
          try {
            await authFetch(`/api/partner/connections/${encodeURIComponent(btn.dataset.disconnectPartner)}`, { method: 'DELETE' });
            showToast(`${name} disconnected.`, 'success');
            renderConnectedApps(listEl, cardEl);
          } catch (err) { reportError(err); throw err; }
        },
      });
    }));
  }

  async function renderApiKeysManager() {
    const tbody = document.getElementById('api-keys-table-body');
    const errorEl = document.getElementById('api-keys-error');
    if (!tbody) return;
    if (errorEl) errorEl.hidden = true;

    try {
      const keys = await authFetch('/api/api-keys');
      const activeCount = keys.filter((k) => !k.revoked_at).length;

      if (!keys.length) {
        tbody.innerHTML = analyticsEmptyRow(5, 'No API keys yet', 'Click “New API Key” below to create one.');
        return;
      }

      tbody.innerHTML = keys.map((k) => {
        const isOnlyActiveKey = !k.revoked_at && activeCount <= 1;
        const lockTitle = 'This is your only active key. Contact support to add a replacement before removing this one.';
        const revokeBtn = k.revoked_at ? '' : `<button class="btn-secondary btn-sm" data-revoke-key="${esc(k.id)}" ${isOnlyActiveKey ? `disabled title="${esc(lockTitle)}"` : ''}>Revoke</button>`;
        const deleteBtn = `<button class="btn-secondary btn-sm" data-delete-key="${esc(k.id)}" ${isOnlyActiveKey ? `disabled title="${esc(lockTitle)}"` : ''}>Remove</button>`;
        const lockNote = isOnlyActiveKey
          ? `<tr class="api-keys-lock-note"><td colspan="5">${escapeHtml(lockTitle)}</td></tr>`
          : '';
        return `
          <tr>
            <td class="analytics-name">${escapeHtml(k.app_name)}</td>
            <td>${apiKeyStatusBadge(k)}</td>
            <td>${k.last_used_at ? esc(new Date(k.last_used_at).toLocaleDateString()) : 'Never'}</td>
            <td>${esc((k.created_at || '').slice(0, 10))}</td>
            <td class="api-key-actions">${revokeBtn}${deleteBtn}</td>
          </tr>
          ${lockNote}
        `;
      }).join('');
      refreshIcons();
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message;
        errorEl.hidden = false;
      }
    }
  }

  document.getElementById('new-api-key-btn')?.addEventListener('click', () => {
    showPrompt({
      title: 'Create an API key',
      label: 'Name this key (e.g. "Zapier") so you can recognize it later:',
      placeholder: 'Zapier',
      confirmLabel: 'Create',
      onConfirm: async (appName) => {
        try {
          const created = await authFetch('/api/api-keys', { method: 'POST', body: JSON.stringify({ app_name: appName }) });
          const revealEl = document.getElementById('new-api-key-reveal');
          const valueEl = document.getElementById('new-api-key-value');
          if (revealEl && valueEl) {
            valueEl.value = created.key;
            revealEl.hidden = false;
          }
          showToast('API key created');
          renderApiKeysManager();
        } catch (err) {
          reportError(err);
        }
      },
    });
  });

  document.getElementById('copy-new-api-key-btn')?.addEventListener('click', () => {
    const valueEl = document.getElementById('new-api-key-value');
    if (!valueEl) return;
    navigator.clipboard.writeText(valueEl.value)
      .then(() => showToast('API key copied to clipboard'))
      .catch(() => showToast('Could not copy - clipboard permission denied'));
  });

  document.getElementById('api-keys-table-body')?.addEventListener('click', async (e) => {
    const revokeBtn = e.target.closest('[data-revoke-key]');
    const deleteBtn = e.target.closest('[data-delete-key]');

    if (revokeBtn && !revokeBtn.disabled) {
      showConfirm({
        title: 'Revoke this API key?',
        body: 'Any integration (including an MCP/Claude connection) using it will stop working immediately.',
        confirmLabel: 'Revoke',
        onConfirm: async () => {
          try {
            await authFetch(`/api/api-keys/${revokeBtn.dataset.revokeKey}/revoke`, { method: 'POST' });
            showToast('API key revoked');
            renderApiKeysManager();
          } catch (err) {
            reportError(err);
          }
        },
      });
    } else if (deleteBtn && !deleteBtn.disabled) {
      showConfirm({
        title: 'Remove this API key?',
        body: 'This cannot be undone.',
        confirmLabel: 'Remove',
        onConfirm: async () => {
          try {
            await authFetch(`/api/api-keys/${deleteBtn.dataset.deleteKey}`, { method: 'DELETE' });
            showToast('API key removed');
            renderApiKeysManager();
          } catch (err) {
            reportError(err);
          }
        },
      });
    }
  });

  // "Connect to Claude" MCP config snippet - WASI_API_BASE_URL is this
  // instance's own backend origin (same logic as API_BASE above: split
  // origin only in local dev, same-origin everywhere else), since that's
  // exactly the base URL an MCP server needs to reach this account's Hub
  // API. The key value itself is deliberately left as a placeholder - see
  // renderApiKeysManager's comment for why it can never be pre-filled here.
  function renderMcpConfigSnippet() {
    const el = document.getElementById('mcp-config-snippet');
    if (!el) return;
    const backendOrigin = API_BASE || location.origin;
    el.textContent = JSON.stringify({
      mcpServers: {
        wasi: {
          command: 'npx',
          // Only ever the @sirahdigital scope on npm: @wasi/mcp-server is
          // not ours (build-docs/features/hub-api-media-messages.md).
          args: ['-y', '@sirahdigital/wasi-mcp-server'],
          env: {
            WASI_API_KEY: 'your-api-key-here',
            WASI_API_BASE_URL: backendOrigin,
          },
        },
      },
    }, null, 2);
  }

  document.getElementById('copy-mcp-config-btn')?.addEventListener('click', () => {
    const el = document.getElementById('mcp-config-snippet');
    if (!el) return;
    navigator.clipboard.writeText(el.textContent)
      .then(() => showToast('MCP config copied to clipboard'))
      .catch(() => showToast('Could not copy - clipboard permission denied'));
  });

  // API Docs card (Settings > Developer) - a self-serve curl sample for a
  // client's own CRM/backend to call the Hub API directly, mirroring
  // crm-integration-guide.md's own example. client_id is pre-filled from the
  // logged-in account (safe, not a secret); the key itself is a placeholder,
  // same reasoning as renderMcpConfigSnippet above.
  async function renderApiDocsSnippet() {
    const baseUrlEl = document.getElementById('api-docs-base-url');
    const curlEl = document.getElementById('api-docs-curl-snippet');
    if (!curlEl) return;
    const backendOrigin = API_BASE || location.origin;
    if (baseUrlEl) baseUrlEl.textContent = backendOrigin;
    const clientId = state.user?.id || '<your-client-id>';
    curlEl.textContent = [
      `curl -X POST ${backendOrigin}/api/v1/messages \\`,
      `  -H "Authorization: Bearer wasi_..." \\`,
      `  -H "Content-Type: application/json" \\`,
      `  -d '{`,
      `    "client_id": "${clientId}",`,
      `    "to": "91XXXXXXXXXX",`,
      `    "type": "template",`,
      `    "template": "order_shipped",`,
      `    "params": { "1": "Priya", "2": "#4821" }`,
      `  }'`,
    ].join('\n');

    // WABA ID isn't a secret, Meta's own id for the connected WhatsApp
    // Business Account - not returned by /api/v1/account (deliberately,
    // see apiV1Account.js's comment) but needed by an integrator wiring up
    // webhook routing ahead of time, since it's stamped onto every
    // forwarded event (routes/metaWebhook.js's enqueueForwards). Previously
    // only visible from the admin panel's Client Detail page - a real gap.
    const wabaIdEl = document.getElementById('api-docs-waba-id');
    if (wabaIdEl) {
      wabaIdEl.textContent = 'Loading…';
      try {
        const status = await authFetch('/api/onboarding/whatsapp/status');
        wabaIdEl.textContent = status?.waba?.waba_id || 'Not connected yet';
      } catch (err) {
        wabaIdEl.textContent = 'Unavailable';
      }
    }
  }

  document.getElementById('copy-api-docs-curl-btn')?.addEventListener('click', () => {
    const el = document.getElementById('api-docs-curl-snippet');
    if (!el) return;
    navigator.clipboard.writeText(el.textContent)
      .then(() => showToast('curl example copied to clipboard'))
      .catch(() => showToast('Could not copy - clipboard permission denied'));
  });

  // The raw secret is only ever held here, in memory, for the one render
  // right after a create/regenerate response - never written into the
  // #webhook-secret-display input's value (that field only ever shows the
  // masked form), so it can't leak via view-source/inspect element.
  function renderWebhookSecretField(webhook, revealedSecret) {
    const secretDisplay = document.getElementById('webhook-secret-display');
    const copyBtn = document.getElementById('copy-webhook-secret-btn');
    const regenBtn = document.getElementById('regenerate-webhook-secret-btn');
    const hint = document.getElementById('webhook-secret-hint');
    if (!secretDisplay) return;

    if (!webhook || !webhook.has_secret) {
      secretDisplay.value = 'Save a URL to generate one';
      copyBtn.hidden = true;
      regenBtn.hidden = true;
      hint.textContent = '';
      return;
    }

    secretDisplay.value = '•'.repeat(8) + (webhook.secret_last4 || '????');
    regenBtn.hidden = false;
    regenBtn.onclick = () => regenerateWebhookSecret();

    if (revealedSecret) {
      copyBtn.hidden = false;
      copyBtn.onclick = () => {
        navigator.clipboard.writeText(revealedSecret)
          .then(() => showToast('Secret copied to clipboard'))
          .catch(() => showToast('Could not copy - clipboard permission denied'));
      };
      hint.textContent = "New secret generated - copy it now, it won't be shown again.";
    } else {
      copyBtn.hidden = true;
      hint.textContent = 'Only the last 4 characters are shown after generation. Regenerate to get a fresh copyable secret.';
    }
  }

  // Mirrors server/src/utils/webhookEvents.js's WEBHOOK_EVENT_TYPES - no
  // endpoint exposes this list, so it's kept in sync by hand (same approach
  // admin/app.js's HUB_FORWARD_EVENTS already takes); the server's zod
  // schema is the actual source of truth and will reject anything else.
  const CLIENT_WEBHOOK_EVENTS = [
    { value: 'message.received', label: 'Message received (a customer’s reply)' },
    { value: 'message.status', label: 'Message status (sent / delivered / read / failed)' },
    { value: 'message.undelivered', label: 'Login code not delivered (phone not reached in time)' },
    { value: 'message_template_status_update', label: 'Template status update (approved / rejected)' },
    { value: 'account_update', label: 'Account update' },
    { value: 'lead.received', label: 'New lead from a Facebook / Instagram lead form' },
  ];

  function renderWebhookEventsFieldset(checkedEvents) {
    const fieldset = document.getElementById('webhook-events-fieldset');
    if (!fieldset) return;
    // Default to every event checked on first setup (no saved config yet) -
    // the alternative, defaulting to none, is what produced the "events:
    // Required" save failure this fieldset exists to fix.
    const checked = checkedEvents && checkedEvents.length ? checkedEvents : CLIENT_WEBHOOK_EVENTS.map((e) => e.value);
    fieldset.innerHTML = CLIENT_WEBHOOK_EVENTS.map((e) => `
      <label class="hub-event-label">
        <input type="checkbox" data-webhook-event value="${esc(e.value)}" ${checked.includes(e.value) ? 'checked' : ''}>
        <span>${esc(e.label)}</span>
      </label>
    `).join('');
  }

  async function renderClientWebhook() {
    const urlInput = document.getElementById('webhook-url-input');
    if (!urlInput) return;
    try {
      const webhook = await authFetch('/api/client-webhook');
      if (webhook) {
        urlInput.value = webhook.callback_url || '';
        renderWebhookSecretField(webhook, null);
        renderWebhookEventsFieldset(webhook.events || []);
        setWebhookMode('read', webhook);
      } else {
        renderWebhookEventsFieldset([]);
        setWebhookMode('edit', null);
      }
    } catch (err) {
      reportError(err);
    }
  }

  // Configured webhook: show a read-only summary first; Edit reveals the
  // unchanged form. Unconfigured: the form is the page.
  let lastSavedWebhook = null;
  function setWebhookMode(mode, webhook) {
    const card = document.getElementById('webhook-status-card');
    const form = document.getElementById('webhook-form-card');
    const cancel = document.getElementById('cancel-webhook-edit-btn');
    if (!card || !form) return;
    if (webhook) lastSavedWebhook = webhook;
    const saved = lastSavedWebhook;
    if (cancel) cancel.hidden = !(mode === 'edit' && saved);
    if (mode === 'read' && saved) {
      const labels = CLIENT_WEBHOOK_EVENTS.filter((e) => (saved.events || []).includes(e.value)).map((e) => e.label.split(' (')[0]);
      card.innerHTML = `
        <div class="channel-info-left">
          <div class="wa-icon-circle"><i data-lucide="webhook"></i></div>
          <div class="webhook-status-main">
            <div class="channel-name">Sending ${labels.length} event${labels.length === 1 ? '' : 's'}</div>
            <div class="channel-meta webhook-status-url" title="${attrEscape(saved.callback_url)}">${esc(saved.callback_url)}</div>
            <div class="webhook-event-chips">${labels.map((l) => `<span class="badge badge-neutral">${esc(l)}</span>`).join('')}</div>
          </div>
        </div>
        <div class="webhook-status-actions">
          <span class="badge badge-success">Active</span>
          <button type="button" class="btn-secondary btn-auto" id="edit-webhook-btn"><i data-lucide="pencil" class="icon-14"></i> Edit</button>
        </div>`;
      card.hidden = false;
      form.hidden = true;
      if (window.lucide) lucide.createIcons();
      document.getElementById('edit-webhook-btn')?.addEventListener('click', () => {
        setWebhookMode('edit');
        document.getElementById('webhook-url-input')?.focus();
      });
    } else {
      card.hidden = true;
      form.hidden = false;
    }
  }
  document.getElementById('cancel-webhook-edit-btn')?.addEventListener('click', () => {
    if (!lastSavedWebhook) return;
    document.getElementById('webhook-url-input').value = lastSavedWebhook.callback_url || '';
    renderWebhookEventsFieldset(lastSavedWebhook.events || []);
    renderWebhookSecretField(lastSavedWebhook, null);
    setWebhookMode('read');
  });

  function regenerateWebhookSecret() {
    showConfirm({
      title: 'Regenerate the webhook signing secret?',
      body: 'The current secret will stop verifying immediately - update your endpoint with the new one before relying on it again.',
      confirmLabel: 'Regenerate',
      onConfirm: async () => {
        try {
          const saved = await authFetch('/api/client-webhook/regenerate-secret', { method: 'POST' });
          renderWebhookSecretField(saved, saved.secret);
          showToast('Webhook secret regenerated');
        } catch (err) {
          reportError(err);
        }
      },
    });
  }

  document.getElementById('save-webhook-btn')?.addEventListener('click', async () => {
    const url = document.getElementById('webhook-url-input')?.value.trim();
    if (!url) return showToast('Enter a webhook URL first.');
    const events = [...document.querySelectorAll('#webhook-events-fieldset input[data-webhook-event]:checked')].map((el) => el.value);
    if (!events.length) return showToast('Pick at least one event to send.');
    try {
      const saved = await authFetch('/api/client-webhook', { method: 'POST', body: JSON.stringify({ callback_url: url, events }) });
      // saved.secret is only present the very first time a secret is
      // generated for this client - every later save/reload only returns
      // the masked form (see server/src/routes/clientWebhook.js).
      renderWebhookSecretField(saved, saved.secret || null);
      renderWebhookEventsFieldset(saved.events || events);
      // A freshly generated secret is only shown in the form, once - stay
      // there so it can be copied; otherwise go back to the summary.
      lastSavedWebhook = saved;
      setWebhookMode(saved.secret ? 'edit' : 'read');
      showToast('Webhook settings saved');
    } catch (err) {
      reportError(err);
    }
  });

  // --- Contacts Import CSV ---
  // PLAN.md item 6, with the column-choice window from
  // build-docs/features/csv-import-mapping.md.
  document.getElementById('import-contacts-csv-btn')?.addEventListener('click', () => {
    document.getElementById('import-contacts-csv-file').click();
  });

  let pendingImportFile = null;

  async function runContactsImport(file, { mapping, tagAll, updateExisting, optInConfirmed, optInMethod, allRowsOptedIn, optInNote } = {}) {
    const status = document.getElementById('import-contacts-csv-status');
    setTone(status, 'muted');
    status.textContent = 'Importing…';
    try {
      const form = new FormData();
      form.append('file', file);
      if (mapping) form.append('mapping', JSON.stringify(mapping));
      if (tagAll) form.append('tagAll', tagAll);
      if (updateExisting) form.append('updateExisting', 'true');
      if (optInConfirmed) {
        form.append('optInConfirmed', 'true');
        form.append('optInMethod', optInMethod);
        if (optInNote) form.append('optInNote', optInNote);
      }
      if (allRowsOptedIn) form.append('allRowsOptedIn', 'true');
      const report = await authFetch('/api/contacts/import', { method: 'POST', body: form });
      await refreshContacts();
      renderContacts();
      // report.errors can be non-empty (e.g. an ignored "tags" column) even
      // when failedCount is 0 - every row succeeded, but there's still
      // something the user should see, not silently dropped either place.
      const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      let summary = `Imported ${plural(report.importedCount, 'contact')}` +
        (report.importedCount ? ` (${[report.added && `${report.added} new`, report.updated && `${report.updated} already in Wasi`].filter(Boolean).join(', ')})` : '') +
        (report.failedCount > 0 ? `, ${report.failedCount} rejected` : '') + '.' + codeAddedNote(report.codeAdded) +
        (report.namesUpdated ? ` ${plural(report.namesUpdated, 'name')} updated from the file.` : '') +
        (tagAll && report.importedCount ? ` Everyone in the file tagged "${tagAll}".` : '') +
        (report.fieldsCreated?.length ? ` New contact field${report.fieldsCreated.length === 1 ? '' : 's'}: ${report.fieldsCreated.join(', ')}.` : '') +
        (report.fieldValuesSet ? ` ${plural(report.fieldValuesSet, 'field value')} saved.` : '');
      if (report.optIn) {
        summary += ` ${report.optIn.updated} marked opted in` +
          (report.optIn.alreadyOptedIn ? `, ${report.optIn.alreadyOptedIn} already opted in` : '') +
          (report.optIn.skippedOptedOut ? `, ${report.optIn.skippedOptedOut} skipped (opted out)` : '') + '.';
      }
      setTone(status, report.failedCount > 0 || report.errors.length ? 'warning' : 'success');
      status.textContent = summary;
      appendImportNotes(status, report.errors);
    } catch (err) {
      setTone(status, 'danger');
      status.textContent = `Import failed: ${err.message}`;
    }
  }

  // Consent hardening Phase 3 - a CSV import that wants to mark anyone
  // opted in needs the same explicit method+statement confirmation every
  // other opt-in path already requires (CLAUDE.md's approved decision).
  // Importing without opting anyone in needs none of this.
  // The import window (build-docs/features/csv-import-mapping.md): the file
  // goes to /import/preview, which reads the header and guesses what each
  // column is; the person confirms or changes each "Use as" choice. Choices
  // are remembered per set of column headers, so the same CRM export maps
  // itself next time. Built with DOM nodes, never innerHTML: headers and
  // sample cells come from the uploaded file.
  let pendingImportColumns = [];
  const importMapKey = (columns) => `wasi-import-map:${columns.map((c) => c.header).join('|')}`;

  function importChoiceOptions(select, canCreate) {
    const add = (parent, value, label) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = label;
      parent.append(o);
    };
    add(select, 'skip', "Don't import");
    add(select, 'name', 'Name');
    add(select, 'phone', 'Phone number');
    add(select, 'tags', 'Tags');
    add(select, 'opt_in', 'Opt-in (yes / no)');
    if (state.contactAttributes.length) {
      const group = document.createElement('optgroup');
      group.label = 'Contact fields';
      state.contactAttributes.forEach((a) => add(group, `field:${a.id}`, a.name));
      select.append(group);
    }
    if (canCreate) add(select, 'new', 'New contact field…');
  }

  function renderImportMapping(preview, file) {
    const canCreate = state.actorRole !== 'Agent';
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(importMapKey(preview.columns)) || '{}'); } catch { saved = {}; }
    const body = document.getElementById('import-csv-map-body');
    body.replaceChildren();
    pendingImportColumns = preview.columns.map((col) => {
      const tr = document.createElement('tr');
      const th = document.createElement('th');
      th.scope = 'row';
      th.textContent = col.header || `Column ${col.index + 1}`;
      const sample = document.createElement('td');
      sample.className = 'import-map-sample';
      sample.textContent = col.samples.join(' · ') || '(empty)';
      const td = document.createElement('td');
      const select = document.createElement('select');
      select.className = 'form-input';
      select.setAttribute('aria-label', `Use the column "${th.textContent}" as`);
      importChoiceOptions(select, canCreate);
      const newName = document.createElement('input');
      newName.className = 'form-input mt-2';
      newName.maxLength = 60;
      newName.setAttribute('aria-label', `Name of the new contact field for "${th.textContent}"`);
      newName.value = col.fieldName || '';
      const guess = col.guess === 'field' ? `field:${col.attributeId}` : col.guess === 'new' && !canCreate ? 'skip' : col.guess;
      const remembered = saved[col.header];
      const choice = remembered && [...select.options].some((o) => o.value === remembered.use) ? remembered.use : guess;
      select.value = [...select.options].some((o) => o.value === choice) ? choice : 'skip';
      if (remembered?.newName && select.value === 'new') newName.value = remembered.newName;
      const syncNew = () => { newName.hidden = select.value !== 'new'; };
      select.addEventListener('change', () => { syncNew(); document.getElementById('import-csv-map-error').hidden = true; });
      syncNew();
      td.append(select, newName);
      tr.append(th, sample, td);
      body.append(tr);
      return { col, select, newName };
    });
    document.getElementById('modal-import-contacts-csv-filename').textContent =
      `${file.name} · ${preview.rowCount} row${preview.rowCount === 1 ? '' : 's'}`;
  }

  // Reads the window into the mapping the server takes, or an error to show.
  function readImportMapping() {
    const mapping = { phone: null, name: null, tags: null, optIn: null, fields: [] };
    const labels = { phone: 'Phone number', name: 'Name', tags: 'Tags', optIn: 'Opt-in' };
    const seenFields = new Set();
    for (const { col, select, newName } of pendingImportColumns) {
      const use = select.value === 'opt_in' ? 'optIn' : select.value;
      if (use in labels) {
        if (mapping[use] !== null) return { error: `Only one column can be "${labels[use]}". Set the others to "Don't import".` };
        mapping[use] = col.index;
      } else if (use.startsWith('field:')) {
        const attributeId = use.slice(6);
        if (seenFields.has(attributeId)) return { error: `Two columns are set to the same contact field. Pick a different field or "Don't import" for one of them.` };
        seenFields.add(attributeId);
        mapping.fields.push({ col: col.index, attributeId });
      } else if (use === 'new') {
        const name = newName.value.trim();
        if (!name) return { error: `Give the new contact field for "${col.header}" a name.` };
        if (seenFields.has(name.toLowerCase())) return { error: `Two columns use the new field name "${name}".` };
        seenFields.add(name.toLowerCase());
        mapping.fields.push({ col: col.index, newName: name });
      }
    }
    if (mapping.phone === null) return { error: 'Choose which column has the phone number.' };
    return { mapping };
  }

  document.getElementById('import-contacts-csv-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let preview;
    try {
      const form = new FormData();
      form.append('file', file);
      preview = await authFetch('/api/contacts/import/preview', { method: 'POST', body: form });
    } catch (err) {
      reportError(err, { title: 'Could not read the file' });
      return;
    }
    pendingImportFile = file;
    renderImportMapping(preview, file);
    document.getElementById('import-csv-map-error').hidden = true;
    document.getElementById('import-csv-tag-all').value = '';
    const tagOptions = document.getElementById('import-csv-tag-options');
    tagOptions.replaceChildren(...Object.values(state.tagsById).map((t) => Object.assign(document.createElement('option'), { value: t.name })));
    document.getElementById('import-csv-update-existing').checked = true;
    document.getElementById('import-csv-opt-in-statement').textContent =
      window.consentStatement?.CONSENT_STATEMENT || 'Confirm you have permission to message these contacts.';
    document.getElementById('import-csv-opt-in-enable').checked = false;
    document.getElementById('import-csv-opt-in-fields').style.display = 'none';
    document.getElementById('import-csv-opt-in-confirm-checkbox').checked = false;
    document.getElementById('import-csv-opt-in-method').value = '';
    document.getElementById('import-csv-opt-in-all-rows').checked = false;
    document.getElementById('modal-import-contacts-csv')?.classList.add('open');
  });

  document.getElementById('import-csv-opt-in-enable')?.addEventListener('change', (e) => {
    document.getElementById('import-csv-opt-in-fields').style.display = e.target.checked ? '' : 'none';
  });

  document.getElementById('import-csv-confirm-btn')?.addEventListener('click', async () => {
    if (!pendingImportFile) return;
    const { mapping, error } = readImportMapping();
    const mapError = document.getElementById('import-csv-map-error');
    if (error) {
      mapError.textContent = error;
      mapError.hidden = false;
      return;
    }
    const optInEnabled = document.getElementById('import-csv-opt-in-enable').checked;
    if (optInEnabled) {
      const confirmed = document.getElementById('import-csv-opt-in-confirm-checkbox').checked;
      const method = document.getElementById('import-csv-opt-in-method').value;
      if (!confirmed || !method) {
        showToast('Confirm the consent statement and pick a method before importing with opt-in.');
        return;
      }
    }
    const file = pendingImportFile;
    pendingImportFile = null;
    const remember = {};
    pendingImportColumns.forEach(({ col, select, newName }) => {
      remember[col.header] = { use: select.value, ...(select.value === 'new' ? { newName: newName.value.trim() } : {}) };
    });
    try { localStorage.setItem(importMapKey(pendingImportColumns.map((c) => c.col)), JSON.stringify(remember)); } catch { /* storage full or blocked: only the memory is lost */ }
    const options = {
      mapping,
      tagAll: document.getElementById('import-csv-tag-all').value.trim(),
      updateExisting: document.getElementById('import-csv-update-existing').checked,
    };
    document.getElementById('modal-import-contacts-csv')?.classList.remove('open');
    await runContactsImport(file, optInEnabled ? {
      ...options,
      optInConfirmed: true,
      optInMethod: document.getElementById('import-csv-opt-in-method').value,
      allRowsOptedIn: document.getElementById('import-csv-opt-in-all-rows').checked,
    } : options);
  });

  // --- Contacts Export CSV ---
  // Real, not disabled - state.contacts is already loaded client-side, so
  // this needed no backend work.
  function csvField(value) {
    const s = String(value ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  document.getElementById('export-contacts-csv-btn')?.addEventListener('click', () => {
    if (!state.contacts.length) { showToast('No contacts to export.'); return; }

    const header = ['Name', 'Phone', 'Tag', 'Status', 'Opt-In', 'Created'];
    const rows = state.contacts.map(c => [
      c.name, isHiddenPhone(c.phone) ? '' : c.phone, c.tag === '-' ? '' : c.tag, c.status, c.optInStatus, c.created,
    ].map(csvField).join(','));
    const csv = [header.join(','), ...rows].join('\r\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `wasi-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  });

  // --- Analytics tabs (shared .tabs component) ---
  const repNavItems = document.querySelectorAll('[data-rep-view]');
  const repViews = document.querySelectorAll('.rep-content-view');

  function selectReportTab(repKey) {
    repNavItems.forEach(i => {
      const on = i.dataset.repView === repKey;
      i.classList.toggle('active', on);
      i.setAttribute('aria-selected', on ? 'true' : 'false');
      i.tabIndex = on ? 0 : -1;
    });
    repViews.forEach(v => { v.hidden = v.id !== `rep-view-${repKey}`; });
    if (repKey === 'message') renderMessageAnalytics();
    if (repKey === 'tags') renderTagAnalytics();
    if (repKey === 'campaign') renderCampaignAnalytics();
    if (repKey === 'sla') renderSlaAnalytics();
    if (repKey === 'cost') renderMetaCost();
    if (repKey === 'templates') renderTemplateInsights();
    refreshIcons();
  }

  repNavItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      selectReportTab(item.dataset.repView);
    });
  });

  // --- Reports: real data only ---
  // Table state helpers: skeleton while loading, an honest empty state, and
  // an error with a retry - never a silent blank table.
  function analyticsStateRow(cols, innerHtml) {
    return `<tr class="analytics-state-row"><td colspan="${cols}" class="analytics-state-cell">${innerHtml}</td></tr>`;
  }
  function analyticsLoadingRow(cols) {
    return analyticsStateRow(cols, '<span class="skeleton analytics-skeleton"></span>');
  }
  // opts.icon / opts.action ({id, label}) turn the row into the full empty
  // pattern (icon + what + why + one action) used by list pages.
  function analyticsEmptyRow(cols, title, hint, opts = {}) {
    const icon = opts.icon ? `<i data-lucide="${esc(opts.icon)}" class="empty-icon" aria-hidden="true"></i>` : '';
    const action = opts.action ? `<button type="button" class="btn-primary btn-auto" id="${esc(opts.action.id)}">${esc(opts.action.label)}</button>` : '';
    const body = `<div class="empty-title">${esc(title)}</div>${hint ? `<div>${esc(hint)}</div>` : ''}`;
    return analyticsStateRow(cols, icon || action ? `<div class="empty-state">${icon}${body}${action}</div>` : body);
  }
  function analyticsErrorRow(cols, message, retryId) {
    return analyticsStateRow(cols, `<div class="error-state"><div>${esc(message)}</div><button type="button" class="btn-secondary btn-auto" id="${retryId}">Try again</button></div>`);
  }

  // ---- Overview: Home + Analytics > Message (pro-redesign-program phase 3,
  // build-docs/features/chart-placement.md). Numbers come from
  // GET /api/analytics/daily (India-time days, unknown days null, equal
  // windows); every sentence is built from those numbers, charts.js enforces
  // the honesty rules, and values go in as text, never HTML.
  const overviewDays = { home: 30, rep: 30 };
  const shareOf = (part, whole) => window.WasiCharts.share(part, whole);
  const fmtN = (n) => Number(n || 0).toLocaleString('en-IN');
  const formatCount = fmtN; // still used by the Tags, Ad leads and other report views
  const dayLabel = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const ovPlural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : many}`;

  // "12% more than the 30 days before" - never "+infinity%", never a delta
  // against a period the account's data doesn't cover.
  function changeLine(cur, prev, days) {
    if (prev == null) return { dir: 'flat', text: 'No earlier period to compare yet' };
    if (prev === 0) return cur > 0 ? { dir: 'up', text: `New - none in the ${days} days before` } : { dir: 'flat', text: 'Same as before' };
    const pct = Math.round(((cur - prev) / prev) * 100);
    if (Math.abs(pct) < 2) return { dir: 'flat', text: 'About the same as before' };
    return { dir: pct > 0 ? 'up' : 'down', text: `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'fewer'} than the ${days} days before` };
  }
  // A share is only quoted with enough messages behind it (rule 6).
  function rateLine(count, of, prevCount, prevOf, min) {
    if (of < min) return { value: 'Not enough yet', dir: 'flat', text: `Shown once ${min} messages are sent` };
    const value = shareOf(count, of);
    if (prevOf == null || prevOf < min) return { value, dir: 'flat', text: 'No earlier period to compare yet' };
    const before = shareOf(prevCount, prevOf);
    if (before === value) return { value, dir: 'flat', text: 'Same as before' };
    return { value, dir: count / of > prevCount / prevOf ? 'up' : 'down', text: `Was ${before} before` };
  }
  function ovTile(label, value, change, spark) {
    const t = document.createElement('div');
    t.className = 'stat-tile';
    const l = document.createElement('div'); l.className = 'stat-tile-label'; l.textContent = label;
    const v = document.createElement('div'); v.className = `stat-tile-value${/\d/.test(value) ? '' : ' is-text'}`; v.textContent = value;
    const d = document.createElement('div'); d.className = `stat-delta ${change.dir}`; d.textContent = change.text;
    t.append(l, v, d);
    if (spark && spark.some((x) => x)) {
      const s = document.createElement('div'); s.className = 'stat-tile-spark';
      t.append(s);
      window.WasiCharts.sparkline(s, spark);
    }
    return t;
  }
  function chartMessage(el, text) {
    el.innerHTML = '';
    const p = document.createElement('div');
    p.className = 'chart-empty';
    p.textContent = text;
    el.append(p);
  }

  async function renderOverview(p) {
    const root = document.querySelector(`[data-overview="${p}"]`);
    if (!root || !window.WasiCharts) return null;
    const days = overviewDays[p];
    root.querySelectorAll('[data-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.days) === days)));
    const errorEl = document.getElementById(`${p}-error`);
    root.classList.add('is-refreshing'); // previous numbers stay visible while loading
    let d;
    try {
      d = await authFetch(`/api/analytics/daily?days=${days}`);
    } catch (err) {
      root.classList.remove('is-refreshing');
      document.getElementById(`${p}-error-text`).textContent = err.message || 'Couldn’t load these numbers.';
      errorEl.hidden = false;
      return null;
    }
    root.classList.remove('is-refreshing');
    errorEl.hidden = true;
    const cur = d.totals.current;
    const prev = d.totals.previous;

    const kpis = document.getElementById(`${p}-kpis`);
    kpis.innerHTML = '';
    const del = rateLine(cur.delivered, cur.sent, prev && prev.delivered, prev && prev.sent, d.minSample);
    const seen = rateLine(cur.seen, cur.sent, prev && prev.seen, prev && prev.sent, d.minSample);
    kpis.append(
      ovTile('Messages sent', fmtN(cur.sent), changeLine(cur.sent, prev && prev.sent, days), d.series.map((s) => s.sent)),
      ovTile('Delivered ✓✓', del.value, del),
      ovTile('Seen (blue ticks)', seen.value, seen),
      ovTile('Messages from customers', fmtN(cur.received), changeLine(cur.received, prev && prev.received, days)),
      ovTile('New contacts', fmtN(cur.newContacts), changeLine(cur.newContacts, prev && prev.newContacts, days)),
    );

    const known = d.series.filter((s) => s.known);
    const sentAnswer = document.getElementById(`${p}-answer-sent`);
    const sentChart = document.getElementById(`${p}-chart-sent`);
    if (!known.length) {
      sentAnswer.textContent = 'Nothing to show yet.';
      chartMessage(sentChart, 'Connect WhatsApp and send your first message - this chart fills in from that day.');
    } else {
      let busiest = null;
      known.forEach((s) => { if (s.sent > 0 && (!busiest || s.sent > busiest.sent)) busiest = s; });
      sentAnswer.textContent = `You sent ${ovPlural(cur.sent, 'message', 'messages')} in the last ${days} days.`
        + (busiest ? ` Your busiest day was ${dayLabel(busiest.date)}.` : '');
      window.WasiCharts.mount(sentChart, 'line', {
        title: 'Messages sent each day', labels: d.series.map((s) => dayLabel(s.date)), partialLast: true, area: true,
        annotateMax: busiest ? 'Busiest' : null, series: [{ name: 'Messages sent', values: d.series.map((s) => s.sent) }],
      });
    }

    const jAnswer = document.getElementById(`${p}-answer-journey`);
    const jChart = document.getElementById(`${p}-chart-journey`);
    if (!cur.sent) {
      jAnswer.textContent = 'Nothing sent in this period yet.';
      chartMessage(jChart, 'Once you send messages, this shows how many were delivered and seen.');
    } else {
      if (cur.sent < d.minSample) {
        jAnswer.textContent = `Only ${ovPlural(cur.sent, 'message', 'messages')} sent so far - too few to judge yet.`;
      } else {
        const delivered = cur.delivered / cur.sent >= 0.95 ? 'Almost all were delivered' : `${shareOf(cur.delivered, cur.sent)} were delivered`;
        jAnswer.textContent = `${delivered}, and ${shareOf(cur.seen, cur.sent)} were seen.`;
      }
      window.WasiCharts.mount(jChart, 'journey', {
        title: 'What happened to your messages',
        steps: [
          { name: 'Sent', value: cur.sent },
          { name: 'Delivered ✓✓', hint: 'Reached the customer’s phone', value: cur.delivered },
          { name: 'Seen (blue ticks)', hint: 'Some people hide blue ticks, so this can be higher', value: cur.seen },
        ],
        problem: { text: 'could not be delivered', value: cur.failed },
        showShares: cur.sent >= d.minSample,
      });
    }
    return d;
  }

  // Analytics > Message: the overview plus why messages failed.
  async function renderMessageAnalytics() {
    await renderOverview('rep');
    const answer = document.getElementById('rep-answer-failures');
    const chart = document.getElementById('rep-chart-failures');
    if (!answer || !chart) return;
    try {
      const f = await authFetch(`/api/analytics/failures?days=${overviewDays.rep}`);
      if (!f.total) {
        answer.textContent = `Nothing failed in the last ${f.days} days.`;
        chartMessage(chart, 'When a message can’t be delivered, the reason shows here in plain words.');
        return;
      }
      const top = f.reasons[0];
      answer.textContent = `${ovPlural(f.total, 'message', 'messages')} could not be delivered. The most common reason: ${top.reason.replace(/\.$/, '')}.`;
      window.WasiCharts.mount(chart, 'bars', {
        title: 'Why messages could not be delivered', valueLabel: 'Messages',
        items: f.reasons.slice(0, 6).map((r) => ({ name: r.reason, value: r.count })),
      });
    } catch (err) {
      answer.textContent = '';
      chartMessage(chart, err.message || 'Couldn’t load failure reasons.');
    }
  }

  // ---- Home: "Needs you now" (everyone), then the overview, the sending
  // limit and recent campaigns (Admin/Manager - Agents see only their work).
  function attentionItem(icon, text, actionLabel, onClick, tone) {
    const row = document.createElement('div');
    row.className = `attention-item${tone ? ` is-${tone}` : ''}`;
    const i = document.createElement('i'); i.setAttribute('data-lucide', icon);
    const t = document.createElement('span'); t.className = 'attention-text'; t.textContent = text;
    const b = document.createElement('button'); b.type = 'button'; b.className = 'btn-secondary btn-sm'; b.textContent = actionLabel;
    b.addEventListener('click', onClick);
    row.append(i, t, b);
    return row;
  }
  // One of the two big leaves: a count, what it counts, and the queue it opens.
  function attentionTile(kind, count, text, queue) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `now-tile ${kind}${count ? '' : ' is-zero'}`;
    const number = document.createElement('b'); number.textContent = fmtN(count);
    if (number.textContent.length > 3) number.className = 'is-long';
    const label = document.createElement('span'); label.textContent = text;
    const go = document.createElement('span'); go.className = 'now-go'; go.textContent = 'Open';
    b.append(number, ' ', label, ' ', go);
    b.addEventListener('click', () => openChatQueue(queue));
    return b;
  }
  // The customers behind the numbers: who needs a person first, then the newest.
  const NEXT_SHOWN = 4;
  function nextInLine(chats) {
    const box = document.createElement('div');
    box.className = 'now-next';
    const title = document.createElement('p'); title.className = 'now-next-title'; title.textContent = 'Next in line';
    const ul = document.createElement('ul');
    [...chats].sort((a, b) => Boolean(b.aiHandoverReason) - Boolean(a.aiHandoverReason) || String(b.time || '').localeCompare(String(a.time || '')))
      .slice(0, NEXT_SHOWN).forEach((c) => {
        const li = document.createElement('li');
        const b = document.createElement('button'); b.type = 'button'; b.className = 'now-chat';
        const part = (tag, cls, text) => { const x = document.createElement(tag); x.className = cls; x.textContent = text; b.append(x, ' '); return x; };
        part('span', 'now-chat-avatar', initialsFor(c.name)).setAttribute('aria-hidden', 'true');
        part('b', 'now-chat-name', c.name);
        part('span', 'now-chat-time', chatListTimeLabel(c.time));
        part('span', `now-chat-why${c.aiHandoverReason ? ' is-person' : ''}`, c.aiHandoverReason ? 'Needs a person' : 'Waiting to be picked up');
        b.addEventListener('click', () => openChatById(c.id));
        li.append(b); ul.append(li);
      });
    box.append(title, ul);
    return box;
  }
  function openChatQueue(queue) {
    switchView('chat');
    document.querySelector(`.queue-tab-btn[data-queue-filter="${queue}"]`)?.click();
  }
  // Login codes of the last 24 hours that never reached the phone
  // (build-docs/features/undelivered-login-codes.md).
  let undeliveredCodes = [];
  async function loadUndeliveredCodes() {
    try { undeliveredCodes = await authFetch('/api/chats/undelivered-codes'); } catch { undeliveredCodes = []; }
  }
  const UNDELIVERED_SHOWN = 5;
  // Meta changed a template's category in the last 7 days, or said it will
  // (build-docs/features/template-category-change.md). Same rule as the admin
  // tile (messageTemplatesRepo.countRecentCategoryChanges).
  function templateCategoryNews() {
    const since = (days) => Date.now() - days * 86400000;
    return state.templates.filter((t) => !t.orphaned_at).map((t) => {
      const upcoming = t.upcoming_category && t.upcoming_category !== t.category
        && (!t.upcoming_category_at || new Date(t.upcoming_category_at).getTime() > since(2));
      if (!upcoming && !(templateCategoryChanged(t) && new Date(t.category_changed_at).getTime() > since(7))) return null;
      const to = upcoming ? t.upcoming_category : t.category;
      const at = upcoming ? t.upcoming_category_at : t.category_changed_at;
      const on = at ? ` on ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}` : '';
      return `Meta ${upcoming ? 'is changing' : 'changed'} the template "${t.name}" to ${to}${on}.${to === 'Marketing' ? ' Each message may cost more.' : ''}`;
    }).filter(Boolean);
  }
  function openChangedTemplates() {
    templatesView.q = ''; templatesView.status = ''; templatesView.category = 'changed';
    document.getElementById('template-search').value = '';
    document.getElementById('template-status-filter').value = '';
    document.getElementById('template-category-filter').value = 'changed';
    switchView('template');
    renderTemplates();
  }
  let googleSheetsStopped = false;
  function renderHomeAttention(daily) {
    const host = document.getElementById('home-attention');
    if (!host) return;
    host.innerHTML = '';
    const open = state.chats.filter((c) => c.status !== 'resolved');
    // Each chat is counted once: one that needs a person is not also "waiting".
    const needsPerson = open.filter((c) => c.aiHandoverReason).length;
    const waiting = open.filter((c) => !c.assignedTeamMemberId && !c.aiHandoverReason).length;
    const mine = state.actorId ? open.filter((c) => c.assignedTeamMemberId === state.actorId).length : 0;
    const list = document.createElement('div');
    list.className = 'now-list';
    const today = daily && daily.series[daily.series.length - 1];
    if (today && today.failed) list.append(attentionItem('alert-circle', `${ovPlural(today.failed, 'message', 'messages')} could not be delivered today`, 'See why', () => switchView('analytics'), 'danger'));
    if (mine) list.append(attentionItem('user-check', `${ovPlural(mine, 'chat is', 'chats are')} assigned to you`, 'Open', () => openChatQueue('mine')));
    undeliveredCodes.slice(0, UNDELIVERED_SHOWN).forEach((c) => {
      const at = new Date(c.sent_at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      list.append(attentionItem('smartphone', `Login code to ${phoneLabel(c.phone)}${c.app_name ? ` from ${c.app_name}` : ''} at ${at} was not delivered. Their phone could not be reached in time.`, 'Open chat', () => openChatById(c.chat_id), 'warning'));
    });
    const moreCodes = undeliveredCodes.length - UNDELIVERED_SHOWN;
    if (moreCodes > 0) {
      const more = document.createElement('p');
      more.className = 'attention-text';
      more.textContent = `and ${ovPlural(moreCodes, 'more login code', 'more login codes')} not delivered in the last 24 hours`;
      list.append(more);
    }
    const categoryNews = hasWhatsapp() && state.actorRole !== 'Agent' ? templateCategoryNews() : [];
    if (categoryNews.length > 3) list.append(attentionItem('tag', `Meta changed or is changing the category of ${categoryNews.length} templates.${categoryNews.some((x) => x.includes('cost more')) ? ' Some may cost more.' : ''}`, 'See templates', openChangedTemplates, 'warning'));
    else categoryNews.forEach((text) => list.append(attentionItem('tag', text, 'See template', openChangedTemplates, 'warning')));
    if (googleSheetsStopped) list.append(attentionItem('sheet', 'New rows are not reaching your Google sheet. Connect Google again to continue.', 'Open', () => switchView('integrations'), 'warning'));
    if (waiting || needsPerson) {
      const pair = document.createElement('div');
      pair.className = 'now-pair';
      pair.append(
        attentionTile('is-waiting', waiting, waiting === 1 ? 'chat waiting to be picked up' : 'chats waiting to be picked up', 'unassigned'),
        attentionTile('is-person', needsPerson, needsPerson === 1 ? 'chat needs a person' : 'chats need a person', 'needs-person'),
      );
      host.append(pair, nextInLine(open.filter((c) => c.aiHandoverReason || !c.assignedTeamMemberId)));
    }
    if (list.children.length) host.append(list);
    if (!host.children.length) {
      const ok = document.createElement('div');
      ok.className = 'attention-empty';
      ok.innerHTML = '<i data-lucide="check" aria-hidden="true"></i><p>You’re all caught up</p><span>Nothing is waiting for you.</span>';
      host.append(ok);
    }
    refreshIcons();
  }
  function renderHomeCampaigns() {
    const host = document.getElementById('home-campaigns');
    if (!host) return;
    host.innerHTML = '';
    const recent = [...state.broadcasts].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 3);
    if (!recent.length) {
      chartMessage(host, 'No campaigns yet. When you send one, you’ll see here how many people saw it.');
      return;
    }
    const list = document.createElement('ul');
    list.className = 'home-campaigns';
    recent.forEach((b) => {
      const sent = Number(b.delivered) || 0; // the list's delivered_count is the SENT count
      const seenPct = parseFloat(b.readRate) || 0;
      const li = document.createElement('li');
      const head = document.createElement('div'); head.className = 'home-campaign-head';
      const name = document.createElement('button'); name.type = 'button'; name.className = 'home-campaign-name'; name.textContent = b.title;
      name.addEventListener('click', () => { switchView('campaigns'); openBroadcastDetail(b.id); });
      const result = document.createElement('span'); result.className = 'home-campaign-result';
      result.textContent = sent < 20 ? (sent ? `Sent to ${fmtN(sent)} - too few to judge` : b.status) : `${shareOf(seenPct, 100)} saw it`;
      head.append(name, result);
      const meta = document.createElement('div'); meta.className = 'home-campaign-meta';
      meta.textContent = `${b.date || ''}${sent ? ` · sent to ${fmtN(sent)}` : ''}`;
      li.append(head, meta);
      if (sent >= 20) {
        const track = document.createElement('div'); track.className = 'chart-journey-track';
        const fill = document.createElement('div'); fill.className = 'chart-journey-fill';
        fill.classList.add('ord-3'); fill.style.width = `${Math.min(100, seenPct)}%`;
        track.append(fill); li.append(track);
      }
      list.append(li);
    });
    host.append(list);
  }
  // Home "What your messages cost" (build-docs/features/home-message-costs.md):
  // Meta's charges in the WhatsApp account's own currency, plus Wasi's
  // estimate of AI use, for the same period as the overview above.
  function formatCurrency(amount, currency) {
    try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount); }
    catch { return Number(amount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  }
  let homeCostsRequest = 0;
  async function renderHomeCosts() {
    const tiles = document.getElementById('home-costs');
    if (!tiles) return;
    const days = overviewDays.home;
    const note = document.getElementById('home-costs-note');
    const links = document.getElementById('home-costs-links');
    const request = ++homeCostsRequest; // a later period click wins over a slow earlier one
    tiles.innerHTML = statTile('wallet', 'WhatsApp charges', '…', 'Loading from Meta');
    let d;
    try {
      d = await authFetch(`/api/analytics/costs?days=${days}`);
    } catch (err) {
      if (request !== homeCostsRequest) return;
      tiles.innerHTML = statTile('wallet', 'WhatsApp charges', '-', err.message || 'Could not load costs.');
      note.textContent = ''; links.innerHTML = '';
      refreshIcons();
      return;
    }
    if (request !== homeCostsRequest) return;
    const w = d.whatsapp;
    const period = `last ${d.days} days`;
    const whatsappTile = !w.connected
      ? statTile('wallet', 'WhatsApp charges', '-', 'Connect your WhatsApp number to see what Meta charges')
      : w.error
        ? statTile('wallet', 'WhatsApp charges', '-', `Meta did not send the figures: ${w.error}`)
        : statTile('wallet', 'WhatsApp charges', formatCurrency(w.cost, w.currency),
          `${formatCount(w.volume)} messages counted by Meta, ${period}`);
    const usesAi = d.ai.paise > 0 || d.ai.calls > 0;
    tiles.innerHTML = whatsappTile + (usesAi
      ? statTile('bot', 'AI cost (estimate)', formatCurrency(d.ai.paise / 100, 'INR'), `${[d.ai.calls ? `${formatCount(d.ai.calls)} AI replies and checks` : '', d.ai.builderPaise ? 'AI flow builder and setup assistant' : '', d.ai.instagramPaise ? 'Instagram AI replies' : ''].filter(Boolean).join(', ')}, ${period}`)
      : '');
    note.textContent = 'WhatsApp charges are Meta\'s own figures, billed by Meta to your WhatsApp account; the last day can still change.'
      + (w.connected && !w.error && !w.currency ? ' Shown in your WhatsApp account\'s billing currency.' : '')
      + (usesAi ? ' The AI cost is worked out from usage and billed by your AI provider to your own API key.' : '')
      + ' Your Wasi plan is not included.';
    links.innerHTML = (w.connected ? '<button type="button" class="btn-secondary btn-auto btn-sm" data-home-costs="whatsapp">WhatsApp cost details</button>' : '')
      + (usesAi ? '<button type="button" class="btn-secondary btn-auto btn-sm" data-home-costs="ai">AI assistant activity</button>' : '');
    refreshIcons();
  }
  document.getElementById('home-costs-links')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-home-costs]');
    if (!b) return;
    if (b.dataset.homeCosts === 'whatsapp') { switchView('analytics'); document.getElementById('rep-tab-cost')?.click(); }
    else goToSetupStep(['settings', 'ai-assistant']);
  });

  async function renderHome() {
    const name = state.actorType === 'team_member' ? (state.user && state.user.name) || '' : '';
    const greeting = greetingNow();
    document.getElementById('home-date').textContent = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
    document.getElementById('home-greeting').textContent = name ? `${greeting}, ${name.split(' ')[0]}` : greeting;
    renderTourInvite();
    const codes = hasWhatsapp() ? loadUndeliveredCodes() : null;
    if (state.actorRole === 'Agent') { await codes; renderHomeAttention(null); return; }
    renderHomeSetup();
    renderHomeAttention(null);
    if (!hasWhatsapp()) return;
    renderSetupAssistantCard();
    renderHomeCampaigns();
    renderMessagingLimitCard(document.getElementById('home-limit-card'));
    const sheets = loadGoogleSheets().then((s) => { googleSheetsStopped = Boolean(s?.connected && s.status !== 'active'); });
    renderHomeCosts();
    await Promise.all([codes, sheets, reloadTemplatesWithState()]);
    renderHomeAttention(null);
    const daily = await renderOverview('home');
    if (daily) renderHomeAttention(daily);
  }

  document.addEventListener('click', (e) => {
    const dayBtn = e.target.closest('[data-overview-days] [data-days]');
    if (dayBtn) {
      const p = dayBtn.closest('[data-overview-days]').dataset.overviewDays;
      overviewDays[p] = Number(dayBtn.dataset.days);
      if (p === 'rep') renderMessageAnalytics(); else { renderOverview(p); if (p === 'home') renderHomeCosts(); }
      return;
    }
    const retry = e.target.closest('[data-overview-retry]');
    if (retry) { if (retry.dataset.overviewRetry === 'rep') renderMessageAnalytics(); else renderOverview('home'); return; }
    const goto = e.target.closest('[data-goto-view]');
    if (goto) switchView(goto.dataset.gotoView);
  });

  // --- First-time guidance (pro-redesign-program phase 4) ---
  // Setup checklist, page help ("?" beside each page title) and an optional
  // tour. Help and tour text live in help-content.js. Per-person choices
  // (checklist hidden, tour taken) are kept in localStorage.
  const guideKey = (name) => `wasi-${name}:${state.actorId || 'anon'}`;
  const guideGet = (name) => { try { return localStorage.getItem(guideKey(name)); } catch { return null; } };
  const guideSet = (name, value) => { try { if (value) localStorage.setItem(guideKey(name), value); else localStorage.removeItem(guideKey(name)); } catch { /* storage blocked: choice lasts this session only */ } };
  const guideSession = {};
  const isGuideOff = (name) => guideSession[name] === '1' || guideGet(name) === '1';
  const setGuideOff = (name, off) => { guideSession[name] = off ? '1' : ''; guideSet(name, off ? '1' : null); };

  // Order follows what each step needs first. go = [view, settings section].
  const WHATSAPP_SETUP_STEPS = [
    { key: 'whatsapp', label: 'Connect your WhatsApp number', why: 'Nothing can be sent or received until it is connected.', action: 'Connect', go: ['settings', 'whatsapp'] },
    { key: 'template', label: 'Get your first template approved', why: 'WhatsApp needs an approved template to start a conversation or send a campaign.', action: 'Create a template', go: ['template'] },
    { key: 'contacts', label: 'Add your contacts', why: 'Campaigns go to the contacts you add or import.', action: 'Add contacts', go: ['contacts'] },
    { key: 'consent', label: 'Confirm marketing consent', why: 'Marketing messages only go to people who agreed to hear from you.', action: 'Review', go: ['settings', 'marketing-consent'] },
    { key: 'message', label: 'Send your first message', why: 'Your first campaign shows how many people your messages reach.', action: 'New campaign', go: ['campaigns'] },
  ];
  const INSTAGRAM_CONNECT_STEP = { key: 'instagram', label: 'Connect your Instagram account', why: 'Wasi can only see comments and DMs after you connect a Creator or Business account.', action: 'Connect', go: ['instagram'] };
  const INSTAGRAM_SETUP_STEPS = [
    INSTAGRAM_CONNECT_STEP,
    { key: 'ig_rule', label: 'Add your first rule', why: 'A rule answers a comment or DM that contains your keyword.', action: 'Add a rule', go: ['instagram'] },
    { key: 'ig_reply', label: 'Send your first reply', why: 'Comment on your post from another account to see the rule answer.', action: 'Open Instagram', go: ['instagram'] },
  ];
  const TEAM_SETUP_STEP = { key: 'team', label: 'Invite your team', why: 'Share the inbox so customers get answers faster.', action: 'Invite', go: ['settings', 'team'] };
  const setupSteps = () => (!hasWhatsapp()
    ? [...INSTAGRAM_SETUP_STEPS, TEAM_SETUP_STEP]
    : [...WHATSAPP_SETUP_STEPS, TEAM_SETUP_STEP]);
  function goToSetupStep([view, section]) {
    switchView(view);
    if (section) document.querySelector(`.sec-nav-item[data-sec-view="${section}"]`)?.click();
  }
  async function renderHomeSetup() {
    const card = document.getElementById('home-setup');
    if (!card) return;
    const SETUP_STEPS = setupSteps();
    if (state.actorRole === 'Agent' || isGuideOff('setup-hidden')) { card.hidden = true; return; }
    let status;
    try { status = await authFetch('/api/analytics/setup'); } catch { card.hidden = true; return; } // a guide, not data: hide rather than show an error
    const done = SETUP_STEPS.filter((s) => status[s.key]).length;
    if (done === SETUP_STEPS.length) { card.hidden = true; return; }
    document.getElementById('home-setup-progress').textContent = `${done} of ${SETUP_STEPS.length} done`;
    document.getElementById('home-setup-steps').replaceChildren(...SETUP_STEPS.map((_, i) => {
      const step = document.createElement('span');
      if (i < done) step.className = 'is-done';
      return step;
    }));
    const list = document.getElementById('home-setup-list');
    list.replaceChildren();
    const next = SETUP_STEPS.find((s) => !status[s.key]);
    SETUP_STEPS.forEach((s) => {
      const isDone = Boolean(status[s.key]);
      const li = document.createElement('li');
      li.className = `setup-item${isDone ? ' is-done' : ''}${s === next ? ' is-next' : ''}`;
      const mark = document.createElement('i'); mark.setAttribute('data-lucide', isDone ? 'circle-check' : 'circle'); mark.setAttribute('aria-hidden', 'true');
      const text = document.createElement('div'); text.className = 'setup-text';
      const label = document.createElement('span'); label.className = 'setup-label';
      const sr = document.createElement('span'); sr.className = 'sr-only'; sr.textContent = isDone ? 'Done: ' : 'To do: ';
      label.append(sr, s.label);
      const why = document.createElement('span'); why.className = 'setup-why'; why.textContent = s.why;
      text.append(label, why);
      li.append(mark, text);
      if (!isDone) {
        const b = document.createElement('button'); b.type = 'button';
        b.className = s === next ? 'btn-primary btn-auto btn-sm' : 'btn-secondary btn-sm';
        b.textContent = s.action;
        b.addEventListener('click', () => goToSetupStep(s.go));
        li.append(b);
      }
      list.append(li);
    });
    showAllSetupSteps(list.classList.contains('show-all'));
    card.hidden = false;
    refreshIcons();
  }
  // Only the next step shows until the whole list is asked for.
  function showAllSetupSteps(all) {
    const btn = document.getElementById('home-setup-all');
    const list = document.getElementById('home-setup-list');
    list.classList.toggle('show-all', all);
    btn.setAttribute('aria-expanded', String(all));
    btn.textContent = all ? 'Show only the next step' : `See all ${list.children.length} steps`;
  }
  document.getElementById('home-setup-all')?.addEventListener('click', (e) => showAllSetupSteps(e.currentTarget.getAttribute('aria-expanded') !== 'true'));
  document.getElementById('home-setup-dismiss')?.addEventListener('click', () => {
    setGuideOff('setup-hidden', true);
    document.getElementById('home-setup').hidden = true;
    showToast('Checklist hidden. Bring it back from the ? help on any page.', 'info');
  });

  // Page help: one "?" button after each page title that has help text.
  function addPageHelpButtons() {
    const help = (window.WasiHelp && window.WasiHelp.HELP) || {};
    Object.keys(help).forEach((view) => {
      const root = document.getElementById(`view-${view}`);
      if (!root) return;
      const headings = view === 'chat' ? root.querySelectorAll('.chat-list-title')
        : view === 'settings' ? root.querySelectorAll('.sec-nav-header')
        : root.querySelectorAll('h1.page-title');
      headings.forEach((h) => {
        const line = document.createElement('div');
        line.className = 'page-title-line';
        h.before(line);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'icon-btn sm page-help-btn';
        btn.dataset.help = view;
        btn.setAttribute('aria-label', `Help: ${help[view].title}`);
        btn.title = 'Help for this page';
        btn.innerHTML = '<i data-lucide="circle-help" aria-hidden="true"></i>';
        line.append(h, btn);
      });
    });
    refreshIcons();
  }
  function openPageHelp(view) {
    const h = window.WasiHelp && window.WasiHelp.HELP[view];
    if (!h) return;
    document.getElementById('page-help-title').textContent = h.title;
    const body = document.getElementById('page-help-body');
    body.replaceChildren();
    const add = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; body.append(el); return el; };
    add('p', 'page-help-intro', h.intro);
    [['How to use it', h.steps, 'ol'], ['Good to know', h.notes, 'ul']].forEach(([heading, items, tag]) => {
      if (!items.length) return;
      add('h4', 'page-help-heading', heading);
      const list = add(tag, 'page-help-list');
      items.forEach((t) => { const li = document.createElement('li'); li.textContent = t; list.append(li); });
    });
    document.getElementById('page-help-setup').hidden = state.actorRole === 'Agent' || !isGuideOff('setup-hidden');
    document.getElementById('modal-page-help').classList.add('open');
  }
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.page-help-btn');
    if (btn) openPageHelp(btn.dataset.help);
  });
  document.getElementById('page-help-setup')?.addEventListener('click', () => {
    setGuideOff('setup-hidden', false);
    document.getElementById('modal-page-help').classList.remove('open');
    switchView('home');
  });
  document.getElementById('page-help-tour')?.addEventListener('click', () => {
    document.getElementById('modal-page-help').classList.remove('open');
    startTour();
  });
  addPageHelpButtons();

  // Help and support panel (phase 5): help search, a ticket to the Wasi
  // team, WhatsApp, hours and the person's recent tickets, from any page.
  const supportPanel = document.getElementById('modal-support');
  let supportContact = null; // fetched once per session
  function renderSupportTickets() {
    const list = document.getElementById('support-my-tickets');
    if (!list) return;
    list.replaceChildren();
    if (!state.tickets.length) {
      const li = document.createElement('li');
      li.className = 'form-hint';
      li.textContent = 'No tickets yet.';
      list.append(li);
      return;
    }
    state.tickets.slice(0, 5).forEach((t) => {
      const li = document.createElement('li');
      li.className = 'support-ticket-row';
      const text = document.createElement('div');
      const subject = document.createElement('span');
      subject.className = 'support-ticket-subject';
      subject.textContent = t.subject;
      const date = document.createElement('span');
      date.className = 'support-ticket-date';
      date.textContent = `Raised ${new Date(t.created_at).toLocaleDateString()}${t.page ? ` from ${t.page}` : ''}`;
      text.append(subject, date);
      const badge = document.createElement('span');
      badge.className = `badge badge-${TICKET_STATUS_TONE[t.status] || 'warning'}`;
      badge.textContent = String(t.status).replace('_', ' ');
      li.append(text, badge);
      list.append(li);
    });
  }
  function renderSupportContact() {
    const link = document.getElementById('support-whatsapp');
    const hours = document.getElementById('support-hours');
    const digits = String(supportContact?.whatsapp || '').replace(/\D/g, '');
    link.hidden = !digits;
    if (digits) {
      link.href = `https://wa.me/${digits}`;
      link.textContent = `WhatsApp us on ${supportContact.whatsapp}`;
    }
    hours.hidden = !supportContact?.hours;
    hours.textContent = supportContact?.hours ? `Support hours: ${supportContact.hours}` : '';
  }
  // Help bot (build-docs/features/help-bot.md): keyword answers from
  // help-content.js, all in the browser. Text goes in with textContent only.
  const helpBot = {
    log: document.getElementById('help-bot-log'),
    input: document.getElementById('help-bot-input'),
    prefill: '', // last question put in the ticket form, so typed text is never replaced
  };
  const HELP_COMMON = ['wa-connect', 'camp-send', 'tpl-create', 'auto-rule', 'ig-connect', 'chat-start', 'support-human', 'con-add'];
  const HELP_WHO = {
    owner: ['Only the account owner can do this.', ['Owner']],
    admin: ['Only the owner or an Admin can do this.', ['Owner', 'Admin']],
    manager: ['Only the owner, an Admin or a Manager can do this.', ['Owner', 'Admin', 'Manager']],
  };
  // Why this person cannot use the answer's page, or '' when they can.
  function helpBlocked(answer) {
    const [who, roles] = HELP_WHO[answer.who] || ['', null];
    if (roles && !roles.includes(state.actorRole)) return who;
    if (answer.channel === 'whatsapp' && !hasWhatsapp()) return 'This needs WhatsApp, which is not on for your account.';
    return answer.channel === 'instagram' && !state.socialEnabled ? 'This needs Instagram, which is not on for your account.' : '';
  }
  function helpEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  function helpButton(text, onClick) {
    const btn = helpEl('button', 'btn-secondary btn-auto btn-sm', text);
    btn.type = 'button';
    btn.addEventListener('click', onClick);
    return btn;
  }
  function helpSay(text, ...rest) {
    const msg = helpEl('div', 'sa-msg is-assistant help-bot-msg');
    msg.append(helpEl('p', '', text), ...rest);
    helpBot.log.append(msg);
    return msg;
  }
  function helpActions(...buttons) {
    const row = helpEl('div', 'help-bot-actions');
    row.append(...buttons);
    return row;
  }
  // question: what they typed, kept for the ticket; none when they only pressed a suggestion.
  const helpChoices = (answers, question) => helpActions(...answers.map((x) => helpButton(x.q, () => askHelp(x.q, x, question))));
  function helpAskTeam(question) {
    const buttons = [helpButton('Message the Wasi team', () => openTicketForm(question))];
    const whatsapp = document.getElementById('support-whatsapp');
    if (!whatsapp.hidden) {
      const link = whatsapp.cloneNode(true);
      link.removeAttribute('id');
      link.classList.add('btn-sm');
      buttons.push(link);
    }
    return helpActions(...buttons);
  }
  function helpAnswer(answer, question) {
    const steps = helpEl('ul', 'help-bot-steps');
    steps.append(...answer.a.map((line) => helpEl('li', '', line)));
    const blocked = helpBlocked(answer);
    const open = blocked ? helpEl('p', 'form-hint', blocked)
      : answer.go ? helpActions(helpButton(answer.goLabel, () => {
        supportPanel.classList.remove('open');
        goToSetupStep(answer.go.split(','));
      })) : '';
    let outside = '';
    if (answer.link) {
      const link = helpEl('a', 'btn-secondary btn-auto btn-sm', answer.link[1]);
      link.href = answer.link[0];
      link.target = '_blank';
      link.rel = 'noopener';
      outside = helpActions(link);
    }
    const rate = helpEl('div', 'help-bot-rate');
    const done = (text, ...rest) => { rate.replaceChildren(helpEl('p', '', text), ...rest); helpBot.input.focus(); };
    rate.append(helpEl('span', '', 'Did this help?'),
      helpButton('Yes', () => done('Good to hear.')),
      helpButton('No', () => done('Sorry about that. The Wasi team can help you.', helpAskTeam(question))));
    helpSay(answer.q, steps, outside, open, rate).classList.add('is-answer');
  }
  // picked: the person pressed a suggested question, so there is nothing to match.
  function askHelp(question, picked, typed = question) {
    const mine = helpEl('div', 'sa-msg is-user', question);
    helpBot.log.append(mine);
    const found = picked ? { kind: 'answer', matches: [picked] } : window.WasiHelp.findAnswers(question);
    if (found.kind === 'answer') helpAnswer(found.matches[0], typed);
    else if (found.kind === 'choices') {
      helpSay('Did you mean one of these?', helpChoices(found.matches, question),
        helpActions(helpButton('None of these', () => { helpSay('Then please ask the Wasi team.', helpAskTeam(question)); helpBot.log.scrollTop = helpBot.log.scrollHeight; })));
    } else if (found.kind === 'chat') helpSay(found.text);
    else helpSay('I don\u2019t know that one. Try other words, or ask the Wasi team.', helpAskTeam(question));
    helpBot.log.scrollTop = mine.offsetTop - helpBot.log.offsetTop; // the answer starts in view
  }
  // Questions about the page they are on come first.
  function greetHelp() {
    if (!window.WasiHelp || helpBot.log.querySelector('.is-user')) return; // keep a chat already started
    const { ANSWERS } = window.WasiHelp;
    const usable = (x) => x && !helpBlocked(x);
    const here = state.currentView === 'home' ? [] : ANSWERS.filter((x) => x.go.split(',')[0] === state.currentView && usable(x));
    const common = HELP_COMMON.map((id) => ANSWERS.find((x) => x.id === id)).filter((x) => usable(x) && !here.includes(x));
    helpBot.log.replaceChildren();
    helpSay('Hi! Ask me how to do anything in Wasi. People often ask:', helpChoices([...here, ...common].slice(0, 4)));
  }
  async function openSupportPanel() {
    document.getElementById('support-current-page').textContent = currentPageName();
    renderSupportTickets();
    renderSupportContact();
    greetHelp();
    supportPanel.classList.add('open');
    if (!supportContact) {
      try { supportContact = await authFetch('/api/support-tickets/contact'); } catch { supportContact = null; }
      renderSupportContact();
    }
    try { await refreshTickets(); renderSupportTickets(); } catch { /* keep the list already shown */ }
  }
  document.getElementById('support-panel-btn')?.addEventListener('click', openSupportPanel);
  // "See how" (payment notice) and "How to pay Meta" (Settings > WhatsApp).
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-payment-help]')) return;
    const answer = window.WasiHelp?.ANSWERS.find((x) => x.id === 'wa-payment');
    openSupportPanel();
    if (answer) askHelp(answer.q, answer);
  });
  document.getElementById('help-bot-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const question = helpBot.input.value.trim();
    if (!question) return;
    helpBot.input.value = '';
    askHelp(question);
  });
  document.getElementById('support-message-btn')?.addEventListener('click', () => openTicketForm());
  document.getElementById('support-all-tickets')?.addEventListener('click', () => {
    supportPanel.classList.remove('open');
    switchView('support');
  });

  // Tour: offered on Home until taken or declined, never opened on its own,
  // so it never stands between someone and what they logged in to do.
  function renderTourInvite() {
    const invite = document.getElementById('home-tour-invite');
    if (invite) invite.hidden = isGuideOff('tour-done') || !hasWhatsapp(); // the tour shows the WhatsApp pages
  }
  let tourSteps = [];
  let tourIndex = 0;
  function startTour() {
    if (!hasWhatsapp()) return;
    if (state.currentView !== 'home') switchView('home');
    const setupShown = !document.getElementById('home-setup').hidden;
    tourSteps = window.WasiHelp.TOUR.filter((s) => !s.manageOnly || (state.actorRole !== 'Agent' && setupShown));
    tourIndex = 0;
    document.getElementById('modal-tour').classList.add('open');
    showTourStep();
    // After the modal observer has recorded where focus was (to restore it),
    // so Enter moves forward instead of hitting "Skip tour".
    setTimeout(() => document.getElementById('tour-next').focus(), 0);
  }
  function endTour() {
    setGuideOff('tour-done', true);
    document.getElementById('modal-tour').classList.remove('open');
    document.getElementById('tour-spotlight').hidden = true;
    renderTourInvite();
    // The invite that started the tour is now hidden, so focus lands on Home's help button.
    setTimeout(() => document.querySelector('#view-home .page-help-btn')?.focus(), 0);
  }
  function showTourStep() {
    const step = tourSteps[tourIndex];
    const overlay = document.getElementById('modal-tour');
    const card = overlay.querySelector('.tour-card');
    const spot = document.getElementById('tour-spotlight');
    document.getElementById('tour-step').textContent = `Step ${tourIndex + 1} of ${tourSteps.length}`;
    document.getElementById('tour-title').textContent = step.title;
    document.getElementById('tour-body').textContent = step.body;
    document.getElementById('tour-back').hidden = tourIndex === 0;
    document.getElementById('tour-next').textContent = tourIndex === tourSteps.length - 1 ? 'Done' : 'Next';
    const target = document.querySelector(step.target);
    if (target && target.getClientRects().length) target.scrollIntoView({ block: 'nearest' });
    const r = target && target.getClientRects().length ? target.getBoundingClientRect() : null;
    const onScreen = r && r.width && r.height && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
    overlay.classList.toggle('no-spot', !onScreen);
    card.style.left = card.style.top = '';
    spot.hidden = !onScreen;
    if (!onScreen) return; // e.g. the sidebar on a phone: the card is centred instead
    const pad = 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    const c = card.getBoundingClientRect();
    const gap = 16;
    const clamp = (v, max) => Math.max(gap, Math.min(v, max - gap));
    let left;
    let top;
    if (r.right + gap + c.width < innerWidth) { left = r.right + gap; top = clamp(r.top, innerHeight - c.height); }
    else if (r.bottom + gap + c.height < innerHeight) { left = clamp(r.left, innerWidth - c.width); top = r.bottom + gap; }
    else if (r.top - gap - c.height > 0) { left = clamp(r.left, innerWidth - c.width); top = r.top - gap - c.height; }
    else return;
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }
  document.getElementById('tour-next')?.addEventListener('click', () => {
    if (tourIndex === tourSteps.length - 1) { endTour(); return; }
    tourIndex += 1;
    showTourStep();
  });
  document.getElementById('tour-back')?.addEventListener('click', () => { tourIndex = Math.max(0, tourIndex - 1); showTourStep(); });
  document.getElementById('tour-skip')?.addEventListener('click', endTour);
  document.getElementById('home-tour-start')?.addEventListener('click', startTour);
  document.getElementById('home-tour-decline')?.addEventListener('click', () => { setGuideOff('tour-done', true); renderTourInvite(); });
  window.addEventListener('resize', () => { if (document.getElementById('modal-tour')?.classList.contains('open')) showTourStep(); });

  async function renderTagAnalytics() {
    const tbody = document.getElementById('tag-analytics-tbody');
    if (!tbody) return;
    tbody.innerHTML = analyticsLoadingRow(3);
    try {
      const tags = await authFetch('/api/analytics/tags');
      tbody.innerHTML = tags.length ? tags.map(t => `
        <tr>
          <td data-label="Tag"><span class="tag-badge" style="background:${esc(t.bg || 'var(--bg-subtle)')};color:${esc(t.color || 'var(--text)')};">${esc(t.name)}</span></td>
          <td data-label="Contacts">${esc(formatCount(t.contact_count))}</td>
          <td data-label="Engaged">${esc(t.conversion_rate)}%</td>
        </tr>
      `).join('') : analyticsEmptyRow(3, 'No tags yet', 'Create tags in Settings to see how each one performs.');
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(3, err.message || 'Couldn’t load tag analytics.', 'tag-analytics-retry');
      document.getElementById('tag-analytics-retry')?.addEventListener('click', renderTagAnalytics);
    }
  }

  // --- Click-to-WhatsApp Ads (build-docs/features/ctwa-ads-page.md) ---
  // GET /api/analytics/ctwa groups ad-started chats by (sourceId, headline).
  // No clicks/spend/CPL: Meta's Marketing API is not connected to this app.
  const ctwaSince = () => {
    const days = document.getElementById('ctwa-range')?.value;
    return days && days !== 'all' ? new Date(Date.now() - Number(days) * 86400000).toISOString() : '';
  };
  const ctwaAdName = (ad) => ad.headline || ad.sourceId || 'Unnamed ad';

  // --- Ad account metrics (build-docs/features/ctwa-ad-metrics.md) ---
  const ADS_RESULT_MESSAGES = {
    connected: ['Meta ad account connected', 'success'],
    no_accounts: ['Connected, but Meta shared no ad accounts. Sign in again and tick your ad account.', 'warning'],
    cancelled: ['Ad account connection was cancelled', 'warning'],
    expired: ['That sign-in took too long. Please try again.', 'warning'],
    failed: ['Meta did not connect the ad account. If you are not an admin of the Wasi Meta app, Meta must approve ad access for Wasi first.', 'warning'],
  };
  (function showAdsResult() {
    const params = new URLSearchParams(location.search);
    const result = params.get('ads');
    if (!result) return;
    const msg = ADS_RESULT_MESSAGES[result];
    if (msg) showToast(msg[0], msg[1]);
    params.delete('ads');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
  })();

  async function renderAdsConnect() {
    const box = document.getElementById('ctwa-ads-connect');
    if (!box) return;
    let st;
    try { st = await authFetch('/api/ads/status'); } catch { box.hidden = true; return; }
    box.hidden = false;
    if (!st.configured) {
      box.innerHTML = '<p class="settings-muted"><strong>Ad spend and cost per lead:</strong> coming soon. Meta has to approve ad reporting for Wasi first.</p>';
      return;
    }
    if (!st.connected) {
      box.innerHTML = `<div class="ctwa-ads-connect-row"><p><strong>See spend and cost per lead.</strong> Connect the Meta ad account that runs your Click-to-WhatsApp ads. Wasi only reads numbers; it can't change your ads.</p>
        <button type="button" class="btn-primary btn-auto" id="ctwa-ads-connect-btn"><i data-lucide="link" class="icon-14"></i> Connect ad account</button></div>`;
      document.getElementById('ctwa-ads-connect-btn').addEventListener('click', async () => {
        try {
          const { url } = await authFetch('/api/ads/connect', { method: 'POST' });
          window.location.href = url;
        } catch (err) { reportError(err); }
      });
      refreshIcons();
      return;
    }
    if (!st.adAccountId) {
      box.innerHTML = '<div class="ctwa-ads-connect-row"><label class="form-label" for="ctwa-ads-account">Which ad account runs your WhatsApp ads?</label><select id="ctwa-ads-account" class="form-input"><option value="">Loading...</option></select><button type="button" class="btn-primary btn-auto" id="ctwa-ads-account-save">Use this account</button></div>';
      try {
        const accounts = await authFetch('/api/ads/accounts');
        document.getElementById('ctwa-ads-account').innerHTML = accounts.map((a) => `<option value="${esc(a.id)}">${esc(a.name || a.id)}${a.currency ? ` (${esc(a.currency)})` : ''}</option>`).join('') || '<option value="">No ad accounts shared</option>';
      } catch (err) { reportError(err); }
      document.getElementById('ctwa-ads-account-save').addEventListener('click', async () => {
        try {
          await authFetch('/api/ads/account', { method: 'PUT', body: JSON.stringify({ adAccountId: document.getElementById('ctwa-ads-account').value }) });
          showToast('Ad account saved', 'success');
          renderCtwaView();
        } catch (err) { reportError(err); }
      });
      return;
    }
    box.innerHTML = `<div class="ctwa-ads-connect-row"><p>Ad numbers from <strong>${esc(st.adAccountName || st.adAccountId)}</strong>${st.lastError ? ` <span class="settings-muted">(${esc(st.lastError)})</span>` : ''}</p>
      <button type="button" class="btn-secondary btn-sm" id="ctwa-ads-disconnect">Disconnect</button></div>`;
    document.getElementById('ctwa-ads-disconnect').addEventListener('click', () => showConfirm({
      title: 'Disconnect the ad account?', confirmLabel: 'Disconnect',
      body: 'Ad Leads goes back to showing leads only. Your ads are not affected.',
      onConfirm: async () => {
        try { await authFetch('/api/ads', { method: 'DELETE' }); showToast('Ad account disconnected', 'success'); } catch (err) { reportError(err); }
        renderCtwaView();
      },
    }));
  }

  // --- Ads page tabs + Lead forms (build-docs/features/lead-ads.md) ---
  // Lead forms is live; the Click-to-WhatsApp tab keeps its own Coming soon.
  const adsView = { tab: 'leads', before: null, formId: '' };
  const LEADADS_RESULT_MESSAGES = {
    connected: ['Facebook Page connected. New leads will appear here.', 'success'],
    not_enabled: ['Lead forms are not switched on for this account yet.', 'warning'],
    no_pages: ['Connected, but Facebook shared no Pages. Sign in again and tick your Page.', 'warning'],
    taken: ['That Page is already connected to another Wasi account.', 'warning'],
    cancelled: ['Page connection was cancelled', 'warning'],
    expired: ['That sign-in took too long. Please try again.', 'warning'],
    failed: ['Facebook did not connect the Page. Please try again.', 'warning'],
  };
  (function showLeadAdsResult() {
    const params = new URLSearchParams(location.search);
    const result = params.get('leadads');
    if (!result) return;
    const msg = LEADADS_RESULT_MESSAGES[result];
    if (msg) showToast(result === 'connected' && params.get('n') > 1 ? `${params.get('n')} Facebook Pages connected. New leads will appear here.` : msg[0], msg[1]);
    params.delete('leadads');
    params.delete('n');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
  })();

  function setAdsTab(tab) {
    adsView.tab = tab === 'ctwa' || !state.leadAdsEnabled ? 'ctwa' : 'leads';
    document.querySelectorAll('.ads-tab').forEach((btn) => {
      const active = btn.dataset.adsTab === adsView.tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      btn.tabIndex = active ? 0 : -1;
    });
    document.getElementById('ads-panel-leads').hidden = adsView.tab !== 'leads';
    document.getElementById('ads-panel-ctwa').hidden = adsView.tab !== 'ctwa';
    if (adsView.tab === 'ctwa') renderCtwaView(); else renderLeadAds();
  }
  function renderAdsView() { setAdsTab(adsView.tab); }
  document.querySelectorAll('.ads-tab').forEach((btn) => btn.addEventListener('click', () => setAdsTab(btn.dataset.adsTab)));
  document.querySelector('.ads-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const tabs = [...document.querySelectorAll('.ads-tab:not([hidden])')];
    const next = tabs[(tabs.indexOf(document.activeElement) + 1) % tabs.length];
    next.focus();
    setAdsTab(next.dataset.adsTab);
  });

  async function connectLeadAdsPage() {
    try {
      const { url } = await authFetch('/api/lead-ads/connect', { method: 'POST' });
      window.location.href = url;
    } catch (err) { reportError(err); }
  }

  async function renderLeadAdsConnect() {
    const box = document.getElementById('leadads-connect');
    let st;
    try { st = await authFetch('/api/lead-ads/status'); } catch (err) {
      box.innerHTML = `<p class="settings-muted">Couldn't load your Facebook Pages: ${esc(err.message || 'error')}</p>`;
      return null;
    }
    if (!st.configured) {
      box.innerHTML = '<p class="settings-muted"><strong>Lead forms:</strong> not set up on this Wasi server yet.</p>';
      return st;
    }
    if (!st.pages.length) {
      box.innerHTML = `<div class="ctwa-ads-connect-row"><p><strong>Get your Facebook and Instagram lead-form leads here.</strong> Connect the Facebook Page that runs your lead ads. Wasi only reads leads; it can't change your ads.</p>
        <button type="button" class="btn-primary btn-auto" id="leadads-connect-btn"><i data-lucide="link" class="icon-14"></i> Connect Facebook Page</button></div>`;
      document.getElementById('leadads-connect-btn').addEventListener('click', connectLeadAdsPage);
      refreshIcons();
      return st;
    }
    const pageStatus = (p) => {
      if (!p.subscribed) return `<span class="badge badge-warning">Needs reconnect</span>${p.lastError ? ` <span class="settings-muted">${esc(p.lastError)}</span>` : ''}`;
      return p.isEnabled ? '<span class="badge badge-success">Receiving leads</span>' : '<span class="badge badge-neutral">Paused</span>';
    };
    box.innerHTML = `<div class="leadads-pages">
        <h2 class="settings-card-title">Connected Facebook Pages</h2>
        <ul class="leadads-page-list">${st.pages.map((p) => `
          <li class="leadads-page" data-page="${esc(p.pageId)}">
            <span class="leadads-page-name">${esc(p.pageName || p.pageId)}</span>
            <span>${pageStatus(p)}</span>
            <span class="leadads-page-actions">
              <button type="button" class="btn-secondary btn-sm" data-leadads-toggle="${p.isEnabled ? 'pause' : 'resume'}">${p.isEnabled ? 'Pause' : 'Resume'}</button>
              <button type="button" class="btn-secondary btn-sm" data-leadads-import>Import past leads</button>
              <button type="button" class="btn-secondary btn-sm" data-leadads-disconnect>Disconnect</button>
            </span>
          </li>`).join('')}
        </ul>
        <button type="button" class="btn-secondary btn-sm" id="leadads-connect-more"><i data-lucide="plus" class="icon-14"></i> Connect another Page</button>
      </div>`;
    document.getElementById('leadads-connect-more').addEventListener('click', connectLeadAdsPage);
    box.querySelectorAll('.leadads-page').forEach((li) => {
      const pageId = li.dataset.page;
      const name = li.querySelector('.leadads-page-name').textContent;
      li.querySelector('[data-leadads-toggle]').addEventListener('click', async (e) => {
        try {
          await authFetch(`/api/lead-ads/pages/${encodeURIComponent(pageId)}`, { method: 'PATCH', body: JSON.stringify({ isEnabled: e.currentTarget.dataset.leadadsToggle === 'resume' }) });
          renderLeadAdsConnect();
        } catch (err) { reportError(err); }
      });
      li.querySelector('[data-leadads-import]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'Importing...';
        try {
          const r = await authFetch(`/api/lead-ads/pages/${encodeURIComponent(pageId)}/import`, { method: 'POST', timeoutMs: 180_000 });
          showToast(r.imported ? `${r.imported} past lead${r.imported === 1 ? '' : 's'} imported` : 'No new past leads. Everything Facebook still keeps is already here.', 'success');
          renderLeadAds();
        } catch (err) {
          reportError(err);
          btn.disabled = false;
          btn.textContent = 'Import past leads';
        }
      });
      li.querySelector('[data-leadads-disconnect]').addEventListener('click', () => showConfirm({
        title: `Disconnect ${name}?`, confirmLabel: 'Disconnect',
        body: 'New leads from this Page stop coming into Wasi. Leads already here are kept.',
        onConfirm: async () => {
          try { await authFetch(`/api/lead-ads/pages/${encodeURIComponent(pageId)}`, { method: 'DELETE' }); showToast('Page disconnected', 'success'); } catch (err) { reportError(err); }
          renderLeadAds();
        },
      }));
    });
    refreshIcons();
    return st;
  }

  const leadAnswersCell = (answers) => {
    const entries = Object.entries(answers || {});
    if (!entries.length) return '-';
    return `<details class="leadads-answers"><summary>${entries.length} answer${entries.length === 1 ? '' : 's'}</summary><dl>${entries.map(([k, v]) => `<dt>${esc(k.replace(/_/g, ' '))}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
  };
  const leadRow = (l) => `
    <tr>
      <td data-label="Received">${esc(formatShortDate(l.created_time || l.created_at))}</td>
      <td data-label="Name" class="analytics-name">${esc(l.name || '-')}${l.source === 'ig_lead_ads' ? ' <span class="badge badge-neutral">Instagram</span>' : ''}</td>
      <td data-label="Phone">${esc(l.phone || '-')}</td>
      <td data-label="Email">${esc(l.email || '-')}</td>
      <td data-label="Form">${esc(l.form_name || '-')}</td>
      <td data-label="Ad">${esc(l.ad_name || '-')}</td>
      <td data-label="Answers">${leadAnswersCell(l.answers)}</td>
    </tr>`;

  async function loadLeadRows({ append }) {
    const tbody = document.getElementById('leadads-tbody');
    const more = document.getElementById('leadads-more');
    const params = new URLSearchParams();
    if (adsView.formId) params.set('formId', adsView.formId);
    if (append && adsView.before) params.set('before', adsView.before);
    if (!append) tbody.innerHTML = analyticsLoadingRow(7);
    try {
      const r = await authFetch(`/api/lead-ads/leads${params.toString() ? `?${params}` : ''}`);
      if (state.currentView !== 'ctwa' || adsView.tab !== 'leads') return;
      adsView.before = r.nextBefore;
      const rows = r.leads.map(leadRow).join('');
      if (append) tbody.insertAdjacentHTML('beforeend', rows);
      else tbody.innerHTML = rows || analyticsEmptyRow(7, 'No leads yet', 'When someone fills in a lead form on your Facebook or Instagram ad, the lead shows up here within seconds.');
      more.hidden = !r.nextBefore;
      const select = document.getElementById('leadads-form');
      select.innerHTML = `<option value="">All forms</option>${r.forms.map((f) => `<option value="${esc(f.form_id)}">${esc(f.form_name || f.form_id)} (${esc(formatCount(f.count))})</option>`).join('')}`;
      select.value = adsView.formId;
      document.getElementById('leadads-toolbar').hidden = !r.forms.length;
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(7, err.message || 'Couldn’t load leads.', 'leadads-retry');
      document.getElementById('leadads-retry')?.addEventListener('click', () => loadLeadRows({ append: false }));
    }
  }

  async function renderLeadAds() {
    adsView.before = null;
    await Promise.all([renderLeadAdsConnect(), loadLeadRows({ append: false })]);
  }
  document.getElementById('leadads-more')?.addEventListener('click', () => loadLeadRows({ append: true }));
  document.getElementById('leadads-form')?.addEventListener('change', (e) => {
    adsView.formId = e.target.value;
    adsView.before = null;
    loadLeadRows({ append: false });
  });
  document.getElementById('leadads-export')?.addEventListener('click', async () => {
    // Bearer-token auth, so a plain link would 401: fetch, then save the blob
    // (same approach as the broadcast recipients export).
    const token = localStorage.getItem('client_token');
    try {
      const res = await fetch(`${API_BASE}/api/lead-ads/leads/export${adsView.formId ? `?formId=${encodeURIComponent(adsView.formId)}` : ''}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'leads.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) { reportError(err); }
  });

  // --- Instagram (build-docs/features/instagram-automation.md) ---
  const igView = { tab: 'inbox', filter: 'all', before: null, openId: null, target: null };
  const IG_RESULT_MESSAGES = {
    connected: ['Instagram connected. New comments and DMs will appear here.', 'success'],
    not_enabled: ['Instagram is not switched on for this account yet.', 'warning'],
    no_accounts: ['Connected, but Meta shared no Instagram account. Sign in again and pick your account.', 'warning'],
    taken: ['That Instagram account is already connected to another Wasi account.', 'warning'],
    cancelled: ['Instagram connection was cancelled', 'warning'],
    expired: ['That sign-in took too long. Please try again.', 'warning'],
    failed: ['Meta did not connect Instagram. Please try again.', 'warning'],
  };
  (function showInstagramResult() {
    const params = new URLSearchParams(location.search);
    const result = params.get('instagram');
    if (!result) return;
    const msg = IG_RESULT_MESSAGES[result];
    if (msg) showToast(msg[0], msg[1]);
    params.delete('instagram');
    params.delete('n');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
  })();
  const IG_KIND_LABEL = { comment: 'Comment', live_comment: 'Live comment', mention: 'Mention', dm: 'DM', story_reply: 'Story reply', story_mention: 'Story mention', link_open: 'Visit' };
  const igFromText = ({ type, name }) => (type === 'ad' ? `Came from ${name ? `your ad "${name}"` : 'your ad'}` : `Opened your link "${name}"`);
  const IG_SOURCE_LABEL = { human: 'You', rule: 'Rule', flow: 'Automation', ai: 'AI' };
  const IG_DID_ICON = { answered: 'check', team: 'users', waiting: 'clock', missed: 'triangle-alert', other: 'info' };
  const igDidHtml = (o) => (o ? `<p class="ig-did ig-did-${esc(o.state)}"><i data-lucide="${IG_DID_ICON[o.state] || 'info'}" class="icon-14"></i> <span>${esc(o.text)}</span></p>` : '');
  const IG_CHANNEL_LABEL = { dm: 'DM', public: 'Public reply', private: 'Private reply' };

  async function connectInstagram() {
    try {
      const { url } = await authFetch('/api/instagram/connect', { method: 'POST' });
      window.location.href = url;
    } catch (err) {
      // Switched off while this page was open: show the locked page instead.
      if (err.body?.code === 'social_not_enabled') renderInstagram(); else reportError(err);
    }
  }

  // Instagram off for this account (instagram-admin-switch.md): say so, say what
  // it does and costs, and give one way to get it.
  async function renderIgLocked(inPlan) {
    const canPay = !inPlan && !IS_ANDROID_APP && state.actorType !== 'team_member';
    const el = (id) => document.getElementById(id);
    el('ig-locked-title').textContent = inPlan ? 'Instagram is switched off for your account' : 'Instagram automation is not in your plan';
    el('ig-locked-text').textContent = inPlan
      ? 'Your plan includes Instagram. Message the Wasi team to switch it back on.'
      : canPay ? 'Add it to answer your Instagram comments and DMs automatically.' : 'Ask the account owner to add it, or message the Wasi team.';
    el('ig-locked-features').hidden = inPlan;
    el('ig-add-plan').hidden = !canPay;
    el('ig-locked-price').hidden = true;
    if (!canPay) return;
    const quote = await authFetch('/api/billing/quotes').then((q) => q.quotes[q.add.instagram], () => null);
    if (quote?.message) {
      el('ig-locked-price').textContent = quote.message;
      el('ig-locked-price').hidden = false;
    }
  }
  document.getElementById('ig-add-plan').addEventListener('click', () => openAddChannel('instagram'));
  // Adding a channel: only the plan that adds it. The server picks the plan and
  // the price (fair-plan-changes.md), so a channel they have is not paid twice.
  async function openAddChannel(channel) {
    try {
      const [subscription, plans, { add }] = await Promise.all([
        authFetch('/api/billing/subscription'), authFetch('/api/billing/plans'), authFetch('/api/billing/quotes')]);
      openChoosePlanModal(plans.filter((p) => p.id === add[channel]), subscription?.plan);
      document.getElementById('choose-plan-title').textContent = `Add ${channel === 'whatsapp' ? 'WhatsApp' : 'Instagram'}`;
      document.querySelector('#choose-plan-options .plan-option')?.click();
    } catch (err) { reportError(err); }
  }
  document.getElementById('ig-ask-team').addEventListener('click', () => {
    const subject = document.getElementById('new-ticket-subject');
    if (!subject.value) subject.value = 'Switch on Instagram for my account';
    openTicketForm();
  });
  // An admin can switch Instagram on or off while this tab is open.
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !document.getElementById('view-instagram').classList.contains('active')) return;
    const st = await authFetch('/api/instagram/status').catch(() => null);
    if (!st) return;
    if (Boolean(st.enabled) !== state.socialEnabled) renderInstagram(); else drawIgDmBlocked(st.accounts);
  });

  // Instagram refuses our private messages (instagram-comments-workspace.md): says so on every
  // tab, with the steps. Read again after every send, because the next one that goes out clears it.
  function drawIgDmBlocked(accounts = []) {
    const active = accounts.filter((a) => a.status !== 'revoked');
    const blocked = active.filter((a) => a.dmBlocked);
    document.getElementById('ig-dm-blocked').hidden = !blocked.length;
    document.getElementById('ig-dm-blocked-who').textContent = active.length > 1 ? ` (${blocked.map((a) => `@${a.username || a.igUserId}`).join(', ')})` : '';
    if (!blocked.length) openIgDmFix(false); // the next warning starts closed
  }
  function openIgDmFix(on) {
    document.getElementById('ig-dm-fix-btn').setAttribute('aria-expanded', String(on));
    document.getElementById('ig-dm-fix').hidden = !on;
  }
  document.getElementById('ig-dm-fix-btn').addEventListener('click', (e) => openIgDmFix(e.currentTarget.getAttribute('aria-expanded') !== 'true'));
  const refreshIgDmBlocked = () => authFetch('/api/instagram/status').then((st) => { if (st.enabled) drawIgDmBlocked(st.accounts); }, () => {});

  async function renderInstagram() {
    const box = document.getElementById('ig-connect');
    const layout = document.getElementById('ig-layout');
    let st;
    try { st = await authFetch('/api/instagram/status'); } catch (err) {
      box.hidden = false;
      box.innerHTML = `<p class="settings-muted">Couldn't load Instagram: ${esc(err.message || 'error')}</p>`;
      hideIgPanels();
      return;
    }
    setSocialEnabled(st.enabled);
    document.getElementById('ig-soon').hidden = st.enabled;
    box.hidden = !st.enabled;
    if (!st.enabled) { hideIgPanels(); renderIgLocked(st.inPlan); refreshIcons(); return; }
    const canManage = state.actorRole !== 'Agent';
    const active = st.accounts.filter((a) => a.status !== 'revoked');
    if (!st.configured && !active.length) {
      box.innerHTML = '<p class="settings-muted"><strong>Instagram:</strong> not set up on this Wasi server yet.</p>';
      hideIgPanels();
      return;
    }
    if (!active.length) {
      box.innerHTML = `<div class="ctwa-ads-connect-row"><p><strong>Answer Instagram comments and DMs automatically.</strong> Connect your Instagram professional account. Wasi can reply to comments, send DMs to people who comment or message you, and hand over to your team.</p>
        ${canManage ? '<button type="button" class="btn-primary btn-auto" id="ig-connect-btn"><i data-lucide="link" class="icon-14"></i> Connect Instagram</button>' : '<p class="settings-muted">Ask an Admin to connect Instagram.</p>'}</div>`;
      document.getElementById('ig-connect-btn')?.addEventListener('click', connectInstagram);
      hideIgPanels();
      refreshIcons();
      return;
    }
    const accStatus = (a) => (a.status === 'active'
      ? (a.webhookSubscribed ? '<span class="badge badge-success">Connected</span>' : `<span class="badge badge-warning">Not receiving</span> <span class="settings-muted">${esc(a.lastError || '')}</span>`)
      : '<span class="badge badge-warning">Needs reconnect</span>');
    // A linked Facebook Page is not needed (comments and DMs arrived without one, 2026-12-14).
    // What fixed accounts that got nothing was Disconnect + Connect, so that is the advice.
    const accountNote = (a) => {
      if (a.status !== 'active' || !a.webhookSubscribed) return '';
      const text = a.lastEventAt
        ? `Last comment or DM received ${esc(new Date(a.lastEventAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}.`
        : 'Nothing has reached Wasi from this account yet. To test, comment on one of its posts from another Instagram account. If nothing shows up within a few minutes, press Disconnect, then connect again.';
      return `<p class="settings-muted ig-account-note" role="status"><i data-lucide="${a.lastEventAt ? 'check' : 'info'}" class="icon-14" aria-hidden="true"></i> ${text}</p>`;
    };
    box.innerHTML = `<ul class="leadads-page-list">${active.map((a) => `
        <li class="leadads-page" data-ig-account="${esc(a.igUserId)}">
          <span class="leadads-page-name">@${esc(a.username || a.igUserId)}</span>
          <span>${accStatus(a)}</span>
          ${accountNote(a)}
          ${canManage ? `<span class="leadads-page-actions">
            ${a.status === 'active' && a.webhookSubscribed && !a.webhookCurrent ? '<button type="button" class="btn-secondary btn-sm" data-ig-resubscribe>Receive button taps and reactions</button>' : ''}
            ${a.status !== 'active' ? '<button type="button" class="btn-secondary btn-sm" data-ig-reconnect>Reconnect</button>' : ''}
            <button type="button" class="btn-secondary btn-sm" data-ig-disconnect>Disconnect</button>
          </span>` : ''}
        </li>`).join('')}</ul>`;
    box.querySelectorAll('[data-ig-reconnect]').forEach((b) => b.addEventListener('click', connectInstagram));
    box.querySelectorAll('[data-ig-resubscribe]').forEach((b) => b.addEventListener('click', async () => {
      const id = b.closest('[data-ig-account]').dataset.igAccount;
      b.disabled = true; b.setAttribute('aria-busy', 'true');
      try {
        const r = await authFetch(`/api/instagram/accounts/${encodeURIComponent(id)}/resubscribe`, { method: 'POST' });
        showToast(r.current ? 'Instagram now sends button taps and reactions to Wasi.' : `Meta accepted only: ${r.fields}`, r.current ? 'success' : 'warning');
        renderInstagram();
      } catch (err) { reportError(err); b.disabled = false; b.removeAttribute('aria-busy'); }
    }));
    box.querySelectorAll('[data-ig-disconnect]').forEach((b) => b.addEventListener('click', () => {
      const id = b.closest('[data-ig-account]').dataset.igAccount;
      showConfirm({
        title: 'Disconnect Instagram?', confirmLabel: 'Disconnect',
        body: 'Wasi stops receiving and answering comments and DMs. Past conversations are kept.',
        onConfirm: async () => {
          try { await authFetch(`/api/instagram/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' }); showToast('Instagram disconnected', 'success'); } catch (err) { reportError(err); }
          renderInstagram();
        },
      });
    }));
    // Rules, Clean-up and Settings are for Owner/Admin/Manager; Agents get the inbox and a look at the automations.
    document.getElementById('ig-page-tabs').hidden = false;
    ['rules', 'cleanup', 'settings'].forEach((t) => { document.getElementById(`ig-tab-${t}`).hidden = !canManage; });
    layout.setAttribute('role', 'tabpanel'); layout.setAttribute('aria-labelledby', 'ig-tab-inbox');
    igView.accounts = active;
    drawIgDmBlocked(active);
    setIgTab(igView.tab);
    if (igView.tab !== 'comments') refreshIgCount(); // that tab counts by itself
  }

  async function loadIgList({ append }) {
    const list = document.getElementById('ig-list');
    const params = new URLSearchParams({ filter: igView.filter });
    if (append && igView.before) params.set('before', igView.before);
    if (!append) igView.before = null;
    try {
      const r = await authFetch(`/api/instagram/conversations?${params}`);
      if (state.currentView !== 'instagram') return;
      igView.before = r.nextBefore;
      const items = r.conversations.map((c) => `
        <li><button type="button" class="ig-conv${c.id === igView.openId ? ' active' : ''}" data-ig-conv="${esc(c.id)}">
          <span class="ig-conv-head"><strong>@${esc(c.handle || c.igUserId)}</strong> <span class="settings-muted">${esc(formatShortDate(c.lastActivityAt))}</span></span>
          <span class="ig-conv-text">${c.lastKind ? `${esc(IG_KIND_LABEL[c.lastKind] || '')}: ` : ''}${esc((c.lastText || '').slice(0, 80))}</span>
          ${c.needsPerson ? '<span class="badge badge-warning">Needs a person</span>' : ''}
        </button></li>`).join('');
      if (append) list.insertAdjacentHTML('beforeend', items);
      else list.innerHTML = items || `<li class="ig-empty">${igView.filter === 'needs_person' ? 'Nothing waiting for a person.' : 'No comments or DMs yet. They appear here as soon as someone writes.'}</li>`;
      document.getElementById('ig-more').hidden = !r.nextBefore;
      list.querySelectorAll('[data-ig-conv]').forEach((b) => b.addEventListener('click', () => openIgConversation(b.dataset.igConv)));
    } catch (err) {
      list.innerHTML = `<li class="ig-empty">Couldn't load conversations: ${esc(err.message || 'error')}</li>`;
    }
  }

  function setIgFilter(filter) {
    igView.filter = filter === 'needs_person' ? 'needs_person' : 'all';
    document.querySelectorAll('.ig-filter-tab').forEach((b) => {
      const on = b.dataset.igFilter === igView.filter;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
    document.getElementById('ig-list-panel').setAttribute('aria-labelledby', igView.filter === 'all' ? 'ig-filter-all' : 'ig-filter-needs');
    loadIgList({ append: false });
  }
  document.querySelectorAll('.ig-filter-tab').forEach((b) => b.addEventListener('click', () => setIgFilter(b.dataset.igFilter)));
  document.querySelector('.ig-filter-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = document.querySelector(`.ig-filter-tab:not([aria-selected="true"])`);
    next.focus();
    setIgFilter(next.dataset.igFilter);
  });
  document.getElementById('ig-more')?.addEventListener('click', () => loadIgList({ append: true }));

  function igTimelineItem(t, canLike, dmOpen) {
    if (t.type === 'in') {
      const replyable = ['comment', 'live_comment', 'mention'].includes(t.kind) && !t.deleted;
      return `<li class="ig-msg ig-in${t.deleted ? ' ig-msg-off' : ''}">
        <span class="ig-msg-meta">${esc(IG_KIND_LABEL[t.kind] || t.kind)} · ${esc(formatShortDate(t.at))} ${t.hidden ? `<span class="badge badge-neutral">Hidden${t.hidden.reason === 'person' ? '' : ` · ${esc(igHideWhy(t.hidden))}`}</span>` : ''}</span>
        ${(t.attachments || []).map(igAttachmentHtml).join('')}
        ${t.from ? `<p class="settings-muted">${esc(igFromText(t.from))}</p>` : ''}
        ${t.text || (!t.attachments?.length && t.kind !== 'link_open') ? `<p>${esc(t.text || '(no text)')}</p>` : ''}
        ${t.ourReaction ? '<span class="ig-reaction" title="You reacted">&#10084;&#65039;</span>' : ''}
        ${igDidHtml(t.outcome)}
        ${replyable ? `<span class="ig-msg-actions">
          ${t.kind === 'live_comment' ? '' : `<button type="button" class="btn-secondary btn-sm" data-ig-reply="public" data-ig-event="${esc(t.id)}">Reply publicly</button>`}
          ${t.kind !== 'mention' ? `<button type="button" class="btn-secondary btn-sm" data-ig-reply="private" data-ig-event="${esc(t.id)}">Reply in DM</button>` : ''}
        </span>` : ''}
        ${t.kind === 'comment' ? igCommentActionsHtml(t, canLike) : ''}
        ${t.canReact && dmOpen ? `<span class="ig-msg-actions">
          <button type="button" class="btn-secondary btn-sm" data-ig-quote="${esc(t.id)}">Quote</button>
          <button type="button" class="btn-secondary btn-sm" data-ig-react="${esc(t.id)}" data-ig-on="${t.ourReaction ? '0' : '1'}" aria-pressed="${t.ourReaction ? 'true' : 'false'}">${t.ourReaction ? 'Remove heart' : 'Heart'}</button>
        </span>` : ''}
      </li>`;
    }
    const state2 = t.status === 'sent' ? '' : t.status === 'shadow' ? ' · AI draft, not sent' : ` · Not sent: ${t.reason || t.status}`;
    return `<li class="ig-msg ig-out${t.status === 'sent' ? '' : ' ig-out-unsent'}">
      <span class="ig-msg-meta">${esc(IG_SOURCE_LABEL[t.source] || t.source)}${t.ruleName ? `: ${esc(t.ruleName)}` : ''} · ${esc(IG_CHANNEL_LABEL[t.channel] || t.channel)} · ${esc(formatShortDate(t.at))}${esc(state2)}</span>
      ${t.file ? `<button type="button" class="ig-file" data-ig-file="${esc(t.file.id)}"><i data-lucide="${IG_FILE_ICON[t.file.kind] || 'paperclip'}" class="icon-14"></i> ${esc(t.file.name)} <span class="settings-muted">${esc(igFileSize(t.file.bytes))}</span></button>` : ''}
      ${t.text ? `<p>${esc(t.text)}</p>` : ''}
      ${igExtraHtml(t.extra)}
      ${t.linkOpenedAt ? `<p class="settings-muted">Opened the link · ${esc(formatShortDate(t.linkOpenedAt))}</p>` : ''}
      ${igOfferHtml(t)}
      ${t.customerReaction ? `<span class="ig-reaction" title="They reacted">${esc(IG_REACTION_EMOJI[t.customerReaction] || t.customerReaction)}</span>` : ''}
    </li>`;
  }

  // Instagram sends reactions by name ("love") or as the emoji itself.
  const IG_REACTION_EMOJI = { love: '\u2764\uFE0F' };
  // What a DM carried besides text and a file.
  function igExtraHtml(x) {
    if (!x) return '';
    const parts = [];
    if (x.heart) parts.push('<p>&#10084;&#65039; (heart sticker)</p>');
    if (x.mediaShareId) parts.push(`<p class="settings-muted">Shared your post ${esc(x.mediaShareId)}</p>`);
    if (x.replyToEventId) parts.push('<p class="settings-muted">Quoting their message</p>');
    if (x.quickReplies?.length) parts.push(`<span class="ig-chips">${x.quickReplies.map((q) => `<span class="ig-chip">${esc(q)}</span>`).join('')}</span>`);
    if (x.cards?.length) {
      parts.push(`<ul class="ig-cards-sent">${x.cards.map((c) => `<li><strong>${esc(c.title)}</strong>${c.subtitle ? `<br><span class="settings-muted">${esc(c.subtitle)}</span>` : ''}${c.buttons?.length ? `<span class="ig-chips">${c.buttons.map((b) => `<span class="ig-chip">${esc(b)}</span>`).join('')}</span>` : ''}</li>`).join('')}</ul>`);
    }
    return parts.join('');
  }

  // A file in the DM to a comment (igAutomation.fileOffer): it goes when they ask for it.
  const IG_OFFER_WORD = { file: 'PDF', image: 'photo', video: 'video', audio: 'audio' };
  const igOfferWord = (name) => IG_OFFER_WORD[/\.pdf$/i.test(name) ? 'file' : /\.(png|jpe?g)$/i.test(name) ? 'image' : /\.(aac|m4a|wav)$/i.test(name) ? 'audio' : 'video'];
  function igOfferHtml(t) {
    if (!t.offer) return '';
    const word = IG_OFFER_WORD[t.file.kind];
    const name = word[0].toUpperCase() + word.slice(1);
    return `<p class="settings-muted">${t.offer === 'sent' ? `${name} sent.` : `${name} offered. Goes when they tap the button or reply "${word}".`}</p>`;
  }
  const IG_FILE_ICON = { file: 'file-text', image: 'image', video: 'video', audio: 'music' };
  const IG_ATTACH_LABEL = { image: 'Photo', video: 'Video', audio: 'Voice note', file: 'File', share: 'Shared post', story_mention: 'Mentioned you in a story', ig_reel: 'Reel', reel: 'Reel', ephemeral: 'View-once photo or video (Instagram does not share it)' };
  // What the person attached: stored copies open via a signed link; posts/reels open on Instagram.
  function igAttachmentHtml(a) {
    const label = IG_ATTACH_LABEL[a.type] || 'Attachment';
    const icon = IG_FILE_ICON[a.kind] || (a.type === 'share' || a.type === 'ig_reel' || a.type === 'reel' ? 'external-link' : 'paperclip');
    if (a.fileId) return `<button type="button" class="ig-file" data-ig-file="${esc(a.fileId)}"><i data-lucide="${icon}" class="icon-14"></i> ${esc(label)}</button>`;
    if (a.url && !a.error) return `<a class="ig-file" href="${esc(a.url)}" target="_blank" rel="noopener noreferrer"><i data-lucide="${icon}" class="icon-14"></i> ${esc(label)}</a>`;
    return `<span class="ig-file ig-file-missing"><i data-lucide="${icon}" class="icon-14"></i> ${esc(label)}${a.error ? ` <span class="settings-muted">(not saved: ${esc(a.error)})</span>` : ''}</span>`;
  }
  const IG_FILE_ACCEPT = '.pdf,.png,.jpg,.jpeg,.mp4,.mov,.webm,.ogg,.avi,.aac,.m4a,.wav';
  const igFileSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
  const igDmBytes = (t) => new TextEncoder().encode(t).length;

  async function openIgFile(id) {
    // Open the tab now (a pop-up opened after an await gets blocked), then point it at the signed link.
    const win = window.open('', '_blank');
    try {
      const { url } = await authFetch(`/api/instagram/files/${encodeURIComponent(id)}`);
      if (win) { win.opener = null; win.location.href = url; } else window.location.href = url;
    } catch (err) { if (win) win.close(); reportError(err); }
  }

  function igComposerLabel(c) {
    if (!igView.target) return 'Direct message';
    return igView.target.channel === 'private' ? 'Reply in DM to this comment' : 'Public reply to this comment';
  }

  // mc-6b: who this Instagram person is on WhatsApp. A number that already
  // belonged to a contact is only linked when a person confirms it here.
  function igContactLinkHtml(c) {
    const num = (p) => (isHiddenPhone(p) ? phoneLabel(p) : `+${esc(p)}`);
    if (c.contact) {
      return `<p class="ig-contact-link">WhatsApp contact: <strong>${esc(c.contact.name || num(c.contact.phone))}</strong> (${num(c.contact.phone)})
        <button type="button" class="btn-secondary btn-sm" data-ig-link-contact="">Unlink</button></p>`;
    }
    if (c.suggestedContact) {
      const name = esc(c.suggestedContact.name || num(c.suggestedContact.phone));
      return `<p class="ig-contact-link">They gave the WhatsApp number ${num(c.whatsappPhone)}, which belongs to your contact <strong>${name}</strong>. Link only if this is the same person.
        <button type="button" class="btn-secondary btn-sm" data-ig-link-contact="${esc(c.suggestedContact.id)}">Link to ${name}</button></p>`;
    }
    return c.whatsappPhone ? `<p class="ig-contact-link">They gave the WhatsApp number ${num(c.whatsappPhone)}.</p>` : '';
  }
  const igEmailHtml = (c) => (c.email ? `<p class="ig-contact-link">Email: <strong>${esc(c.email)}</strong></p>` : '');

  // Instagram takes no DM now: the way that is still open, or when it opens again.
  function igClosedHtml({ dmComment: d }) {
    if (!d) return '<div class="ig-composer"><p class="settings-muted">You can write again when they comment or send you a message.</p></div>';
    const text = (d.text || '').trim();
    return `<div class="ig-composer"><p>You can still answer their comment${text ? ` "${esc(text.length > 80 ? `${text.slice(0, 80)}...` : text)}"` : ''}.</p>
      <div class="ig-composer-actions"><button type="button" class="btn-primary btn-auto" data-ig-reply="private" data-ig-event="${esc(d.eventId)}">Reply in DM</button></div></div>`;
  }

  // answerComment: open the box for a DM to this comment (from the Comments page).
  async function openIgConversation(id, answerComment = null) {
    igView.openId = id;
    igView.target = answerComment ? { channel: 'private', eventId: answerComment } : null;
    igView.quote = null;
    document.querySelectorAll('.ig-conv').forEach((b) => b.classList.toggle('active', b.dataset.igConv === id));
    const box = document.getElementById('ig-thread');
    box.innerHTML = '<p class="settings-muted ig-pad">Loading...</p>';
    let c;
    try { c = await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}`); } catch (err) {
      box.innerHTML = `<p class="settings-muted ig-pad">Couldn't load this conversation: ${esc(err.message || 'error')}</p>`;
      return;
    }
    // Best effort, never waited on: "seen" for the person, "typing..." while replying.
    if (c.dmOpen) authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/seen`, { method: 'POST' }).catch(() => {});
    let lastTyping = 0;
    const draw = () => {
      box.innerHTML = `
        <div class="ig-thread-head">
          <h2 class="settings-card-title">@${esc(c.handle || '')}</h2>
          ${c.needsPerson ? '<span class="badge badge-warning">Needs a person</span> <button type="button" class="btn-secondary btn-sm" id="ig-resolve">Mark done</button>' : ''}
          ${c.aiPausedUntilPerson && !c.aiMuted ? '<span class="badge badge-neutral">AI paused until your team replies</span>' : ''}
          ${c.flow ? `<span class="badge badge-info">In bot flow: ${esc(c.flow.name)}</span>` : ''}
          <label class="ig-mute"><input type="checkbox" id="ig-ai-mute" ${c.aiMuted ? 'checked' : ''}> Pause AI replies here</label>
          ${c.optedOut ? '<p class="ig-contact-link">Wrote STOP: gets no automatic messages. You can still reply yourself.</p>' : ''}
          ${igContactLinkHtml(c)}${igEmailHtml(c)}
        </div>
        <ul class="ig-timeline">${c.timeline.map((t) => igTimelineItem(t, c.can?.like, c.dmOpen)).join('') || '<li class="ig-empty">Nothing yet.</li>'}</ul>
        ${!igView.target && !c.dmOpen ? igClosedHtml(c) : `<form class="ig-composer" id="ig-composer">
          <label class="form-label" for="ig-reply-text" id="ig-reply-label">${esc(igComposerLabel(c))}</label>
          ${igView.quote && !igView.target ? `<div class="ig-file-chosen" id="ig-quote-box"><span>Quoting: ${esc((igView.quote.text || 'their message').slice(0, 80))}</span>
            <button type="button" class="btn-secondary btn-sm" id="ig-quote-cancel" aria-label="Stop quoting">Remove</button></div>` : ''}
          <textarea id="ig-reply-text" class="form-input" rows="3" maxlength="2200"></textarea>
          ${igView.target?.channel === 'public' ? '' : '<span class="settings-help" id="ig-reply-bytes" aria-live="polite"></span>'}
          <div class="ig-file-chosen" id="ig-file-chosen" hidden></div>
          ${igView.target?.channel === 'private' ? '<span class="settings-help" id="ig-offer-hint" aria-live="polite"></span>' : ''}
          ${!igView.target && c.dmOpen ? `<label class="form-label" for="ig-reply-qr">Quick-reply buttons (optional)</label>
          <input id="ig-reply-qr" class="form-input" placeholder="Yes, No, Call me" aria-describedby="ig-reply-qr-hint">
          <span class="settings-help" id="ig-reply-qr-hint">Separate with commas. Up to 13, 20 characters each. Not shown on Instagram on a computer.</span>
          <div class="ig-share" id="ig-share" hidden><label class="form-label" for="ig-share-select">Share one of your posts</label>
            <input type="search" id="ig-share-search" class="form-input" placeholder="Loading posts..." aria-label="Search your posts" aria-controls="ig-share-select" autocomplete="off">
            <select id="ig-share-select" class="form-input"><option value="">Loading posts...</option></select>
            <button type="button" class="btn-secondary btn-sm" id="ig-share-send">Send post</button></div>` : ''}
          <div class="ig-composer-actions">
            ${igView.target?.channel === 'public' ? '' : `<label class="btn-secondary btn-sm ig-attach" for="ig-file-input"><i data-lucide="paperclip" class="icon-14"></i> Attach file</label>
            <input type="file" id="ig-file-input" class="sr-only" accept="${IG_FILE_ACCEPT}">`}
            ${!igView.target && c.dmOpen ? `<button type="button" class="btn-secondary btn-sm" id="ig-heart-send"><span aria-hidden="true">&#10084;&#65039;</span> Send heart</button>
            <button type="button" class="btn-secondary btn-sm" id="ig-share-toggle" aria-expanded="false" aria-controls="ig-share">Share a post</button>` : ''}
            ${igView.target ? '<button type="button" class="btn-secondary btn-sm" id="ig-reply-cancel">Cancel</button>' : ''}
            <button type="submit" class="btn-primary btn-auto">Send</button>
          </div>
        </form>`}`;
      box.querySelectorAll('[data-ig-reply]').forEach((b) => b.addEventListener('click', () => {
        igView.target = { channel: b.dataset.igReply, eventId: b.dataset.igEvent };
        draw();
        document.getElementById('ig-reply-text').focus();
      }));
      document.getElementById('ig-reply-cancel')?.addEventListener('click', () => {
        igView.target = null; draw();
        (document.getElementById('ig-reply-text') || box.querySelector('.ig-composer button'))?.focus();
      });
      bindIgCommentActions(box, () => { openIgConversation(id); refreshIgCount(); });
      box.querySelectorAll('[data-ig-like]').forEach((b) => b.addEventListener('click', () => likeIgComment(b, c.timeline.find((t) => t.id === b.dataset.igLike))));
      box.querySelectorAll('[data-ig-quote]').forEach((b) => b.addEventListener('click', () => {
        const ev = c.timeline.find((t) => t.id === b.dataset.igQuote);
        igView.target = null;
        igView.quote = { eventId: ev.id, text: ev.text };
        draw();
        document.getElementById('ig-reply-text')?.focus();
      }));
      document.getElementById('ig-quote-cancel')?.addEventListener('click', () => { igView.quote = null; draw(); });
      box.querySelectorAll('[data-ig-react]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/react`, { method: 'POST', body: JSON.stringify({ eventId: b.dataset.igReact, on: b.dataset.igOn === '1' }) });
          openIgConversation(id);
        } catch (err) { reportError(err); b.disabled = false; }
      }));
      // Heart sticker and post shares are DMs of their own (no text).
      const sendRich = async (extra, btn) => {
        btn.disabled = true; btn.setAttribute('aria-busy', 'true');
        try {
          await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/reply`, { method: 'POST', body: JSON.stringify({ channel: 'dm', text: '', ...extra }) });
          showToast('Sent', 'success');
          openIgConversation(id);
        } catch (err) { reportError(err); btn.disabled = false; btn.removeAttribute('aria-busy'); }
      };
      document.getElementById('ig-heart-send')?.addEventListener('click', (e) => sendRich({ heart: true }, e.currentTarget));
      document.getElementById('ig-share-toggle')?.addEventListener('click', async (e) => {
        const panel = document.getElementById('ig-share');
        panel.hidden = !panel.hidden;
        e.currentTarget.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
        if (panel.hidden) return;
        const sel = document.getElementById('ig-share-select');
        const search = document.getElementById('ig-share-search');
        await igLoadMedia();
        igFillPostPicker(sel, search);
        search.oninput = () => igFillPostPicker(sel, search);
        search.focus();
      });
      document.getElementById('ig-share-send')?.addEventListener('click', (e) => {
        const mediaId = document.getElementById('ig-share-select').value;
        if (mediaId) sendRich({ mediaShareId: mediaId }, e.currentTarget);
      });
      document.getElementById('ig-resolve')?.addEventListener('click', async () => {
        try { await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ resolved: true }) }); openIgConversation(id); loadIgList({ append: false }); } catch (err) { reportError(err); }
      });
      box.querySelectorAll('[data-ig-link-contact]').forEach((b) => b.addEventListener('click', async () => {
        b.disabled = true; b.setAttribute('aria-busy', 'true');
        try {
          await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/contact`, { method: 'PUT', body: JSON.stringify({ contactId: b.dataset.igLinkContact || null }) });
          showToast(b.dataset.igLinkContact ? 'Linked to the WhatsApp contact' : 'Unlinked', 'success');
          openIgConversation(id);
        } catch (err) { reportError(err); b.disabled = false; b.removeAttribute('aria-busy'); }
      }));
      document.getElementById('ig-ai-mute').addEventListener('change', async (e) => {
        try { await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ aiMuted: e.target.checked }) }); } catch (err) { reportError(err); }
      });
      box.querySelectorAll('[data-ig-file]').forEach((b) => b.addEventListener('click', () => openIgFile(b.dataset.igFile)));
      const tl = box.querySelector('.ig-timeline');
      tl.scrollTop = tl.scrollHeight;
      if (window.lucide) window.lucide.createIcons();
      if (!document.getElementById('ig-composer')) return; // closed: nothing to write in
      let chosenFile = null;
      const chosenBox = document.getElementById('ig-file-chosen');
      const offerHint = document.getElementById('ig-offer-hint'); // only in the DM to a comment
      const showChosen = () => {
        if (offerHint) offerHint.textContent = chosenFile ? `They get your message with a button "Send me the ${igOfferWord(chosenFile.name)}". The file goes when they tap it.` : '';
        updateBytes();
        chosenBox.hidden = !chosenFile;
        chosenBox.innerHTML = chosenFile ? `<span><i data-lucide="paperclip" class="icon-14"></i> ${esc(chosenFile.name)} (${esc(igFileSize(chosenFile.size))})</span>
          <button type="button" class="btn-secondary btn-sm" id="ig-file-remove" aria-label="Remove file">Remove</button>` : '';
        document.getElementById('ig-file-remove')?.addEventListener('click', () => { chosenFile = null; const input = document.getElementById('ig-file-input'); input.value = ''; showChosen(); input.focus(); });
        if (window.lucide) window.lucide.createIcons();
      };
      document.getElementById('ig-file-input')?.addEventListener('change', (e) => { chosenFile = e.target.files[0] || null; showChosen(); });
      const bytesNote = document.getElementById('ig-reply-bytes');
      const textEl = document.getElementById('ig-reply-text');
      // With an offered file Wasi adds the line that says how to get it.
      const messageBytes = () => {
        const text = textEl.value.trim();
        const word = offerHint && chosenFile && igOfferWord(chosenFile.name);
        return igDmBytes(word && text && !igMatch.matchesTrigger(word, text) ? `${text}\n\nTap the button or reply "${word}" to get it.` : text);
      };
      const updateBytes = () => {
        if (!bytesNote) return;
        const n = messageBytes();
        bytesNote.textContent = n ? `${n} / 1000 bytes${n > 1000 ? ' - too long for an Instagram DM' : ''}` : '';
        bytesNote.classList.toggle('text-danger', n > 1000);
      };
      textEl.addEventListener('input', updateBytes);
      textEl.addEventListener('input', () => {
        if (igView.target || !c.dmOpen || Date.now() - lastTyping < 20000) return;
        lastTyping = Date.now();
        authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/typing`, { method: 'POST' }).catch(() => {});
      });
      document.getElementById('ig-composer').addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = textEl.value.trim();
        if (!text && !chosenFile) return;
        if (bytesNote && messageBytes() > 1000) { showToast('Too long for an Instagram DM (1000 bytes).', 'warning'); return; }
        const submitBtn = e.target.querySelector('button[type="submit"]');
        submitBtn.disabled = true; submitBtn.setAttribute('aria-busy', 'true');
        try {
          let body;
          const quickReplies = splitWords(document.getElementById('ig-reply-qr')?.value);
          const replyToEventId = !igView.target && igView.quote ? igView.quote.eventId : undefined;
          if (chosenFile) {
            if (quickReplies.length) { showToast('Send quick-reply buttons with a text message, not with a file.', 'warning'); submitBtn.disabled = false; submitBtn.removeAttribute('aria-busy'); return; }
            body = new FormData();
            body.append('channel', igView.target?.channel || 'dm');
            if (igView.target) body.append('eventId', igView.target.eventId);
            body.append('text', text);
            if (replyToEventId) body.append('replyToEventId', replyToEventId);
            body.append('file', chosenFile);
          } else {
            body = JSON.stringify(igView.target ? { channel: igView.target.channel, eventId: igView.target.eventId, text }
              : { channel: 'dm', text, ...(quickReplies.length ? { quickReplies } : {}), ...(replyToEventId ? { replyToEventId } : {}) });
          }
          const r = await authFetch(`/api/instagram/conversations/${encodeURIComponent(id)}/reply`, { method: 'POST', body });
          if (r?.caption && r.caption.status !== 'sent') showToast(`File sent, but the message was not: ${r.caption.reason || r.caption.status}`, 'warning');
          else showToast(chosenFile && offerHint ? 'Message sent. The file goes when they ask for it.' : 'Sent', 'success');
          openIgConversation(id);
          refreshIgCount();
        } catch (err) { reportError(err); submitBtn.disabled = false; submitBtn.removeAttribute('aria-busy'); }
        refreshIgDmBlocked();
      });
    };
    draw();
  }

  // Instagram is on unless an admin switched it off (server); Lead Ads is on
  // for every account (2026-12-22), asked separately so the two never mix.
  // Agents get 403 from lead-ads/status and never see the Ads page anyway.
  function setSocialEnabled(on) {
    state.socialEnabled = Boolean(on);
    document.querySelectorAll('[data-social-soon]').forEach((el) => { el.hidden = state.socialEnabled; });
  }
  async function applySocialAccess() {
    const [ig, leads] = await Promise.all(['/api/instagram/status', '/api/lead-ads/status']
      .map((u) => authFetch(u).then((r) => Boolean(r.enabled), () => false)));
    setSocialEnabled(ig);
    state.leadAdsEnabled = leads;
    document.querySelectorAll('[data-leadads-soon]').forEach((el) => { el.hidden = leads; });
    document.getElementById('ads-tab-leads').hidden = !leads;
    if (!leads) adsView.tab = 'ctwa';
  }

  // --- Instagram Rules + Settings tabs (IG2/IG3), Owner/Admin/Manager ---
  const IG_APPLIES_LABEL = { comment: 'Comment', dm: 'DM', story: 'Story reply', story_mention: 'Story mention', link: 'Link', ad: 'Instagram ad', live: 'Live video' };
  const IG_ACTION_LABEL = { public_reply: 'Public reply', private_reply: 'DM', both: 'Public reply + DM', dm_reply: 'DM', start_flow: 'Starts a bot flow' };
  const igRules = { list: [], editing: null, media: null, file: null, cards: [] };
  const splitWords = (v) => [...new Set(String(v || '').split(',').map((w) => w.trim()).filter(Boolean))];
  const igVal = (id) => document.getElementById(id).value;

  // Post pickers (rule "On which post", inbox "Share a post"): every post and reel,
  // narrowed by the search box beside the select. `any` = label of a leading "" option;
  // `keep` = id to keep selected (shown as "Post <id>" if no longer in the list).
  async function igLoadMedia() {
    if (!igRules.media) {
      try { igRules.media = (await authFetch('/api/instagram/media')).media; } catch { igRules.media = []; }
    }
    return igRules.media;
  }
  const igPostLabel = (m) => [m.type === 'VIDEO' ? 'Reel' : 'Post', m.at ? new Date(m.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '', m.caption || m.permalink || m.id].filter(Boolean).join(' · ');
  function igFillPostPicker(sel, search, { any, keep } = {}) {
    const q = (search?.value || '').trim().toLowerCase();
    const media = igRules.media || [];
    const hits = media.filter((m) => !q || `${m.caption} ${m.permalink}`.toLowerCase().includes(q));
    if (search) search.placeholder = media.length ? `Search ${media.length} posts by caption` : 'No posts found';
    sel.innerHTML = (any ? `<option value="">${esc(any)}</option>` : '')
      + hits.map((m) => `<option value="${esc(m.id)}">${esc(igPostLabel(m))}</option>`).join('')
      + (!any && !hits.length ? `<option value="">${media.length ? 'No posts match' : 'No posts found'}</option>` : '');
    if (keep && ![...sel.options].some((o) => o.value === keep)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(keep)}">${keep.startsWith('next') ? 'My next post' : `Post ${esc(keep)}`}</option>`);
    if (keep) sel.value = keep;
    else if (q && hits.length) sel.value = hits[0].id;
  }

  function hideIgPanels() {
    ['ig-dm-blocked', 'ig-page-tabs', 'ig-layout', 'ig-rules', 'ig-cleanup', 'ig-settings'].forEach((id) => { document.getElementById(id).hidden = true; });
    igAutomations.hide();
    igComments.hide();
  }

  function setIgTab(tab) {
    igView.tab = (state.actorRole === 'Agent' ? ['comments', 'automations'] : ['comments', 'automations', 'rules', 'cleanup', 'settings']).includes(tab) ? tab : 'inbox';
    document.querySelectorAll('.ig-page-tab').forEach((b) => {
      const on = b.dataset.igTab === igView.tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
      if (on) { // on a phone the tabs slide: bring the chosen one to the middle, without moving the page
        const strip = b.parentElement;
        strip.scrollLeft += b.getBoundingClientRect().left - strip.getBoundingClientRect().left - (strip.clientWidth - b.offsetWidth) / 2;
      }
    });
    // Answering comments needs the room; a connection that has a problem still shows.
    document.getElementById('ig-connect').hidden = igView.tab === 'comments' && igView.accounts.every((a) => a.status === 'active' && a.webhookSubscribed);
    document.getElementById('ig-layout').hidden = igView.tab !== 'inbox';
    document.getElementById('ig-rules').hidden = igView.tab !== 'rules';
    document.getElementById('ig-cleanup').hidden = igView.tab !== 'cleanup';
    document.getElementById('ig-settings').hidden = igView.tab !== 'settings';
    if (igView.tab === 'automations') igAutomations.show(igView.accounts); else igAutomations.hide();
    if (igView.tab === 'comments') igComments.show(igView.accounts); else igComments.hide();
    if (igView.tab === 'rules') loadIgRules();
    else if (igView.tab === 'cleanup') loadIgClean();
    else if (igView.tab === 'settings') loadIgSettings();
    else if (igView.tab === 'inbox') loadIgList({ append: false });
  }
  document.querySelectorAll('.ig-page-tab').forEach((b) => b.addEventListener('click', () => setIgTab(b.dataset.igTab)));
  document.getElementById('ig-page-tabs')?.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const tabs = [...document.querySelectorAll('.ig-page-tab:not([hidden])')];
    const i = tabs.indexOf(document.activeElement);
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    setIgTab(next.dataset.igTab);
  });

  // The Automations and Comments tabs (ig-automations.js, ig-comments.js) work with this page's own helpers.
  const { igAutomations } = window;
  const nothing = () => {};
  const igComments = window.igComments || { init: nothing, show: nothing, hide: nothing }; // not loaded: the other tabs still work
  const igHelpers = {
    authFetch, esc, showToast, reportError, showConfirm, connectInstagram,
    isAgent: () => state.actorRole === 'Agent',
    isLeaving: () => leavingPage, // signed out: the page reloads and nothing may stop that
    openFile: openIgFile,
    openTab: setIgTab,
    openPerson: (id, answerComment) => {
      setIgTab('inbox');
      openIgConversation(id, answerComment).then(() => {
        document.getElementById('ig-thread').scrollIntoView({ block: 'nearest' });
        if (answerComment) document.getElementById('ig-reply-text')?.focus();
      });
    },
  };
  // Comments and mentions still to answer, on the tab.
  function setIgCount(n) {
    const el = document.getElementById('ig-comments-count');
    el.hidden = !(n > 0);
    el.firstElementChild.textContent = n > 99 ? '99+' : n || '';
  }
  const refreshIgCount = () => authFetch('/api/instagram/engage/counts').then((r) => setIgCount(r.todo), () => {});
  igComments.init({
    ...igHelpers,
    role: () => state.actorRole,
    openAiSettings: () => goToSetupStep(['settings', 'ai-assistant']),
    setCount: setIgCount,
  });
  igAutomations.init({
    ...igHelpers,
    // A rule the new page cannot show opens in its own form.
    openRule: async (id, why) => {
      try {
        const { rules } = await authFetch('/api/instagram/rules');
        const rule = rules.find((r) => r.id === id);
        if (!rule) { showToast('This rule was deleted.', 'error'); return; }
        setIgTab('rules');
        openIgRuleForm(rule);
        if (why) showToast(why, 'info');
      } catch (err) { reportError(err); }
    },
    openFlow: async (id, onClose) => {
      try { await openFlowEditor(id); } catch (err) { reportError(err); return; }
      const modal = document.getElementById('modal-bot-flow-editor');
      const watch = new MutationObserver(() => { if (!modal.classList.contains('open')) { watch.disconnect(); onClose(); } });
      watch.observe(modal, { attributes: true, attributeFilter: ['class'] });
    },
  });

  async function loadIgRules() {
    const tbody = document.getElementById('ig-rules-tbody');
    try { const r = await authFetch('/api/instagram/rules'); igRules.list = r.rules; } catch (err) {
      tbody.innerHTML = `<tr><td colspan="6">Couldn't load rules: ${esc(err.message || 'error')}</td></tr>`;
      return;
    }
    tbody.innerHTML = igRules.list.map((r) => `<tr data-ig-rule="${esc(r.id)}">
        <td><strong>${esc(r.name)}</strong>${r.mediaId ? `<br><span class="settings-muted">${r.mediaId.startsWith('next') ? 'Your next post' : 'One post'}</span>` : ''}${r.appliesTo === 'comment' ? `
          <div class="ig-past-run" data-ig-past-run hidden><span data-ig-past-text></span>
            <button type="button" class="btn-secondary btn-sm" data-ig-past-stop aria-label="${esc(`Stop sending rule ${r.name} to past comments`)}">Stop</button><span class="settings-muted" data-ig-past-why></span></div>` : ''}</td>
        <td>${esc(IG_APPLIES_LABEL[r.appliesTo])}</td>
        <td>${['link', 'ad'].includes(r.appliesTo) ? '' : esc(r.keywords.join(', '))}</td>
        <td>${esc(IG_ACTION_LABEL[r.action])}${r.flow ? `<br><span class="settings-muted">${esc(r.flow.name)}${r.flow.status === 'active' ? '' : ` (${esc(r.flow.status)}, will not run)`}</span>` : ''}${r.file ? `<br><span class="settings-muted">+ ${esc(r.file.name)}</span>` : ''}${r.inviteFollow ? '<br><span class="settings-muted">Invites to follow</span>' : ''}${r.reminderHours ? '<br><span class="settings-muted">Reminder if quiet</span>' : ''}${r.askWhatsapp ? '<br><span class="settings-muted">Asks for WhatsApp number</span>' : ''}${r.replyVariants || r.dmVariants ? `<br><span class="settings-muted">${1 + Math.max(r.replyVariants?.length || 0, r.dmVariants?.length || 0)} replies take turns</span>` : ''}${r.quickReplies?.length ? `<br><span class="settings-muted">+ ${r.quickReplies.length} button${r.quickReplies.length === 1 ? '' : 's'}</span>` : ''}${r.cards?.length ? `<br><span class="settings-muted">+ ${r.cards.length} card${r.cards.length === 1 ? '' : 's'}</span>` : ''}</td>
        ${['link', 'ad', 'live'].includes(r.appliesTo) ? `<td>${r.enabled ? 'On' : 'Off'}</td>
        <td class="ig-row-actions"><button type="button" class="btn-secondary btn-sm" data-ig-rule-open>Open automation</button></td>` : `<td><input type="checkbox" data-ig-rule-toggle ${r.enabled ? 'checked' : ''} aria-label="${esc(`Rule ${r.name} is on`)}"></td>
        <td class="ig-row-actions">${r.appliesTo === 'comment' ? `<button type="button" class="btn-secondary btn-sm" data-ig-past-open aria-label="${esc(`Send to past comments: ${r.name}`)}">Send to past comments</button> ` : ''}<button type="button" class="btn-secondary btn-sm" data-ig-rule-edit>Edit</button> <button type="button" class="btn-secondary btn-sm" data-ig-rule-delete>Delete</button></td>`}
      </tr>`).join('') || '<tr><td colspan="6" class="settings-muted">No rules yet. Example: comments with "price" get a DM with your price list.</td></tr>';
    const ruleOf = (el) => igRules.list.find((r) => r.id === el.closest('[data-ig-rule]').dataset.igRule);
    tbody.querySelectorAll('[data-ig-rule-toggle]').forEach((el) => el.addEventListener('change', async () => {
      const r = ruleOf(el);
      try {
        await authFetch(`/api/instagram/rules/${encodeURIComponent(r.id)}`, { method: 'PUT', body: JSON.stringify({ ...r, fileId: r.file?.id || null, enabled: el.checked }) });
        r.enabled = el.checked;
      } catch (err) { el.checked = !el.checked; reportError(err); if (err.body?.code === 'is_automation') loadIgRules(); }
    }));
    tbody.querySelectorAll('[data-ig-rule-open]').forEach((el) => el.addEventListener('click', () => { const r = ruleOf(el); setIgTab('automations'); igAutomations.open(r.flowId); }));
    tbody.querySelectorAll('[data-ig-rule-edit]').forEach((el) => el.addEventListener('click', () => openIgRuleForm(ruleOf(el))));
    tbody.querySelectorAll('[data-ig-rule-delete]').forEach((el) => el.addEventListener('click', () => {
      const r = ruleOf(el);
      showConfirm({
        title: `Delete rule "${r.name}"?`, confirmLabel: 'Delete', body: 'Replies it already sent stay in the conversations.',
        onConfirm: async () => {
          try { await authFetch(`/api/instagram/rules/${encodeURIComponent(r.id)}`, { method: 'DELETE' }); showToast('Rule deleted', 'success'); } catch (err) { reportError(err); }
          loadIgRules();
        },
      });
    }));
    tbody.querySelectorAll('[data-ig-past-open]').forEach((el) => el.addEventListener('click', () => openIgPast(ruleOf(el))));
    tbody.querySelectorAll('[data-ig-past-stop]').forEach((el) => el.addEventListener('click', () => stopIgPastRun(ruleOf(el))));
    loadIgPastRuns();
  }

  // --- Send a comment rule to people who already commented
  // (build-docs/features/instagram-past-comments.md) ---
  const IG_PAST_POLL_MS = 15_000;
  const igPast = { runs: [], poll: null, runsSeq: 0, seq: 0, rule: null, data: null, picked: new Set(), sending: false };
  const people = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const igPastCounts = (run) => [`${run.sent} of ${run.total} sent`, run.skipped && `${run.skipped} skipped`, run.failed && `${run.failed} failed`].filter(Boolean).join(', ');

  // Progress is written into the rows that are already there, so the table is
  // never rebuilt under the person's cursor.
  function drawIgPastRuns() {
    document.querySelectorAll('[data-ig-past-run]').forEach((box) => {
      const row = box.closest('[data-ig-rule]');
      const run = igPast.runs.find((r) => r.ruleId === row.dataset.igRule);
      const stop = box.querySelector('[data-ig-past-stop]');
      const going = run?.status === 'running';
      if (!going && document.activeElement === stop) row.querySelector('[data-ig-past-open]').focus();
      box.hidden = !run;
      stop.hidden = !going;
      if (!run) return;
      box.querySelector('[data-ig-past-text]').textContent = `Past comments${run.status === 'stopped' ? ' stopped' : ''}: ${igPastCounts(run)}`;
      box.querySelector('[data-ig-past-why]').textContent = (going ? run.waiting : run.reason) || '';
    });
    drawIgRuleRunNote();
  }

  function drawIgRuleRunNote() {
    document.getElementById('ig-rule-run-note').hidden = !igRules.editing
      || !igPast.runs.some((r) => r.status === 'running' && r.ruleId === igRules.editing.id);
  }

  async function loadIgPastRuns() {
    const seq = ++igPast.runsSeq;
    clearTimeout(igPast.poll);
    // Kept as they were on a failure: progress is extra, the rules still work.
    const runs = await authFetch('/api/instagram/past-runs').then((r) => r.runs || [], () => igPast.runs);
    if (seq !== igPast.runsSeq) return;
    igPast.runs = runs;
    drawIgPastRuns();
    if (!runs.some((r) => r.status === 'running')) return;
    igPast.poll = setTimeout(() => {
      if (state.currentView === 'instagram' && igView.tab === 'rules') loadIgPastRuns();
    }, IG_PAST_POLL_MS);
  }

  function stopIgPastRun(rule) {
    const run = igPast.runs.find((r) => r.ruleId === rule.id);
    if (!run) return;
    showConfirm({
      title: 'Stop sending to past comments?', confirmLabel: 'Stop sending',
      body: 'People still waiting will get nothing. Messages already sent stay sent.',
      onConfirm: async () => {
        try {
          await authFetch(`/api/instagram/past-runs/${encodeURIComponent(run.id)}/stop`, { method: 'POST' });
          showToast('Stopped', 'success');
        } catch (err) { reportError(err); }
        await loadIgPastRuns();
      },
    });
  }

  const igPastOpen = () => document.getElementById('modal-ig-past').classList.contains('open');
  const igAgo = (at) => {
    const h = Math.max(0, Math.floor((Date.now() - new Date(at)) / 3_600_000));
    if (h < 1) return 'less than an hour ago';
    return h < 24 ? `${h} hour${h === 1 ? '' : 's'} ago` : `${Math.floor(h / 24)} day${h < 48 ? '' : 's'} ago`;
  };

  // What a rule with a file sends after someone answers its DM, in the order of
  // igAutomation.sendOfferedFile. An empty text means the default, which is the
  // rule form's placeholder.
  function igPastAfterAnswer(r) {
    if (!r.file) return [];
    const text = (v, id) => v || document.getElementById(id).placeholder;
    const cards = r.cards || [];
    return [
      r.askWhatsapp && ['WhatsApp number question, if Wasi does not have their number', text(r.whatsappText, 'ig-rule-wa-text')],
      ['File', r.file.name],
      cards.length && [`${cards.length} card${cards.length === 1 ? '' : 's'}`, cards.map((c) => c.title).join('\n')],
      r.inviteFollow && ['Invitation to follow you, with your profile link, only to people who don\'t follow you yet', text(r.inviteText, 'ig-rule-invite-text')],
      r.reminderHours && [`One reminder after ${r.reminderHours} hour${r.reminderHours === 1 ? '' : 's'} if they go quiet`, text(r.reminderText, 'ig-rule-remind-text')],
    ].filter(Boolean);
  }

  // keepOff: people unticked before the list reloaded itself; they stay unticked.
  async function openIgPast(rule, keepOff = new Set()) {
    const seq = ++igPast.seq; // a late answer for an earlier opening is dropped
    Object.assign(igPast, { rule, data: null, picked: new Set() });
    const body = document.getElementById('ig-past-body');
    document.getElementById('ig-past-rule').textContent = `Rule: ${rule.name}`;
    body.innerHTML = `<p class="text-muted" role="status">Checking Instagram for comments from the last 7 days. This can take up to 20 seconds.</p>
      <div class="stack-3" aria-hidden="true">${'<span class="skeleton sk-kpi"></span>'.repeat(4)}</div>`;
    drawIgPastFooter();
    document.getElementById('modal-ig-past').classList.add('open');
    let data; let fresh;
    try {
      data = await authFetch(`/api/instagram/rules/${encodeURIComponent(rule.id)}/past-comments?refresh=1`, { timeoutMs: 60_000 });
      // Read after data.rule.version, so a later change is refused instead of sent unseen.
      fresh = (await authFetch('/api/instagram/rules')).rules.find((r) => r.id === rule.id);
      if (!fresh) throw new Error('This rule was deleted.');
    } catch (err) {
      if (seq !== igPast.seq || !igPastOpen()) return;
      body.innerHTML = `<div class="error-state" role="alert"><p>Could not load the comments: ${esc(err.message || 'error')}</p>
        <button type="button" class="btn-secondary btn-auto" id="ig-past-retry">Try again</button></div>`;
      document.getElementById('ig-past-retry').addEventListener('click', () => openIgPast(rule, keepOff));
      return;
    }
    if (seq !== igPast.seq || !igPastOpen()) return;
    Object.assign(igPast, { data, rule: fresh });
    document.getElementById('ig-past-rule').textContent = `Rule: ${fresh.name}`;
    igPast.picked = new Set(data.people.map((p) => p.eventId).filter((id) => !keepOff.has(id)));
    drawIgPast();
    if (data.running) loadIgPastRuns(); // so its Stop is in the list behind this drawer
  }

  function drawIgPast() {
    const { data: d, rule } = igPast;
    const body = document.getElementById('ig-past-body');
    const alert = (tone, text) => `<div class="alert alert-${tone}" role="status"><span>${esc(text)}</span></div>`;
    const who = (p) => `<strong>${p.handle ? `@${esc(p.handle)}` : 'Instagram user'}</strong> <span class="settings-muted">${esc(igAgo(p.at))}</span><span class="ig-past-text">${esc(p.text)}</span>`;
    const m = d.message || {};
    const other = igRules.list.find((r) => r.id === d.running?.ruleId);
    const turns = rule.replyVariants || rule.dmVariants;
    const out = [['Public reply', m.publicReply], ['DM', m.dm], ['Starts bot flow', m.flowName]].filter(([, v]) => v);
    const later = m.dm ? igPastAfterAnswer(rule) : [];
    const lines = (rows) => `<dl class="ig-past-out">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    const seen = d.onInstagram; // null when not known
    const hidden = !d.blocked && seen?.counted > seen?.shared;
    body.innerHTML = [
      hidden ? alert('info', `Instagram counts ${seen.counted} comment${seen.counted === 1 ? '' : 's and replies'} on this post, but shared only ${seen.shared} with Wasi. The others may be hidden: open the post in the Instagram app and look under "View hidden comments", then open this list again.`) : '',
      d.running ? alert('info', `${d.running.ruleId === rule.id ? 'This rule' : other ? `Another rule, "${other.name}",` : 'Another rule'} is already being sent to past comments (${igPastCounts(d.running)}). Wait until it finishes, or press Stop in the rules list.`) : '',
      !d.blocked && !d.running && d.waiting ? alert('info', `You can send now, but messages go out later. ${d.waiting}`) : '',
      d.blocked ? alert('warning', d.blocked) : '',
      !d.blocked && d.importError ? alert('warning', `Some older comments may be missing from this list. ${d.importError}`) : '',
      !d.blocked && d.rule?.matchesAny ? alert('warning', 'This rule answers any comment, so these people did not ask for a message with a keyword. Too many unwanted DMs can make Instagram limit your account.') : '',
      d.blocked ? '' : `<section aria-labelledby="ig-past-out-title"><h4 class="drawer-section-title" id="ig-past-out-title">What goes out</h4>
        ${lines(out)}${turns ? '<p class="form-hint">The other replies in this rule take turns with this one.</p>' : ''}${m.flowName ? '<p class="form-hint">The flow\'s next steps go only to people who answer.</p>' : ''}</section>`,
      !d.blocked && later.length ? `<section aria-labelledby="ig-past-later-title"><h4 class="drawer-section-title" id="ig-past-later-title">Then, only to people who answer the DM</h4>
        ${lines(later)}</section>` : '',
      d.blocked ? '' : d.people.length ? `<fieldset class="ig-past-people"><legend class="drawer-section-title">Who gets it</legend>
        <p class="form-hint">Wasi cannot see DMs you typed in the Instagram app. Untick anyone you already answered there.</p>
        <label class="ig-past-row"><input type="checkbox" id="ig-past-all"> <span class="fw-600">Select all</span></label>
        ${d.people.map((p) => `<label class="ig-past-row"><input type="checkbox" data-ig-past-id="${esc(p.eventId)}"${igPast.picked.has(p.eventId) ? ' checked' : ''}> <span>${who(p)}</span></label>`).join('')}</fieldset>`
        : '<div class="empty-state"><div class="empty-title">Nobody to send to</div>No comment from the last 7 days fits this rule and is still unanswered.</div>',
      !d.blocked && d.skipped.length ? `<details class="ig-past-left"><summary>Left out (${d.skipped.length})</summary>
        <ul>${d.skipped.map((p) => `<li>${who(p)}<span class="settings-muted">${esc(p.reason)}</span></li>`).join('')}</ul></details>` : '',
    ].join('');
    const all = document.getElementById('ig-past-all');
    const boxes = [...body.querySelectorAll('[data-ig-past-id]')];
    const sync = () => {
      igPast.picked = new Set(boxes.filter((b) => b.checked).map((b) => b.dataset.igPastId));
      all.checked = igPast.picked.size === boxes.length;
      all.indeterminate = igPast.picked.size > 0 && !all.checked;
      drawIgPastFooter();
    };
    boxes.forEach((b) => b.addEventListener('change', sync));
    all?.addEventListener('change', () => { boxes.forEach((b) => { b.checked = all.checked; }); sync(); });
    if (all) sync(); else drawIgPastFooter();
  }

  // The server's estimate covers everyone; for fewer people this repeats its
  // estimateFor (igPastComments.js): what is left of this hour and day first,
  // then hour by hour, oldest comment first.
  function igPastEstimate() {
    const { data: d, picked } = igPast;
    if (picked.size === d.people.length && d.estimate) return d.estimate;
    const { perHour, perDay, sendsPerPerson: per, leftHour = perHour, leftDay = perDay } = d.pace; // all count sends
    let hour = 0; let hourRoom = leftHour; let dayRoom = leftDay; let hours = 0; let willExpire = 0;
    if (Math.min(perHour, perDay) < per) return { hours, willExpire }; // never enough room for one person
    const ends = d.people.filter((p) => picked.has(p.eventId)).map((p) => new Date(p.expiresAt) - Date.now()).sort((a, b) => a - b);
    ends.forEach((left) => {
      while (Math.min(hourRoom, dayRoom) < per) {
        hour += 1; hourRoom = perHour;
        if (hour % 24 === 0) dayRoom = perDay;
      }
      if (left <= hour * 3_600_000) { willExpire += 1; return; }
      hourRoom -= per; dayRoom -= per; hours = hour + 1;
    });
    return { hours, willExpire };
  }

  function drawIgPastFooter() {
    const { data: d, picked, sending } = igPast;
    const n = picked.size;
    const ready = Boolean(d) && !d.blocked && d.people.length > 0;
    document.getElementById('ig-past-count').textContent = ready ? `${n} of ${people(d.people.length)} ticked` : '';
    let note = '';
    if (ready && n && !d.running) {
      const { hours, willExpire } = igPastEstimate();
      const time = hours <= 1 ? 'about an hour' : hours < 48 ? `about ${Math.ceil(hours)} hours` : `about ${Math.ceil(hours / 24)} days`;
      note = [
        hours && `Takes ${time}: at most ${d.pace.perHour} message${d.pace.perHour === 1 ? '' : 's'} an hour and ${d.pace.perDay} a day, so there is room for new comments.`,
        willExpire && `${willExpire} comment${willExpire === 1 ? '' : 's'} will pass 7 days before their turn and get nothing.`,
      ].filter(Boolean).join(' ');
    }
    document.getElementById('ig-past-estimate').textContent = note;
    const btn = document.getElementById('ig-past-send');
    btn.textContent = ready ? `Send to ${people(n)}` : 'Send';
    btn.disabled = !ready || !n || Boolean(d.running) || sending;
  }

  document.getElementById('ig-past-send')?.addEventListener('click', () => {
    const { rule, picked, data, seq } = igPast;
    const eventIds = [...picked];
    const how = data.message?.flowName ? `starts the bot flow "${data.message.flowName}" with` : 'answers';
    showConfirm({
      title: `Send to ${people(eventIds.length)}?`, confirmLabel: 'Send now', danger: false,
      body: `Rule "${esc(rule.name)}" ${esc(how)} ${people(eventIds.length)} who already commented. A message that has gone out cannot be taken back.`,
      onConfirm: async () => {
        if (igPast.sending) return;
        igPast.sending = true;
        drawIgPastFooter();
        try {
          await authFetch(`/api/instagram/rules/${encodeURIComponent(rule.id)}/past-comments`, { method: 'POST', body: JSON.stringify({ eventIds, confirm: true, version: data.rule.version }) });
          showToast('Sending has started. The rules list shows progress.', 'success');
          if (seq === igPast.seq) {
            closeConfirm();
            document.getElementById('modal-ig-past').classList.remove('open');
          }
          await loadIgRules();
          // The button that opened the drawer was redrawn with the table.
          // On a phone that button is far right; show the rule's name and progress.
          const row = document.querySelector(`[data-ig-rule="${CSS.escape(rule.id)}"]`);
          row?.querySelector('[data-ig-past-open]')?.focus({ preventScroll: true });
          row?.cells[0].scrollIntoView({ block: 'nearest', inline: 'start' });
        } catch (err) {
          reportError(err);
          // 409: the rule changed or a run started meanwhile, so what is on screen is old.
          if (err.status === 409 && seq === igPast.seq && igPastOpen()) openIgPast(rule, new Set(data.people.map((p) => p.eventId).filter((id) => !picked.has(id))));
        } finally {
          igPast.sending = false;
          drawIgPastFooter();
        }
      },
    });
  });

  function syncIgRuleForm() {
    const comment = igVal('ig-rule-applies') === 'comment';
    const mention = igVal('ig-rule-applies') === 'story_mention';
    const flow = igVal('ig-rule-do') === 'flow';
    const action = igVal('ig-rule-action');
    const hide = (id, hidden) => { document.getElementById(id).hidden = hidden; };
    hide('ig-rule-media-group', !comment);
    hide('ig-rule-keywords-group', mention); // a mention has no text to match
    hide('ig-rule-flow-group', !flow);
    hide('ig-rule-action-group', !comment || flow);
    hide('ig-rule-reply-group', flow || (comment && action === 'private_reply'));
    hide('ig-rule-dm-group', flow || !comment || action === 'public_reply');
    document.getElementById('ig-rule-reply-label').textContent = comment ? 'Public reply' : 'DM reply';
    hide('ig-rule-file-group', flow || (comment && action === 'public_reply'));
    document.getElementById('ig-rule-file-hint').textContent = `${comment
      ? 'Instagram allows only text in the first DM after a comment, so your DM goes with a button such as "Send me the PDF". The file is sent when the person taps it or replies with the word PDF (photo, video or audio for other files).'
      : 'Sent right after the reply.'} PDF, video or audio up to 25 MB; PNG/JPEG up to 8 MB.`;
    hide('ig-rule-qr-group', flow || comment);
    hide('ig-rule-cards-group', flow || (comment && (action === 'public_reply' || !igRules.file)));
    document.getElementById('ig-rule-cards-hint').textContent = comment
      ? 'Sent right after the file, with up to 3 buttons on each card, for example "Start free trial" or "Chat on WhatsApp" (use https://wa.me/ and your number). Not shown on Instagram on a computer.'
      : 'A swipeable row of up to 10 cards, sent after the reply. Each button opens an https:// link, or sends its words back like a typed message. Not shown on Instagram on a computer, so keep the reply text.';
    hide('ig-rule-gates-group', flow || !comment || action === 'public_reply' || !igRules.file);
    hide('ig-rule-invite-more', !document.getElementById('ig-rule-invite').checked);
    hide('ig-rule-remind-more', !document.getElementById('ig-rule-remind').checked);
    hide('ig-rule-wa-more', !document.getElementById('ig-rule-wa').checked);
  }
  // Instagram bot flows for "Start a bot flow" (mc-6).
  async function fillIgRuleFlows(keep) {
    const sel = document.getElementById('ig-rule-flow');
    let flows = [];
    try { flows = (await authFetch('/api/automation-flows')).filter((f) => f.channel === 'instagram' && f.status !== 'archived'); } catch { /* the list stays empty */ }
    sel.innerHTML = '<option value="">Choose an Instagram flow</option>' + flows.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}${f.status === 'active' ? '' : ' (draft)'}</option>`).join('');
    if (keep && !flows.some((f) => f.id === keep)) sel.insertAdjacentHTML('beforeend', `<option value="${esc(keep)}">Current flow</option>`);
    sel.value = keep || '';
  }

  // Card editor: igRules.cards = [{ title, subtitle, imageFileId, image, buttonsText }].
  // Buttons are one per line, "Label | https://link" or "Label | words to send back".
  const igCardButtons = (text) => String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf('|');
    const label = (i < 0 ? l : l.slice(0, i)).trim();
    return { label, value: (i < 0 ? label : l.slice(i + 1).trim()) || label };
  });
  function readIgCards() {
    document.querySelectorAll('[data-ig-card]').forEach((el) => {
      const c = igRules.cards[Number(el.dataset.igCard)];
      c.title = el.querySelector('[data-f="title"]').value;
      c.subtitle = el.querySelector('[data-f="subtitle"]').value;
      c.buttonsText = el.querySelector('[data-f="buttons"]').value;
    });
  }
  function drawIgCards() {
    const box = document.getElementById('ig-rule-cards');
    box.innerHTML = igRules.cards.map((c, i) => `<div class="ig-card-edit" data-ig-card="${i}">
        <div class="ig-card-head"><strong>Card ${i + 1}</strong>
          <button type="button" class="btn-secondary btn-sm" data-ig-card-remove aria-label="Remove card ${i + 1}">Remove</button></div>
        <label class="form-label" for="ig-card-title-${i}">Title</label>
        <input id="ig-card-title-${i}" class="form-input" data-f="title" maxlength="80" value="${esc(c.title || '')}">
        <label class="form-label" for="ig-card-sub-${i}">Subtitle (optional)</label>
        <input id="ig-card-sub-${i}" class="form-input" data-f="subtitle" maxlength="80" value="${esc(c.subtitle || '')}">
        <span class="form-label" id="ig-card-img-label-${i}">Picture (optional, PNG/JPEG)</span>
        ${c.image ? `<span class="ig-file-chosen"><span><i data-lucide="image" class="icon-14"></i> ${esc(c.image.name)}</span>
          <button type="button" class="btn-secondary btn-sm" data-ig-card-img-remove aria-label="Remove picture from card ${i + 1}">Remove</button></span>`
    : `<label class="btn-secondary btn-sm ig-attach" for="ig-card-img-${i}"><i data-lucide="image" class="icon-14"></i> Add picture</label>
          <input type="file" id="ig-card-img-${i}" class="sr-only" accept=".png,.jpg,.jpeg" data-ig-card-img aria-labelledby="ig-card-img-label-${i}">`}
        <label class="form-label" for="ig-card-btn-${i}">Buttons (optional, up to 3, one per line)</label>
        <textarea id="ig-card-btn-${i}" class="form-input" rows="2" data-f="buttons" placeholder="Join now | https://example.com/join&#10;Fees | fees">${esc(c.buttonsText || '')}</textarea>
      </div>`).join('');
    document.getElementById('ig-rule-card-add').hidden = igRules.cards.length >= 10;
    box.querySelectorAll('[data-ig-card-remove]').forEach((b) => b.addEventListener('click', () => {
      readIgCards(); igRules.cards.splice(Number(b.closest('[data-ig-card]').dataset.igCard), 1); drawIgCards();
    }));
    box.querySelectorAll('[data-ig-card-img-remove]').forEach((b) => b.addEventListener('click', () => {
      readIgCards(); const c = igRules.cards[Number(b.closest('[data-ig-card]').dataset.igCard)]; c.image = null; c.imageFileId = null; drawIgCards();
    }));
    box.querySelectorAll('[data-ig-card-img]').forEach((inp) => inp.addEventListener('change', async () => {
      const picked = inp.files[0];
      if (!picked) return;
      readIgCards();
      const c = igRules.cards[Number(inp.closest('[data-ig-card]').dataset.igCard)];
      try {
        const body = new FormData();
        body.append('file', picked);
        const f = await authFetch('/api/instagram/files', { method: 'POST', body });
        if (f.kind !== 'image') { showToast('A card picture must be a PNG or JPEG image.', 'warning'); return; }
        c.image = f; c.imageFileId = f.id;
        drawIgCards();
      } catch (err) { reportError(err); }
    }));
    if (window.lucide) window.lucide.createIcons();
  }
  document.getElementById('ig-rule-card-add')?.addEventListener('click', () => {
    readIgCards();
    if (igRules.cards.length < 10) igRules.cards.push({ title: '', subtitle: '', imageFileId: null, image: null, buttonsText: '' });
    drawIgCards();
    document.getElementById(`ig-card-title-${igRules.cards.length - 1}`)?.focus();
  });

  // Extra replies that take turns with the first one (up to 10 in all).
  const igVariantBoxes = (kind) => [...document.querySelectorAll(`#ig-rule-${kind}-more textarea`)];
  const readIgVariants = (kind) => igVariantBoxes(kind).map((t) => t.value.trim()).filter(Boolean);
  function drawIgVariants(kind, list) {
    const what = kind === 'dm' ? 'DM' : 'Reply';
    const box = document.getElementById(`ig-rule-${kind}-more`);
    box.innerHTML = list.map((text, i) => `<div class="ig-card-edit"><div class="ig-card-head"><label class="form-label" for="ig-rule-${kind}-${i}">${what} ${i + 2}</label>
        <button type="button" class="btn-secondary btn-sm" data-ig-variant-remove="${i}" aria-label="Remove ${what} ${i + 2}">Remove</button></div>
        <textarea id="ig-rule-${kind}-${i}" class="form-input" rows="2" maxlength="${kind === 'dm' ? 1000 : 2200}">${esc(text)}</textarea></div>`).join('');
    document.querySelector(`[data-ig-add-variant="${kind}"]`).hidden = list.length >= 9;
    box.querySelectorAll('[data-ig-variant-remove]').forEach((b) => b.addEventListener('click', () => {
      drawIgVariants(kind, igVariantBoxes(kind).map((t) => t.value).filter((_, i) => i !== Number(b.dataset.igVariantRemove)));
      document.querySelector(`[data-ig-add-variant="${kind}"]`).focus();
    }));
  }
  document.querySelectorAll('[data-ig-add-variant]').forEach((b) => b.addEventListener('click', () => {
    const kind = b.dataset.igAddVariant;
    drawIgVariants(kind, [...igVariantBoxes(kind).map((t) => t.value), '']);
    igVariantBoxes(kind).pop().focus();
  }));

  function showIgRuleFile() {
    const f = igRules.file;
    const box = document.getElementById('ig-rule-file-chosen');
    box.hidden = !f;
    box.innerHTML = f ? `<span><i data-lucide="${IG_FILE_ICON[f.kind] || 'paperclip'}" class="icon-14"></i> ${esc(f.name)} (${esc(igFileSize(f.bytes))})</span>
      <button type="button" class="btn-secondary btn-sm" id="ig-rule-file-remove" aria-label="Remove file from this rule">Remove</button>` : '';
    document.getElementById('ig-rule-file-pick').hidden = Boolean(f);
    document.getElementById('ig-rule-file-remove')?.addEventListener('click', () => { igRules.file = null; showIgRuleFile(); syncIgRuleForm(); });
    if (window.lucide) window.lucide.createIcons();
  }
  document.getElementById('ig-rule-file-input')?.addEventListener('change', async (e) => {
    const picked = e.target.files[0];
    e.target.value = '';
    if (!picked) return;
    // Saving waits for the upload, or the rule would be saved without its file.
    // A form closed or reopened meanwhile must not receive this file.
    const upload = {};
    igRules.upload = upload;
    igRuleUploading(picked.name);
    try {
      const body = new FormData();
      body.append('file', picked);
      const file = await authFetch('/api/instagram/files', { method: 'POST', body });
      if (igRules.upload === upload) igRules.file = file;
    } catch (err) { if (igRules.upload === upload) reportError(err); }
    if (igRules.upload === upload) { igRuleUploading(null); showIgRuleFile(); syncIgRuleForm(); }
  });

  function igRuleUploading(name) {
    if (!name) igRules.upload = null;
    const pick = document.getElementById('ig-rule-file-pick');
    const save = document.getElementById('ig-rule-save');
    document.getElementById('ig-rule-file-input').disabled = !!name;
    save.disabled = !!name;
    save.textContent = name ? 'Uploading file...' : 'Save rule';
    if (name) pick.setAttribute('aria-busy', 'true'); else pick.removeAttribute('aria-busy');
  }

  // `prefill` (ready-made flows) fills in a new rule.
  async function openIgRuleForm(rule, prefill = {}) {
    igRules.editing = rule || null;
    drawIgRuleRunNote();
    igRuleUploading(null);
    const r = rule || { name: '', appliesTo: 'dm', mediaId: null, keywords: [], action: 'both', replyText: '', dmText: '', enabled: true, priority: 0, file: null, ...prefill };
    igRules.file = r.file || null;
    showIgRuleFile();
    document.getElementById('ig-rule-qr').value = (r.quickReplies || []).join(', ');
    igRules.cards = (r.cards || []).map((c) => ({
      title: c.title, subtitle: c.subtitle || '', imageFileId: c.imageFileId || null,
      image: c.imageFileId ? { id: c.imageFileId, name: 'Picture' } : null,
      buttonsText: (c.buttons || []).map((b) => (b.value && b.value !== b.label ? `${b.label} | ${b.value}` : b.label)).join('\n'),
    }));
    drawIgCards();
    document.getElementById('ig-rule-form-title').textContent = rule ? `Edit rule: ${rule.name}` : 'New rule';
    document.getElementById('ig-rule-name').value = r.name;
    document.getElementById('ig-rule-applies').value = r.appliesTo;
    document.getElementById('ig-rule-keywords').value = r.keywords.join(', ');
    document.getElementById('ig-rule-action').value = r.appliesTo === 'comment' && r.action !== 'start_flow' ? r.action : 'both';
    document.getElementById('ig-rule-do').value = r.action === 'start_flow' ? 'flow' : 'reply';
    fillIgRuleFlows(r.flowId || null);
    document.getElementById('ig-rule-reply').value = r.replyText || '';
    document.getElementById('ig-rule-dm').value = r.dmText || '';
    drawIgVariants('reply', r.replyVariants || []);
    drawIgVariants('dm', r.dmVariants || []);
    document.getElementById('ig-rule-invite').checked = Boolean(r.inviteFollow);
    document.getElementById('ig-rule-invite-text').value = r.inviteText || '';
    document.getElementById('ig-rule-remind').checked = Boolean(r.reminderHours);
    document.getElementById('ig-rule-remind-hours').value = String(r.reminderHours || 20);
    document.getElementById('ig-rule-remind-text').value = r.reminderText || '';
    document.getElementById('ig-rule-wa').checked = Boolean(r.askWhatsapp);
    document.getElementById('ig-rule-wa-text').value = r.whatsappText || '';
    document.getElementById('ig-rule-priority').value = r.priority;
    document.getElementById('ig-rule-enabled').checked = r.enabled;
    document.getElementById('ig-rule-form').hidden = false;
    syncIgRuleForm();
    document.getElementById('ig-rule-name').focus();
    await igLoadMedia();
    const sel = document.getElementById('ig-rule-media');
    const search = document.getElementById('ig-rule-media-search');
    search.value = '';
    igFillPostPicker(sel, search, { any: 'Any post', keep: r.mediaId || '' });
    search.oninput = () => igFillPostPicker(sel, search, { any: 'Any post', keep: sel.value && !search.value ? sel.value : '' });
  }
  function closeIgRuleForm() {
    igRules.editing = null;
    document.getElementById('ig-rule-form').hidden = true;
    document.getElementById('ig-rule-new').focus();
  }
  document.getElementById('ig-rule-new')?.addEventListener('click', () => openIgRuleForm(null));

  // Ready-made flows (instagram-ready-made.md): texts to edit, then a rule filled in.
  const IG_READY = {
    pdf: { name: 'Send a PDF', keywords: ['pdf', 'guide'], replyText: 'Sent! Please check your DM.', dmText: 'Hi! Thanks for your comment. Here is the PDF you asked for.', inviteFollow: true, reminderHours: 20 },
    fees: {
      name: 'Fees enquiry', keywords: ['fees', 'fee', 'price', 'cost'], option: 'Course', answer: 'Fees for this course',
      intro: 'Hi! Thanks for asking about our fees. Which course are you interested in? Reply here and I\'ll share the details.',
      question: 'Choose a course to see its fees:',
      number: 'Would you like our team to help you further? Send your WhatsApp number and we\'ll message you there.',
      thanks: 'Thank you! Our team will contact you.',
    },
    demo: {
      name: 'Book a demo', keywords: ['demo', 'trial'], option: 'Time', titles: ['Morning', 'Afternoon', 'Evening'],
      intro: 'Hi! Thanks for your interest in a demo. Reply here and we\'ll find a time that suits you.',
      question: 'Which time suits you best?',
      number: 'Please send your WhatsApp number so our team can confirm the time with you.',
      thanks: 'Thank you! Our team will contact you to confirm the time.',
    },
  };
  let igReadyKind = null;
  document.querySelectorAll('[data-ig-ready]').forEach((btn) => btn.addEventListener('click', () => {
    const t = IG_READY[btn.dataset.igReady];
    if (btn.dataset.igReady === 'pdf') {
      openIgRuleForm(null, { ...t, appliesTo: 'comment' });
      showToast('Attach your PDF, then save');
      return;
    }
    igReadyKind = btn.dataset.igReady;
    document.getElementById('ig-ready-title').textContent = t.name;
    ['intro', 'question', 'number', 'thanks'].forEach((f) => { document.getElementById(`ig-ready-${f}`).value = t[f]; });
    document.getElementById('ig-ready-options').innerHTML = [0, 1, 2].map((i) => `<div class="form-group">
        <label class="form-label" for="ig-ready-opt-${i}">${esc(t.option)} ${i + 1}${i ? ' (optional)' : ''}</label>
        <input id="ig-ready-opt-${i}" class="form-input" maxlength="20" value="${esc(t.titles?.[i] || '')}">
        ${t.answer ? `<label class="form-label" for="ig-ready-ans-${i}">${esc(t.answer)}</label>
        <textarea id="ig-ready-ans-${i}" class="form-input" rows="2" maxlength="1000"></textarea>` : ''}</div>`).join('');
    document.getElementById('modal-ig-ready').classList.add('open');
  }));
  document.getElementById('ig-ready-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = IG_READY[igReadyKind];
    const val = (id) => igVal(id).trim();
    const options = [0, 1, 2].map((i) => ({ title: val(`ig-ready-opt-${i}`), text: t.answer ? val(`ig-ready-ans-${i}`) || null : null })).filter((o) => o.title || o.text);
    if (!options.length || options.some((o) => !o.title)) { showToast(`Write a name for each ${t.option.toLowerCase()}.`, 'error'); return; }
    if (t.answer && options.some((o) => !o.text)) { showToast('Write the fees for every course you added.', 'error'); return; }
    if (['intro', 'question', 'number', 'thanks'].some((f) => !val(`ig-ready-${f}`))) { showToast('A message is empty.', 'error'); return; }
    const save = document.getElementById('ig-ready-save');
    save.disabled = true;
    try {
      const { flow } = await authFetch('/api/instagram/ready-made', { method: 'POST', body: JSON.stringify({
        kind: igReadyKind, intro: val('ig-ready-intro'), question: val('ig-ready-question'), numberText: val('ig-ready-number'), thanks: val('ig-ready-thanks'), options,
      }) });
      document.getElementById('modal-ig-ready').classList.remove('open');
      await openIgRuleForm(null, { name: t.name, appliesTo: 'comment', keywords: t.keywords, action: 'start_flow', flowId: flow.id });
      showToast('Flow ready. Choose the post, then save the rule to start it.', 'success');
    } catch (err) { reportError(err); } finally { save.disabled = false; }
  });
  document.getElementById('ig-rule-cancel')?.addEventListener('click', closeIgRuleForm);
  document.getElementById('ig-rule-applies')?.addEventListener('change', syncIgRuleForm);
  document.getElementById('ig-rule-action')?.addEventListener('change', syncIgRuleForm);
  ['ig-rule-do', 'ig-rule-invite', 'ig-rule-remind', 'ig-rule-wa'].forEach((id) => document.getElementById(id)?.addEventListener('change', syncIgRuleForm));
  document.getElementById('ig-rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const comment = igVal('ig-rule-applies') === 'comment';
    const flow = igVal('ig-rule-do') === 'flow';
    const shown = (id) => !document.getElementById(id).hidden;
    const gates = shown('ig-rule-gates-group');
    const body = {
      name: igVal('ig-rule-name').trim(), appliesTo: igVal('ig-rule-applies'), mediaId: comment ? igVal('ig-rule-media') || null : null,
      keywords: igVal('ig-rule-applies') === 'story_mention' ? ['*'] : splitWords(igVal('ig-rule-keywords')),
      action: flow ? 'start_flow' : comment ? igVal('ig-rule-action') : 'dm_reply',
      flowId: flow ? igVal('ig-rule-flow') || null : null,
      replyText: shown('ig-rule-reply-group') ? igVal('ig-rule-reply').trim() : null,
      dmText: shown('ig-rule-dm-group') ? igVal('ig-rule-dm').trim() : null,
      replyVariants: shown('ig-rule-reply-group') ? readIgVariants('reply') : null,
      dmVariants: shown('ig-rule-dm-group') ? readIgVariants('dm') : null,
      fileId: shown('ig-rule-file-group') ? igRules.file?.id || null : null,
      quickReplies: comment || flow ? null : splitWords(igVal('ig-rule-qr')),
      inviteFollow: gates && document.getElementById('ig-rule-invite').checked,
      inviteText: gates ? igVal('ig-rule-invite-text').trim() : null,
      reminderHours: gates && document.getElementById('ig-rule-remind').checked ? Number(igVal('ig-rule-remind-hours')) : null,
      reminderText: gates ? igVal('ig-rule-remind-text').trim() : null,
      askWhatsapp: gates && document.getElementById('ig-rule-wa').checked,
      whatsappText: gates ? igVal('ig-rule-wa-text').trim() : null,
      cards: !shown('ig-rule-cards-group') ? null : (readIgCards(), igRules.cards.map((c) => ({
        title: c.title.trim(), subtitle: c.subtitle.trim() || null, imageFileId: c.imageFileId || null, buttons: igCardButtons(c.buttonsText),
      }))),
      enabled: document.getElementById('ig-rule-enabled').checked, priority: Number(igVal('ig-rule-priority')) || 0,
    };
    const id = igRules.editing?.id;
    try {
      await authFetch(id ? `/api/instagram/rules/${encodeURIComponent(id)}` : '/api/instagram/rules', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
      showToast('Rule saved', 'success');
      closeIgRuleForm();
      loadIgRules();
    } catch (err) {
      reportError(err);
      if (err.body?.code === 'is_automation') { closeIgRuleForm(); loadIgRules(); } // went live as an automation meanwhile
    }
  });
  document.getElementById('ig-try-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const kind = igVal('ig-try-kind');
    const out = document.getElementById('ig-try-result');
    try {
      const r = await authFetch('/api/instagram/rules/test', { method: 'POST', body: JSON.stringify({ appliesTo: kind, text: igVal('ig-try-text') }) });
      out.textContent = r.blocked ? `Contains the blocked word "${r.blocked}": no automatic reply. It shows under Needs a person.`
        : r.rule ? `Rule "${r.rule.name}" would ${r.rule.action === 'start_flow' ? 'start its bot flow' : `answer (${IG_ACTION_LABEL[r.rule.action]})`}${!r.rule.mediaId ? '' : r.rule.mediaId.startsWith('next') ? ', on your next post only' : ', on its one post only'}.`
          : kind === 'comment' ? 'No rule matches. Nothing is sent.' : 'No rule matches. The AI answers it if AI replies are on.';
    } catch (err) { reportError(err); }
  });

  // --- Instagram comment clean-up (build-docs/features/instagram-comment-clean-up.md) ---
  const IG_HIDE_REASON = { word: 'Your word', bad_word: 'Bad word', link: 'Link', phone: 'Phone number', person: 'Hidden by your team' };
  const igHideWhy = (x) => `${IG_HIDE_REASON[x.reason] || 'Hidden'}${x.detail ? `: ${x.detail}` : ''}`;
  const igClean = { saved: null, chain: Promise.resolve(), tryNo: 0, offset: 0 };
  const IG_CLEAN_SWITCHES = ['on', 'links', 'badWords', 'phones'];
  const IG_CLEAN_LISTS = ['sites', 'badWordList', 'words', 'trusted'];
  const igCleanEl = (k) => document.getElementById(`ig-clean-${k}`);
  const igCleanBusy = async (btn, fn) => {
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try { await fn(); } catch (err) { reportError(err); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  };

  // Hide, show again or delete one comment. True when it worked.
  const igCommentAct = (eventId, what) => authFetch(`/api/instagram/comments/${encodeURIComponent(eventId)}${what === 'delete' ? '' : `/${what}`}`, { method: what === 'delete' ? 'DELETE' : 'POST' });
  function igCommentActionsHtml(t, canLike) {
    if (t.deleted) return '<span class="badge badge-neutral">Deleted on Instagram</span>';
    return `<span class="ig-msg-actions"><button type="button" class="btn-secondary btn-sm" data-ig-comment="${t.hidden ? 'show' : 'hide'}" data-ig-event="${esc(t.id)}">${t.hidden ? 'Show again' : 'Hide'}</button>
      ${state.actorRole === 'Agent' ? '' : `<button type="button" class="btn-secondary btn-sm" data-ig-comment="delete" data-ig-event="${esc(t.id)}">Delete</button>`}
      ${canLike ? `<button type="button" class="icon-btn ig-like" data-ig-like="${esc(t.id)}" aria-pressed="${Boolean(t.liked)}" aria-label="Like this comment" title="Like"><i data-lucide="heart" class="icon-14"></i></button>` : ''}</span>`;
  }
  // The heart answers at once and goes back when Instagram refuses.
  async function likeIgComment(btn, t) {
    if (btn.getAttribute('aria-busy')) return;
    const look = (on) => { t.liked = on; btn.setAttribute('aria-pressed', String(on)); };
    const on = !t.liked;
    look(on);
    btn.setAttribute('aria-busy', 'true');
    try {
      await authFetch(`/api/instagram/engage/${encodeURIComponent(t.id)}/like`, { method: 'POST', body: JSON.stringify({ on }) });
    } catch (err) { look(!on); reportError(err); } finally { btn.removeAttribute('aria-busy'); }
  }
  function bindIgCommentActions(box, reload) {
    box.querySelectorAll('[data-ig-comment]').forEach((b) => b.addEventListener('click', () => {
      const what = b.dataset.igComment;
      const run = () => igCleanBusy(b, async () => {
        try { await igCommentAct(b.dataset.igEvent, what); } catch (err) { if (err.status === 409) reload(); throw err; }
        showToast({ hide: 'Hidden on Instagram', show: 'Visible on Instagram again', delete: 'Deleted from Instagram' }[what], 'success');
        reload();
      });
      if (what !== 'delete') return run();
      return showConfirm({ title: 'Delete this comment?', body: 'It is removed from Instagram for everyone. This cannot be undone. Hide it instead if you may want it back.', confirmLabel: 'Delete', onConfirm: run });
    }));
  }

  function fillIgClean(s) {
    igClean.saved = s;
    IG_CLEAN_SWITCHES.forEach((k) => { igCleanEl(k).checked = s[k]; });
    IG_CLEAN_LISTS.forEach((k) => { igCleanEl(k).value = s[k].join(', '); });
    igCleanLook();
  }
  function igCleanLook() {
    const on = igCleanEl('on').checked;
    igCleanEl('on').parentElement.querySelector('.wasi-toggle-label').textContent = on ? 'On' : 'Off';
    igCleanEl('sites').closest('.ig-clean-more').hidden = !igCleanEl('links').checked;
    igCleanEl('badWordList').closest('.ig-clean-more').hidden = !igCleanEl('badWords').checked;
  }
  function igCleanStatus(text, tone) {
    const el = document.getElementById('ig-clean-status');
    el.textContent = text;
    setTone(el, tone);
  }
  const readIgClean = () => Object.fromEntries([...IG_CLEAN_SWITCHES.map((k) => [k, igCleanEl(k).checked]), ...IG_CLEAN_LISTS.map((k) => [k, splitWords(igCleanEl(k).value)])]);

  // Every change saves by itself, one after the other, so a slow save never overwrites a later one.
  function saveIgClean() {
    if (!igClean.saved) return loadIgClean(); // never loaded: an empty form must not be saved over it
    igCleanLook();
    igCleanStatus('Saving...', 'muted');
    igClean.chain = igClean.chain.then(async () => {
      const body = readIgClean();
      try {
        igClean.saved = await authFetch('/api/instagram/cleanup', { method: 'PUT', body: JSON.stringify(body) });
        igCleanStatus(igClean.saved.on ? 'Saved. New comments are checked as they arrive.' : 'Saved. Clean-up is off: nothing is hidden.', 'success');
        loadIgCleanTry();
      } catch (err) {
        // Something typed wrong: keep it on screen to correct. Anything else: back to what is saved.
        if (err.body?.details) igCleanStatus(`Not saved: ${err.body.details.map((d) => String(d).replace(/^\S+: /, '')).join(' ')}`, 'danger');
        else { fillIgClean(igClean.saved); igCleanStatus('Not saved. Check your connection and try again.', 'danger'); }
      }
    });
    return igClean.chain;
  }

  function igCleanText(x) {
    const at = x.detail ? x.text.toLowerCase().indexOf(x.detail.toLowerCase()) : -1;
    if (at < 0) return esc(x.text);
    return `${esc(x.text.slice(0, at))}<mark>${esc(x.text.slice(at, at + x.detail.length))}</mark>${esc(x.text.slice(at + x.detail.length))}`;
  }
  const igCleanItem = (x, action, note = '') => `<li class="ig-clean-item"><div class="ig-clean-main">
      <span class="ig-msg-meta">@${esc(x.handle || 'unknown')} · ${esc(formatShortDate(x.at))}</span>
      <p>${igCleanText({ ...x, text: x.text || '(no text)' })}</p>
      <span class="badge ${x.error ? 'badge-danger' : 'badge-neutral'}">${esc(x.error ? 'Could not hide' : igHideWhy(x))}</span>${note}</div>${action}</li>`;

  async function loadIgCleanTry() {
    const mine = igClean.tryNo += 1;
    const sum = document.getElementById('ig-clean-try-sum');
    const list = document.getElementById('ig-clean-try');
    let r;
    try { r = await authFetch('/api/instagram/cleanup/try', { method: 'POST', body: JSON.stringify(igClean.saved) }); } catch {
      if (mine === igClean.tryNo) { sum.textContent = "Couldn't check your comments. Open this tab again to retry."; list.innerHTML = ''; }
      return;
    }
    if (mine !== igClean.tryNo) return; // a newer change is being checked
    sum.textContent = !r.looked ? 'No comments yet. The first ones will show here.'
      : `${igClean.saved.on ? 'These settings match' : 'If you turn this on now, it would have hidden'} ${r.hits.length} of your last ${r.looked} comment${r.looked === 1 ? '' : 's'}. This is only a check: nothing changes on Instagram.`;
    list.innerHTML = r.hits.slice(0, 20).map((x) => igCleanItem(x, x.handle ? `<button type="button" class="btn-secondary btn-sm" data-ig-fine="${esc(x.handle)}" aria-label="This one is fine: never hide @${esc(x.handle)}">This one is fine</button>` : '')).join('');
    list.querySelectorAll('[data-ig-fine]').forEach((b) => b.addEventListener('click', () => {
      igCleanEl('trusted').value = [...new Set([...splitWords(igCleanEl('trusted').value), b.dataset.igFine])].join(', ');
      b.disabled = true;
      showToast(`Comments from @${b.dataset.igFine} are never hidden now`, 'success');
      saveIgClean();
    }));
  }

  async function loadIgHidden(append = false) {
    const list = document.getElementById('ig-clean-hidden');
    const more = document.getElementById('ig-clean-hidden-more');
    if (!append) igClean.offset = 0;
    let r;
    try { r = await authFetch(`/api/instagram/cleanup/hidden?offset=${igClean.offset}`); } catch (err) {
      if (append) reportError(err); else list.innerHTML = '<li class="ig-empty">Couldn\'t load the hidden comments. Open this tab again to retry.</li>';
      return;
    }
    igClean.offset += r.items.length;
    const html = r.items.map((x) => igCleanItem(x, `<button type="button" class="btn-secondary btn-sm" data-ig-comment="${x.error ? 'hide' : 'show'}" data-ig-event="${esc(x.id)}">${x.error ? 'Try again' : 'Show again'}</button>`, x.error ? `<p class="form-hint">${esc(x.error)}</p>` : '')).join('');
    if (!append) list.innerHTML = '';
    const from = list.children.length;
    list.insertAdjacentHTML('beforeend', html || (append ? '' : '<li class="ig-empty">Nothing is hidden.</li>'));
    more.hidden = !r.more;
    [...list.children].slice(from).forEach((li) => bindIgCommentActions(li, () => loadIgHidden()));
  }
  async function loadIgClean() {
    igCleanStatus('', 'muted');
    try { fillIgClean(await authFetch('/api/instagram/cleanup')); } catch (err) { reportError(err); return; }
    loadIgCleanTry();
    loadIgHidden();
  }
  document.getElementById('ig-clean-form')?.addEventListener('change', saveIgClean);
  document.getElementById('ig-clean-hidden-more')?.addEventListener('click', (e) => { const b = e.currentTarget; igCleanBusy(b, () => loadIgHidden(true)); });

  function fillIgSettings(s) {
    document.getElementById('ig-set-paused').checked = s.autoPaused;
    document.getElementById('ig-set-hourly').value = s.hourlyCap;
    document.getElementById('ig-set-daily').value = s.dailyCap;
    document.getElementById('ig-set-blocklist').value = s.blocklist.join(', ');
    const ai = document.getElementById('ig-set-ai');
    const ready = s.ai.allowed && s.ai.agentReady;
    ai.checked = s.aiEnabled;
    ai.disabled = !ready && !s.aiEnabled; // can always be switched off
    document.getElementById('ig-set-ai-hint').textContent = !s.ai.allowed
      ? 'Not available for your account yet. Wasi turns it on after a check; ask Wasi support.'
      : !s.ai.agentReady ? 'Set up and switch on your AI assistant first (Settings, AI assistant). It uses the same knowledge as WhatsApp.'
        : s.ai.mode !== 'live' ? 'Your assistant is in practice mode: its replies show as drafts in the conversation and are not sent.'
          : 'Uses the same knowledge, key and monthly limit as your WhatsApp AI assistant. Questions it cannot answer go to Needs a person.';
    const suggest = document.getElementById('ig-set-suggest');
    suggest.checked = s.suggestReplies;
    suggest.disabled = !s.ai.allowed && !s.suggestReplies; // can always be switched off
    document.getElementById('ig-set-suggest-closed').hidden = !suggest.disabled;
  }
  // Saves by itself. What is typed in the form below and not saved yet stays there and is not sent.
  document.getElementById('ig-set-suggest').addEventListener('change', async (e) => {
    const box = e.currentTarget;
    const on = box.checked;
    box.disabled = true;
    try {
      const saved = await authFetch('/api/instagram/settings');
      await authFetch('/api/instagram/settings', { method: 'PUT', body: JSON.stringify({ ...saved, suggestReplies: on }) });
      showToast(on ? 'Suggestions are on' : 'Suggestions are off', 'success');
    } catch (err) { box.checked = !on; reportError(err); } finally { box.disabled = false; box.focus(); }
  });
  async function loadIgSettings() {
    try { fillIgSettings(await authFetch('/api/instagram/settings')); } catch (err) { reportError(err); }
    try { fillIgProfile(await authFetch('/api/instagram/profile')); } catch (err) { reportError(err); }
  }
  function fillIgProfile(p) {
    for (let i = 0; i < 4; i += 1) document.getElementById(`ig-ice-${i}`).value = p.iceBreakers?.[i] || '';
    document.getElementById('ig-menu').value = (p.menu || []).map((m) => (m.value && m.value !== m.label ? `${m.label} | ${m.value}` : m.label)).join('\n');
    document.getElementById('ig-profile-status').textContent = p.connected === false ? 'Connect Instagram first.' : '';
  }
  document.getElementById('ig-profile-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      iceBreakers: [0, 1, 2, 3].map((i) => igVal(`ig-ice-${i}`).trim()).filter(Boolean),
      menu: igCardButtons(igVal('ig-menu')),
    };
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true; btn.setAttribute('aria-busy', 'true');
    try {
      fillIgProfile(await authFetch('/api/instagram/profile', { method: 'PUT', body: JSON.stringify(body) }));
      showToast('Saved on Instagram', 'success');
    } catch (err) { reportError(err); } finally { btn.disabled = false; btn.removeAttribute('aria-busy'); }
  });
  document.getElementById('ig-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = {
      autoPaused: document.getElementById('ig-set-paused').checked,
      hourlyCap: Number(igVal('ig-set-hourly')), dailyCap: Number(igVal('ig-set-daily')),
      blocklist: splitWords(igVal('ig-set-blocklist')), aiEnabled: document.getElementById('ig-set-ai').checked,
    };
    try {
      fillIgSettings(await authFetch('/api/instagram/settings', { method: 'PUT', body: JSON.stringify(body) }));
      showToast('Settings saved', 'success');
    } catch (err) { reportError(err); }
  });

  // Ad Leads is "Coming soon" until Meta approves ad reporting (owner,
  // 2026-11-26). The working page stays in index.html (#ctwa-live); set this
  // to false to turn it back on. localStorage wasi_preview_ctwa=1 shows it
  // anyway, for testing.
  const CTWA_COMING_SOON = true;

  async function renderCtwaView() {
    const live = !CTWA_COMING_SOON || localStorage.getItem('wasi_preview_ctwa') === '1';
    document.getElementById('ctwa-live').hidden = !live;
    document.getElementById('ctwa-coming-soon').hidden = live;
    if (!live) return;
    const tbody = document.getElementById('ctwa-ads-tbody');
    const stats = document.getElementById('ctwa-stats');
    if (!tbody || !stats) return;
    document.getElementById('ctwa-chats-card').hidden = true;
    document.getElementById('ctwa-ads-card').hidden = false;
    tbody.innerHTML = analyticsLoadingRow(8);
    renderAdsConnect();
    const since = ctwaSince();
    try {
      const { totals, bySource, adsAccount } = await authFetch(`/api/analytics/ctwa${since ? `?since=${encodeURIComponent(since)}` : ''}`);
      const cur = adsAccount?.currency ? `${adsAccount.currency} ` : '';
      const moneyCell = (v) => (v == null ? '-' : `${cur}${Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
      if (state.currentView !== 'ctwa') return;
      stats.innerHTML = [
        statTile('user-plus', 'Leads from ads', formatCount(totals.leads), 'Chats started from an ad'),
        statTile('megaphone', 'Ads with leads', formatCount(totals.ads)),
        statTile('message-square', 'Ad messages', formatCount(totals.messages)),
        ...(totals.spend != null ? [statTile('wallet', 'Ad spend', moneyCell(totals.spend)), statTile('target', 'Cost per lead', moneyCell(totals.costPerLead))] : []),
      ].join('');
      if (adsAccount?.error) showToast(`Couldn't load ad numbers from Meta: ${adsAccount.error}`, 'warning');
      state.ctwaAds = bySource;
      tbody.innerHTML = bySource.length ? bySource.map((ad, i) => `
        <tr class="ctwa-ad-row" data-ctwa-ad="${i}" tabindex="0" aria-label="Show chats from ${esc(ctwaAdName(ad))}">
          <td data-label="Ad"><span class="analytics-name">${esc(ctwaAdName(ad))}</span>${ad.sourceUrl && /^https?:/i.test(ad.sourceUrl) ? ` <a href="${esc(ad.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="ctwa-ad-link" aria-label="Open the ad">View ad</a>` : ''}</td>
          <td data-label="Leads">${esc(formatCount(ad.leadCount))}</td>
          <td data-label="Messages">${esc(formatCount(ad.messageCount))}</td>
          <td data-label="Spend">${esc(moneyCell(ad.spend))}</td>
          <td data-label="Clicks">${ad.clicks == null ? '-' : esc(formatCount(ad.clicks))}</td>
          <td data-label="Cost per lead">${esc(moneyCell(ad.costPerLead))}</td>
          <td data-label="First lead">${esc(formatShortDate(ad.firstAt))}</td>
          <td data-label="Latest lead">${esc(formatShortDate(ad.lastAt))}</td>
        </tr>`).join('')
        : analyticsEmptyRow(8, 'No chats from ads yet', 'When someone taps a Click-to-WhatsApp ad and messages you, the chat shows up here automatically.');
      tbody.querySelectorAll('[data-ctwa-ad]').forEach((row) => {
        const open = (e) => { if (!e.target.closest('a')) renderCtwaChats(state.ctwaAds[row.dataset.ctwaAd]); };
        row.addEventListener('click', open);
        row.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); open(e); } });
      });
    } catch (err) {
      stats.innerHTML = '';
      tbody.innerHTML = analyticsErrorRow(5, err.message || 'Couldn’t load ad leads.', 'ctwa-retry');
      document.getElementById('ctwa-retry')?.addEventListener('click', renderCtwaView);
    }
    refreshIcons();
  }

  async function renderCtwaChats(ad) {
    if (!ad) return;
    const card = document.getElementById('ctwa-chats-card');
    const tbody = document.getElementById('ctwa-chats-tbody');
    document.getElementById('ctwa-ads-card').hidden = true;
    card.hidden = false;
    document.getElementById('ctwa-chats-title').textContent = ctwaAdName(ad);
    tbody.innerHTML = analyticsLoadingRow(5);
    const params = new URLSearchParams();
    if (ad.sourceId) params.set('sourceId', ad.sourceId);
    if (ad.headline) params.set('headline', ad.headline);
    const since = ctwaSince();
    if (since) params.set('since', since);
    try {
      const { chats } = await authFetch(`/api/analytics/ctwa/chats?${params}`);
      tbody.innerHTML = chats.length ? chats.map((c) => `
        <tr>
          <td data-label="Contact" class="analytics-name">${esc(c.name || phoneLabel(c.phone) || '-')}</td>
          <td data-label="Phone">${esc(phoneLabel(c.phone) || '-')}</td>
          <td data-label="Came in">${esc(formatShortDate(c.firstAt))}</td>
          <td data-label="Ad messages">${esc(formatCount(c.messageCount))}</td>
          <td data-label=""><span class="ctwa-chat-actions">
            <button type="button" class="btn-secondary btn-sm" data-ctwa-open-chat="${esc(c.chatId)}">Open chat</button>
            ${ctwaConversionButtons(c)}
          </span></td>
        </tr>`).join('') : analyticsEmptyRow(5, 'No chats in this date range', '');
      tbody.querySelectorAll('[data-ctwa-open-chat]').forEach((btn) => {
        btn.addEventListener('click', () => openChatById(btn.dataset.ctwaOpenChat));
      });
      tbody.querySelectorAll('[data-ctwa-convert]').forEach((btn) => {
        btn.addEventListener('click', () => reportCtwaConversion(btn.dataset.ctwaConvert, btn.dataset.ctwaChat, ad));
      });
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(5, err.message || 'Couldn’t load chats for this ad.', 'ctwa-chats-retry');
      document.getElementById('ctwa-chats-retry')?.addEventListener('click', () => renderCtwaChats(ad));
    }
    refreshIcons();
  }

  // Ad lead feedback to Meta (build-docs/features/ctwa-conversions.md).
  function ctwaConversionButtons(c) {
    if (!c.hasClickId) return '<span class="settings-muted ctwa-no-clid" title="Meta did not attach an ad click id to this chat">Can\'t report to Meta</span>';
    const done = (ev) => (c.conversions || []).includes(ev);
    return [
      done('LeadSubmitted') ? '<span class="badge badge-success">Lead reported</span>'
        : `<button type="button" class="btn-ghost btn-sm" data-ctwa-convert="LeadSubmitted" data-ctwa-chat="${esc(c.chatId)}">Mark as lead</button>`,
      done('Purchase') ? '<span class="badge badge-success">Sale reported</span>'
        : `<button type="button" class="btn-ghost btn-sm" data-ctwa-convert="Purchase" data-ctwa-chat="${esc(c.chatId)}">Mark sale</button>`,
    ].join('');
  }

  async function reportCtwaConversion(event, chatId, ad) {
    const send = async (value) => {
      try {
        await authFetch(`/api/analytics/ctwa/chats/${chatId}/conversion`, {
          method: 'POST', body: JSON.stringify(value != null ? { event, value } : { event }),
        });
        showToast(event === 'Purchase' ? 'Sale reported to Meta' : 'Lead reported to Meta', 'success');
      } catch (err) { reportError(err); }
      renderCtwaChats(ad);
    };
    if (event === 'Purchase') {
      showPrompt({
        title: 'Report a sale to Meta', label: 'Sale amount in rupees', placeholder: '1499', confirmLabel: 'Report sale',
        onConfirm: async (raw) => {
          const value = Number(String(raw).replace(/[,₹\s]/g, ''));
          if (!Number.isFinite(value) || value <= 0) { showToast('Enter an amount greater than 0', 'warning'); return; }
          await send(value);
        },
      });
    } else {
      showConfirm({
        title: 'Report this chat as a lead?', danger: false, confirmLabel: 'Report lead',
        body: 'Meta uses this to show your ad to more people like this customer. Each chat can be reported once.',
        onConfirm: () => send(),
      });
    }
  }

  async function openChatById(chatId) {
    try {
      const raw = await authFetch(`/api/chats/${encodeURIComponent(chatId)}`);
      let chat = state.chats.find((c) => c.id === raw.id);
      if (!chat) { chat = adaptChat(raw); state.chats.unshift(chat); }
      switchView('chat');
      await openActiveChat(chat);
      renderChatList(state.chatTagFilter);
    } catch (err) {
      reportError(err);
    }
  }

  document.getElementById('ctwa-range')?.addEventListener('change', renderCtwaView);
  document.getElementById('ctwa-chats-back')?.addEventListener('click', () => {
    document.getElementById('ctwa-chats-card').hidden = true;
    document.getElementById('ctwa-ads-card').hidden = false;
  });

  // --- Forms = WhatsApp Flows (build-docs/features/whatsapp-flows.md) ---
  // Fixed form types (lead / booking / survey) with editable wording. Meta
  // lifecycle: draft -> published -> retired; a published form can't be
  // edited on WhatsApp, so the UI offers Duplicate instead.
  const WA_FORM_STATUS = {
    draft: { cls: 'badge-neutral', text: 'Draft' },
    published: { cls: 'badge-success', text: 'Published' },
    deprecated: { cls: 'badge-neutral', text: 'Retired' },
    blocked: { cls: 'badge-danger', text: 'Blocked' },
    throttled: { cls: 'badge-warning', text: 'Throttled' },
  };
  const WA_KIND_ICON = { custom: 'file-plus', lead: 'user-plus', booking: 'calendar', survey: 'star', booking_live: 'calendar-clock', onboarding: 'briefcase' };
  const waFormState = { forms: [], kinds: [], types: {}, maxFields: 20, fields: [], editing: null, kind: 'custom' };
  const canManageForms = () => state.actorRole !== 'Agent';

  async function loadWaFormKinds() {
    if (!waFormState.kinds.length) {
      const [kinds, qt] = await Promise.all([authFetch('/api/whatsapp-flows/kinds'), authFetch('/api/whatsapp-flows/question-types')]);
      waFormState.types = qt.types;
      waFormState.maxFields = qt.maxFields;
      waFormState.kinds = kinds;
    }
    return waFormState.kinds;
  }

  function waFormRow(fm, manage) {
    const st = WA_FORM_STATUS[fm.status] || WA_FORM_STATUS.draft;
    const actions = [];
    if (manage && fm.status === 'draft') actions.push(['edit', 'Edit'], ['publish', 'Publish']);
    if (manage && fm.status !== 'draft') actions.push(['duplicate', 'Duplicate']);
    if (manage && fm.status === 'published') actions.push(['retire', 'Retire']);
    if (manage && fm.status !== 'published') actions.push(['delete', 'Delete']);
    if (manage && fm.status !== 'deprecated') actions.push(['fields', 'Contact fields']);
    if (manage && fm.meta_flow_id && !fm.template_name && fm.status !== 'deprecated') actions.push(['template', 'Send anytime']);
    const error = fm.last_error ? `<div class="wa-form-error">WhatsApp reported: ${esc(fm.last_error)}</div>` : '';
    const tplLine = fm.template_name ? `<div class="settings-muted wa-form-tpl">Template: ${esc(fm.template_status || 'pending')}</div>` : '';
    const buttons = actions.map(([a, label]) => `<button type="button" class="btn-secondary btn-sm" data-wa-form-action="${a}" data-wa-form-id="${esc(fm.id)}">${label}</button>`).join('');
    return `
      <tr>
        <td data-label="Form"><span class="analytics-name">${esc(fm.name)}</span>${error}${tplLine}</td>
        <td data-label="Type">${esc(fm.kindLabel || fm.kind)}</td>
        <td data-label="Status"><span class="badge ${st.cls}">${esc(st.text)}</span></td>
        <td data-label="Responses"><button type="button" class="btn-ghost btn-sm" data-wa-form-responses="${esc(fm.id)}" aria-label="View responses for ${esc(fm.name)}">${esc(formatCount(fm.response_count))}</button></td>
        <td data-label=""><span class="wa-form-actions">${buttons}</span></td>
      </tr>`;
  }

  async function renderWaForms() {
    const tbody = document.getElementById('wa-forms-tbody');
    if (!tbody) return;
    tbody.innerHTML = analyticsLoadingRow(5);
    try {
      waFormState.forms = await authFetch('/api/whatsapp-flows');
      if (state.currentView !== 'whatsapp-flows') return;
      const manage = canManageForms();
      tbody.innerHTML = waFormState.forms.length
        ? waFormState.forms.map((fm) => waFormRow(fm, manage)).join('')
        : analyticsEmptyRow(5, 'No forms yet', manage ? 'Build your own form or start from a template, then send it from a chat or a Bot Flow.' : 'Ask an admin to create a form.',
          { icon: 'clipboard-list', action: manage ? { id: 'wa-forms-empty-new', label: 'New form' } : null });
      document.getElementById('wa-forms-empty-new')?.addEventListener('click', () => document.getElementById('open-wa-form-drawer')?.click());
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(5, err.message || 'Could not load forms.', 'wa-forms-retry');
      document.getElementById('wa-forms-retry')?.addEventListener('click', renderWaForms);
    }
    refreshIcons();
  }

  // Live booking forms (booking_live): availability instead of field wording.
  const LIVE_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function renderLiveFields(config) {
    const def = waKindDef().defaults;
    const c = { ...def, ...(config || {}) };
    document.getElementById('wa-form-title').value = c.title;
    document.getElementById('wa-form-submit').value = c.submitLabel;
    document.getElementById('wa-form-fields').innerHTML = `
      <fieldset class="wa-form-field" data-live-fields>
        <legend class="form-label">When can people book?</legend>
        <div class="live-days" role="group" aria-label="Booking days">
          ${LIVE_DAYS.map((d, i) => `<label class="live-day"><input type="checkbox" data-live-day="${i}" ${c.days.includes(i) ? 'checked' : ''} /> ${d}</label>`).join('')}
        </div>
        <div class="live-grid">
          <div class="form-group"><label class="form-label" for="live-start">Opens</label><input type="time" id="live-start" class="form-input" value="${esc(c.start)}" /></div>
          <div class="form-group"><label class="form-label" for="live-end">Closes</label><input type="time" id="live-end" class="form-input" value="${esc(c.end)}" /></div>
          <div class="form-group"><label class="form-label" for="live-slot">Slot length</label>
            <select id="live-slot" class="form-input">${[15, 20, 30, 45, 60, 90, 120].map((m) => `<option value="${m}" ${m === c.slotMinutes ? 'selected' : ''}>${m} minutes</option>`).join('')}</select></div>
          <div class="form-group"><label class="form-label" for="live-capacity">People per slot</label><input type="number" id="live-capacity" class="form-input" min="1" max="50" value="${esc(c.capacity)}" /></div>
          <div class="form-group"><label class="form-label" for="live-ahead">Bookable days ahead</label><input type="number" id="live-ahead" class="form-input" min="1" max="90" value="${esc(c.daysAhead)}" /></div>
        </div>
        <p class="form-hint">Customers see only free times. Bookings start from tomorrow (India time).</p>
      </fieldset>
      <fieldset class="wa-form-field">
        <div class="form-group"><label class="form-label" for="live-date-label">Date question</label><input type="text" id="live-date-label" class="form-input" maxlength="40" value="${esc(c.dateLabel)}" /></div>
        <div class="form-group"><label class="form-label" for="live-slot-label">Time question</label><input type="text" id="live-slot-label" class="form-input" maxlength="20" value="${esc(c.slotLabel)}" /></div>
        <div class="form-group"><label class="form-label" for="live-name-label">Name question</label><input type="text" id="live-name-label" class="form-input" maxlength="20" value="${esc(c.nameLabel)}" /></div>
      </fieldset>`;
    renderWaFormPreview();
  }
  function readLiveConfig() {
    const v = (id) => document.getElementById(id).value;
    return {
      title: v('wa-form-title'), submitLabel: v('wa-form-submit'),
      dateLabel: v('live-date-label'), slotLabel: v('live-slot-label'), nameLabel: v('live-name-label'),
      days: [...document.querySelectorAll('[data-live-day]:checked')].map((x) => Number(x.dataset.liveDay)),
      start: v('live-start'), end: v('live-end'),
      slotMinutes: Number(v('live-slot')), capacity: Number(v('live-capacity')), daysAhead: Number(v('live-ahead')),
    };
  }

  function waFormCurrentConfig() {
    if (waFormState.kind === 'booking_live') return readLiveConfig();
    return {
      title: document.getElementById('wa-form-title').value,
      submitLabel: document.getElementById('wa-form-submit').value,
      fields: waFormState.fields.map((f) => ({
        ...(f.key ? { key: f.key } : {}), type: f.type, label: f.label, required: f.required,
        ...(waQuestionType(f.type).maxOptions ? { options: f.options || [] } : {}),
      })),
    };
  }

  function waKindDef() {
    return waFormState.kinds.find((k) => k.kind === waFormState.kind);
  }

  function renderWaFormPreview() {
    const cfg = waFormCurrentConfig();
    if (waFormState.kind === 'booking_live') {
      document.getElementById('wa-form-preview').innerHTML = `<div class="wa-form-preview-title">${esc(cfg.title)}</div>
        <div class="wa-form-preview-field"><span>${esc(cfg.dateLabel)}</span><span class="wa-form-preview-input">Pick a date</span></div>
        <div class="wa-form-preview-field"><span>${esc(cfg.slotLabel)}</span><span class="wa-form-preview-input">Only free times, e.g. ${esc(cfg.start)} ▾</span></div>
        <div class="wa-form-preview-field"><span>${esc(cfg.nameLabel)}</span><span class="wa-form-preview-input"></span></div>
        <div class="wa-form-preview-btn">${esc(cfg.submitLabel)}</div>`;
      return;
    }
    const rows = cfg.fields.map((f) => {
      const opts = f.options || [];
      let input;
      if (f.type === 'radio' || f.type === 'checkbox') {
        const mark = f.type === 'radio' ? '○' : '☐';
        input = `<span class="wa-form-preview-choices">${opts.slice(0, 4).map((o) => `<span>${mark} ${esc(o)}</span>`).join('')}${opts.length > 4 ? `<span>+${opts.length - 4} more</span>` : ''}</span>`;
      } else {
        const hint = f.type === 'choice' ? `${opts[0] || 'Choose'} ▾` : f.type === 'date' ? 'Pick a date' : '';
        input = `<span class="wa-form-preview-input${f.type === 'long_text' ? ' is-long' : ''}">${esc(hint)}</span>`;
      }
      return `<div class="wa-form-preview-field"><span>${esc(f.label || 'Untitled question')}${f.required ? '' : ' (optional)'}</span>${input}</div>`;
    }).join('');
    document.getElementById('wa-form-preview').innerHTML =
      `<div class="wa-form-preview-title">${esc(cfg.title)}</div>${rows}<div class="wa-form-preview-btn">${esc(cfg.submitLabel)}</div>`;
  }

  // Question builder (build-docs/features/custom-forms.md). Question types
  // and Meta's limits come from the server (GET .../question-types).
  const waQuestionType = (type) => waFormState.types[type] || { label: type, maxLabel: 20 };

  // A form's questions as an ordered list. Reads the list the builder saves
  // and the older per-key object (forms made before the builder).
  function waFieldsFromConfig(cfg, kind = waFormState.kind) {
    const defs = waFormState.kinds.find((k) => k.kind === kind)?.defaults.fields || {};
    const src = cfg?.fields || defs;
    if (Array.isArray(src)) return src.map((f) => ({ ...f, options: f.options ? [...f.options] : undefined }));
    const keys = [...new Set([...Object.keys(defs), ...Object.keys(src)])];
    return keys.map((key) => {
      const f = { ...defs[key], ...src[key] };
      return { key, type: f.type || 'text', label: f.label || '', required: f.required !== false, options: f.options ? [...f.options] : undefined };
    });
  }

  function renderWaQuestions() {
    const list = waFormState.fields;
    const full = list.length >= waFormState.maxFields;
    const typeOptions = (sel) => Object.entries(waFormState.types).map(([t, d]) => `<option value="${t}" ${t === sel ? 'selected' : ''}>${esc(d.label)}</option>`).join('');
    document.getElementById('wa-form-fields').innerHTML = `
      <div class="wa-q-list">${list.map((f, i) => {
        const t = waQuestionType(f.type);
        const n = i + 1;
        const options = t.maxOptions ? `
          <label class="form-label" for="wa-q-${i}-opts">Choices, one per line</label>
          <textarea id="wa-q-${i}-opts" class="form-input wa-q-options" rows="3" data-q="options">${esc((f.options || []).join('\n'))}</textarea>
          <p class="form-hint">Up to ${t.maxOptions} choices, 30 characters each.</p>` : '';
        return `<fieldset class="wa-q" data-q-index="${i}">
          <legend class="sr-only">Question ${n}</legend>
          <div class="wa-q-head">
            <span class="wa-q-num" aria-hidden="true">${n}</span>
            <select class="form-input wa-q-type" data-q="type" aria-label="Question ${n} type">${typeOptions(f.type)}</select>
            <span class="wa-q-tools">
              <button type="button" class="btn-ghost" data-q-move="-1" aria-label="Move question ${n} up" title="Move up" ${i === 0 ? 'disabled' : ''}><i data-lucide="arrow-up"></i></button>
              <button type="button" class="btn-ghost" data-q-move="1" aria-label="Move question ${n} down" title="Move down" ${i === list.length - 1 ? 'disabled' : ''}><i data-lucide="arrow-down"></i></button>
              <button type="button" class="btn-ghost" data-q-delete aria-label="Delete question ${n}" title="Delete" ${list.length === 1 ? 'disabled' : ''}><i data-lucide="trash-2"></i></button>
            </span>
          </div>
          <input type="text" class="form-input" data-q="label" maxlength="${t.maxLabel}" value="${esc(f.label)}" placeholder="Type the question" aria-label="Question ${n} text" />
          ${options}
          <label class="wa-form-required"><input type="checkbox" data-q="required" ${f.required ? 'checked' : ''} /> Required</label>
        </fieldset>`;
      }).join('')}</div>
      <button type="button" class="btn-secondary btn-sm" id="wa-q-add" ${full ? 'disabled' : ''}><i data-lucide="plus" class="icon-14"></i> Add question</button>
      ${full ? `<p class="form-hint">A form can have ${waFormState.maxFields} questions at most.</p>` : ''}`;
    refreshIcons();
    renderWaFormPreview();
  }

  function renderWaFormFields(config) {
    if (waFormState.kind === 'booking_live') { renderLiveFields(config); return; }
    const cfg = config || waKindDef().defaults;
    document.getElementById('wa-form-title').value = cfg.title;
    document.getElementById('wa-form-submit').value = cfg.submitLabel;
    waFormState.fields = waFieldsFromConfig(cfg);
    renderWaQuestions();
  }

  // A question edit updates state here; the form's own input listener then
  // redraws the preview. Type changes, moves and deletes re-render the list.
  const waFormFieldsBox = document.getElementById('wa-form-fields');
  waFormFieldsBox?.addEventListener('input', (e) => {
    const box = e.target.closest('[data-q-index]');
    const prop = e.target.dataset.q;
    if (!box || !prop || prop === 'type') return;
    const f = waFormState.fields[Number(box.dataset.qIndex)];
    if (prop === 'label') f.label = e.target.value;
    else if (prop === 'options') f.options = e.target.value.split('\n').map((o) => o.trim()).filter(Boolean);
    else if (prop === 'required') f.required = e.target.checked;
  });
  waFormFieldsBox?.addEventListener('change', (e) => {
    const box = e.target.closest('[data-q-index]');
    if (!box || e.target.dataset.q !== 'type') return;
    const f = waFormState.fields[Number(box.dataset.qIndex)];
    f.type = e.target.value;
    if (waQuestionType(f.type).maxOptions && !f.options?.length) f.options = ['Option 1', 'Option 2'];
    renderWaQuestions();
  });
  waFormFieldsBox?.addEventListener('click', (e) => {
    if (e.target.closest('#wa-q-add')) {
      waFormState.fields.push({ type: 'text', label: '', required: true });
      renderWaQuestions();
      waFormFieldsBox.querySelector(`[data-q-index="${waFormState.fields.length - 1}"] [data-q="label"]`)?.focus();
      return;
    }
    const box = e.target.closest('[data-q-index]');
    if (!box) return;
    const i = Number(box.dataset.qIndex);
    const move = e.target.closest('[data-q-move]');
    if (move) {
      const j = i + Number(move.dataset.qMove);
      if (j < 0 || j >= waFormState.fields.length) return;
      [waFormState.fields[i], waFormState.fields[j]] = [waFormState.fields[j], waFormState.fields[i]];
      renderWaQuestions();
      waFormFieldsBox.querySelector(`[data-q-index="${j}"] [data-q="label"]`)?.focus();
    } else if (e.target.closest('[data-q-delete]') && waFormState.fields.length > 1) {
      waFormState.fields.splice(i, 1);
      renderWaQuestions();
    }
  });

  async function openWaFormDrawer(form) {
    try { await loadWaFormKinds(); } catch (err) { reportError(err); return; }
    waFormState.editing = form || null;
    waFormState.kind = form?.kind || 'custom';
    document.getElementById('wa-form-drawer-title').textContent = form ? 'Edit draft form' : 'New form';
    document.getElementById('wa-form-save').textContent = form ? 'Save draft' : 'Create draft';
    document.getElementById('wa-form-name').value = form?.name || '';
    document.getElementById('wa-form-errors').hidden = true;
    document.getElementById('wa-form-kinds').innerHTML = waFormState.kinds.map((k) => `
      <label class="option-card"><input type="radio" name="wa-form-kind" value="${k.kind}" ${k.kind === waFormState.kind ? 'checked' : ''} ${form ? 'disabled' : ''}>
        <span class="option-card-body"><span class="option-card-title"><i data-lucide="${WA_KIND_ICON[k.kind] || 'clipboard-list'}"></i> ${esc(k.label)}</span></span></label>`).join('');
    renderWaFormFields(form?.config);
    document.getElementById('modal-wa-form').classList.add('open');
    refreshIcons();
  }

  document.getElementById('wa-form-kinds')?.addEventListener('change', (e) => {
    if (e.target.name !== 'wa-form-kind') return;
    waFormState.kind = e.target.value;
    renderWaFormFields();
  });
  document.getElementById('wa-form-form')?.addEventListener('input', renderWaFormPreview);
  document.getElementById('open-wa-form-drawer')?.addEventListener('click', () => openWaFormDrawer(null));

  document.getElementById('wa-form-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorsBox = document.getElementById('wa-form-errors');
    errorsBox.hidden = true;
    const name = document.getElementById('wa-form-name').value.trim();
    if (!name) { errorsBox.textContent = 'Give the form a name.'; errorsBox.hidden = false; return; }
    const saveBtn = document.getElementById('wa-form-save');
    saveBtn.disabled = true;
    try {
      const editing = waFormState.editing;
      const body = { name, config: waFormCurrentConfig() };
      const saved = editing
        ? await authFetch(`/api/whatsapp-flows/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) })
        : await authFetch('/api/whatsapp-flows', { method: 'POST', body: JSON.stringify({ ...body, kind: waFormState.kind }) });
      document.getElementById('modal-wa-form').classList.remove('open');
      if (saved.last_error) showToast('Saved, but WhatsApp reported a problem. See the form list.', 'warning');
      else showToast(editing ? 'Draft saved' : 'Draft form created', 'success');
      renderWaForms();
    } catch (err) {
      const details = err.body?.details;
      if (Array.isArray(details) && details.length) {
        errorsBox.innerHTML = `<ul>${details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>`;
        errorsBox.hidden = false;
      } else {
        reportError(err);
        renderWaForms();
      }
    } finally {
      saveBtn.disabled = false;
    }
  });

  // --- Forms phase 3 (build-docs/features/whatsapp-flows.md) ---
  // Contact fields, a template to send anytime, CSV download, live bookings.
  let waFormMapId = null;
  async function openWaFormMapping(form) {
    waFormMapId = form.id;
    const box = document.getElementById('wa-form-map-fields');
    box.innerHTML = '<span class="skeleton settings-skeleton-line"></span>';
    document.getElementById('modal-wa-form-map').classList.add('open');
    let attrs = [];
    try {
      attrs = await authFetch('/api/contact-attributes');
      await loadWaFormKinds();
    } catch (err) { box.innerHTML = `<p class="settings-muted">${esc(err.message)}</p>`; return; }
    const fields = waFieldsFromConfig(form.config, form.kind);
    if (!attrs.length) {
      box.innerHTML = '<p class="settings-muted">You have no contact fields yet. Add them under Settings > Attributes first.</p>';
      return;
    }
    box.innerHTML = fields.map(({ key, label }) => {
      const current = form.attribute_map?.[key] || '';
      return `<div class="form-group"><label class="form-label" for="wa-map-${esc(key)}">${esc(label)}</label>
        <select id="wa-map-${esc(key)}" class="form-input" data-map-field="${esc(key)}">
          <option value="">Don't save</option>
          ${attrs.map((a) => `<option value="${esc(a.id)}" ${a.id === current ? 'selected' : ''}>${esc(a.name)} (${esc(a.type)})</option>`).join('')}
        </select></div>`;
    }).join('') + '<p class="form-hint">An answer that doesn\'t fit the field (e.g. text into a number field) is skipped.</p>';
  }
  document.getElementById('wa-form-map-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const map = {};
    document.querySelectorAll('[data-map-field]').forEach((s) => { map[s.dataset.mapField] = s.value || null; });
    try {
      await authFetch(`/api/whatsapp-flows/${waFormMapId}/attribute-map`, { method: 'PUT', body: JSON.stringify({ map }) });
      document.getElementById('modal-wa-form-map').classList.remove('open');
      showToast('Contact fields saved', 'success');
      renderWaForms();
    } catch (err) { reportError(err); }
  });

  let waFormTemplateId = null;
  function openWaFormTemplate(form) {
    waFormTemplateId = form.id;
    document.getElementById('wa-form-tpl-body').value = `Please fill in this short form: ${form.name}`;
    document.getElementById('wa-form-tpl-button').value = form.kind === 'booking_live' ? 'Book now' : 'Open form';
    document.getElementById('modal-wa-form-template').classList.add('open');
  }
  document.getElementById('wa-form-tpl-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await authFetch(`/api/whatsapp-flows/${waFormTemplateId}/template`, {
        method: 'POST',
        body: JSON.stringify({
          category: document.querySelector('input[name="wa-form-tpl-category"]:checked').value,
          body: document.getElementById('wa-form-tpl-body').value,
          buttonText: document.getElementById('wa-form-tpl-button').value,
        }),
      });
      document.getElementById('modal-wa-form-template').classList.remove('open');
      showToast('Template sent to WhatsApp for approval', 'success');
      renderWaForms();
    } catch (err) { reportError(err); }
  });

  async function downloadWaFormCsv(form) {
    const token = localStorage.getItem('client_token');
    try {
      const res = await fetch(`${API_BASE}/api/whatsapp-flows/${form.id}/responses.csv`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${form.name.replace(/[^a-z0-9]+/gi, '_').toLowerCase() || 'form'}_responses.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) { reportError(err); }
  }

  async function renderWaFormBookings(form) {
    const box = document.getElementById('wa-form-bookings');
    if (!box) return;
    if (form.kind !== 'booking_live') { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = '<h4 class="settings-card-title">Upcoming bookings</h4><span class="skeleton analytics-skeleton"></span>';
    try {
      const rows = await authFetch(`/api/whatsapp-flows/${form.id}/bookings`);
      const live = rows.filter((b) => b.status === 'booked');
      box.innerHTML = '<h4 class="settings-card-title">Upcoming bookings</h4>' + (live.length ? live.map((b) => `
        <div class="list-row wa-booking-row">
          <div><strong>${esc(formatShortDate(b.date))} at ${esc(b.time)}</strong><div class="settings-muted">${esc(b.name || '-')}${b.phone ? ` · +${esc(b.phone)}` : ''}</div></div>
          ${canManageForms() ? `<button type="button" class="btn-secondary btn-sm" data-cancel-booking="${esc(b.id)}">Cancel</button>` : ''}
        </div>`).join('') : '<p class="settings-muted">No upcoming bookings.</p>');
      box.querySelectorAll('[data-cancel-booking]').forEach((btn) => btn.addEventListener('click', () => showConfirm({
        title: 'Cancel this booking?', confirmLabel: 'Cancel booking',
        body: 'The time becomes free for others to book. The customer is not told automatically, so let them know in the chat.',
        onConfirm: async () => {
          try {
            await authFetch(`/api/whatsapp-flows/${form.id}/bookings/${btn.dataset.cancelBooking}/cancel`, { method: 'POST' });
            showToast('Booking cancelled', 'success');
          } catch (err) { reportError(err); }
          renderWaFormBookings(form);
        },
      })));
    } catch (err) {
      box.innerHTML = `<p class="settings-muted">${esc(err.message || 'Could not load bookings.')}</p>`;
    }
  }

  async function openWaFormResponses(id) {
    const form = waFormState.forms.find((x) => x.id === id);
    document.getElementById('wa-form-responses-title').textContent = `Responses: ${form?.name || ''}`;
    const list = document.getElementById('wa-form-responses-list');
    list.innerHTML = '<span class="skeleton analytics-skeleton"></span>';
    document.getElementById('modal-wa-form-responses').classList.add('open');
    document.getElementById('wa-form-responses-csv').onclick = () => form && downloadWaFormCsv(form);
    if (form) renderWaFormBookings(form);
    try {
      const rows = await authFetch(`/api/whatsapp-flows/${id}/responses`);
      list.innerHTML = rows.length ? rows.map((r) => `
        <div class="wa-form-response">
          <div class="wa-form-response-head"><strong>${esc(r.contactName || phoneLabel(r.phone) || 'Unknown contact')}</strong><span>${esc(formatShortDate(r.createdAt))}</span></div>
          <dl>${r.answers.map((a) => `<dt>${esc(a.label)}</dt><dd>${esc(a.value)}</dd>`).join('')}</dl>
        </div>`).join('')
        : '<div class="empty-state"><div class="empty-title">No responses yet</div><div>Send this form from a chat. Answers show up here and in the chat.</div></div>';
    } catch (err) {
      list.innerHTML = `<div class="error-state">${esc(err.message || 'Could not load responses.')}</div>`;
    }
  }

  document.getElementById('wa-forms-tbody')?.addEventListener('click', (e) => {
    const resp = e.target.closest('[data-wa-form-responses]');
    if (resp) { openWaFormResponses(resp.dataset.waFormResponses); return; }
    const btn = e.target.closest('[data-wa-form-action]');
    if (!btn) return;
    const id = btn.dataset.waFormId;
    const form = waFormState.forms.find((x) => x.id === id);
    if (!form) return;
    const run = async (method, path, okMsg) => {
      try {
        await authFetch(`/api/whatsapp-flows/${id}${path}`, { method });
        showToast(okMsg, 'success');
      } catch (err) {
        reportError(err);
      }
      renderWaForms();
    };
    const action = btn.dataset.waFormAction;
    if (action === 'edit') openWaFormDrawer(form);
    else if (action === 'fields') openWaFormMapping(form);
    else if (action === 'template') openWaFormTemplate(form);
    else if (action === 'duplicate') run('POST', '/duplicate', 'Copy created as a draft');
    else if (action === 'publish') showConfirm({
      title: 'Publish this form?', danger: false, confirmLabel: 'Publish',
      body: 'Once published, WhatsApp does not allow changes. To change it later you will duplicate it. Publishing needs a Meta-verified business.',
      onConfirm: () => run('POST', '/publish', 'Form published'),
    });
    else if (action === 'retire') showConfirm({
      title: 'Retire this form?', confirmLabel: 'Retire',
      body: 'Customers will no longer be able to open it, including forms already sent. This cannot be undone.',
      onConfirm: () => run('POST', '/deprecate', 'Form retired'),
    });
    else if (action === 'delete') showConfirm({
      title: 'Delete this form?', confirmLabel: 'Delete',
      body: 'Responses already received are kept. This cannot be undone.',
      onConfirm: () => run('DELETE', '', 'Form deleted'),
    });
  });

  // Chat > More actions > Send form.
  document.getElementById('chat-send-form-btn')?.addEventListener('click', async () => {
    if (!state.activeChatId) return;
    const select = document.getElementById('send-form-select');
    const hint = document.getElementById('send-form-hint');
    try {
      waFormState.forms = await authFetch('/api/whatsapp-flows');
    } catch (err) { reportError(err); return; }
    const sendable = waFormState.forms.filter((x) => x.meta_flow_id && (x.status === 'draft' || x.status === 'published'));
    if (!sendable.length) {
      showToast('No forms to send yet. Create one under Forms first.', 'warning');
      return;
    }
    select.innerHTML = sendable.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.status === 'draft' ? ' (draft: test only)' : ''}</option>`).join('');
    const updateHint = () => {
      const chosen = sendable.find((x) => x.id === select.value);
      const tplNote = chosen?.template_name ? (chosen.template_status === 'approved' ? ' If they haven\'t messaged in 24 hours, it goes out as its approved template.' : ` Its template is ${chosen.template_status || 'pending'}.`) : '';
      hint.textContent = (chosen?.status === 'draft' ? 'Draft forms show a "draft" banner to the customer. Use them for testing only.' : '') + tplNote;
    };
    select.onchange = updateHint;
    updateHint();
    document.getElementById('modal-send-form').classList.add('open');
  });

  document.getElementById('send-form-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const chatId = state.activeChatId;
    if (!chatId) return;
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      await authFetch(`/api/chats/${chatId}/forms`, {
        method: 'POST',
        body: JSON.stringify({
          flowId: document.getElementById('send-form-select').value,
          body: document.getElementById('send-form-body').value,
          cta: document.getElementById('send-form-cta').value,
        }),
      });
      document.getElementById('modal-send-form').classList.remove('open');
      showToast('Form sent', 'success');
      const chat = state.chats.find((c) => c.id === chatId);
      if (chat && state.activeChatId === chatId) await openActiveChat(chat);
    } catch (err) {
      reportError(err);
    } finally {
      submitBtn.disabled = false;
    }
  });

  // --- Ecommerce: WooCommerce (build-docs/features/woocommerce-integration.md) ---
  const WOO_EVENT_STATUS = {
    sent: { cls: 'badge-success', text: 'Sent' },
    skipped: { cls: 'badge-warning', text: 'Skipped' },
    no_rule: { cls: 'badge-neutral', text: 'No message set' },
    failed: { cls: 'badge-danger', text: 'Failed' },
    received: { cls: 'badge-neutral', text: 'Processing' },
  };
  const wooState = { data: null, templates: [], editingTrigger: null };
  const wooTriggerLabel = (t) => wooState.data?.triggers.find((x) => x.trigger === t)?.label || t;

  function showWooError(id, message) {
    const box = document.getElementById(id);
    box.textContent = message || '';
    box.hidden = !message;
  }

  async function renderEcommerce() {
    const connectCard = document.getElementById('woo-connect-card');
    const connected = document.getElementById('woo-connected');
    if (!connectCard) return;
    try {
      wooState.data = await authFetch('/api/ecommerce/woocommerce');
    } catch (err) {
      connectCard.hidden = false;
      connected.hidden = true;
      showWooError('woo-connect-error', err.message || 'Could not load your store connection.');
      return;
    }
    if (state.currentView !== 'ecommerce') return;
    const { store, rules, events, triggers } = wooState.data;
    const isConnected = store?.status === 'connected';
    connectCard.hidden = isConnected;
    connected.hidden = !isConnected;
    if (!isConnected) {
      if (store?.status === 'pending') showWooError('woo-connect-error', '');
      if (store?.status === 'error') showWooError('woo-connect-error', `Last attempt failed: ${store.lastError || 'unknown error'}`);
      if (store?.storeUrl) document.getElementById('woo-store-url').value = store.storeUrl;
      refreshIcons();
      return;
    }
    document.getElementById('woo-store-name').textContent = store.storeUrl.replace(/^https:\/\//, '');
    document.getElementById('woo-store-meta').textContent = store.lastEventAt ? `Last order event ${formatShortDate(store.lastEventAt)}` : 'No order events yet';
    const byTrigger = Object.fromEntries(rules.map((r) => [r.trigger, r]));
    document.getElementById('woo-rules-tbody').innerHTML = triggers.map((t) => {
      const r = byTrigger[t.trigger];
      const status = !r ? '<span class="badge badge-neutral">Not set</span>' : r.enabled ? '<span class="badge badge-success">On</span>' : '<span class="badge badge-neutral">Off</span>';
      return `<tr>
        <td data-label="When"><span class="analytics-name">${esc(t.label)}</span></td>
        <td data-label="Template">${r ? esc(r.templateName) : '<span class="settings-muted">-</span>'}</td>
        <td data-label="Status">${status}</td>
        <td data-label=""><button type="button" class="btn-secondary btn-sm" data-woo-rule="${esc(t.trigger)}">${r ? 'Edit' : 'Set up'}</button></td>
      </tr>`;
    }).join('');
    document.getElementById('woo-events-tbody').innerHTML = events.length ? events.map((e) => {
      const st = WOO_EVENT_STATUS[e.status] || WOO_EVENT_STATUS.received;
      return `<tr>
        <td data-label="Order">#${esc(e.orderNumber || '-')}</td>
        <td data-label="Event">${esc(wooTriggerLabel(e.trigger))}</td>
        <td data-label="Customer">${esc(e.customerName || '-')}${e.phone ? `<div class="settings-muted">+${esc(e.phone)}</div>` : ''}</td>
        <td data-label="Result"><span class="badge ${st.cls}">${st.text}</span>${e.detail ? `<div class="woo-event-detail">${esc(e.detail)}</div>` : ''}</td>
        <td data-label="When">${esc(formatShortDate(e.createdAt))}</td>
      </tr>`;
    }).join('') : analyticsEmptyRow(5, 'No order events yet', 'Place a test order in your store to see it here.');
    refreshIcons();
  }

  document.getElementById('woo-connect-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showWooError('woo-connect-error', '');
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      const { authorizeUrl } = await authFetch('/api/ecommerce/woocommerce/connect', {
        method: 'POST', body: JSON.stringify({ storeUrl: document.getElementById('woo-store-url').value }),
      });
      window.location.href = authorizeUrl;
    } catch (err) {
      showWooError('woo-connect-error', err.message);
      btn.disabled = false;
    }
  });

  document.getElementById('woo-keys-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showWooError('woo-connect-error', '');
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await authFetch('/api/ecommerce/woocommerce/keys', {
        method: 'POST',
        body: JSON.stringify({
          storeUrl: document.getElementById('woo-key-url').value,
          consumerKey: document.getElementById('woo-key-ck').value,
          consumerSecret: document.getElementById('woo-key-cs').value,
        }),
      });
      document.getElementById('woo-key-cs').value = '';
      showToast('Store connected', 'success');
      renderEcommerce();
    } catch (err) {
      showWooError('woo-connect-error', err.body?.detail || err.message);
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('woo-disconnect-btn')?.addEventListener('click', () => showConfirm({
    title: 'Disconnect this store?', confirmLabel: 'Disconnect',
    body: 'Order messages stop, and your message settings for this store are removed. Wasi also removes its webhooks from the store.',
    onConfirm: async () => {
      try {
        await authFetch('/api/ecommerce/woocommerce', { method: 'DELETE' });
        showToast('Store disconnected', 'success');
      } catch (err) { reportError(err); }
      renderEcommerce();
    },
  }));

  async function renderWooRuleVars(rule) {
    const box = document.getElementById('woo-rule-vars');
    const name = document.getElementById('woo-rule-template').value;
    box.innerHTML = '';
    if (!name) return;
    try {
      const { variables } = await authFetch(`/api/ecommerce/woocommerce/template-variables?name=${encodeURIComponent(name)}`);
      const fields = wooState.data.fields;
      box.innerHTML = variables.length
        ? `<div class="drawer-section-title">Fill each variable from the order</div>${variables.map((v) => {
          const current = rule?.templateName === name ? rule.paramMap?.[v] : (fields.some((fl) => fl.key === v) ? v : '');
          return `<div class="form-group"><label class="form-label" for="woo-var-${esc(v)}">{{${esc(v)}}}</label>
            <select id="woo-var-${esc(v)}" class="form-input" data-woo-var="${esc(v)}" required>
              <option value="">Choose an order field</option>
              ${fields.map((fl) => `<option value="${esc(fl.key)}" ${fl.key === current ? 'selected' : ''}>${esc(fl.label)}</option>`).join('')}
            </select></div>`;
        }).join('')}`
        : '<p class="form-hint">This template has no variables.</p>';
    } catch (err) {
      showWooError('woo-rule-error', err.message);
    }
  }

  async function openWooRuleDrawer(trigger) {
    wooState.editingTrigger = trigger;
    const rule = wooState.data.rules.find((r) => r.trigger === trigger);
    document.getElementById('woo-rule-title').textContent = wooTriggerLabel(trigger);
    showWooError('woo-rule-error', '');
    try {
      wooState.templates = await authFetch('/api/templates');
    } catch (err) { reportError(err); return; }
    const usable = wooState.templates.filter((t) => String(t.category).toLowerCase() === 'utility' && t.status === 'approved');
    const select = document.getElementById('woo-rule-template');
    select.innerHTML = `<option value="">Choose a template</option>${usable.map((t) => `<option value="${esc(t.name)}" ${t.name === rule?.templateName ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}`;
    document.getElementById('woo-rule-template-hint').textContent = usable.length ? '' : 'You have no approved Utility templates yet. Create one under Templates first.';
    document.getElementById('woo-rule-enabled').checked = rule ? rule.enabled : true;
    document.getElementById('woo-rule-remove').hidden = !rule;
    select.onchange = () => renderWooRuleVars(rule);
    await renderWooRuleVars(rule);
    document.getElementById('modal-woo-rule').classList.add('open');
  }

  document.getElementById('woo-rules-tbody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-woo-rule]');
    if (btn) openWooRuleDrawer(btn.dataset.wooRule);
  });

  document.getElementById('woo-rule-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showWooError('woo-rule-error', '');
    const paramMap = {};
    document.querySelectorAll('#woo-rule-vars [data-woo-var]').forEach((sel) => { paramMap[sel.dataset.wooVar] = sel.value; });
    try {
      await authFetch(`/api/ecommerce/woocommerce/rules/${encodeURIComponent(wooState.editingTrigger)}`, {
        method: 'PUT',
        body: JSON.stringify({
          templateName: document.getElementById('woo-rule-template').value,
          paramMap,
          enabled: document.getElementById('woo-rule-enabled').checked,
        }),
      });
      document.getElementById('modal-woo-rule').classList.remove('open');
      showToast('Order message saved', 'success');
      renderEcommerce();
    } catch (err) {
      showWooError('woo-rule-error', err.message);
    }
  });

  document.getElementById('woo-rule-remove')?.addEventListener('click', async () => {
    try {
      await authFetch(`/api/ecommerce/woocommerce/rules/${encodeURIComponent(wooState.editingTrigger)}`, { method: 'DELETE' });
      document.getElementById('modal-woo-rule').classList.remove('open');
      showToast('Order message removed', 'success');
      renderEcommerce();
    } catch (err) {
      showWooError('woo-rule-error', err.message);
    }
  });

  // --- WhatsApp quick wins (build-docs/features/whatsapp-quick-wins.md) ---
  // Read ticks when a chat is opened; "typing..." while staff write a reply
  // (at most every 20 s, Meta shows it for up to 25 s). Best effort: these
  // never show an error.
  function sendChatReadReceipt(chatId) {
    authFetch(`/api/chats/${chatId}/read`, { method: 'POST' }).catch(() => {});
  }
  const typingSentAt = new Map();
  document.getElementById('chat-message-input')?.addEventListener('input', (e) => {
    const chatId = state.activeChatId;
    if (!chatId || !e.target.value.trim()) return;
    const last = typingSentAt.get(chatId) || 0;
    if (Date.now() - last < 20000) return;
    typingSentAt.set(chatId, Date.now());
    authFetch(`/api/chats/${chatId}/typing`, { method: 'POST' }).catch(() => {});
  });

  // Block / unblock from the chat menu. The label is refreshed whenever the
  // menu is opened.
  const chatBlockBtn = document.getElementById('chat-block-btn');
  let chatBlocked = false;
  document.getElementById('chat-more-menu-btn')?.addEventListener('click', async () => {
    if (!chatBlockBtn || !state.activeChatId || state.actorRole === 'Agent') return;
    try {
      const { blocked } = await authFetch(`/api/chats/${state.activeChatId}/block`);
      chatBlocked = blocked;
      chatBlockBtn.querySelector('span').textContent = blocked ? 'Unblock contact' : 'Block contact';
    } catch { /* leave the last label */ }
  });
  chatBlockBtn?.addEventListener('click', () => {
    const chatId = state.activeChatId;
    if (!chatId) return;
    const unblock = chatBlocked;
    showConfirm({
      title: unblock ? 'Unblock this contact?' : 'Block this contact?',
      confirmLabel: unblock ? 'Unblock' : 'Block',
      danger: !unblock,
      body: unblock
        ? 'They will be able to message your WhatsApp number again.'
        : 'They will not be able to message your WhatsApp number. WhatsApp only allows blocking someone who messaged you in the last 24 hours.',
      onConfirm: async () => {
        try {
          await authFetch(`/api/chats/${chatId}/block`, { method: unblock ? 'DELETE' : 'POST' });
          showToast(unblock ? 'Contact unblocked' : 'Contact blocked', 'success');
        } catch (err) { reportError(err); }
      },
    });
  });

  // Settings > WhatsApp > Message Link: QR codes and short links.
  async function renderQrCodes() {
    const box = document.getElementById('wa-qr-section');
    if (!box) return;
    const list = box.querySelector('#wa-qr-list');
    list.innerHTML = '<span class="skeleton settings-skeleton-line"></span>';
    try {
      const codes = await authFetch('/api/whatsapp-tools/qr-codes');
      list.innerHTML = codes.length ? codes.map((c) => `
        <div class="list-row wa-qr-row">
          ${c.qr_image_url ? `<img class="wa-qr-img" src="${esc(c.qr_image_url)}" alt="QR code for: ${esc(c.prefilled_message)}" loading="lazy" />` : ''}
          <div class="wa-qr-text">
            <div class="wa-qr-message">${esc(c.prefilled_message)}</div>
            <a href="${esc(c.deep_link_url)}" target="_blank" rel="noopener noreferrer" class="settings-mono">${esc(c.deep_link_url)}</a>
          </div>
          <span class="wa-qr-actions">
            ${c.qr_image_url ? `<a class="btn-secondary btn-sm" href="${esc(c.qr_image_url)}" target="_blank" rel="noopener noreferrer" download>Download</a>` : ''}
            <button type="button" class="btn-secondary btn-sm" data-qr-copy="${esc(c.deep_link_url)}">Copy link</button>
            <button type="button" class="btn-secondary btn-sm" data-qr-edit="${esc(c.code)}" data-qr-message="${esc(c.prefilled_message)}">Edit</button>
            <button type="button" class="btn-secondary btn-sm" data-qr-delete="${esc(c.code)}">Delete</button>
          </span>
        </div>`).join('') : '<p class="settings-muted">No QR codes yet.</p>';
    } catch (err) {
      list.innerHTML = `<p class="settings-muted">${esc(err.message || 'Could not load QR codes.')}</p>`;
    }
  }

  function mountQrSection(linkEl) {
    if (!linkEl || state.actorRole === 'Agent') return;
    linkEl.insertAdjacentHTML('beforeend', `
      <section id="wa-qr-section" class="wa-qr-section" aria-labelledby="wa-qr-title">
        <h3 class="settings-card-title" id="wa-qr-title">QR codes</h3>
        <p class="settings-help">Print these on posters, packaging or cards. Scanning opens WhatsApp with your message ready to send.</p>
        <form id="wa-qr-form" class="settings-inline-row">
          <label class="sr-only" for="wa-qr-message">Message the customer will send</label>
          <input type="text" id="wa-qr-message" class="form-input" maxlength="140" placeholder="Hi, I saw your poster" required />
          <button type="submit" class="btn-primary btn-auto">Create QR code</button>
        </form>
        <div id="wa-qr-list" class="list-card"></div>
      </section>`);
    document.getElementById('wa-qr-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = document.getElementById('wa-qr-message');
      try {
        await authFetch('/api/whatsapp-tools/qr-codes', { method: 'POST', body: JSON.stringify({ message: input.value }) });
        input.value = '';
        showToast('QR code created', 'success');
        renderQrCodes();
      } catch (err) { reportError(err); }
    });
    document.getElementById('wa-qr-list').addEventListener('click', (e) => {
      const copy = e.target.closest('[data-qr-copy]');
      if (copy) {
        navigator.clipboard.writeText(copy.dataset.qrCopy).then(() => showToast('Link copied', 'success')).catch(() => showToast('Could not copy'));
        return;
      }
      const edit = e.target.closest('[data-qr-edit]');
      if (edit) {
        showPrompt({
          title: 'Edit QR code message', label: 'Message the customer will send (up to 140 characters)',
          placeholder: edit.dataset.qrMessage, confirmLabel: 'Save',
          onConfirm: async (value) => {
            try {
              await authFetch(`/api/whatsapp-tools/qr-codes/${encodeURIComponent(edit.dataset.qrEdit)}`, { method: 'PATCH', body: JSON.stringify({ message: value }) });
              showToast('QR code updated', 'success');
              renderQrCodes();
            } catch (err) { reportError(err); }
          },
        });
        return;
      }
      const del = e.target.closest('[data-qr-delete]');
      if (del) {
        showConfirm({
          title: 'Delete this QR code?', confirmLabel: 'Delete',
          body: 'Printed copies will stop working. This cannot be undone.',
          onConfirm: async () => {
            try {
              await authFetch(`/api/whatsapp-tools/qr-codes/${encodeURIComponent(del.dataset.qrDelete)}`, { method: 'DELETE' });
              showToast('QR code deleted', 'success');
              renderQrCodes();
            } catch (err) { reportError(err); }
          },
        });
      }
    });
    renderQrCodes();
  }

  // Settings > WhatsApp > Settings: ice breakers, commands, welcome message,
  // and the green tick application.
  function commandRow(cmd = { name: '', description: '' }) {
    return `<div class="wa-cmd-row">
      <input type="text" class="form-input" data-cmd-name maxlength="33" placeholder="/hours" value="${esc(cmd.name ? `/${cmd.name}` : '')}" aria-label="Command" />
      <input type="text" class="form-input" data-cmd-desc maxlength="256" placeholder="Our opening hours" value="${esc(cmd.description)}" aria-label="What it does" />
      <button type="button" class="btn-ghost btn-sm" data-cmd-remove aria-label="Remove command"><i data-lucide="x" class="icon-14"></i></button>
    </div>`;
  }

  async function mountChatStarters(settingsEl, waba) {
    if (!settingsEl || state.actorRole === 'Agent') return;
    settingsEl.insertAdjacentHTML('beforeend', `
      <form id="wa-starters-form" class="wa-starters" aria-labelledby="wa-starters-title">
        <h3 class="settings-card-title" id="wa-starters-title">Conversation starters</h3>
        <p class="settings-help">Shown to people opening a chat with you for the first time. Tapping one sends it, so your automation rules can answer.</p>
        <div id="wa-starters-body"><span class="skeleton settings-skeleton-line"></span></div>
      </form>
      <section id="wa-green-tick" class="wa-green-tick" aria-labelledby="wa-green-tick-title">
        <h3 class="settings-card-title" id="wa-green-tick-title">Green tick (Official Business Account)</h3>
        <div id="wa-green-tick-body"><span class="skeleton settings-skeleton-line"></span></div>
      </section>`);
    const body = document.getElementById('wa-starters-body');
    try {
      const a = await authFetch('/api/whatsapp-tools/conversational-automation');
      const prompts = [...a.prompts, '', '', '', ''].slice(0, 4);
      body.innerHTML = `
        <div class="form-group"><span class="form-label">Ice breakers (up to 4, 80 characters each)</span>
          ${prompts.map((p, i) => `<input type="text" class="form-input wa-prompt" data-prompt maxlength="80" value="${esc(p)}" placeholder="${['What are your fees?', 'Batch timings?', 'Where are you located?', 'Talk to someone'][i]}" aria-label="Ice breaker ${i + 1}" />`).join('')}
        </div>
        <div class="form-group"><span class="form-label">Commands (people type / to see them)</span>
          <div id="wa-cmd-list">${a.commands.map(commandRow).join('')}</div>
          <button type="button" class="btn-secondary btn-sm" id="wa-cmd-add"><i data-lucide="plus" class="icon-14"></i> Add command</button>
        </div>
        <label class="wa-form-required"><input type="checkbox" id="wa-welcome-toggle" ${a.enableWelcomeMessage ? 'checked' : ''} /> Tell Wasi when someone opens a new chat (shows as "Opened the chat")</label>
        <div class="settings-inline-row"><button type="submit" class="btn-primary btn-auto">Save starters</button></div>`;
      refreshIcons();
      document.getElementById('wa-cmd-add').addEventListener('click', () => {
        if (document.querySelectorAll('#wa-cmd-list .wa-cmd-row').length >= 30) { showToast('Up to 30 commands', 'warning'); return; }
        document.getElementById('wa-cmd-list').insertAdjacentHTML('beforeend', commandRow());
        refreshIcons();
      });
      document.getElementById('wa-cmd-list').addEventListener('click', (e) => {
        if (e.target.closest('[data-cmd-remove]')) e.target.closest('.wa-cmd-row').remove();
      });
    } catch (err) {
      body.innerHTML = `<p class="settings-muted">${esc(err.body?.detail || err.message || 'Could not load from WhatsApp.')}</p>`;
    }
    document.getElementById('wa-starters-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const prompts = [...document.querySelectorAll('[data-prompt]')].map((x) => x.value.trim()).filter(Boolean);
      const commands = [...document.querySelectorAll('#wa-cmd-list .wa-cmd-row')]
        .map((r) => ({ name: r.querySelector('[data-cmd-name]').value.trim(), description: r.querySelector('[data-cmd-desc]').value.trim() }))
        .filter((c) => c.name || c.description);
      try {
        await authFetch('/api/whatsapp-tools/conversational-automation', {
          method: 'PUT',
          body: JSON.stringify({ enableWelcomeMessage: document.getElementById('wa-welcome-toggle').checked, prompts, commands }),
        });
        showToast('Conversation starters saved', 'success');
      } catch (err) { reportError(err); }
    });
    renderGreenTick(waba);
  }

  // ---------- Display name (build-docs/features/display-name-change.md) ----------
  // The live name from Meta, remembered per number so every card shows the
  // same thing instead of the "WhatsApp Business" placeholder.
  function knownDisplayName(waba) {
    const live = state.waDisplayName && state.waDisplayName.phoneId === waba.phone_number_id ? state.waDisplayName.name : null;
    return live || waba.display_name || 'WhatsApp Business';
  }

  const DISPLAY_NAME_REJECTIONS = {
    NAME_EMPLOYEE_ISSUE: 'it looks like a person\'s name, not the business.',
    NAME_INDIVIDUAL_ISSUE: 'it looks like a person\'s name, not the business.',
    NAME_ENDCLIENT_NOTRELATED: 'it doesn\'t match the business that owns this WhatsApp account.',
    NAME_FORMAT_UNACCEPTABLE: 'its format isn\'t allowed (all capitals, symbols, or extra words like a tagline).',
    NAME_NOT_CONSISTENT: 'it doesn\'t match your business\'s branding, such as your website or documents.',
  };
  const shortDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

  function showLiveDisplayName(name) {
    if (!name) return;
    document.querySelectorAll('.bp-preview-name').forEach((el) => { el.textContent = name; });
    const card = document.querySelector('.channel-name');
    if (card && card.textContent === 'WhatsApp Business') card.textContent = name;
  }

  async function renderDisplayName(waba) {
    const box = document.getElementById('wa-display-name-body');
    if (!box || state.actorRole === 'Agent') return;
    let st;
    try {
      st = await authFetch('/api/whatsapp-tools/display-name');
    } catch (err) {
      box.insertAdjacentHTML('beforeend', `<p class="form-hint">${esc(err.body?.detail || err.body?.error || err.message || 'Could not load the name from WhatsApp.')}</p>`);
      return;
    }
    const phoneId = waba.phone_number_id;
    if (st.name && phoneId) state.waDisplayName = { phoneId, name: st.name };
    showLiveDisplayName(st.name);

    const canChange = state.actorRole === 'Owner' || state.actorRole === 'Admin';
    const parts = [`
      <p class="wa-dn-current"><strong>${esc(st.name || 'Not set')}</strong>
        ${st.nameStatus ? `<span class="badge ${st.nameStatus === 'APPROVED' ? 'badge-success' : st.nameStatus === 'DECLINED' ? 'badge-danger' : 'badge-neutral'}">${esc(st.nameStatus.replace(/_/g, ' ').toLowerCase())}</span>` : ''}
      </p>`];

    if (st.pendingName && st.pendingStatus === 'PENDING_REVIEW') {
      parts.push(`<div class="alert alert-info" role="status">Meta is reviewing "${esc(st.pendingName)}". This usually takes 1 to 3 days. Customers see your current name until it's approved.</div>`);
    }
    if (st.decision === 'REJECTED' && st.requested) {
      const why = DISPLAY_NAME_REJECTIONS[st.rejectionReason] || 'Meta didn\'t give a reason. You can try a different name, or ask Meta support.';
      parts.push(`<div class="alert alert-danger" role="status">Meta rejected "${esc(st.requested)}": ${esc(why)}</div>`);
    }
    if (st.needsFinish) {
      parts.push(`
        <div class="alert alert-warning" role="status">
          <p>Meta approved "${esc(st.requested || st.name || '')}". One more step so customers see it: finish the change by <strong>${esc(shortDate(st.finishBy))}</strong>, or Meta cancels it.</p>
          ${st.error ? `<p>Last attempt failed: ${esc(st.error)}</p>` : ''}
          ${canChange ? '<button type="button" class="btn-primary btn-auto" id="wa-dn-finish">Finish name change</button>' : ''}
        </div>`);
    }

    if (!st.editable) {
      parts.push(`
        <p class="settings-help">This number also runs on the WhatsApp Business app, so its name is changed in the app, not here:</p>
        <ol class="connect-steps">
          <li>On the phone with this number, open the <strong>WhatsApp Business app</strong>.</li>
          <li>Go to <strong>Settings &gt; Business tools &gt; Profile</strong> and tap the name.</li>
          <li>Save. Meta reviews the new name before customers see it.</li>
        </ol>`);
    } else if (canChange) {
      parts.push(`
        <form id="wa-dn-form" class="wa-dn-form">
          <div class="form-group">
            <label class="form-label" for="wa-dn-input">New display name</label>
            <input type="text" id="wa-dn-input" class="form-input" required minlength="3" maxlength="100" value="${attrEscape(st.name || '')}" />
            <p class="form-hint">Use your real business name, as on your website or documents, with normal capitals. No taglines, emoji or a person's name. Meta reviews every change and allows 10 changes in 30 days.</p>
          </div>
          <button type="submit" class="btn-primary btn-auto">Send for review</button>
        </form>`);
    } else {
      parts.push('<p class="form-hint">Only the account owner or an Admin can change the display name.</p>');
    }
    box.innerHTML = parts.join('');

    document.getElementById('wa-dn-finish')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      try {
        await authFetch('/api/whatsapp-tools/display-name/finish', { method: 'POST' });
        showToast('Name change finished', 'success');
        renderDisplayName(waba);
      } catch (err) {
        reportError(err, { title: 'Could not finish the name change' });
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
      }
    });

    document.getElementById('wa-dn-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const newName = document.getElementById('wa-dn-input').value.trim().replace(/\s+/g, ' ');
      if (newName.toLowerCase() === String(st.name || '').toLowerCase()) { showToast('That is already your display name.', 'warning'); return; }
      showConfirm({
        title: 'Send this name to Meta?',
        body: `<p>Meta will review "<strong>${esc(newName)}</strong>", usually within 1 to 3 days. Your current name stays live until it's approved. When it is, Wasi finishes the change for you.</p>`,
        confirmLabel: 'Send for review',
        danger: false,
        onConfirm: async () => {
          try {
            await authFetch('/api/whatsapp-tools/display-name', { method: 'POST', body: JSON.stringify({ name: newName }) });
            showToast('Sent to Meta for review', 'success');
            renderDisplayName(waba);
          } catch (err) { reportError(err, { title: 'WhatsApp did not accept the name' }); }
        },
      });
    });
  }

  async function renderGreenTick() {
    const box = document.getElementById('wa-green-tick-body');
    if (!box) return;
    let st;
    try {
      st = await authFetch('/api/whatsapp-tools/green-tick');
    } catch (err) {
      box.innerHTML = `<p class="settings-muted">${esc(err.body?.detail || err.message || 'Could not load the status.')}</p>`;
      return;
    }
    if (!st.eligible) {
      // Meta doesn't grant the free badge (OBA) to WhatsApp Business app
      // numbers. Their route is Meta Verified: a paid monthly subscription
      // bought only inside the app, with no API for Wasi to start it.
      box.innerHTML = `
        <p>This number also runs on the WhatsApp Business app, so Meta won't give it the free badge. It can get a verified badge through <strong>Meta Verified</strong> instead, a paid monthly subscription from Meta.</p>
        <ol class="connect-steps">
          <li>On the phone with this number, open the <strong>WhatsApp Business app</strong>.</li>
          <li>Go to <strong>Settings &gt; Tools &gt; Meta Verified</strong> (or tap your business name &gt; Meta Verified).</li>
          <li>Pick a plan and pay. Meta checks your business documents, then the badge appears.</li>
        </ol>
        <p class="form-hint">Meta sets the price and handles payment and support. Wasi can't buy or manage it for you. <a href="https://whatsappbusiness.com/resources/resource-library/meta-verified-business/" target="_blank" rel="noopener noreferrer">About Meta Verified</a></p>`;
      return;
    }
    const canApply = ['NOT_STARTED', 'REJECTED', 'EXPIRED', 'CANCELLED'].includes(String(st.status).toUpperCase());
    box.innerHTML = `
      <p>Status: <span class="badge ${/APPROVED/i.test(st.status) ? 'badge-success' : /REJECT/i.test(st.status) ? 'badge-danger' : 'badge-neutral'}">${esc(String(st.status).replace(/_/g, ' ').toLowerCase())}</span></p>
      <p class="settings-help">Meta needs a verified business, an approved display name, two-step verification on the number and 30 days of use. After a rejection, Meta makes you wait 30 days before applying again.</p>
      ${canApply ? `
      <form id="wa-oba-form">
        <div class="form-group"><label class="form-label" for="oba-website">Business website</label><input type="url" id="oba-website" class="form-input" required placeholder="https://yourbusiness.com" /></div>
        <div class="form-group"><label class="form-label" for="oba-country">Main country of operation</label><input type="text" id="oba-country" class="form-input" required value="India" /></div>
        <div class="form-group"><label class="form-label" for="oba-language">Main language (optional)</label><input type="text" id="oba-language" class="form-input" placeholder="English" /></div>
        <div class="form-group"><label class="form-label" for="oba-links">5 to 10 links about your business, one per line (news, social pages, reviews)</label><textarea id="oba-links" class="form-input" rows="6" required></textarea></div>
        <div class="form-group"><label class="form-label" for="oba-parent">Parent business or brand (optional)</label><input type="text" id="oba-parent" class="form-input" /></div>
        <div class="form-group"><label class="form-label" for="oba-notes">Anything else for Meta (optional)</label><textarea id="oba-notes" class="form-input" rows="3" maxlength="1000"></textarea></div>
        <button type="submit" class="btn-primary btn-auto">Apply for the green tick</button>
      </form>` : ''}`;
    document.getElementById('wa-oba-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const links = document.getElementById('oba-links').value.split('\n').map((x) => x.trim()).filter(Boolean);
      try {
        await authFetch('/api/whatsapp-tools/green-tick', {
          method: 'POST',
          body: JSON.stringify({
            websiteUrl: document.getElementById('oba-website').value,
            country: document.getElementById('oba-country').value,
            language: document.getElementById('oba-language').value,
            supportingLinks: links,
            parentBrand: document.getElementById('oba-parent').value,
            notes: document.getElementById('oba-notes').value,
          }),
        });
        showToast('Application sent to Meta', 'success');
        renderGreenTick();
      } catch (err) { reportError(err); }
    });
  }

  // --- Product messages (build-docs/features/catalog-product-messages.md) ---
  async function renderCatalogSetting() {
    const input = document.getElementById('catalog-id-input');
    const status = document.getElementById('catalog-status');
    if (!input) return;
    try {
      const c = await authFetch('/api/ecommerce/catalog');
      input.value = c.catalogId || '';
      status.textContent = !c.connected ? 'Connect your WhatsApp number first.' : c.catalogId ? 'Catalog set. Send products from any open chat: More actions > Send products.' : 'No catalog set yet.';
    } catch (err) {
      status.textContent = err.message || 'Could not load the catalog setting.';
    }
  }

  document.getElementById('catalog-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = document.getElementById('catalog-id-input').value.trim();
    try {
      await authFetch('/api/ecommerce/catalog', { method: 'PUT', body: JSON.stringify({ catalogId: value || null }) });
      showToast(value ? 'Catalog saved' : 'Catalog removed', 'success');
      renderCatalogSetting();
    } catch (err) { reportError(err); }
  });

  document.getElementById('catalog-find-btn')?.addEventListener('click', async () => {
    try {
      const { catalogs } = await authFetch('/api/ecommerce/catalog/find', { method: 'POST' });
      document.getElementById('catalog-id-input').value = catalogs[0].id;
      showToast(`Found "${catalogs[0].name || catalogs[0].id}". Click Save to use it.`, 'success');
    } catch (err) {
      reportError(err);
    }
  });

  const productKindFields = () => {
    const kind = document.getElementById('send-products-kind').value;
    document.querySelectorAll('#send-products-form [data-products-for]').forEach((el) => {
      el.hidden = !el.dataset.productsFor.split(' ').includes(kind);
    });
  };
  document.getElementById('send-products-kind')?.addEventListener('change', productKindFields);

  document.getElementById('chat-send-products-btn')?.addEventListener('click', async () => {
    if (!state.activeChatId) return;
    try {
      const c = await authFetch('/api/ecommerce/catalog');
      if (!c.catalogId) { showToast('Set your Meta catalog ID on the Ecommerce page first.', 'warning'); return; }
    } catch (err) { reportError(err); return; }
    productKindFields();
    document.getElementById('modal-send-products').classList.add('open');
  });

  document.getElementById('send-products-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const chatId = state.activeChatId;
    if (!chatId) return;
    const val = (id) => document.getElementById(id).value;
    const kind = val('send-products-kind');
    const payload = { kind, body: val('send-products-body'), footer: val('send-products-footer') };
    if (kind === 'product') payload.sku = val('send-products-sku');
    if (kind === 'product_list') { payload.header = val('send-products-header'); payload.sections = [{ title: '', skus: val('send-products-skus') }]; }
    if (kind === 'catalog') payload.thumbnailSku = val('send-products-thumb');
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    try {
      await authFetch(`/api/chats/${chatId}/products`, { method: 'POST', body: JSON.stringify(payload) });
      document.getElementById('modal-send-products').classList.remove('open');
      showToast('Products sent', 'success');
      const chat = state.chats.find((c) => c.id === chatId);
      if (chat && state.activeChatId === chatId) await openActiveChat(chat);
    } catch (err) {
      reportError(err);
    } finally {
      btn.disabled = false;
    }
  });

  // --- Integrations (build-docs/features/integrations-page.md) ---
  // Read-only status of integrations configured elsewhere; each card links
  // to where it is set up. Shopify is planned, so it has no action.
  function integrationDeliveryLine(d) {
    if (!d) return 'No deliveries yet';
    const when = formatShortDate(d.at);
    if (d.status === 'failed') return `Last delivery failed (${when})`;
    if (d.status === 'pending') return `Delivery retrying (since ${when})`;
    return `Last delivered ${when}`;
  }
  function integrationCard({ icon, name, desc, badge, lines = [], action }) {
    return `<div class="integration-card">
      <div class="integration-card-head"><span class="integration-icon"><i data-lucide="${icon}"></i></span>
        <h2 class="integration-name">${esc(name)}</h2><span class="badge ${badge.cls}">${esc(badge.text)}</span></div>
      <p class="integration-desc">${esc(desc)}</p>
      ${lines.map((l) => `<p class="integration-line${l.warn ? ' is-warn' : ''}">${esc(l.text)}</p>`).join('')}
      ${action ? `<button type="button" class="btn-secondary btn-sm" data-integration-go="${action.go}">${esc(action.label)}</button>` : ''}
    </div>`;
  }
  const plural = (n, word) => `${formatCount(n)} ${word}${n === 1 ? '' : 's'}`;

  // --- Google Sheets (build-docs/features/google-sheets.md) ---
  const GOOGLE_SHEET_TABS = [
    ['enquiries', 'New enquiries', 'Each new person who writes to you on WhatsApp, with their first message.'],
    ['leads', 'Leads', 'People who fill in your Facebook or Instagram lead form.'],
    ['forms', 'Form answers', 'Answers to your WhatsApp forms.'],
  ];
  const loadGoogleSheets = () => authFetch('/api/google-sheets/status').catch(() => null);

  // What Google sent back, taken out of the address bar at once. It is used
  // when the Integrations page opens, after any login.
  let googleSheetsReturn = null;
  (function takeGoogleSheetsReturn() {
    const params = new URLSearchParams(location.search);
    if (!params.get('gsheets')) return;
    googleSheetsReturn = { result: params.get('gsheets'), code: params.get('code'), state: params.get('state') };
    ['gsheets', 'code', 'state'].forEach((k) => params.delete(k));
    history.replaceState(null, '', `${location.pathname}${params.toString() ? `?${params}` : ''}${location.hash}`);
  })();
  async function finishGoogleSheets() {
    const back = googleSheetsReturn;
    googleSheetsReturn = null;
    if (back.result !== 'finish') { showToast('Google Sheets was not connected.', 'warning'); return; }
    showToast('Making your sheet…');
    try {
      const st = await authFetch('/api/google-sheets/finish', { method: 'POST', body: JSON.stringify({ code: back.code, state: back.state }) });
      showToast('Google Sheets connected', 'success');
      openGoogleSheets(st);
    } catch (err) { reportError(err, { title: 'Google Sheets was not connected' }); }
  }

  function googleSheetsCard(st) {
    if (!st || (!st.configured && !st.connected)) return '';
    const stopped = st.connected && st.status !== 'active';
    return integrationCard({
      icon: 'sheet', name: 'Google Sheets', desc: 'New enquiries, leads and form answers become rows in your own Google sheet.',
      badge: !st.connected ? { cls: 'badge-neutral', text: 'Not set up' } : stopped ? { cls: 'badge-danger', text: 'Stopped' }
        : st.failing ? { cls: 'badge-warning', text: 'Trying again' } : { cls: 'badge-success', text: 'Connected' },
      lines: !st.connected ? [] : stopped ? [{ text: 'Wasi can no longer open the sheet. Connect again to continue.', warn: true }]
        : [{ text: st.lastRowAt ? `Last row added ${formatShortDate(st.lastRowAt)}` : 'No rows added yet' }],
      action: { go: 'google-sheets', label: st.connected ? 'Manage' : 'Set up' },
    });
  }

  function openGoogleSheets(st) {
    renderGoogleSheets(st);
    document.getElementById('modal-google-sheets').classList.add('open');
  }
  function renderGoogleSheets(st) {
    const body = document.getElementById('google-sheets-body');
    const canEdit = ['Owner', 'Admin'].includes(state.actorRole);
    const stopped = st.connected && st.status !== 'active';
    const connectBtn = canEdit && st.configured
      ? `<button type="button" class="btn-primary btn-auto" data-gs="connect"><i data-lucide="link"></i> ${st.connected ? 'Connect again' : 'Connect Google'}</button>` : '';
    body.innerHTML = [
      canEdit ? '' : '<div class="alert alert-info">Only the owner or an Admin can change this.</div>',
      !st.connected ? `<p>Wasi makes a new sheet in your Google Drive and adds a row about a minute after something new arrives. Only new items are added, from the moment you connect.</p>
        <p class="form-hint">Your customers’ names, phone numbers and first messages will be stored in your Google Drive. Wasi can open only the sheet it makes, not your other files.</p>
        <div>${connectBtn}</div>` : '',
      stopped ? `<div class="alert alert-warning">Wasi can no longer open your sheet. It was deleted, or the access was removed in your Google account. Connect again: anything missed in the last 30 days is added.</div><div>${connectBtn}</div>` : '',
      st.connected && !stopped && st.failing ? '<div class="alert alert-info">Google is not taking new rows at the moment. Wasi keeps trying, and nothing is lost.</div>' : '',
      st.connected ? `<div><a class="btn-secondary btn-auto" href="${esc(st.sheetUrl)}" target="_blank" rel="noopener noreferrer"><i data-lucide="external-link"></i> Open sheet</a></div>
        <p class="form-hint">${st.email ? `Connected with ${esc(st.email)}. ` : ''}You can sort, colour and add columns on the right. Keep Wasi’s own columns in their order.</p>
        ${GOOGLE_SHEET_TABS.map(([key, label, hint]) => `<div class="mm-sharing-row"><div><h4 class="settings-card-title" id="gs-${key}-title">${label}</h4><p class="form-hint">${hint}</p></div>
          <label class="wasi-toggle"><input type="checkbox" data-gs-tab="${key}" aria-labelledby="gs-${key}-title" ${st.tabs[key] ? 'checked' : ''} ${canEdit ? '' : 'disabled'} /><span class="wasi-toggle-label">${st.tabs[key] ? 'On' : 'Off'}</span></label></div>`).join('')}
        <p class="form-hint">When you turn one on again, rows start from that moment. Deleting a contact in Wasi does not delete their row in the sheet.</p>
        ${canEdit ? '<div><button type="button" class="btn-danger btn-auto" data-gs="disconnect">Disconnect</button></div>' : ''}` : '',
    ].join('');
    body.querySelector('[data-gs="connect"]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      try {
        window.location.href = (await authFetch('/api/google-sheets/connect', { method: 'POST' })).url;
      } catch (err) { reportError(err); renderGoogleSheets(st); }
    });
    body.querySelectorAll('[data-gs-tab]').forEach((input) => input.addEventListener('change', async () => {
      input.disabled = true;
      let next = st;
      try {
        next = await authFetch('/api/google-sheets', { method: 'PATCH', body: JSON.stringify({ [input.dataset.gsTab]: input.checked }) });
      } catch (err) { reportError(err); }
      renderGoogleSheets(next);
      body.querySelector(`[data-gs-tab="${input.dataset.gsTab}"]`)?.focus();
    }));
    body.querySelector('[data-gs="disconnect"]')?.addEventListener('click', () => showConfirm({
      title: 'Disconnect Google Sheets?',
      body: 'No more rows will be added. The sheet stays in your Google Drive. If you connect again later, Wasi makes a new sheet.',
      confirmLabel: 'Disconnect',
      onConfirm: async () => {
        try {
          await authFetch('/api/google-sheets', { method: 'DELETE' });
          document.getElementById('modal-google-sheets').classList.remove('open');
          showToast('Google Sheets disconnected', 'success');
          renderIntegrations();
        } catch (err) { reportError(err); }
      },
    }));
    refreshIcons();
  }

  async function renderIntegrations() {
    if (googleSheetsReturn) await finishGoogleSheets();
    const grid = document.getElementById('integrations-grid');
    if (!grid) return;
    grid.innerHTML = '<div class="integration-card"><span class="skeleton analytics-skeleton"></span></div>'.repeat(3);
    try {
      const [st, sheets] = await Promise.all([authFetch('/api/integrations/status'), loadGoogleSheets()]);
      if (state.currentView !== 'integrations') return;
      document.getElementById('integrations-no-waba').hidden = st.whatsappConnected;
      const on = { cls: 'badge-success', text: 'Connected' };
      const off = { cls: 'badge-neutral', text: 'Not set up' };
      const failing = { cls: 'badge-danger', text: 'Failing' };
      const failed = (d) => d?.status === 'failed';
      grid.innerHTML = [
        integrationCard({
          icon: 'share-2', name: 'Webhooks', desc: 'Send incoming messages and delivery updates to your own system.',
          badge: !st.webhook.configured ? off : failed(st.webhook.lastDelivery) ? failing : on,
          lines: st.webhook.configured ? [{ text: integrationDeliveryLine(st.webhook.lastDelivery), warn: failed(st.webhook.lastDelivery) }] : [],
          action: { go: 'webhook', label: st.webhook.configured ? 'Manage' : 'Set up' },
        }),
        integrationCard({
          icon: 'zap', name: 'Zapier', desc: 'Start Zaps when a customer messages you, and send WhatsApp messages from Zaps.',
          badge: !st.zapier.activeZaps ? off : failed(st.zapier.lastDelivery) ? failing : on,
          lines: st.zapier.activeZaps
            ? [{ text: plural(st.zapier.activeZaps, 'active Zap') }, { text: integrationDeliveryLine(st.zapier.lastDelivery), warn: failed(st.zapier.lastDelivery) }]
            : [{ text: 'Zapier connects with a Wasi API key.' }],
          action: { go: 'developer', label: 'API keys' },
        }),
        googleSheetsCard(sheets),
        integrationCard({
          icon: 'terminal', name: 'API & AI assistants', desc: 'Send messages and read data from your own apps, or from AI assistants through the MCP server.',
          badge: st.api.activeKeys ? on : off,
          lines: st.api.activeKeys
            ? [{ text: plural(st.api.activeKeys, 'active key') }, { text: st.api.lastUsedAt ? `Last used ${formatShortDate(st.api.lastUsedAt)}` : 'Not used yet' }]
            : [],
          action: { go: 'developer', label: st.api.activeKeys ? 'Manage keys' : 'Create a key' },
        }),
        integrationCard({
          icon: 'credit-card', name: 'Razorpay payment links', desc: 'Send payment links in chat. Ready to use, nothing to connect.',
          badge: { cls: 'badge-success', text: 'Available' },
          lines: [{ text: st.paymentLinks.created ? `${plural(st.paymentLinks.created, 'link')} created` : 'No links created yet' }],
          action: { go: 'payments', label: 'Open Payments' },
        }),
        integrationCard({
          icon: 'shopping-cart', name: 'WooCommerce', desc: 'Send order confirmations and status updates on WhatsApp automatically.',
          badge: st.woocommerce?.connected ? on : off,
          lines: st.woocommerce?.connected ? [{ text: st.woocommerce.lastEventAt ? `Last order event ${formatShortDate(st.woocommerce.lastEventAt)}` : 'No order events yet' }] : [],
          action: { go: 'ecommerce', label: st.woocommerce?.connected ? 'Manage' : 'Connect store' },
        }),
        integrationCard({
          icon: 'shopping-bag', name: 'Shopify', desc: 'Sync orders and recover abandoned carts on WhatsApp.',
          badge: { cls: 'badge-info', text: 'Coming soon' },
        }),
      ].join('');
      grid.querySelectorAll('[data-integration-go]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const go = btn.dataset.integrationGo;
          if (go === 'google-sheets') { openGoogleSheets(sheets); return; }
          if (go === 'payments' || go === 'ecommerce') { switchView(go); return; }
          switchView('settings');
          document.querySelector(`.sec-nav-item[data-sec-view="${go}"]`)?.click();
        });
      });
    } catch (err) {
      grid.innerHTML = `<div class="error-state"><div>${esc(err.message || 'Could not load integrations.')}</div><button type="button" class="btn-secondary btn-auto" id="integrations-retry">Try again</button></div>`;
      document.getElementById('integrations-retry')?.addEventListener('click', renderIntegrations);
    }
    refreshIcons();
  }

  // --- Meta analytics (build-docs/features/meta-analytics.md) ---
  const META_CATEGORY_LABEL = { MARKETING: 'Marketing', UTILITY: 'Utility', AUTHENTICATION: 'Authentication', AUTHENTICATION_INTERNATIONAL: 'Authentication (international)', SERVICE: 'Service (replies)', MARKETING_LITE: 'Marketing (Marketing Messages API)', REFERRAL_CONVERSION: 'Free from ads' };
  const formatMoney = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function renderMetaCost() {
    const tiles = document.getElementById('meta-cost-tiles');
    const catBody = document.getElementById('meta-cost-category-tbody');
    const dayBody = document.getElementById('meta-cost-day-tbody');
    if (!tiles) return;
    catBody.innerHTML = analyticsLoadingRow(4);
    dayBody.innerHTML = analyticsLoadingRow(3);
    const days = document.getElementById('meta-cost-days').value;
    try {
      const d = await authFetch(`/api/analytics/meta-cost?days=${encodeURIComponent(days)}`);
      tiles.innerHTML = [
        statTile('wallet', 'Charged by WhatsApp', formatMoney(d.totals.cost), `Last ${d.days} days`),
        statTile('send', 'Messages counted', formatCount(d.totals.volume)),
      ].join('');
      catBody.innerHTML = d.byCategory.length ? d.byCategory.map((c) => `<tr>
        <td data-label="Message type" class="analytics-name">${esc(META_CATEGORY_LABEL[c.category] || c.category)}</td>
        <td data-label="Messages">${esc(formatCount(c.volume))}</td>
        <td data-label="Free">${esc(formatCount(c.freeVolume))}</td>
        <td data-label="Cost">${esc(formatMoney(c.cost))}</td></tr>`).join('')
        : analyticsEmptyRow(4, 'No charges in this period', 'Meta has not counted any messages for this WhatsApp number yet.');
      dayBody.innerHTML = d.byDay.length ? d.byDay.map((r) => `<tr>
        <td data-label="Day">${esc(formatShortDate(r.day))}</td>
        <td data-label="Messages">${esc(formatCount(r.volume))}</td>
        <td data-label="Cost">${esc(formatMoney(r.cost))}</td></tr>`).join('') : analyticsEmptyRow(3, 'No days to show', '');
    } catch (err) {
      tiles.innerHTML = '';
      catBody.innerHTML = analyticsErrorRow(4, err.body?.detail || err.message || 'Could not load costs.', 'meta-cost-retry');
      dayBody.innerHTML = '';
      document.getElementById('meta-cost-retry')?.addEventListener('click', renderMetaCost);
    }
    refreshIcons();
  }
  document.getElementById('meta-cost-days')?.addEventListener('change', renderMetaCost);

  async function renderTemplateInsights() {
    const off = document.getElementById('template-insights-off');
    const on = document.getElementById('template-insights-on');
    const body = document.getElementById('template-insights-tbody');
    if (!off) return;
    body.innerHTML = analyticsLoadingRow(6);
    try {
      const d = await authFetch('/api/analytics/template-insights');
      off.hidden = d.enabled;
      on.hidden = !d.enabled;
      if (!d.enabled) return;
      body.innerHTML = d.templates.length ? d.templates.map((t) => `<tr>
        <td data-label="Template" class="analytics-name">${esc(t.name)}</td>
        <td data-label="Sent">${esc(formatCount(t.sent))}</td>
        <td data-label="Delivered">${esc(formatCount(t.delivered))}</td>
        <td data-label="Read">${esc(formatCount(t.read))}</td>
        <td data-label="Clicks">${esc(formatCount(t.clicked))}</td>
        <td data-label="Cost">${esc(formatMoney(t.cost))}</td></tr>`).join('')
        : analyticsEmptyRow(6, 'No templates synced from WhatsApp yet', 'Sync your templates under Templates first.');
    } catch (err) {
      off.hidden = true;
      on.hidden = false;
      body.innerHTML = analyticsErrorRow(6, err.body?.detail || err.message || 'Could not load template performance.', 'template-insights-retry');
      document.getElementById('template-insights-retry')?.addEventListener('click', renderTemplateInsights);
    }
  }
  document.getElementById('template-insights-confirm')?.addEventListener('change', (e) => {
    document.getElementById('template-insights-enable').disabled = !e.target.checked;
  });
  document.getElementById('template-insights-enable')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await authFetch('/api/analytics/template-insights/enable', { method: 'POST', body: JSON.stringify({ confirm: true }) });
      showToast('Template performance is on', 'success');
      renderTemplateInsights();
    } catch (err) {
      reportError(err);
      e.target.disabled = false;
    }
  });

  async function renderCampaignAnalytics() {
    const tbody = document.getElementById('campaign-analytics-tbody');
    if (!tbody) return;
    tbody.innerHTML = analyticsLoadingRow(4);
    try {
      const broadcasts = await authFetch('/api/broadcasts');
      tbody.innerHTML = broadcasts.length ? broadcasts.map(b => `
        <tr>
          <td data-label="Campaign" class="analytics-name">${esc(b.title)}</td>
          <td data-label="Sent">${esc(formatCount(b.delivered_count))}</td>
          <td data-label="Delivery rate">${esc(b.delivered_rate)}%</td>
          <td data-label="Read rate">${esc(b.read_rate)}%</td>
        </tr>
      `).join('') : analyticsEmptyRow(4, 'No campaigns yet', 'Launch a campaign to see delivery and read rates here.');
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(4, err.message || 'Couldn’t load campaign analytics.', 'campaign-analytics-retry');
      document.getElementById('campaign-analytics-retry')?.addEventListener('click', renderCampaignAnalytics);
    }
  }

  // item 5/5.5 - GET /api/analytics/sla is Admin/Manager only server-side;
  // an Agent never sees this tab at all (applyRoleGating hides it), but if
  // they somehow land here directly the request just 403s and the table
  // shows the error with a retry.
  async function renderSlaAnalytics() {
    const tbody = document.getElementById('sla-analytics-tbody');
    if (!tbody) return;
    tbody.innerHTML = analyticsLoadingRow(4);
    try {
      const { byTeamMember } = await authFetch('/api/analytics/sla');
      tbody.innerHTML = byTeamMember.length ? byTeamMember.map(r => `
        <tr>
          <td data-label="Team member" class="analytics-name">${esc(r.teamMemberName || 'Owner')}</td>
          <td data-label="Avg. first response">${r.avgFirstResponseSeconds != null ? Math.round(r.avgFirstResponseSeconds / 60) + ' min' : '-'}</td>
          <td data-label="Avg. resolution time">${r.avgResolutionSeconds != null ? Math.round(r.avgResolutionSeconds / 60) + ' min' : '-'}</td>
          <td data-label="Replies tracked">${esc(r.firstResponseCount)}</td>
        </tr>
      `).join('') : analyticsEmptyRow(4, 'No tracked replies yet', 'Response times appear once your team starts replying to chats.');
    } catch (err) {
      tbody.innerHTML = analyticsErrorRow(4, err.message || 'Couldn’t load response times.', 'sla-analytics-retry');
      document.getElementById('sla-analytics-retry')?.addEventListener('click', renderSlaAnalytics);
    }
  }

  // --- Secondary Sidebar Navigation inside Account Settings ---
  const secNavItems = document.querySelectorAll('.sec-nav-item');
  const secViews = document.querySelectorAll('.sec-content-view');

  secNavItems.forEach(item => {
    // Nav entries are <a role="button">; make Enter/Space activate them.
    item.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); item.click(); }
    });
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const secKey = item.dataset.secView;

      secNavItems.forEach(i => i.classList.remove('active'));
      item.classList.add('active');
      // At <=900px the nav is a horizontally scrolling row - keep the
      // chosen entry in view.
      item.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });

      secViews.forEach(v => {
        if (v.id === `sec-view-${secKey}`) {
          v.style.display = 'block';
        } else {
          v.style.display = 'none';
        }
      });
      if (secKey === 'tags') renderTagsManager();
      if (secKey === 'canned-responses') renderCannedResponsesTable();
      if (secKey === 'whatsapp') renderWhatsAppSettings();
      if (secKey === 'team') renderTeamTable();
      if (secKey === 'attributes') renderAttributesTable();
      if (secKey === 'webhook') renderClientWebhook();
      if (secKey === 'developer') { renderConnectedApps(document.getElementById('connected-apps-list'), document.getElementById('connected-apps-card')); renderApiKeysManager(); renderMcpConfigSnippet(); renderApiDocsSnippet(); }
      if (secKey === 'subscription') renderSubscriptionTab();
      if (secKey === 'billing') renderBillingTab();
      if (secKey === 'ai-assistant') renderAiAssistant();
      if (secKey === 'marketing-consent') renderMarketingConsent();
      refreshIcons();
    });
  });

  // --- Marketing consent (sec-view-marketing-consent;
  // build-docs/features/marketing-consent-attestation.md). Owner/Admin may
  // confirm or withdraw; everyone else sees the state read-only. The server
  // enforces the role too - this only avoids offering a doomed click.
  async function renderMarketingConsent() {
    try {
      paintMarketingConsent(await authFetch('/api/marketing-consent'));
    } catch (err) {
      reportError(err);
    }
  }

  function paintMarketingConsent(mc) {
    const c = mc.contacts || {};
    document.getElementById('mc-stat-tiles').innerHTML = [
      statTile('user-check', 'Opted in', String(c.opted_in ?? 0)),
      statTile('help-circle', 'Not recorded', String(c.unknown ?? 0), mc.attested ? 'Can receive Marketing' : 'Blocked from Marketing'),
      statTile('user-x', 'Opted out', String(c.opted_out ?? 0), 'Never sent Marketing'),
    ].join('');
    document.getElementById('mc-statement').textContent = mc.statement.text;
    const box = document.getElementById('mc-checkbox');
    const canChange = state.actorRole === 'Owner' || state.actorRole === 'Admin';
    box.checked = mc.attested;
    box.disabled = !canChange;
    const who = mc.current ? (mc.current.actor_type === 'owner' ? 'the account owner'
      : mc.current.actor_type === 'partner' ? `${mc.current.actor_name || 'someone'} in your connected partner app` : 'a team member') : '';
    document.getElementById('mc-meta').textContent = mc.attested
      ? `Confirmed by ${who} on ${formatShortDate(mc.current.created_at)}.${canChange ? ' Untick to withdraw.' : ''}`
      : (mc.current ? `Withdrawn by ${who} on ${formatShortDate(mc.current.created_at)}. ` : '')
        + (canChange ? 'Not confirmed: Marketing templates only go to contacts marked opted in.' : 'Not confirmed. Only the account owner or an Admin can confirm this.');
    refreshIcons();
  }

  document.getElementById('mc-checkbox')?.addEventListener('change', async (e) => {
    const box = e.target;
    box.disabled = true;
    try {
      const mc = await authFetch('/api/marketing-consent', { method: 'POST', body: JSON.stringify({ attested: box.checked }) });
      paintMarketingConsent(mc);
      showToast(mc.attested ? 'Marketing consent confirmed.' : 'Marketing consent withdrawn.', 'success');
    } catch (err) {
      reportError(err);
      renderMarketingConsent(); // put the checkbox back to what the server holds
    }
  });

  // --- AI Assistant (sec-view-ai-assistant; build-docs/features/ai-agent.md) ---
  // One GET for the agent, one for knowledge, one for activity. Every write
  // re-renders from the server's answer, never from local guesses.
  const AI_DAYS = [['Sun', 0], ['Mon', 1], ['Tue', 2], ['Wed', 3], ['Thu', 4], ['Fri', 5], ['Sat', 6]];
  const AI_OUTCOME_LABEL = {
    sent: 'Answered', shadow: 'Practice reply (not sent)', refused_out_of_scope: 'Handed over: outside its knowledge',
    no_knowledge: 'Handed over: no knowledge yet', model_error: 'Handed over: AI error', send_failed: 'Could not send', rate_limited: 'Handed over: limit',
    step_done: 'Bot flow AI step', step_failed: 'Bot flow AI step failed',
    intent_matched: 'Rule matched by meaning', intent_none: 'Meaning check: no rule fits', intent_failed: 'Meaning check failed',
  };
  // Where the AI calls came from, beyond the assistant's own replies.
  function aiCostHint(s) {
    const parts = [];
    if (s.flow_steps) parts.push(`${s.flow_steps.toLocaleString('en-IN')} from bot flow AI steps`);
    if (s.intent_checks) parts.push(`${s.intent_checks.toLocaleString('en-IN')} meaning checks for rules`);
    return parts.length ? `Billed to your API key, ${parts.join(', ')}` : 'Billed to your API key';
  }
  const AI_GATE_LABEL = {
    human_active: 'a team member was active', outside_schedule: 'inside staff hours', window_closed: 'the 24-hour window had closed',
    muted: 'paused in that chat', cooldown: 'paused after a handover', cap_reached: 'the monthly limit was reached',
    rate_limited: 'the per-chat limit was reached', no_api_key: 'no API key', not_in_pilot: 'not in the pilot',
  };
  const rupees = (paise) => `₹${(Number(paise || 0) / 100).toFixed(2)}`;
  let aiAgent = null;

  async function renderAiAssistant() {
    try {
      aiAgent = await authFetch('/api/ai-agent');
      renderAiAgentForm();
      await Promise.all([renderAiKnowledge(), renderAiActivity()]);
    } catch (err) {
      reportError(err);
    }
  }

  function renderAiAgentForm() {
    const a = aiAgent;
    const note = document.getElementById('ai-pilot-note');
    note.hidden = a.in_pilot;
    note.textContent = 'The AI assistant is in a limited pilot. You can set it up and try it below; switching it on for customers opens after launch.';

    document.getElementById('ai-enabled-toggle').checked = a.is_enabled;
    document.getElementById('ai-enabled-label').textContent = a.is_enabled ? (a.mode === 'live' ? 'On - replying to customers' : 'On - practice mode') : 'Off';
    document.getElementById('ai-mode').value = a.mode;

    const testNumbers = Array.isArray(a.pilot_scope) ? a.pilot_scope : [];
    const checks = [
      a.pilot_scope === 'all' ? [true, 'Available for all your customers']
        : testNumbers.length ? [false, `Available only for test numbers (${testNumbers.join(', ')}). Other customers get no AI reply.`]
        : [false, 'Available for this account'],
      [Boolean(a.ai_consent_at), 'Data-processing statement agreed'],
      [Boolean(a.key_source), 'API key added'],
      [Boolean(a.business_name), 'Business name set'],
      [a.schedule_mode === 'always' || (a.staff_hours || []).length > 0, 'Staff hours set'],
      [a.knowledge_tokens > 0, 'Some knowledge added'],
    ];
    document.getElementById('ai-checklist').innerHTML = checks.map(([ok, label]) =>
      `<li class="${ok ? 'is-done' : ''}"><i data-lucide="${ok ? 'check-circle-2' : 'circle'}" class="icon-14"></i> ${esc(label)}</li>`).join('');

    document.getElementById('ai-consent-text').textContent = a.consent.statement;
    document.getElementById('ai-consent-checkbox').checked = Boolean(a.ai_consent_at);
    document.getElementById('ai-consent-meta').textContent = a.ai_consent_at ? `Agreed on ${formatShortDate(a.ai_consent_at)}.` : 'Required before switching the assistant on. You can withdraw at any time.';

    const providerName = a.key_provider === 'openai' ? 'OpenAI' : 'Anthropic';
    const keyLabel = a.key_source === 'own' ? `Your ${providerName} key ending in …${a.api_key_last4}`
      : a.key_source === 'platform' ? "Using Wasi's test key (demo account only)" : 'No key added yet.';
    document.getElementById('ai-key-current').textContent = keyLabel;
    document.getElementById('ai-key-remove').hidden = a.key_source !== 'own';

    const set = (id, v) => { document.getElementById(id).value = v ?? ''; };
    set('ai-business-name', a.business_name); set('ai-business-type', a.business_type); set('ai-description', a.description);
    set('ai-areas', a.areas_served); set('ai-hours', a.hours); set('ai-languages', (a.languages || []).join(', '));
    set('ai-tone', a.tone); set('ai-schedule-mode', a.schedule_mode); set('ai-handover', a.handover_message);
    set('ai-fallback', a.fallback_message); set('ai-cap', a.monthly_cap);
    set('ai-pause', a.handover_pause_minutes == null ? '' : String(a.handover_pause_minutes));
    set('ai-offer-after', String(a.handover_offer_after ?? 2));
    const canSetHandover = ['Owner', 'Admin'].includes(state.actorRole);
    for (const id of ['ai-pause', 'ai-offer-after']) document.getElementById(id).disabled = !canSetHandover;
    document.getElementById('ai-handover-role-note').hidden = canSetHandover;
    document.getElementById('ai-model').innerHTML = a.models.map((m) => `<option value="${esc(m)}" ${m === a.model ? 'selected' : ''}>${esc(m)}</option>`).join('');
    const blocked = document.getElementById('ai-schedule-blocked');
    blocked.hidden = !a.always_blocked_reason;
    blocked.textContent = a.always_blocked_reason || '';
    document.querySelector('#ai-schedule-mode option[value="always"]').disabled = Boolean(a.always_blocked_reason);

    const win = (a.staff_hours || [])[0] || { days: [1, 2, 3, 4, 5, 6], start: '09:00', end: '18:00' };
    document.getElementById('ai-staff-days').innerHTML = AI_DAYS.map(([label, d]) =>
      `<button type="button" class="chip-btn${win.days.includes(d) ? ' active' : ''}" data-ai-day="${d}" aria-pressed="${win.days.includes(d)}">${label}</button>`).join('');
    set('ai-staff-start', win.start); set('ai-staff-end', win.end);
    refreshIcons();
  }

  async function aiSave(path, method, body, okMessage) {
    try {
      aiAgent = await authFetch(path, { method, body: JSON.stringify(body) });
      renderAiAgentForm();
      if (okMessage) showToast(okMessage, 'success');
      return true;
    } catch (err) {
      reportError(err);
      renderAiAgentForm(); // put toggles back to what the server holds
      return false;
    }
  }

  document.getElementById('ai-enabled-toggle')?.addEventListener('change', (e) =>
    aiSave('/api/ai-agent/enable', 'POST', { enabled: e.target.checked }, e.target.checked ? 'AI assistant switched on' : 'AI assistant switched off'));
  document.getElementById('ai-mode')?.addEventListener('change', (e) =>
    aiSave('/api/ai-agent', 'PUT', { mode: e.target.value }, e.target.value === 'live' ? 'Live: replies will be sent' : 'Practice mode: nothing is sent'));
  document.getElementById('ai-consent-checkbox')?.addEventListener('change', (e) => {
    if (e.target.checked) return aiSave('/api/ai-agent/consent', 'POST', { granted: true }, 'Consent recorded');
    showConfirm({
      title: 'Withdraw consent?', body: 'The assistant is switched off immediately and stops sending messages to the AI provider.',
      confirmLabel: 'Withdraw', onConfirm: () => aiSave('/api/ai-agent/consent', 'POST', { granted: false }, 'Consent withdrawn; assistant off'),
    });
    e.target.checked = true; // until confirmed
  });
  document.getElementById('ai-key-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = document.getElementById('ai-key-input');
    const restore = withSubmitLoading(e.target, 'Checking…');
    const ok = await aiSave('/api/ai-agent/api-key', 'PUT', { apiKey: input.value.trim() }, 'Key saved');
    restore();
    if (ok) input.value = '';
  });
  document.getElementById('ai-key-remove')?.addEventListener('click', () => showConfirm({
    title: 'Remove your API key?', body: 'The assistant stops replying until a key is added again.',
    confirmLabel: 'Remove', onConfirm: () => aiSave('/api/ai-agent/api-key', 'DELETE', {}, 'Key removed'),
  }));
  document.getElementById('ai-staff-days')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-day]');
    if (!btn) return;
    btn.classList.toggle('active');
    btn.setAttribute('aria-pressed', btn.classList.contains('active'));
  });
  document.getElementById('ai-settings-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = (id) => document.getElementById(id).value.trim();
    const days = [...document.querySelectorAll('#ai-staff-days .chip-btn.active')].map((b) => Number(b.dataset.aiDay));
    const body = {
      business_name: val('ai-business-name'), business_type: val('ai-business-type'), description: val('ai-description'),
      areas_served: val('ai-areas'), hours: val('ai-hours'),
      languages: val('ai-languages').split(',').map((l) => l.trim().toLowerCase()).filter(Boolean),
      tone: val('ai-tone'), schedule_mode: val('ai-schedule-mode'),
      staff_hours: days.length ? [{ days, start: val('ai-staff-start'), end: val('ai-staff-end') }] : [],
      handover_message: val('ai-handover'), fallback_message: val('ai-fallback'),
      monthly_cap: Number(val('ai-cap')), model: val('ai-model'),
    };
    if (['Owner', 'Admin'].includes(state.actorRole)) {
      body.handover_pause_minutes = val('ai-pause') ? Number(val('ai-pause')) : null;
      body.handover_offer_after = Number(val('ai-offer-after'));
    }
    if (!body.languages.length) body.languages = ['english'];
    const restore = withSubmitLoading(e.target, 'Saving…');
    await aiSave('/api/ai-agent', 'PUT', body, 'Settings saved');
    restore();
  });

  // --- knowledge
  async function renderAiKnowledge() {
    const k = await authFetch('/api/ai-agent/knowledge');
    const pct = Math.min(100, Math.round((k.knowledge_tokens / k.budget) * 100));
    document.getElementById('ai-meter-label').textContent = `${k.knowledge_tokens.toLocaleString('en-IN')} of ${k.budget.toLocaleString('en-IN')} tokens used`;
    const bar = document.getElementById('ai-meter-bar');
    bar.setAttribute('aria-valuemax', k.budget); bar.setAttribute('aria-valuenow', k.knowledge_tokens);
    document.getElementById('ai-meter-fill').style.width = `${pct}%`;
    bar.classList.toggle('is-near', pct >= 80);
    const list = document.getElementById('ai-sources');
    list.innerHTML = k.sources.length ? k.sources.map((s) => `
      <div class="list-row${s.is_active ? '' : ' is-muted'}">
        <div class="list-row-main">
          <div class="list-row-title">${esc(s.kind === 'qa' ? s.question : s.title)}</div>
          <div class="list-row-sub">${esc((s.kind === 'qa' ? s.answer : s.body).slice(0, 160))}${s.origin === 'history_seed' ? ' · from your conversations' : ''}</div>
        </div>
        <div class="list-row-meta">
          <label class="wasi-toggle" title="${s.is_active ? 'Used by the assistant' : 'Not used'}">
            <input type="checkbox" data-ai-source-toggle="${esc(s.id)}" ${s.is_active ? 'checked' : ''} aria-label="Use this in answers" />
          </label>
          <button type="button" class="btn-ghost btn-sm tpl-action-danger" data-ai-source-delete="${esc(s.id)}" aria-label="Delete"><i data-lucide="trash-2" class="icon-14"></i></button>
        </div>
      </div>`).join('')
      : '<div class="empty-state"><div class="empty-title">No knowledge yet</div><div>Add your common questions and answers, or let us suggest them from your past conversations.</div></div>';
    refreshIcons();
  }

  async function aiKnowledgeWrite(path, method, body, okMessage) {
    try {
      await authFetch(path, { method, body: body ? JSON.stringify(body) : undefined });
      if (okMessage) showToast(okMessage, 'success');
      aiAgent = await authFetch('/api/ai-agent');
      renderAiAgentForm();
      await renderAiKnowledge();
      return true;
    } catch (err) {
      reportError(err);
      await renderAiKnowledge();
      return false;
    }
  }

  document.getElementById('ai-sources')?.addEventListener('change', (e) => {
    const id = e.target.dataset.aiSourceToggle;
    if (id) aiKnowledgeWrite(`/api/ai-agent/knowledge/${encodeURIComponent(id)}`, 'PATCH', { is_active: e.target.checked });
  });
  document.getElementById('ai-sources')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-ai-source-delete]');
    if (!btn) return;
    showConfirm({ title: 'Delete this knowledge?', body: 'The assistant will no longer use it.', confirmLabel: 'Delete',
      onConfirm: () => aiKnowledgeWrite(`/api/ai-agent/knowledge/${encodeURIComponent(btn.dataset.aiSourceDelete)}`, 'DELETE', null, 'Deleted') });
  });
  document.getElementById('ai-qa-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await aiKnowledgeWrite('/api/ai-agent/knowledge', 'POST', {
      kind: 'qa', question: document.getElementById('ai-qa-question').value.trim(), answer: document.getElementById('ai-qa-answer').value.trim(),
    }, 'Added');
    if (ok) e.target.reset();
  });
  document.getElementById('ai-doc-file')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 200 * 1024) { showToast('That file is too large. Paste only the parts the assistant needs.', 'error'); e.target.value = ''; return; }
    document.getElementById('ai-doc-body').value = (await file.text()).slice(0, 20000);
    if (!document.getElementById('ai-doc-title').value) document.getElementById('ai-doc-title').value = file.name.replace(/\.txt$/i, '');
  });
  document.getElementById('ai-doc-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = document.getElementById('ai-doc-file').files[0];
    const ok = await aiKnowledgeWrite('/api/ai-agent/knowledge', 'POST', {
      kind: file ? 'upload' : 'pasted', title: document.getElementById('ai-doc-title').value.trim(),
      body: document.getElementById('ai-doc-body').value.trim(), ...(file ? { file_name: file.name, file_bytes: file.size } : {}),
    }, 'Added');
    if (ok) e.target.reset();
  });

  document.getElementById('ai-suggest-btn')?.addEventListener('click', async (e) => {
    const box = document.getElementById('ai-suggestions');
    e.target.disabled = true;
    try {
      const { suggestions } = await authFetch('/api/ai-agent/knowledge/suggest', { method: 'POST', body: '{}' });
      box.hidden = false;
      box.innerHTML = suggestions.length
        ? `<div class="list-row"><div class="list-row-main"><div class="list-row-title">The questions your customers ask most, with the answers you gave</div><div class="list-row-sub">Check each one before adding it.</div></div></div>`
          + suggestions.map((s, i) => `
          <div class="list-row" data-ai-suggestion="${i}">
            <div class="list-row-main">
              <label class="form-label" for="ai-sug-q-${i}">Asked ${s.asked} times</label>
              <input id="ai-sug-q-${i}" class="form-input" value="${esc(s.question)}" maxlength="500" />
              <label class="sr-only" for="ai-sug-a-${i}">Answer</label>
              <textarea id="ai-sug-a-${i}" class="form-input" rows="2" maxlength="2000">${esc(s.answer)}</textarea>
            </div>
            <div class="list-row-meta">
              <button type="button" class="btn-primary btn-sm" data-ai-accept="${i}">Add</button>
              <button type="button" class="btn-ghost btn-sm" data-ai-skip="${i}">Skip</button>
            </div>
          </div>`).join('')
        : '<div class="empty-state"><div class="empty-title">No repeated questions found yet</div><div>Suggestions appear once customers have asked the same thing a few times in the last 60 days.</div></div>';
    } catch (err) {
      reportError(err);
    } finally {
      e.target.disabled = false;
    }
  });
  document.getElementById('ai-suggestions')?.addEventListener('click', async (e) => {
    const accept = e.target.closest('[data-ai-accept]');
    const skip = e.target.closest('[data-ai-skip]');
    const i = (accept || skip)?.dataset.aiAccept ?? (accept || skip)?.dataset.aiSkip;
    if (i === undefined) return;
    const row = document.querySelector(`[data-ai-suggestion="${i}"]`);
    if (accept) {
      const ok = await aiKnowledgeWrite('/api/ai-agent/knowledge', 'POST', {
        kind: 'qa', origin: 'history_seed', question: document.getElementById(`ai-sug-q-${i}`).value.trim(), answer: document.getElementById(`ai-sug-a-${i}`).value.trim(),
      }, 'Added');
      if (!ok) return;
    }
    row?.remove();
  });

  document.getElementById('ai-try-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = document.getElementById('ai-try-result');
    const question = document.getElementById('ai-try-input').value.trim();
    const restore = withSubmitLoading(e.target, 'Thinking…');
    try {
      const r = await authFetch('/api/ai-agent/test', { method: 'POST', body: JSON.stringify({ message: question }) });
      out.hidden = false;
      out.innerHTML = `<div class="wa-bubble in">${esc(question)}</div>
        <div class="wa-bubble out">${esc(r.reply)}</div>
        <div class="form-hint">${r.refused ? 'It would hand this one over to your team. ' : ''}${r.cost_paise ? `Cost: ${rupees(r.cost_paise)}` : ''}${r.latency_ms ? ` · ${(r.latency_ms / 1000).toFixed(1)} s` : ''}</div>`;
    } catch (err) {
      reportError(err);
    } finally {
      restore();
    }
  });

  // --- activity (SPEC 12.4)
  async function renderAiActivity() {
    const onlyHandovers = document.getElementById('ai-handovers-only').checked;
    const a = await authFetch(`/api/ai-agent/activity?days=30${onlyHandovers ? '&handovers=1' : ''}`);
    const s = a.summary;
    document.getElementById('ai-stat-tiles').innerHTML = [
      statTile('message-circle-reply', 'Answered', s.answered.toLocaleString('en-IN'), `${aiAgent.replies_used} of ${aiAgent.monthly_cap} this month`),
      statTile('users', 'Handed to your team', s.handed_over.toLocaleString('en-IN')),
      statTile('indian-rupee', 'AI cost (30 days)', rupees(s.cost_paise), aiCostHint(s)),
      statTile('flask-conical', 'Practice replies', s.shadow.toLocaleString('en-IN'), 'Written, not sent'),
    ].join('');
    document.getElementById('ai-gate-summary').textContent = a.gates.length
      ? `Stayed silent: ${a.gates.map((g) => `${g.n} × ${AI_GATE_LABEL[g.gate] || g.gate}`).join(', ')}.` : '';
    document.getElementById('ai-activity-list').innerHTML = a.recent.length ? a.recent.map((r) => `
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">${esc(r.customer_text)}</div>
          <div class="list-row-sub">${esc(AI_OUTCOME_LABEL[r.outcome] || r.outcome)}${r.reply_text && ['sent', 'shadow'].includes(r.outcome) ? `: ${esc(r.reply_text)}` : ''}</div>
          ${r.source_titles.length ? `<div class="list-row-sub">Answered from: ${esc(r.source_titles.join(', '))}</div>` : ''}
        </div>
        <div class="list-row-meta">${esc(r.chat_name || '')}<br>${esc(formatShortDate(r.created_at))} · ${rupees(r.cost_paise)}</div>
      </div>`).join('')
      : '<div class="empty-state"><div class="empty-title">Nothing yet</div><div>Replies the assistant writes appear here, with what they were based on.</div></div>';
    refreshIcons();
  }
  document.getElementById('ai-handovers-only')?.addEventListener('change', () => renderAiActivity().catch(reportError));

  // --- Developer Hub (sec-view-developer) ---
  // "Webhooks" isn't one of this view's own .inner-tab-panel's (the real
  // webhook settings - URL/events/secret - live in the separate
  // sec-view-webhook, with renderClientWebhook() wired to that nav item's
  // click, not this one) - so this jumps to that existing sidebar entry
  // instead of duplicating its ids/logic into a second panel.
  function jumpToWebhookSettings() {
    document.querySelector('.sec-nav-item[data-sec-view="webhook"]')?.click();
  }
  document.getElementById('dev-hub-tab-webhooks')?.addEventListener('click', jumpToWebhookSettings);
  document.getElementById('dev-hub-quick-link-webhooks')?.addEventListener('click', jumpToWebhookSettings);
  document.getElementById('dev-hub-doc-link-webhooks')?.addEventListener('click', jumpToWebhookSettings);

  // The Quick Guide's other two links reuse the existing generic
  // .inner-tab-btn click handler ("WhatsApp Channel Inner Tabs" below)
  // by simulating a click on the real tab button, rather than
  // duplicating that tab-switch logic here.
  document.querySelectorAll('[data-dev-hub-jump]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelector(`.inner-tab-btn[data-inner-tab="dev-${btn.dataset.devHubJump}"]`)?.click();
    });
  });

  // "API Reference Docs" lives inside the API Keys tab's own existing
  // "Full API integration guide" card, not a separate panel - switch to
  // that tab, then scroll the card into view.
  document.getElementById('dev-hub-doc-link-api')?.addEventListener('click', () => {
    document.querySelector('.inner-tab-btn[data-inner-tab="dev-apikeys"]')?.click();
    document.getElementById('api-integration-guide-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  document.getElementById('dev-hub-chat-support-btn')?.addEventListener('click', () => {
    document.getElementById('open-create-ticket-modal')?.click();
  });

  // --- Settings: WhatsApp channel connection status + connect/reconnect ---
  // Uses the shared window.WasiEmbeddedSignup helper (embeddedSignup.js) -
  // the same Meta FB.login() flow the public onboarding wizard uses
  // (marketing/signup.js), so an already-signed-up client can (re)connect a
  // WABA from inside the app instead of only during initial signup.
  async function renderWhatsAppSettings() {
    const card = document.querySelector('#sec-view-whatsapp .channel-status-card');
    if (!card) return;
    card.innerHTML = `
      <div class="channel-info-left">
        <span class="skeleton settings-skeleton-circle"></span>
        <div class="settings-skeleton-lines"><span class="skeleton settings-skeleton-line"></span><span class="skeleton settings-skeleton-line short"></span></div>
      </div>`;

    let status;
    try {
      status = await authFetch('/api/onboarding/whatsapp/status');
    } catch (err) {
      card.innerHTML = `<div class="settings-error"><span>${esc(err.message)}</span><button type="button" class="btn-secondary btn-sm" id="settings-wa-status-retry">Try again</button></div>`;
      document.getElementById('settings-wa-status-retry')?.addEventListener('click', renderWhatsAppSettings);
      renderWhatsAppProfileTabs(null);
      return;
    }

    renderWhatsAppProfileTabs(status);

    if (status.connected && status.waba) {
      card.innerHTML = `
        <div class="channel-info-left">
          <div class="wa-icon-circle"><i data-lucide="phone-call"></i></div>
          <div>
            <div class="channel-name">${esc(knownDisplayName(status.waba))}</div>
            ${status.waba.display_phone_number ? `<div class="channel-number">${esc(status.waba.display_phone_number)}<button type="button" class="icon-btn sm" data-copy-text="${escapeAttr(status.waba.display_phone_number)}" title="Copy" aria-label="Copy WhatsApp number"><i data-lucide="copy"></i></button></div>` : ''}
            <div class="channel-meta">Phone ID: ${esc(status.waba.phone_number_id)}</div>
            <div class="channel-meta"><strong>Quality:</strong> ${esc(status.waba.quality_rating || 'Unknown')}</div>
            <div class="channel-meta">Meta charges you directly for template messages. <button type="button" class="inline-help-btn" data-payment-help>How to pay Meta</button></div>
          </div>
        </div>
        <span class="badge badge-success">Active</span>
      `;
      refreshIcons();
      renderMessagingLimitCard(document.getElementById('settings-limit-card'));
      renderMmSharingCard();
      renderCallingCard();
      return;
    }

    card.innerHTML = `
      <div class="channel-info-left">
        <div class="wa-icon-circle is-off"><i data-lucide="phone-off"></i></div>
        <div class="channel-name">No WhatsApp number connected</div>
      </div>
      <button type="button" class="btn-primary btn-auto" id="settings-connect-wa-btn">Connect WhatsApp</button>
    `;
    refreshIcons();

    document.getElementById('settings-connect-wa-btn')?.addEventListener('click', async () => {
      const btn = document.getElementById('settings-connect-wa-btn');
      btn.disabled = true;
      btn.textContent = 'Loading…';
      try {
        const config = await authFetch('/api/onboarding/config');
        if (!config.configured) {
          showToast('WhatsApp connection is not configured on this platform yet - contact your admin.');
          return;
        }
        const { code, waba_id, phone_number_id, via_coexistence } = await window.WasiEmbeddedSignup.connect({
          appId: config.appId,
          configId: config.configId,
          onProgress: (message) => { btn.textContent = message; },
        });
        // Real progress instead of a silent "Finishing setup…" the whole
        // time - 2026-09-08: server-side discovery (debug_token, phone
        // number enumeration, webhook subscription, registration, template
        // sync) is now the primary path and can genuinely take several
        // seconds, no longer just a fallback that rarely ran.
        btn.textContent = 'Finishing setup…';
        const serverProgressTimers = [
          setTimeout(() => { btn.textContent = 'Verifying your account with Meta…'; }, 3000),
          setTimeout(() => { btn.textContent = 'Finding your WhatsApp number…'; }, 8000),
          setTimeout(() => { btn.textContent = 'Still working - almost done…'; }, 15000),
        ];
        try {
          await authFetch('/api/onboarding/whatsapp/connect', {
            method: 'POST',
            body: JSON.stringify({ code, waba_id, phone_number_id, via_coexistence }),
            timeoutMs: 90_000,
          });
        } finally {
          serverProgressTimers.forEach(clearTimeout);
        }
        showToast('WhatsApp connected!');
        await renderWhatsAppSettings();
      } catch (err) {
        // PLAN.md item 25, Part B - embeddedSignup.js marks this specific
        // race (FINISH arrived, the OAuth code never did) with err.incomplete
        // instead of a plain rejection. Record it as its own state rather
        // than showing the same generic failure a real non-attempt would -
        // Meta really did link the account on its side.
        if (err.incomplete) {
          try {
            await authFetch('/api/onboarding/whatsapp/connect-incomplete', {
              method: 'POST',
              body: JSON.stringify({ waba_id: err.waba_id }),
            });
            reportError(err);
          } catch (recordErr) {
            // Fixed 2026-09-07 - this used to be console.error'd into
            // silence. This is the worst case in the whole flow: Meta
            // linked the account AND we failed to even record that fact -
            // if this is swallowed too, there is zero trace anywhere,
            // browser or server, exactly the failure class this item exists
            // to close. showToast() auto-dismisses after 2.2s - nowhere
            // near enough time to read and copy down a WABA ID - so this
            // uses the persistent error dialog (which has a Copy button for
            // exactly this), not a toast and no longer a native alert().
            console.error('Failed to record incomplete WhatsApp connection:', recordErr.message);
            showErrorDialog({
              title: 'WhatsApp linked, but not saved',
              message:
                `Meta linked your WhatsApp account, but we also failed to record that on our end - nothing was saved automatically.\n\n` +
                `Please contact support with this WhatsApp Business Account ID:\n\n${err.waba_id}`,
            });
          }
          return;
        }
        // onboarding.js's /whatsapp/connect always puts the SPECIFIC reason
        // in body.detail, with a generic body.error as the top-level
        // summary (see that route's catch block) - authFetch's err.message
        // is only ever the generic one, so a real rejection (e.g. the
        // missing-phone_number_id case, 2026-09-05) used to show as a
        // content-free "WhatsApp connection failed" toast. reportError()
        // prefers err.body.detail over err.message for exactly this
        // reason, and - being real embedded-signup guidance text - this is
        // routinely long enough to land in the error dialog, not a toast.
        reportError(err);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Connect WhatsApp';
      }
    });
  }

  // Fills the Profile / Message Link / Channel Settings inner tabs (Settings
  // > WhatsApp) with the real connected number's identity, or an honest
  // "not connected" state - see renderWhatsAppSettings's header comment for
  // the bug this replaced (a permanently fake business name, phone number,
  // address, and email shown to every client regardless of what, if
  // anything, they'd actually connected). Meta's WhatsApp Business Profile
  // API (description/address/email/category/website links) isn't
  // integrated - there's no backend for those fields, so they get an honest
  // note instead of a fake pre-filled form with no save handler behind it.
  function attrEscape(str) {
    return escapeHtml(str).replace(/"/g, '&quot;');
  }

  function renderWhatsAppProfileTabs(status) {
    const profileEl = document.getElementById('whatsapp-profile-content');
    const linkEl = document.getElementById('whatsapp-message-link-content');
    const settingsEl = document.getElementById('whatsapp-channel-settings-content');
    if (!profileEl && !linkEl && !settingsEl) return;

    const waba = status && status.connected ? status.waba : null;
    // Profile / Message Link / Settings tabs only mean something once a
    // number is connected; before that, one guide replaces three panels
    // that all said "connect first".
    const tabsEl = document.querySelector('#sec-view-whatsapp .inner-tabs-list');
    if (tabsEl) tabsEl.hidden = !waba;

    if (!waba) {
      const notConnected = '<p class="settings-muted">Connect a WhatsApp number above to see its profile here.</p>';
      if (profileEl) {
        document.querySelector('#sec-view-whatsapp .inner-tab-btn[data-inner-tab="profile"]')?.click();
        profileEl.innerHTML = `
          <div class="settings-split">
            <div class="profile-form-card">
              <h3 class="settings-card-title">How connecting works</h3>
              <ol class="connect-steps">
                <li><strong>Click Connect WhatsApp.</strong> A Facebook window opens - log in with the account that manages your business.</li>
                <li><strong>Pick your business and number.</strong> Use a number already on the WhatsApp Business app, or a new one that can receive an SMS or call.</li>
                <li><strong>Finish in the window.</strong> We set up messaging and sync your templates. It usually takes under a minute.</li>
                <li><strong>Set up payment at Meta.</strong> Meta charges you directly for template messages. In India you can choose UPI and add money first (prepaid). Meta does not let you change this later. <button type="button" class="inline-help-btn" data-payment-help>How to pay Meta</button></li>
              </ol>
            </div>
            <aside class="side-note">
              <h3><i data-lucide="list-checks"></i> Before you start</h3>
              <ul>
                <li>Admin access to your Meta (Facebook) Business account.</li>
                <li>The phone with the number you want to use, nearby.</li>
                <li>If another provider manages this number, release it there first.</li>
              </ul>
            </aside>
          </div>`;
        if (window.lucide) lucide.createIcons();
      }
      if (linkEl) linkEl.innerHTML = notConnected;
      if (settingsEl) settingsEl.innerHTML = notConnected;
      return;
    }

    const name = knownDisplayName(waba);
    const phone = waba.display_phone_number || null;
    const phoneLabel = phone || `Phone ID ${waba.phone_number_id} (dialable number not available - reconnect to fetch it)`;

    if (profileEl) {
      profileEl.innerHTML = '<div class="settings-loading"><span class="skeleton settings-skeleton-line"></span><span class="skeleton settings-skeleton-line"></span><span class="skeleton settings-skeleton-line short"></span></div>';
      renderBusinessProfileForm(waba);
    }

    if (linkEl) {
      linkEl.innerHTML = phone
        ? `
          <h3 class="settings-card-title">Click-to-chat link</h3>
          <p class="settings-help">Put this on your website, Instagram bio or a QR code. Tapping it opens a WhatsApp chat with you.</p>
          <div class="form-group">
            <label class="form-label" for="wa-link-message">Pre-filled message (optional)</label>
            <input type="text" class="form-input" id="wa-link-message" maxlength="200" placeholder="Hi, I'd like to know more" />
          </div>
          <div class="form-group">
            <label class="form-label" for="wa-link-output">Your link</label>
            <div class="settings-inline-row">
              <input type="text" class="form-input settings-mono" id="wa-link-output" readonly />
              <button type="button" class="btn-secondary btn-auto" id="wa-link-copy"><i data-lucide="copy" class="icon-14"></i> Copy</button>
              <a class="btn-secondary btn-auto" id="wa-link-open" target="_blank" rel="noopener">Test</a>
            </div>
          </div>
        `
        : '<p class="settings-muted">Dialable phone number not available yet - reconnect this WhatsApp number to fetch it.</p>';
      if (phone) {
        const digits = phone.replace(/[^\d]/g, '');
        const out = document.getElementById('wa-link-output');
        const msg = document.getElementById('wa-link-message');
        const update = () => {
          const text = msg.value.trim();
          const link = `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
          out.value = link;
          document.getElementById('wa-link-open').href = link;
        };
        msg.addEventListener('input', update);
        update();
        mountQrSection(linkEl);
        document.getElementById('wa-link-copy').addEventListener('click', () => {
          navigator.clipboard.writeText(out.value)
            .then(() => showToast('Link copied', 'success'))
            .catch(() => showToast('Could not copy - clipboard permission denied'));
        });
        if (window.lucide) lucide.createIcons();
      }
    }

    if (settingsEl) {
      settingsEl.innerHTML = `
        <section id="wa-display-name" class="wa-display-name" aria-labelledby="wa-display-name-title">
          <h3 class="settings-card-title" id="wa-display-name-title">Display name</h3>
          <div id="wa-display-name-body">
            <input type="text" class="form-input" readonly aria-label="Display name" value="${attrEscape(waba.display_name || '')}" placeholder="Loading from WhatsApp..." />
          </div>
        </section>
      `;
      renderDisplayName(waba);
      mountChatStarters(settingsEl, waba);
    }
  }

  const BUSINESS_PROFILE_VERTICALS = [
    ['UNDEFINED', 'Not specified'], ['OTHER', 'Other'], ['AUTO', 'Automotive'],
    ['BEAUTY', 'Beauty, Spa and Salon'], ['APPAREL', 'Clothing and Apparel'],
    ['EDU', 'Education'], ['ENTERTAIN', 'Entertainment'],
    ['EVENT_PLAN', 'Event Planning and Service'], ['FINANCE', 'Finance and Banking'],
    ['GROCERY', 'Food and Grocery'], ['GOVT', 'Public Service'],
    ['HOTEL', 'Hotel and Lodging'], ['HEALTH', 'Medical and Health'],
    ['NONPROFIT', 'Non-profit'], ['PROF_SERVICES', 'Professional Services'],
    ['RETAIL', 'Shopping and Retail'], ['TRAVEL', 'Travel and Transportation'],
    ['RESTAURANT', 'Restaurant'], ['NOT_A_BIZ', "I'm not a business"],
  ];
  const BUSINESS_PROFILE_TEXT_FIELDS = ['about', 'description', 'address', 'email', 'vertical'];
  const PROFILE_PICTURE_ACCEPTED_TYPES = ['image/jpeg', 'image/jpg', 'image/png'];
  const PROFILE_PICTURE_MAX_BYTES = 5 * 1024 * 1024;

  // Meta's GET returns "about" even when it's just whitespace (seen live:
  // a single space) and omits address/description/email entirely - not as
  // "" - when they're unset. Both collapse to the same thing here: trim,
  // then treat a falsy/blank result as not-set.
  function trimField(value) {
    return (value || '').trim();
  }

  async function renderBusinessProfileForm(waba) {
    const container = document.getElementById('whatsapp-profile-content');
    if (!container) return;

    let result;
    try {
      result = await authFetch('/api/onboarding/whatsapp/business-profile');
    } catch (err) {
      container.innerHTML = `<div class="settings-error"><span>${escapeHtml(err.message)}</span><button type="button" class="btn-secondary btn-sm" id="bp-load-retry">Try again</button></div>`;
      document.getElementById('bp-load-retry')?.addEventListener('click', () => renderBusinessProfileForm(waba));
      return;
    }
    if (!result.connected) {
      container.innerHTML = '<p class="settings-muted">Connect a WhatsApp number above to see its profile here.</p>';
      return;
    }

    const profile = result.profile || {};
    const original = {
      about: trimField(profile.about),
      address: trimField(profile.address),
      description: trimField(profile.description),
      email: trimField(profile.email),
      vertical: profile.vertical || 'UNDEFINED',
      websites: Array.isArray(profile.websites) ? profile.websites.slice(0, 2) : [],
    };
    const pictureUrl = profile.profile_picture_url || null;
    const name = knownDisplayName(waba);
    const phoneLabel = waba.display_phone_number || `Phone ID ${waba.phone_number_id}`;

    container.innerHTML = `
      <div class="profile-workspace-grid">
        <div class="profile-form-card">
          <div class="form-section">
            <div class="form-section-eyebrow">About</div>
            <div class="form-group">
              <label class="form-label">About</label>
              <input type="text" class="form-input" id="bp-about" placeholder="Not set" maxlength="139" value="${attrEscape(original.about)}" />
            </div>
            <div class="form-group">
              <label class="form-label">Business Description</label>
              <textarea class="form-input bp-description-input" id="bp-description" placeholder="Not set" maxlength="512">${escapeHtml(original.description)}</textarea>
            </div>
            <div class="form-group">
              <label class="form-label">Business Category</label>
              <select class="form-input" id="bp-vertical">
                ${BUSINESS_PROFILE_VERTICALS.map(([val, label]) => `<option value="${val}" ${val === original.vertical ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="form-section">
            <div class="form-section-eyebrow">Contact &amp; links</div>
            <div class="form-group">
              <label class="form-label">Business address</label>
              <input type="text" class="form-input" id="bp-address" placeholder="Not set" maxlength="256" value="${attrEscape(original.address)}" />
            </div>
            <div class="form-group">
              <label class="form-label">Email</label>
              <input type="email" class="form-input" id="bp-email" placeholder="Not set" maxlength="128" value="${attrEscape(original.email)}" />
            </div>
            <div class="form-group">
              <label class="form-label">Websites (up to 2)</label>
              <div class="bp-website-list">
                <input type="text" class="form-input" id="bp-website-0" placeholder="https://example.com" maxlength="256" value="${attrEscape(original.websites[0] || '')}" />
                <input type="text" class="form-input" id="bp-website-1" placeholder="https://example.com" maxlength="256" value="${attrEscape(original.websites[1] || '')}" />
              </div>
            </div>
          </div>

          <div class="settings-inline-row"><button type="button" class="btn-primary btn-auto" id="bp-save-btn" disabled>Save Changes</button>
          <span id="bp-save-status" class="form-hint" role="status"></span></div>
        </div>

        <div class="whatsapp-preview-card">
          <div id="bp-picture-wrap" class="bp-picture-wrap">
            ${pictureUrl
              ? `<img src="${attrEscape(pictureUrl)}" alt="Profile picture" class="bp-picture-img" />`
              : `<span class="bp-picture-initials">${escapeHtml(initialsFor(name))}</span>`}
          </div>
          <div class="bp-preview-name">${escapeHtml(name)}</div>
          <div class="bp-preview-phone">${escapeHtml(phoneLabel)}</div>
          <div class="bp-preview-hint">${pictureUrl ? 'A profile picture is already set.' : 'No profile picture set.'}</div>
          <button type="button" class="btn-secondary btn-auto bp-replace-picture-btn" id="bp-replace-picture-btn">Replace picture</button>
          <input type="file" id="bp-picture-file-input" accept="image/jpeg,image/png" hidden />
          <div id="bp-picture-status" class="bp-picture-status"></div>
        </div>
      </div>
    `;
    refreshIcons();

    const saveBtn = document.getElementById('bp-save-btn');
    const saveStatus = document.getElementById('bp-save-status');

    function currentValue(field) {
      const el = document.getElementById(`bp-${field}`);
      return field === 'vertical' ? el.value : el.value.trim();
    }
    function currentWebsites() {
      return [document.getElementById('bp-website-0').value.trim(), document.getElementById('bp-website-1').value.trim()].filter(Boolean);
    }
    function websitesEqual(a, b) {
      return a.length === b.length && a.every((v, i) => v === b[i]);
    }
    function isDirty() {
      return BUSINESS_PROFILE_TEXT_FIELDS.some((f) => currentValue(f) !== original[f])
        || !websitesEqual(currentWebsites(), original.websites);
    }
    function checkDirty() {
      saveBtn.disabled = !isDirty();
      saveStatus.textContent = '';
    }
    [...BUSINESS_PROFILE_TEXT_FIELDS.map((f) => `bp-${f}`), 'bp-website-0', 'bp-website-1'].forEach((id) => {
      const el = document.getElementById(id);
      el.addEventListener('input', checkDirty);
      el.addEventListener('change', checkDirty);
    });

    saveBtn.addEventListener('click', async () => {
      // Only ever include a field that actually changed AND is non-blank -
      // this is what makes "send only what changed, never wipe with blank"
      // true. Clearing a field to blank is deliberately not supported yet
      // (see the toast below) rather than silently sent as "" to Meta,
      // which would clear it on the live profile for real.
      const payload = {};
      let clearedSomething = false;
      BUSINESS_PROFILE_TEXT_FIELDS.forEach((f) => {
        const val = currentValue(f);
        if (val === original[f]) return;
        if (val) payload[f] = val; else clearedSomething = true;
      });
      const newWebsites = currentWebsites();
      if (!websitesEqual(newWebsites, original.websites)) {
        if (newWebsites.length) payload.websites = newWebsites; else clearedSomething = true;
      }

      if (!Object.keys(payload).length) {
        if (clearedSomething) showToast("Clearing a field isn't supported yet - only changed or added values are saved.");
        return;
      }

      saveBtn.disabled = true;
      saveStatus.textContent = 'Saving…';
      try {
        await authFetch('/api/onboarding/whatsapp/business-profile', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Business profile updated.');
        await renderBusinessProfileForm(waba);
      } catch (err) {
        saveStatus.textContent = '';
        saveBtn.disabled = false;
        reportError(err);
      }
    });

    // Replace picture - file input stays hidden, the visible button just
    // triggers it. profile_picture_handle is never part of the Save-Changes
    // payload above; this is the only path that can ever set it, and only
    // once a real file has actually been chosen.
    const pictureInput = document.getElementById('bp-picture-file-input');
    const pictureStatus = document.getElementById('bp-picture-status');
    document.getElementById('bp-replace-picture-btn').addEventListener('click', () => pictureInput.click());
    pictureInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;

      if (!PROFILE_PICTURE_ACCEPTED_TYPES.includes(file.type)) {
        showToast('Only JPEG or PNG images are accepted.');
        return;
      }
      if (file.size > PROFILE_PICTURE_MAX_BYTES) {
        showToast('Image is too large - max 5MB.');
        return;
      }

      pictureStatus.textContent = 'Uploading…';
      const formData = new FormData();
      formData.append('file', file);
      try {
        await authFetch('/api/onboarding/whatsapp/business-profile/picture', {
          method: 'POST',
          body: formData,
        });
        showToast('Profile picture updated.');
        await renderBusinessProfileForm(waba);
      } catch (err) {
        pictureStatus.textContent = '';
        reportError(err);
      }
    });
  }

  // --- Modals ---
  const closeModalBtns = document.querySelectorAll('[data-close-modal]');
  closeModalBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const modal = document.getElementById(btn.dataset.closeModal);
      if (modal) modal.classList.remove('open');
    });
  });

  // --- Modal accessibility (UI redesign Stage 2) ---
  // Applied to every .modal-overlay without touching any individual modal's
  // open/close code: dialog semantics, focus moved in on open and restored on
  // close, a Tab focus trap, and Escape-to-close (via the modal's own close
  // button when it has one, so any cleanup it wires there still runs).
  // Click-outside-to-close is deliberately NOT added - a stray click would
  // silently discard a half-filled form.
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const modalReturnFocus = new WeakMap();
  const isShown = (el) => el.offsetParent !== null || el.getClientRects().length > 0;

  document.querySelectorAll('.modal-overlay').forEach((overlay) => {
    const box = overlay.querySelector('.modal-box');
    if (box) {
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      const title = box.querySelector('.modal-title');
      if (title) {
        if (!title.id) title.id = `${overlay.id || 'modal'}-title-auto`;
        box.setAttribute('aria-labelledby', title.id);
      }
    }
    overlay.querySelectorAll('.close-modal-btn').forEach((b) => {
      if (!b.getAttribute('aria-label')) b.setAttribute('aria-label', 'Close');
    });
    new MutationObserver(() => {
      if (overlay.classList.contains('open')) {
        if (!modalReturnFocus.has(overlay)) modalReturnFocus.set(overlay, document.activeElement);
        setTimeout(() => {
          if (overlay.contains(document.activeElement)) return;
          const first = Array.from(overlay.querySelectorAll(FOCUSABLE)).find(isShown);
          (first || box)?.focus?.({ preventScroll: true });
        }, 30);
      } else if (modalReturnFocus.has(overlay)) {
        const prev = modalReturnFocus.get(overlay);
        modalReturnFocus.delete(overlay);
        if (prev && prev.isConnected && typeof prev.focus === 'function') prev.focus({ preventScroll: true });
      }
    }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    const open = Array.from(document.querySelectorAll('.modal-overlay.open'));
    const top = open[open.length - 1];
    if (!top) return;
    if (e.key === 'Escape') {
      const closeBtn = top.querySelector('[data-close-modal]');
      if (closeBtn) closeBtn.click(); else top.classList.remove('open');
      e.preventDefault();
      return;
    }
    const items = Array.from(top.querySelectorAll(FOCUSABLE)).filter(isShown);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !top.contains(document.activeElement))) {
      last.focus(); e.preventDefault();
    } else if (!e.shiftKey && (document.activeElement === last || !top.contains(document.activeElement))) {
      first.focus(); e.preventDefault();
    }
  });

  // Drawers (.modal-overlay.as-drawer) hold longer forms, so closing one
  // with typed input asks first instead of silently discarding it. A
  // successful submit closes via classList directly, never through a
  // [data-close-modal] button, so it is never interrupted by this.
  document.querySelectorAll('.modal-overlay.as-drawer').forEach((overlay) => {
    overlay.addEventListener('input', (e) => {
      if (e.target.closest('[data-no-dirty]')) return; // e.g. a search box: nothing to lose
      overlay.dataset.dirty = '1';
    });
    new MutationObserver(() => { delete overlay.dataset.dirty; })
      .observe(overlay, { attributes: true, attributeFilter: ['class'] });
    overlay.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-close-modal]');
      if (!btn || overlay.dataset.dirty !== '1') return;
      e.stopImmediatePropagation();
      e.preventDefault();
      showConfirm({
        title: 'Discard this form?',
        body: 'What you typed will be lost.',
        confirmLabel: 'Discard',
        onConfirm: () => {
          overlay.querySelector('form')?.reset();
          overlay.classList.remove('open');
        },
      });
    }, true);
  });

  // --- Confirm / Prompt dialog (UI/UX consistency pass, Group 2/3) ---
  // Ported from admin/app.js's showConfirm so this app's native
  // confirm()/prompt() calls get the same themed modal every other action
  // already uses. showPrompt() reuses the identical #modal-confirm markup
  // (its body is raw innerHTML) by injecting a text <input>, rather than
  // building a second dialog component from scratch.
  // Status text colour by meaning, through classes - never an inline colour
  // (phase 6), so both themes stay right without a safety net.
  function setTone(el, tone) {
    if (!el) return;
    ['muted', 'success', 'danger', 'warning'].forEach((t) => el.classList.toggle(`text-${t}`, t === tone));
  }

  function showConfirm({ title, body, confirmLabel = 'Confirm', danger = true, onConfirm }) {
    const modal = document.getElementById('modal-confirm');
    document.getElementById('modal-confirm-title').textContent = title;
    document.getElementById('modal-confirm-body').innerHTML = body;
    const actionBtn = document.getElementById('modal-confirm-action-btn');
    actionBtn.textContent = confirmLabel;
    actionBtn.className = `${danger ? 'btn-danger' : 'btn-primary'} btn-auto`;

    // Re-cloned on every open so a previous call's click listener never
    // stacks on top of this one (same precedent as admin's showConfirm).
    const newBtn = actionBtn.cloneNode(true);
    actionBtn.parentNode.replaceChild(newBtn, actionBtn);
    newBtn.addEventListener('click', async () => {
      newBtn.disabled = true;
      try {
        await onConfirm();
      } catch (err) {
        // The caller's own catch already shows a toast/inline error for a
        // real failure - this modal still closes either way so the user
        // isn't left stuck on it (matches admin's showConfirm exactly).
      } finally {
        newBtn.disabled = false;
        closeConfirm();
      }
    });

    modal.classList.add('open');
  }

  function closeConfirm() {
    document.getElementById('modal-confirm')?.classList.remove('open');
  }

  // Consent hardening Phase 2 - the one opt-in confirmation modal, shared by
  // the Contacts-view bulk toolbar (many ids) and the contact detail panel's
  // "Mark opted in" button (one id) - same statement, same method/note
  // fields, same POST /api/contacts/bulk-consent call either way; a
  // single-contact opt-in is just a bulk request with one id, not a
  // separate implementation. The statement text comes from
  // window.consentStatement (consentStatement.js, served raw - see that
  // file's own module comment) so it can never drift from what the server
  // actually stores in consent_events.evidence.
  function openOptInConfirmModal(contactIds, { contactName } = {}) {
    const modal = document.getElementById('modal-bulk-opt-in');
    if (!modal || !contactIds.length) return;

    document.getElementById('modal-bulk-opt-in-subtitle').textContent = contactName
      ? `For ${contactName}.`
      : `For ${contactIds.length} selected contact${contactIds.length === 1 ? '' : 's'}.`;
    document.getElementById('modal-bulk-opt-in-statement').textContent =
      window.consentStatement?.CONSENT_STATEMENT || 'Confirm you have permission to message these contacts.';

    const checkbox = document.getElementById('modal-bulk-opt-in-confirm-checkbox');
    const methodSelect = document.getElementById('modal-bulk-opt-in-method');
    const noteInput = document.getElementById('modal-bulk-opt-in-note');
    const confirmBtn = document.getElementById('modal-bulk-opt-in-confirm-btn');
    checkbox.checked = false;
    methodSelect.value = '';
    noteInput.value = '';

    // Re-cloned so a previous open's click/change listeners never stack on
    // top of this one - same precedent as showConfirm's own actionBtn
    // handling. Wired AFTER cloning so onchange lands on the element that's
    // actually still in the DOM.
    const newConfirmBtn = confirmBtn.cloneNode(true);
    confirmBtn.parentNode.replaceChild(newConfirmBtn, confirmBtn);
    const updateConfirmEnabled = () => { newConfirmBtn.disabled = !(checkbox.checked && methodSelect.value); };
    updateConfirmEnabled();
    checkbox.onchange = updateConfirmEnabled;
    methodSelect.onchange = updateConfirmEnabled;

    newConfirmBtn.addEventListener('click', async () => {
      newConfirmBtn.disabled = true;
      try {
        const result = await authFetch('/api/contacts/bulk-consent', {
          method: 'POST',
          body: JSON.stringify({
            contactIds,
            method: methodSelect.value,
            note: noteInput.value.trim() || undefined,
            confirmed: true,
          }),
        });
        modal.classList.remove('open');
        await refreshContacts();
        renderContacts();
        if (state.activeContactDetailId && contactIds.includes(state.activeContactDetailId)) {
          const refreshedContact = state.contacts.find((c) => c.id === state.activeContactDetailId);
          if (refreshedContact) renderContactOptInInto(document.getElementById('contact-detail-optin'), refreshedContact);
        }
        const parts = [`${result.updated} marked opted in`];
        if (result.alreadyOptedIn) parts.push(`${result.alreadyOptedIn} already opted in`);
        if (result.skippedOptedOut) parts.push(`${result.skippedOptedOut} skipped (opted out)`);
        if (result.notFound) parts.push(`${result.notFound} not found`);
        showToast(parts.join(', ') + '.');
      } catch (err) {
        reportError(err);
      } finally {
        newConfirmBtn.disabled = !(checkbox.checked && methodSelect.value);
      }
    });

    modal.classList.add('open');
  }

  // A prompt() replacement, not just a confirm() one: a single text input
  // in the same modal, autofocused on open with Enter submitting - both
  // required per direct instruction, since a prompt replacement without
  // them is a real downgrade from the native dialog it replaces. Empty
  // input on confirm is treated as a cancel, matching every call site's
  // own existing `if (!value) return;` behavior with the native prompt().
  function showPrompt({ title, label, placeholder = '', confirmLabel = 'OK', onConfirm }) {
    const inputId = 'modal-confirm-prompt-input';
    const labelHtml = label ? `<div class="mb-2">${escapeHtml(label)}</div>` : '';
    showConfirm({
      title,
      body: `${labelHtml}<input type="text" id="${inputId}" class="form-input" placeholder="${escapeHtml(placeholder)}" />`,
      confirmLabel,
      danger: false,
      onConfirm: async () => {
        const value = document.getElementById(inputId)?.value.trim();
        if (!value) return;
        await onConfirm(value);
      },
    });

    const input = document.getElementById(inputId);
    if (input) {
      input.focus();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          document.getElementById('modal-confirm-action-btn')?.click();
        }
      });
    }
  }

  // --- Error dialog ---
  // Most caught errors are short and self-explanatory ("Contact not
  // found", a network timeout) and stay a toast. A real minority are long
  // and/or structured - Meta's own rejection wording (routes/templates.js's
  // `detail`, via describeMetaError), embedded-signup guidance
  // (embeddedSignup.js's onProgress strings), or a template-validation
  // `details` array (templateParams.js) - and cramming those into an
  // auto-dismissing 2.2s toast is how a Meta error message ends up only
  // ever read off the Network tab. 100 chars is picked from this app's own
  // real error text, not guessed: today's short/generic toasts ("Session
  // expired, please log in again.", "Request timed out...") all run under
  // ~65 chars, while every real actionable single-reason message (a
  // template validation rule, an embedded-signup guidance string, a Meta
  // rejection detail) runs 95-660+ chars - 100 sits cleanly in the gap
  // between those two clusters.
  const ERROR_DIALOG_LENGTH_THRESHOLD = 100;

  function shouldUseErrorDialog(message, details) {
    if (details && details.length > 1) return true;
    if (!message) return false;
    return message.length > ERROR_DIALOG_LENGTH_THRESHOLD || message.includes('\n');
  }

  // details is rendered as a real <ul>, not extractApiErrorDetail's
  // join(' ') - losing that structure (numbered params + missing sample +
  // words-ratio all run together into one paragraph) is exactly why these
  // errors have been hard to read.
  function showErrorDialog({ title = 'Something went wrong', message, details }) {
    document.getElementById('modal-error-dialog-title').textContent = title;
    const body = document.getElementById('modal-error-dialog-body');
    if (details && details.length) {
      body.innerHTML = `<ul class="list-indent">${details.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>`;
    } else {
      body.textContent = message;
    }

    // Re-cloned on every open, same reason showConfirm re-clones its
    // action button - a previous call's click listener must never stack.
    const copyBtn = document.getElementById('modal-error-dialog-copy-btn');
    const newCopyBtn = copyBtn.cloneNode(true);
    copyBtn.parentNode.replaceChild(newCopyBtn, copyBtn);
    const copyText = details && details.length ? details.join('\n') : message;
    newCopyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(copyText);
        const original = newCopyBtn.textContent;
        newCopyBtn.textContent = 'Copied!';
        setTimeout(() => { newCopyBtn.textContent = original; }, 1500);
      } catch (_err) {
        showToast('Could not copy - clipboard permission denied');
      }
    });

    document.getElementById('modal-error-dialog')?.classList.add('open');
  }

  // The single replacement for `showToast(err.message)` at every authFetch
  // catch site - decides toast vs. dialog per-error instead of forcing
  // every call site to. `err.body.error` (the short category Postgres/Zod
  // validation and Meta-rejection routes send, e.g. "Invalid template
  // body", "Meta rejected this template") becomes the dialog's title;
  // `err.body.detail` (a single long string, e.g. Meta's own rejection
  // wording) or `err.body.details` (an array of specific reasons) becomes
  // its body. A plain error with neither just shows err.message either way
  // - same message, dialog or toast depending on its own length.
  function reportError(err, { title } = {}) {
    // A chat-send failure carries the real Meta error code (see
    // server/src/routes/chats.js's metaErrorCode field, added alongside the
    // sendability banner) - translate it to the exact same plain English
    // the banner and admin's client-detail view use, instead of Meta's raw
    // string, before falling through to the generic handling below.
    const metaErrorCode = err?.body && err.body.metaErrorCode != null ? err.body.metaErrorCode : null;
    if (metaErrorCode !== null && window.sendabilityMessages) {
      const info = window.sendabilityMessages.describeErrorCode(metaErrorCode);
      const detail = `${info.action}${info.code != null ? ` (Meta error #${info.code})` : ''}`;
      if (shouldUseErrorDialog(detail)) {
        showErrorDialog({ title: title || info.headline, message: detail });
      } else {
        showToast(`${info.headline} ${detail}`, 'error');
      }
      return;
    }

    const category = err?.message || 'Something went wrong.';
    const hasDetails = !!(err?.body && Array.isArray(err.body.details) && err.body.details.length && err.body.details.every((d) => typeof d === 'string'));
    const details = hasDetails ? err.body.details : null;
    const detailText = (err?.body && typeof err.body.detail === 'string' && err.body.detail) || null;
    const measureText = details ? details.join(' ') : (detailText || category);

    if (shouldUseErrorDialog(measureText, details)) {
      showErrorDialog({ title: title || category, message: detailText || category, details });
    } else {
      showToast(measureText, 'error');
    }
  }

  document.getElementById('open-add-contact-modal')?.addEventListener('click', () => {
    document.getElementById('modal-add-contact')?.classList.add('open');
  });

  document.getElementById('add-contact-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-contact-name').value.trim();
    const phone = document.getElementById('new-contact-phone').value.trim();
    if (!name || !phone) return;

    const restoreSubmit = withSubmitLoading(e.target, 'Adding…');
    try {
      await authFetch('/api/contacts', { method: 'POST', body: JSON.stringify({ name, phone }) });
      await refreshContacts();
      renderContacts();
      e.target.reset();
      document.getElementById('modal-add-contact')?.classList.remove('open');
    } catch (err) {
      reportError(err);
    } finally {
      restoreSubmit();
    }
  });

});
