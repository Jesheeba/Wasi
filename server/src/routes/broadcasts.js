const { Router } = require('express');
const broadcastsRepo = require('../repositories/broadcastsRepo');
const broadcastRecipientsRepo = require('../repositories/broadcastRecipientsRepo');
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const contactSegmentsRepo = require('../repositories/contactSegmentsRepo');
const contactListsRepo = require('../repositories/contactListsRepo');
const marketingConsentRepo = require('../repositories/marketingConsentRepo');
const { asyncHandler } = require('../utils/asyncHandler');
const auditLogRepo = require('../repositories/auditLogRepo');
const { scheduleProblem } = require('../utils/campaignSchedule');
const { uuid, broadcastCreateSchema, broadcastRescheduleSchema, broadcastAudiencePreviewSchema, broadcastFollowUpSchema } = require('../utils/validate');
const { recipientRisk } = require('../utils/recipientRisk');
const { requiredParamNames } = require('../utils/templateParamMapping');
const { requireRole } = require('../middleware/requireRole');
const { compileFilter, UnknownAttributeError, InvalidConditionError, SEGMENT_QUERY_TIMEOUT_MS } = require('../utils/segmentFilter');
const { describeMessageFailure } = require('../utils/metaMessageErrorMessages');
const { toCsv } = require('../utils/csvExport');
const { getMessagingLimitStatus } = require('../services/messagingLimitService');
const { isTemplateSendable } = require('../services/messagingService');
const { gifProblem } = require('../services/mediaHeaderService');
const wabasRepo = require('../repositories/wabasRepo');

const router = Router();

// The daily messaging-limit estimate (tier, used today, remaining) lives in
// services/messagingLimitService.js - shared with Settings, the Campaigns
// page and GET /api/v1/account so they all report the same numbers.
router.get('/tier-status', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  res.json(await getMessagingLimitStatus(req.db, req.clientId));
}));

router.get('/', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  res.json(await broadcastsRepo.list(req.db, req.clientId));
}));

// Loads a segment and compiles its filter with placeholders from
// paramOffset + 1. Returns { filter } or { status, error } to send as-is.
async function resolveSegmentFilter(req, segmentId, paramOffset) {
  const segment = await contactSegmentsRepo.findById(req.db, req.clientId, segmentId);
  if (!segment) return { status: 404, error: 'Segment not found' };
  const attributeIds = [...new Set(segment.filter_json.conditions.filter((c) => c.field === 'attribute').map((c) => c.attributeId))];
  const attributeTypesById = attributeIds.length
    ? new Map((await req.db.query('select id, type from contact_attributes where client_id = $1 and id = any($2::uuid[])', [req.clientId, attributeIds])).rows.map((r) => [r.id, r.type]))
    : new Map();
  try {
    return { filter: compileFilter(segment.filter_json, { attributeTypesById, paramOffset }) };
  } catch (err) {
    if (err instanceof UnknownAttributeError || err instanceof InvalidConditionError) {
      return { status: 400, error: `This segment's filter is no longer valid: ${err.message}` };
    }
    throw err;
  }
}

const PREVIEW_LIST_LIMIT = 5000;
const RISK_ORDER = { red: 0, yellow: 1, green: 2 };

// The campaign Review step's recipient list
// (build-docs/features/campaign-recipient-review.md): who is in the
// audience and how likely each is to get the message. Same audience rule as
// POST / below (broadcastRecipientsRepo.audienceCondition). Read-only.
router.post('/audience-preview', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const data = broadcastAudiencePreviewSchema.parse(req.body);
  let source = { tagId: data.tag_id };
  if (data.contact_list_id) source = { contactListId: data.contact_list_id };
  if (data.segment_id) {
    const seg = await resolveSegmentFilter(req, data.segment_id, 1);
    if (seg.error) return res.status(seg.status).json({ error: seg.error });
    source = { segmentFilter: seg.filter };
  }
  const template = await messageTemplatesRepo.findByNameAndClient(req.db, req.clientId, data.templateName);
  const marketing = !template || template.category === 'Marketing';
  const attested = marketing ? await marketingConsentRepo.isAttested(req.db, req.clientId) : true;

  let rows;
  try {
    await req.db.query(`set local statement_timeout = '${SEGMENT_QUERY_TIMEOUT_MS}ms'`);
    rows = await broadcastRecipientsRepo.previewAudience(req.db, req.clientId, source);
  } catch (err) {
    if (err.code === '57014') {
      return res.status(503).json({ error: 'This audience is too large or complex to list right now. You can still launch; nobody will be left out.' });
    }
    throw err;
  }
  const now = Date.now();
  const counts = { green: 0, yellow: 0, red: 0 };
  const contacts = rows.map((r) => {
    const risk = recipientRisk(r, { marketing, attested, now });
    counts[risk.level] += 1;
    return { id: r.id, name: r.name || null, phone: r.phone, level: risk.level, reason: risk.reason, lastReplyAt: r.last_inbound_at };
  });
  contacts.sort((a, b) => RISK_ORDER[a.level] - RISK_ORDER[b.level] || String(a.name || a.phone).localeCompare(String(b.name || b.phone)));
  res.json({ total: contacts.length, counts, contacts: contacts.slice(0, PREVIEW_LIST_LIMIT), truncated: contacts.length > PREVIEW_LIST_LIMIT });
}));

router.post('/', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const { templateName, paramMappings, headerMediaAssetId, pacingConfig, smartSendingHours, limitedTimeOfferExpirationMs, excludeContactIds, ...data } = broadcastCreateSchema.parse(req.body);
  const timeIssue = data.scheduledAt && scheduleProblem(data.scheduledAt);
  if (timeIssue) return res.status(400).json({ error: timeIssue });

  // Fetched once, up front - needed for both the param-coverage check below
  // and the consent-category check further down, and (build plan Phase 4)
  // a template with no local row is already treated as Marketing/
  // consent-required elsewhere, so param validation is skipped rather than
  // guessed at when there's nothing to check the mapping against.
  const template = await messageTemplatesRepo.findByNameAndClient(req.db, req.clientId, templateName);

  // Only an approved template can go out (build-docs/features/template-approval-guard.md);
  // otherwise every recipient would fail at Meta.
  if (template && !isTemplateSendable(template)) {
    return res.status(400).json({
      error: `Template "${template.name}" is ${template.status}, not approved by Meta yet. Only approved templates can be broadcast - if Meta has approved it since, click Sync on the Templates page.`,
    });
  }

  if (template?.header_type === 'GIF') {
    const gifIssue = gifProblem('GIF', template.category, await wabasRepo.findByClientId(req.clientId));
    if (gifIssue) return res.status(400).json({ error: gifIssue, code: 'gif_not_available' });
  }

  if (template) {
    const required = requiredParamNames(template);
    const missing = required.filter((name) => !paramMappings || !paramMappings[name]);
    if (missing.length > 0) {
      return res.status(400).json({
        error: 'This template has parameters with no value source.',
        details: missing.map((name) =>
          `"${name}" has no value source - set it to a contact field (e.g. name) or a static value before creating this broadcast.`
        ),
      });
    }
    // Limited-Time-Offer (build-docs/features/limited-time-offer-templates.md)
    // - one fixed expiry for the whole campaign, required up front since
    // broadcastRunner.js sends to each recipient independently with no
    // later chance to ask for it.
    if (template.limited_time_offer?.hasExpiration && !limitedTimeOfferExpirationMs) {
      return res.status(400).json({
        error: 'This is a Limited-Time-Offer template with an expiration - set limitedTimeOfferExpirationMs (the offer\'s expiry as a Unix ms timestamp) before creating this broadcast.',
      });
    }
  }

  // PLAN.md item 9 - resolved BEFORE creating the broadcast row, so a bad
  // segment_id 404s cleanly instead of leaving an orphaned/empty broadcast
  // behind. Only a segment's filter_json needs this pre-fetch; tag_id/
  // contact_list_id are still validated inline by their own existing
  // functions below (contact_list_id silently matches zero rows for a
  // foreign list, same pre-existing behavior, unchanged by this item).
  let segmentFilter = null;
  if (data.segment_id) {
    // paramOffset: 2 - broadcastId/clientId are $1/$2 in createForAudience.
    const seg = await resolveSegmentFilter(req, data.segment_id, 2);
    if (seg.error) return res.status(seg.status).json({ error: seg.error });
    segmentFilter = seg.filter;
  }

  const broadcast = await broadcastsRepo.create(req.db, req.clientId, {
    ...data, template_name: templateName, param_mappings: paramMappings, header_media_asset_id: headerMediaAssetId,
    pacing_config: pacingConfig, smart_sending_hours: smartSendingHours,
    limited_time_offer_expiration_ms: limitedTimeOfferExpirationMs,
  });
  // Audience source: contact_list_id, then segment_id, else the existing
  // tag_id path (null tag_id there already means "everyone" - unchanged).
  // Mutually exclusive, enforced by broadcastCreateSchema's superRefine and
  // the DB's own CHECK constraint (migration 051, widened from 039's
  // 2-column version). The segment branch scans the whole contacts table
  // (same reasoning as the /preview route's own comment) - same
  // SET LOCAL statement_timeout protection applied here too, since
  // creating a broadcast against a segment runs the identical class of
  // query, just as an INSERT...SELECT instead of a COUNT.
  let recipients;
  const exclude = excludeContactIds || [];
  if (data.contact_list_id) {
    recipients = await broadcastRecipientsRepo.createForAudience(req.db, broadcast.id, req.clientId, { contactListId: data.contact_list_id }, exclude);
  } else if (segmentFilter) {
    try {
      await req.db.query(`set local statement_timeout = '${SEGMENT_QUERY_TIMEOUT_MS}ms'`);
      recipients = await broadcastRecipientsRepo.createForAudience(req.db, broadcast.id, req.clientId, { segmentFilter }, exclude);
    } catch (err) {
      if (err.code === '57014') {
        return res.status(503).json({
          error: 'This segment\'s filter is too broad or complex to resolve into a broadcast right now. Try narrowing it, or preview it first to check it completes.',
        });
      }
      throw err;
    }
  } else {
    recipients = await broadcastRecipientsRepo.createForAudience(req.db, broadcast.id, req.clientId, { tagId: data.tag_id }, exclude);
  }
  if (recipients.length === 0) {
    await broadcastsRepo.markStatus(req.db, broadcast.id, 'Completed');
  }

  // Consent warning (build plan Phase 4) - computed here, before
  // broadcastRunner's next tick actually attempts anything (it skips
  // non-opted-in recipients rather than sending to them, same rule as
  // messagingService.assertConsentForTemplate: unrecognized category fails
  // closed, treated as marketing).
  const requiresConsent = !template || template.category === 'Marketing';
  let consentWarning = null;
  if (requiresConsent && recipients.length > 0) {
    // Same rule as messagingService.assertConsentForTemplate: opted-out is
    // always skipped; unknown is skipped only until the client attests
    // (build-docs/features/marketing-consent-attestation.md).
    const attested = await marketingConsentRepo.isAttested(req.db, req.clientId);
    const optedOutCount = recipients.filter((r) => r.opt_in_status === 'opted_out').length;
    const unknownCount = recipients.filter((r) => r.opt_in_status !== 'opted_in' && r.opt_in_status !== 'opted_out').length;
    const skippedCount = optedOutCount + (attested ? 0 : unknownCount);
    if (skippedCount > recipients.length / 2) {
      consentWarning = attested
        ? `${skippedCount} of ${recipients.length} recipients have opted out of marketing messages and will be skipped, not sent.`
        : `${skippedCount} of ${recipients.length} recipients have not opted in to marketing messages and will be skipped, not sent. Record their opt-in, or confirm in Settings > Marketing consent that your business collects opt-in.`;
    }
  }

  // Real-time messaging-tier preflight warning (CLAUDE.md Known Gaps -
  // "real-time Meta tier detection was deliberately not built" until now).
  // Warn-only, same non-blocking pattern as consentWarning above: never
  // blocks broadcast creation, since (a) the tier is often unknown until
  // first checked and blocking on unknown data would be fabricating a limit
  // this app doesn't actually know, and (b) there's no rollback path for the
  // broadcast/recipient rows already created above. Computed here, not
  // before creation, specifically so it needs zero new audience-count
  // queries - recipients.length is already known.
  let tierWarning = null;
  if (recipients.length > 0) {
    const tierStatus = await getMessagingLimitStatus(req.db, req.clientId);
    if (tierStatus.remaining !== null && recipients.length > tierStatus.remaining) {
      const capLabel = tierStatus.capNumber !== null ? `${tierStatus.capNumber.toLocaleString()} conversations/24h` : 'an unlimited cap';
      tierWarning = `Your account's messaging tier (${tierStatus.tier}, ${capLabel}) has ~${tierStatus.remaining.toLocaleString()} remaining today - this broadcast's ${recipients.length.toLocaleString()} recipients may exceed it, and some sends could be rejected by WhatsApp. This is an estimate based on this app's own send history, not a live count from Meta.${data.scheduledAt ? ' It is worked out for today; what is left on the send day may differ.' : ''}`;
    }
  }

  // broadcastRunner.js (started in index.js) picks up 'Sending' broadcasts'
  // pending recipients on its next tick - no synchronous send here, so this
  // returns immediately even for a large audience.
  res.status(201).json({ ...broadcast, recipient_count: recipients.length, consentWarning, tierWarning });
}));

const RECIPIENT_STATUSES = ['pending', 'sent', 'delivered', 'read', 'failed', 'skipped'];

// broadcastRunner.js's markSkipped is called with one of two shapes: the
// literal string 'smart_sending_window' (a fixed reason code, not meant to
// be shown raw), or a real MessagingError message for a consent skip
// (already human-readable - see messagingService's assertConsentForTemplate)
// - passed through as-is.
function describeSkipReason(reason) {
  if (reason === 'smart_sending_window') {
    return 'This contact already received a broadcast recently - skipped by this campaign\'s Smart Sending window.';
  }
  return reason || 'Skipped - not opted in to marketing messages.';
}

// Shapes one listByBroadcast() row for the API response. `reason` is only
// ever populated for failed/skipped - everything else has nothing to
// explain. A failed row's Meta error code only exists when the failure
// happened AFTER Meta accepted the send (message_error_reason/
// meta_error_code, from the status webhook); a pre-send failure (contact
// deleted, retries exhausted) only ever has recipient_error_reason, hence
// preferring the message-level fields but falling back to the
// recipient-level one.
function shapeRecipient(row) {
  const shaped = {
    id: row.recipient_id,
    contactId: row.contact_id,
    name: row.contact_name || null,
    phone: row.contact_phone || null,
    status: row.effective_status,
    at: row.status_at,
    reason: null,
  };
  if (row.effective_status === 'failed') {
    shaped.reason = describeMessageFailure({
      metaErrorCode: row.meta_error_code,
      errorReason: row.message_error_reason || row.recipient_error_reason,
    });
  } else if (row.effective_status === 'skipped') {
    shaped.reason = describeSkipReason(row.recipient_error_reason);
  }
  return shaped;
}

// PLAN.md item 28 - broadcast detail view metadata + header-strip counts.
router.get('/:id', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const broadcast = await broadcastsRepo.findByIdWithStats(req.db, req.clientId, req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  res.json(broadcast);
}));

// PLAN.md item 28 - the per-recipient table. No pagination: matches this
// app's existing convention (contacts/chats lists are unpaginated too), and
// a broadcast's own audience size is bounded by this app's real scale
// (thousands, not millions). status/search are optional server-side
// filters - the frontend can also filter/search client-side over the full
// returned set, but passing them avoids shipping the whole list for a
// narrow view (e.g. "just the failed ones").
router.get('/:id/recipients', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  const status = RECIPIENT_STATUSES.includes(req.query.status) ? req.query.status : null;
  const search = typeof req.query.search === 'string' && req.query.search.trim() ? req.query.search.trim() : null;
  const rows = await broadcastRecipientsRepo.listByBroadcast(req.db, req.clientId, broadcast.id, { status, search });
  res.json(rows.map(shapeRecipient));
}));

// PLAN.md item 28 - "Export the failed list as CSV." Defaults to 'failed'
// (the one export the spec actually asked for) but honors an explicit
// ?status= so it isn't a bespoke one-off query - it's the exact same
// listByBroadcast() the table itself uses.
router.get('/:id/recipients/export', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  const status = RECIPIENT_STATUSES.includes(req.query.status) ? req.query.status : 'failed';
  const rows = await broadcastRecipientsRepo.listByBroadcast(req.db, req.clientId, broadcast.id, { status });
  const csv = toCsv(
    [
      { key: 'name', header: 'Name' },
      { key: 'phone', header: 'Phone' },
      { key: 'status', header: 'Status' },
      { key: 'at', header: 'Timestamp' },
      { key: 'reason', header: 'Reason' },
    ],
    rows.map(shapeRecipient)
  );
  const safeTitle = broadcast.title.replace(/[^a-z0-9]+/gi, '_').toLowerCase() || 'broadcast';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeTitle}_${status}_recipients.csv"`);
  res.send(csv);
}));

// PLAN.md item 11 - no schema change: broadcasts.status is plain text with
// no CHECK constraint, and broadcastRunner.js's claimBatch/listActive only
// ever match status = 'Sending' exactly, so pausing is just setting status
// to anything else - the runner's next 5s tick naturally stops claiming
// new batches for it. A batch already claimed (FOR UPDATE SKIP LOCKED)
// before a pause request lands still finishes sending - this can't be
// interrupted mid-flight and shouldn't be (a half-sent batch stuck
// 'pending' forever would be worse). Matches the reference spec's own
// described mechanism (§10.1: "the worker checks the campaign status flag
// ... before executing each contact batch").
// Follow-up (campaign-follow-up.md): how many people read it without
// replying, replied, tapped a button, and so on - and a contact list of any
// one group. The list then goes through the normal New Campaign wizard, so
// recipient review, consent, limits and pacing all apply; nothing is sent here.
const FOLLOW_UP_LABELS = {
  read_no_reply: 'read, no reply', not_seen: 'not seen', replied: 'replied', tapped: 'tapped a button', failed: 'not reached',
};
async function quickReplyTexts(req, broadcast) {
  const template = await messageTemplatesRepo.findByNameAndClient(req.db, req.clientId, broadcast.template_name);
  return (template?.buttons || []).filter((b) => b.type === 'QUICK_REPLY' && b.text).map((b) => b.text);
}

router.get('/:id/follow-up', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, uuid.parse(req.params.id));
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  const buttons = await quickReplyTexts(req, broadcast);
  res.json({ counts: await broadcastRecipientsRepo.followUpCounts(req.db, req.clientId, broadcast.id, buttons), hasButtons: buttons.length > 0 });
}));

router.post('/:id/follow-up', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const { outcome } = broadcastFollowUpSchema.parse(req.body);
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, uuid.parse(req.params.id));
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  const buttons = await quickReplyTexts(req, broadcast);
  const counts = await broadcastRecipientsRepo.followUpCounts(req.db, req.clientId, broadcast.id, buttons);
  if (!counts[outcome]) return res.status(400).json({ error: 'Nobody is in this group now, so there is no one to follow up with.' });
  const at = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const list = await contactListsRepo.create(req.db, req.clientId, { name: `${broadcast.title} - ${FOLLOW_UP_LABELS[outcome]} (${at})`, source: 'manual' });
  const count = await broadcastRecipientsRepo.addFollowUpToList(req.db, req.clientId, broadcast.id, buttons, outcome, list.id);
  res.status(201).json({ list, count });
}));

// "Send later" (build-docs/features/campaign-scheduling.md). Each change is one
// conditional UPDATE, so a click at the moment the runner starts the campaign
// either wins or gets this 409, never both.
async function changeScheduled(req, res, action, change) {
  const id = uuid.parse(req.params.id);
  const updated = await change(id);
  if (!updated) {
    const existing = await broadcastsRepo.findById(req.db, req.clientId, id);
    if (!existing) return res.status(404).json({ error: 'Not found' });
    return res.status(409).json({
      error: ['Scheduled', 'Missed', 'Cancelled'].includes(existing.status)
        ? `This campaign is ${existing.status.toLowerCase()}, so this can't be done.`
        : 'This campaign has already started.',
    });
  }
  await auditLogRepo.record({
    actor_type: 'client', actor_id: req.clientId, action,
    target: `${req.clientId}: campaign "${updated.title}" (${updated.id})${action === 'campaign_time_changed' ? ` to ${updated.scheduled_at.toISOString()}` : ''}`,
  });
  return res.json(updated);
}

router.patch('/:id/schedule', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const { scheduledAt } = broadcastRescheduleSchema.parse(req.body);
  const issue = scheduleProblem(scheduledAt);
  if (issue) return res.status(400).json({ error: issue });
  return changeScheduled(req, res, 'campaign_time_changed', (id) => broadcastsRepo.reschedule(req.db, req.clientId, id, { at: scheduledAt }));
}));

router.post('/:id/send-now', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, uuid.parse(req.params.id));
  const template = broadcast && await messageTemplatesRepo.findByNameAndClient(req.db, req.clientId, broadcast.template_name);
  if (broadcast && ['Scheduled', 'Missed'].includes(broadcast.status) && !(template && isTemplateSendable(template))) {
    return res.status(400).json({ error: `Template "${broadcast.template_name}" is not approved by Meta, so this campaign can't be sent.` });
  }
  return changeScheduled(req, res, 'campaign_sent_now', (id) => broadcastsRepo.reschedule(req.db, req.clientId, id, { status: 'Sending' }));
}));

router.post('/:id/cancel', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) =>
  changeScheduled(req, res, 'campaign_cancelled', (id) => broadcastsRepo.cancel(req.db, req.clientId, id))));

router.post('/:id/pause', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  if (broadcast.status !== 'Sending') {
    return res.status(400).json({ error: `Cannot pause a broadcast with status "${broadcast.status}" - only one currently "Sending" can be paused.` });
  }
  await broadcastsRepo.markStatus(req.db, broadcast.id, 'Paused');
  res.json({ id: broadcast.id, status: 'Paused' });
}));

router.post('/:id/resume', requireRole('Admin', 'Manager'), asyncHandler(async (req, res) => {
  uuid.parse(req.params.id);
  const broadcast = await broadcastsRepo.findById(req.db, req.clientId, req.params.id);
  if (!broadcast) return res.status(404).json({ error: 'Not found' });
  if (broadcast.status !== 'Paused') {
    return res.status(400).json({ error: `Cannot resume a broadcast with status "${broadcast.status}" - only one currently "Paused" can be resumed.` });
  }
  await broadcastsRepo.markStatus(req.db, broadcast.id, 'Sending');
  res.json({ id: broadcast.id, status: 'Sending' });
}));

module.exports = router;
