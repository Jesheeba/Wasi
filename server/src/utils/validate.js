const { z } = require('zod');
const { WEBHOOK_EVENT_TYPES } = require('./webhookEvents');

const uuid = z.string().uuid();

const clientCreateSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  // Optional: admin-created clients (routes/clients.js) auto-generate this
  // from name, the same way registerSchema's self-signup path does.
  tenant_slug: z.string().min(1).optional(),
  status: z.enum(['pending_setup', 'payment_confirmed', 'active', 'suspended']).optional(),
  // Admin-created-client only. Never persisted as-is - routes/clients.js
  // hashes it before it reaches clientsRepo.create, and it's deliberately
  // excluded from clientUpdateSchema below so it can't reach
  // clientsRepo.update's dynamic set-clause (there is no `password` column,
  // only `password_hash`).
  password: z.string().min(8).optional(),
  // Onboarding context beyond the three fields above - all optional, so the
  // minimal name/email/password flow keeps working unchanged. See migration
  // 035_client_onboarding_fields.js.
  contact_person_name: z.string().min(1).optional(),
  contact_phone: z.string().min(1).optional(),
  company_details: z.string().min(1).optional(),
  developer_name: z.string().min(1).optional(),
  developer_phone: z.string().min(1).optional(),
  developer_email: z.string().email().optional(),
  integration_requirements: z.string().min(1).optional(),
  additional_notes: z.string().min(1).optional(),
});

const clientUpdateSchema = clientCreateSchema.omit({ password: true }).partial()
  .extend({ instagram_enabled: z.boolean().optional(), whatsapp_enabled: z.boolean().optional() }); // {instagram,whatsapp}-admin-switch.md

const contactCreateSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1),
  tag_id: uuid.optional(),
  status: z.string().optional(),
});

const contactUpdateSchema = contactCreateSchema.partial();

const chatCreateSchema = z.object({
  name: z.string().min(1),
  phone: z.string().optional(),
  contact_id: uuid.optional(),
  tag_id: uuid.optional(),
  unread_count: z.number().int().min(0).optional(),
});

const chatUpdateSchema = chatCreateSchema.partial();

const chatAssignSchema = z.object({
  teamMemberId: uuid,
});

const chatNoteCreateSchema = z.object({
  body: z.string().min(1),
  mentions: z.array(uuid).optional(),
});

const cannedResponseCreateSchema = z.object({
  shortcut: z.string().min(1),
  body: z.string().min(1),
});

// Outbound sends only - inbound messages arrive exclusively via the Meta
// webhook now (server/src/routes/metaWebhook.js), never through this route.
const messageSendSchema = z.object({
  type: z.enum(['text', 'template']).default('text'),
  body: z.string().min(1).optional(),
  templateName: z.string().optional(),
  templateLanguage: z.string().optional(),
  templateComponents: z.array(z.any()).optional(),
  // A specific uploaded media asset (see routes/templates.js's POST
  // /:id/header-media) to send instead of a media-header template's
  // approval-time default sample. Omitted -> falls back to that default.
  headerMediaAssetId: uuid.optional(),
  // Required only when the template being sent has limited_time_offer.
  // hasExpiration true - see messagingService.sendChatMessage's own check
  // for why this can't be validated here (needs the DB-fetched template
  // row, not just the request shape).
  limitedTimeOfferExpirationMs: z.number().int().positive().optional(),
  // Reply/quote (2026-11-23) - the local message id being replied to;
  // text sends only (see messagingService.sendChatMessage's own comment).
  // A non-text type carrying this is simply ignored there rather than
  // rejected here - no real caller sends it on a template, so there is
  // nothing to validate against.
  replyToMessageId: uuid.optional(),
}).refine(
  (data) => (data.type === 'text' ? Boolean(data.body) : Boolean(data.templateName)),
  { message: "body is required for type 'text'; templateName is required for type 'template'" }
);

// '' is valid and means "remove the reaction" (Meta's own documented
// convention, not this app's invention) - a real emoji is 1-8 code units
// (covers multi-codepoint ones like skin-tone modifiers/ZWJ sequences)
// with no further validation; Meta accepts any single emoji and rejects
// anything else on its own side, so this isn't duplicated here.
const reactionSchema = z.object({
  emoji: z.string().max(8),
});

const registerSchema = z.object({
  businessName: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  partner: z.string().max(40).optional(), // signed up on a partner's connect page
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const forgotPasswordSchema = z.object({
  email: z.string().email(),
});

const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

// plan is checked against the plans table by the route (partner plans such as
// 'Zeedra' are rows there too, build-docs/features/partner-plan.md). `partner`
// is set by the partner connect page when buying that partner's plan.
const checkoutSchema = z.object({
  plan: z.string().trim().min(1).max(40),
  couponCode: z.string().trim().min(1).max(40).optional(),
  partner: z.string().trim().min(1).max(40).optional(),
  partnerRedirectUri: z.string().trim().min(1).max(2000).optional(),
});

const couponCheckSchema = z.object({
  plan: z.string().trim().min(1).max(40),
  couponCode: z.string().trim().min(1).max(40),
});

const wabaConnectSchema = z.object({
  code: z.string().min(1),
  // Deliberately optional, not required, widened 2026-09-07 (PLAN.md item
  // 25, Part A) alongside phone_number_id below - server-side discovery
  // (routes/onboarding.js's discoverWabaAndPhoneNumber, via Meta's
  // debug_token/granular_scopes) can resolve a missing waba_id from the
  // access token itself, the same way it already resolves phone_number_id.
  waba_id: z.string().min(1).optional(),
  // Deliberately optional, not required - found 2026-09-05: Meta's real
  // Coexistence FINISH event doesn't always deliver phone_number_id to
  // embeddedSignup.js (see that file's header comment and CLAUDE.md Known
  // Gaps). A required field here meant Zod's own .parse() threw before the
  // route's first DB write ever ran, so 3 real clients' attempts left zero
  // trace anywhere - no wabas row, no audit_log entry, nothing. The route
  // below now always performs the initial "connecting" write regardless,
  // then explicitly checks for a missing phone_number_id itself and fails
  // through the same audited path every other connect failure already uses
  // - a deliberate, visible rejection instead of a silent one.
  phone_number_id: z.string().min(1).optional(),
  // Set by embeddedSignup.js from which FINISH_* event Meta actually fired -
  // the one reliable signal for whether the business took the Coexistence
  // path (keeps their WhatsApp Business app) vs plain migration. Trusted as
  // sent, not re-derived here, since nothing else in this payload
  // distinguishes the two paths.
  via_coexistence: z.boolean().optional().default(false),
});

// PLAN.md item 25, Part B - deliberately has no `code` field at all (and
// none is accepted if sent): this route only ever runs when embeddedSignup.js
// has confirmed there isn't one to send, so the schema itself makes it
// structurally impossible to confuse with a real connect attempt.
const wabaConnectIncompleteSchema = z.object({
  waba_id: z.string().min(1),
});

// PLAN.md item 25, Part A - admin picks a candidate WABA out of the
// connect_diagnostics a needs_manual_resolution row recorded (admin.js's
// resolve-waba route). phoneNumberId is optional, not always known yet:
// when the ambiguity was "multiple WABAs," admin has only picked a WABA so
// far - phone numbers under it haven't been enumerated. The route
// enumerates them itself and either completes (exactly one) or returns a
// fresh needs_manual_resolution response for a second round-trip once
// admin also picks a phone number.
const resolveWabaSchema = z.object({
  wabaId: z.string().min(1),
  phoneNumberId: z.string().min(1).optional(),
});

// Partial update, deliberately - every field is optional and the route
// forwards only whatever keys are actually present to Meta's POST
// (messaging_product + whatever's here). Sending the full object on every
// save would let an unset field (absent from a previous GET) overwrite real
// data on the live profile with nothing. profile_picture_handle is NOT a
// field here on purpose - the picture has its own endpoint/flow
// (routes/onboarding.js), so this schema can never carry it even by
// accident. Limits are Meta's real documented ones, not placeholders.
const businessProfileUpdateSchema = z.object({
  about: z.string().trim().max(139).optional(),
  address: z.string().trim().max(256).optional(),
  description: z.string().trim().max(512).optional(),
  email: z.string().trim().max(128).email().optional(),
  vertical: z.enum([
    'UNDEFINED', 'OTHER', 'AUTO', 'BEAUTY', 'APPAREL', 'EDU', 'ENTERTAIN',
    'EVENT_PLAN', 'FINANCE', 'GROCERY', 'GOVT', 'HOTEL', 'HEALTH',
    'NONPROFIT', 'PROF_SERVICES', 'RETAIL', 'TRAVEL', 'RESTAURANT', 'NOT_A_BIZ',
  ]).optional(),
  websites: z.array(z.string().trim().url().max(256)).max(2).optional(),
}).strict();

// Where one template parameter's value comes from - 'contact_field' reads a
// per-recipient value at send time (routes/broadcasts.js and
// broadcastRunner.js are the two places that need to agree on the field
// set; kept narrow to the two fields actually useful as message text,
// rather than exposing every contacts column), 'contact_attribute' reads a
// per-recipient custom attribute value (contact_attribute_values, resolved
// at send time by broadcastRunner.js via templateParamMapping.js - see that
// file's own comment for the fallback-to-empty-on-failure guarantee), and
// 'static' is fixed once at broadcast creation and used unchanged for every
// recipient.
const broadcastParamMappingSchema = z.object({
  source: z.enum(['contact_field', 'contact_attribute', 'static']),
  field: z.enum(['name', 'phone']).optional(),
  attributeId: uuid.optional(),
  value: z.string().optional(),
}).superRefine((val, ctx) => {
  if (val.source === 'contact_field' && !val.field) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "source 'contact_field' requires a field ('name' or 'phone')" });
  }
  if (val.source === 'contact_attribute' && !val.attributeId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "source 'contact_attribute' requires an attributeId" });
  }
  if (val.source === 'static' && !val.value) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "source 'static' requires a non-empty value" });
  }
});

// messages_per_minute is a soft, human-facing pacing knob, not a Meta
// throughput protection - the real throughput ceiling (Cloud API's default
// 80 messages/second per business phone number, confirmed via a live fetch
// of developers.facebook.com during Phase 3 planning, wasi-master-plan.md
// §8.3) is 4800/min, far above this field's 300 max. This exists so a
// client can deliberately slow a campaign down further than the runner's
// own defaults, e.g. to protect quality rating on a fresh/low-tier number -
// see migration 039_contact_lists.js's comment for why real-time Meta
// tier detection itself is explicitly out of scope this phase.
const pacingConfigSchema = z.object({
  messages_per_minute: z.number().int().min(1).max(300),
}).optional();

const scheduledAtField = z.string().datetime({ offset: true, message: 'Choose a valid date and time.' });
const broadcastRescheduleSchema = z.object({ scheduledAt: scheduledAtField });

const broadcastCreateSchema = z.object({
  title: z.string().min(1),
  tag_id: uuid.optional(),
  // Alternative to tag_id (Phase 3, wasi-master-plan.md §8.3) - a
  // CSV-imported or manually-created contact_lists audience. Mutually
  // exclusive with tag_id, enforced below and by the DB's own
  // broadcasts_audience_not_both CHECK constraint (migration 039) as a
  // second, storage-level guarantee.
  contact_list_id: uuid.optional(),
  // PLAN.md item 9 - a third alternative audience source, mutually
  // exclusive with both of the above (enforced below and by the DB's
  // broadcasts_audience_at_most_one CHECK, migration 051).
  segment_id: uuid.optional(),
  templateName: z.string().min(1),
  scheduled_date: z.string().optional(),
  // "Send later": exact time with offset. The allowed range is checked in the route.
  scheduledAt: scheduledAtField.optional(),
  // Keyed by parameter name (e.g. "customer_name"). Coverage against the
  // chosen template's actual {{params}} is checked in routes/broadcasts.js,
  // not here - this schema only validates the shape of whatever mappings
  // were supplied, since it doesn't have the template's text to check
  // against.
  paramMappings: z.record(z.string(), broadcastParamMappingSchema).optional(),
  // A specific uploaded media asset (see routes/templates.js's POST
  // /:id/header-media) this campaign sends instead of a media-header
  // template's approval-time default sample. Omitted -> that default.
  headerMediaAssetId: uuid.optional(),
  // Required only when templateName refers to an LTO template with
  // hasExpiration true - checked against the real template row in
  // routes/broadcasts.js, not here (same reason headerMediaAssetId's
  // media-header requirement is checked there too).
  limitedTimeOfferExpirationMs: z.number().int().positive().optional(),
  pacingConfig: pacingConfigSchema,
  // PLAN.md item 12 - Smart Sending. Omitted/undefined disables it, same
  // nullable-means-off convention as pacing_config above.
  smartSendingHours: z.number().int().min(1).optional(),
  // Contacts unticked on the Review step (build-docs/features/
  // campaign-recipient-review.md). Ids outside this audience match nothing.
  excludeContactIds: z.array(uuid).max(10000).optional(),
}).superRefine((val, ctx) => {
  const audienceCount = [val.tag_id, val.contact_list_id, val.segment_id].filter(Boolean).length;
  if (audienceCount > 1) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['segment_id'],
      message: 'A broadcast targets its audience by tag, by contact list, OR by segment - not more than one.',
    });
  }
});

// The Review step's recipient list: same audience fields as a broadcast.
const broadcastFollowUpSchema = z.object({ outcome: z.enum(['read_no_reply', 'not_seen', 'replied', 'tapped', 'failed']) });

const broadcastAudiencePreviewSchema = z.object({
  tag_id: uuid.optional(),
  contact_list_id: uuid.optional(),
  segment_id: uuid.optional(),
  templateName: z.string().min(1),
}).refine((v) => [v.tag_id, v.contact_list_id, v.segment_id].filter(Boolean).length <= 1, {
  message: 'Choose a tag, a contact list or a segment - not more than one.',
  path: ['segment_id'],
});

const contactListCreateSchema = z.object({
  name: z.string().min(1),
});

// A rule either sends free text (action) or starts a flow (flow_id) - never
// both, never neither. Mirrors migration 023's
// automation_rules_action_xor_flow CHECK constraint at the validation
// layer, so a bad request 400s with a clear message instead of reaching
// Postgres and surfacing a raw constraint-violation error.
// MC-4 trigger fields. trigger is the keyword for keyword rules; for the
// source triggers the route fills it with a readable label.
const ruleTriggerFields = {
  trigger: z.string().trim().min(1).max(200).optional(),
  trigger_type: z.enum(['keyword', 'new_chat', 'ad', 'qr_code', 'intent']).optional(),
  match_mode: z.enum(['whole_word', 'exact', 'contains']).optional(),
  intent_examples: z.array(z.string().trim().min(1).max(200)).max(5).nullable().optional(),
  ad_id: z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Ad ID: letters and digits only').nullable().optional(),
  qr_code_id: uuid.nullable().optional(),
};

// Checks a complete trigger (after the route merges an edit into the stored rule).
const ruleTriggerSchema = z.object({
  trigger: z.string().trim().max(200).nullable().optional(),
  trigger_type: z.enum(['keyword', 'new_chat', 'ad', 'qr_code', 'intent']),
  match_mode: z.enum(['whole_word', 'exact', 'contains']),
  ad_id: z.string().nullable().optional(),
  qr_code_id: z.string().nullable().optional(),
  intent_examples: z.array(z.string()).nullable().optional(),
}).superRefine((val, ctx) => {
  if (val.trigger_type === 'keyword' && !val.trigger) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['trigger'], message: 'Enter the keyword that starts this rule.' });
  }
  // MC-7b: the meaning lives in `trigger`, plus 3-5 example messages.
  if (val.trigger_type === 'intent') {
    if (!val.trigger) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['trigger'], message: 'Describe what the customer means, e.g. "asking about fees or price".' });
    const n = (val.intent_examples || []).length;
    if (n < 3 || n > 5) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['intent_examples'], message: 'Give 3 to 5 example messages a customer might send.' });
  }
  if (val.trigger_type === 'qr_code' && !val.qr_code_id) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['qr_code_id'], message: 'Choose the QR code that starts this rule.' });
  }
});

const automationRuleCreateSchema = z.object({
  title: z.string().trim().min(1),
  ...ruleTriggerFields,
  action: z.string().trim().min(1).optional(),
  flow_id: uuid.optional(),
  status: z.enum(['Enabled', 'Disabled']).optional(),
}).superRefine((val, ctx) => {
  if (Boolean(val.action) === Boolean(val.flow_id)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Provide exactly one of "action" (send free text) or "flow_id" (start a flow), not both or neither.',
    });
  }
});

// automationEngine only runs rules whose status is exactly 'Enabled'.
// Sending action switches a rule to a text reply (flow_id cleared) and
// flow_id switches it to a flow (action cleared), keeping the DB's
// automation_rules_action_xor_flow constraint satisfied.
const automationRuleUpdateSchema = z.object({
  title: z.string().trim().min(1).optional(),
  ...ruleTriggerFields,
  action: z.string().trim().min(1).optional(),
  flow_id: uuid.optional(),
  status: z.enum(['Enabled', 'Disabled']).optional(),
}).refine((val) => !(val.action && val.flow_id), {
  message: 'Provide "action" or "flow_id", not both.',
});

// MC-5 sequences (build-docs/features/mc-5-sequences.md).
const sequenceCreateSchema = z.object({ name: z.string().trim().min(1).max(100) });
const sequenceUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  status: z.enum(['draft', 'active', 'paused', 'archived']).optional(),
});
const sequenceStepSchema = z.object({
  delay_minutes: z.number().int().min(0).max(525600),
  template_name: z.string().trim().min(1).max(512),
  param_mappings: z.record(z.string(), broadcastParamMappingSchema).optional(),
  window_start_hour: z.number().int().min(0).max(23).nullable().optional(),
  window_end_hour: z.number().int().min(1).max(24).nullable().optional(),
}).superRefine((s, ctx) => {
  const a = s.window_start_hour ?? null;
  const b = s.window_end_hour ?? null;
  if ((a === null) !== (b === null) || (a !== null && a >= b)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Send window: choose a start hour before the end hour, or no window.' });
  }
});
const sequenceStepsSchema = z.object({ steps: z.array(sequenceStepSchema).max(20) });
const sequenceEnrolSchema = z.object({ contactIds: z.array(uuid).min(1).max(5000) });

const automationFlowCreateSchema = z.object({
  name: z.string().min(1),
  channel: z.enum(['whatsapp', 'instagram']).default('whatsapp'), // mc-6, fixed after creation
});

const automationFlowUpdateSchema = z.object({
  name: z.string().min(1).optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
  entry_node_id: uuid.optional(),
});

const flowNodeCreateSchema = z.object({
  type: z.enum(['send_text', 'send_interactive_buttons', 'send_template', 'delay', 'action', 'end', 'capture_reply', 'send_form', 'condition', 'send_media', 'send_list', 'randomizer', 'go_to_flow', 'notify_team', 'http_request', 'ask_whatsapp_number', 'ai_step']),
  // Shape depends on `type` - validated loosely here (any object) and left
  // to flowEngine.js's executeNode to interpret at send time (same
  // "loosely typed, interpreted by the engine" approach automation_rules'
  // action/trigger free-text fields already use, rather than a union
  // schema per node type this early - Stage 6 is the first UI ever built
  // for this, so the config shape is still likely to shift).
  config: z.record(z.string(), z.any()).optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
});

const flowNodeUpdateSchema = z.object({
  config: z.record(z.string(), z.any()).optional(),
  position: z.object({ x: z.number(), y: z.number() }).optional(),
});

const flowEdgeCreateSchema = z.object({
  from_node_id: uuid,
  to_node_id: uuid,
  condition_type: z.enum(['always', 'button_id', 'keyword', 'default', 'timeout', 'true', 'false', 'path', 'success', 'failure']),
  condition_value: z.string().optional(),
  priority: z.number().int().optional(),
});

// AI flow builder request (build-docs/features/agentic-flow-builder.md).
// Setup assistant (build-docs/features/agentic-onboarding.md): one chat message.
const setupAgentMessageSchema = z.object({
  message: z.string().trim().min(1, 'Type a message.').max(2000, 'Keep a message under 2,000 characters.'),
});

const flowGenerateSchema = z.object({
  description: z.string().trim().min(10, 'Describe the flow in a sentence or two.').max(2000, 'Keep the description under 2,000 characters.'),
});

// Reordering only - see flowEdgesRepo.update's comment for why this is the
// one field editable in place rather than delete-and-recreate.
const flowEdgeUpdateSchema = z.object({
  priority: z.number().int(),
});

// Meta rejects a URL-type button whose target is whatsapp.com/wa.me
// ("Direct links to WhatsApp aren't allowed for buttons") regardless of
// header type or category - previously only Meta itself caught this, at
// actual submit time. Enforced here so both the main create/update path
// and carousel cards (templateCardSchema below reuses this schema) reject
// it before ever calling Meta, matching app.js's own live client-side
// check (isDisallowedWhatsAppButtonUrl) - that one is just UX, this is the
// real boundary since the API can be called directly.
function isDisallowedWhatsAppButtonUrl(url) {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host === 'whatsapp.com' || host.endsWith('.whatsapp.com') || host === 'wa.me';
  } catch {
    return false;
  }
}

const templateButtonSchema = z.object({
  type: z.enum(['QUICK_REPLY', 'URL', 'PHONE_NUMBER']),
  text: z.string().min(1).max(25),
  url: z.string().url().optional(),
  phone_number: z.string().min(1).optional(),
}).refine((b) => b.type !== 'URL' || !b.url || !isDisallowedWhatsAppButtonUrl(b.url), {
  message: 'A button can\'t link to whatsapp.com or wa.me - Meta blocks this on every template.',
  path: ['url'],
});

// Carousel templates (build-docs/features/carousel-templates.md), per
// Meta's own "Media card carousel templates" doc. header.type is IMAGE or
// VIDEO only (no DOCUMENT/TEXT/NONE - every card needs a real media
// header). bodyText is optional but Meta requires it on EITHER every card
// or none (checked in messageTemplateCreateSchema's superRefine below,
// since that's a cross-card rule, not a per-card one). buttons reuses
// templateButtonSchema (QUICK_REPLY/URL/PHONE_NUMBER are exactly what
// Meta allows on a card too), capped at 2 per card per Meta's own limit
// (tighter than the top-level 10).
const templateCardSchema = z.object({
  headerType: z.enum(['IMAGE', 'VIDEO']),
  bodyText: z.string().min(1).max(160).optional(),
  buttons: z.array(templateButtonSchema).max(2).optional(),
});

// Category-driven: Authentication's shape is fundamentally different from
// Utility/Marketing's (Meta generates that body text, not the author - see
// metaClient.js's buildTemplateCreatePayload), so this can't be one flat
// object with everything optional; the superRefine below enforces which
// fields actually apply to which category, not just presence/type.
//
// header.type accepts IMAGE/VIDEO/DOCUMENT as of the media-header feature -
// routes/templates.js is the real authoritative boundary for the actual
// upload requirement (a file is required for these three, checked there
// since multer populates req.file outside this JSON-only schema).
const messageTemplateCreateSchema = z.object({
  name: z.string().min(1).regex(/^[a-z0-9_]+$/, 'Template name must be lowercase letters, numbers, and underscores only'),
  category: z.enum(['Marketing', 'Utility', 'Authentication']),
  language: z.string().min(1).default('en_US'),

  // Utility/Marketing only.
  body: z.string().min(1).max(1024).optional(),
  // Meta requires a real example per named parameter, not just recommends
  // one - see templateParams.js's defaultExampleFor comment for what this
  // replaced (an auto-derived-from-the-name guess, never author-supplied).
  bodyParamExamples: z.record(z.string()).optional(),
  header: z.object({
    type: z.enum(['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'GIF', 'DOCUMENT']),
    text: z.string().max(60).optional(),
  }).optional(),
  footer: z.string().max(60).optional(),
  buttons: z.array(templateButtonSchema).max(10).optional(),

  // Marketing only - the coupon/countdown strip (build-docs/features/
  // limited-time-offer-templates.md). Mutually exclusive with a non-NONE
  // header (Meta's own real constraint: the LTO strip takes the header's
  // visual slot), enforced below rather than at the type level since
  // "NONE or absent" is the only valid combination and that's easiest to
  // express as a superRefine check against the already-parsed header.
  // `text` (max 16) is the strip's free marketing copy (e.g. "Flash Sale!");
  // `code` (max 15) is the literal coupon code the auto-added COPY_CODE
  // button copies (e.g. "25OFF") - confirmed live against Meta that these
  // are two genuinely different fields, not one: an initial implementation
  // reused `text` as the button's example and Meta rejected it ("Button
  // example provided is invalid") once `text` was a sentence rather than a
  // bare code.
  limitedTimeOffer: z.object({
    text: z.string().min(1).max(16),
    code: z.string().min(1).max(15),
    // A URL button at index 1 (right after the auto-added COPY_CODE at
    // index 0) is ALSO Meta-required, not optional - confirmed live:
    // "URL is required at index 1 when Limited Time Offer is present".
    // Button text is fixed ("Shop Now") rather than author-configurable -
    // nothing about it needs to vary per template, matching how the
    // COPY_CODE button's label is already fixed/auto-generated by Meta.
    url: z.string().url(),
    hasExpiration: z.boolean(),
  }).optional(),

  // Marketing only - the horizontally-swipeable card set (build-docs/
  // features/carousel-templates.md). 2-10 cards per Meta's own limit.
  // Mutually exclusive with header/footer (Meta's examples never show
  // either alongside a carousel - see the feature doc's scope decision)
  // and with limitedTimeOffer (no documented interaction, not attempted).
  cards: z.array(templateCardSchema).min(2).max(10).optional(),

  // Authentication only.
  codeExpirationMinutes: z.number().int().positive().max(90).optional(),
  addSecurityDisclaimer: z.boolean().optional(),
  otpButtonType: z.enum(['COPY_CODE']).optional(),
}).superRefine((data, ctx) => {
  if (data.category === 'Authentication') {
    if (data.body || data.header || data.footer || data.buttons || data.limitedTimeOffer || data.cards) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Authentication templates cannot have a custom body, header, footer, buttons, limited-time offer, or cards - Meta generates that text automatically.',
      });
    }
    return;
  }

  if (data.cards) {
    if (data.category !== 'Marketing') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'A carousel is only allowed on a Marketing template.' });
    }
    if (data.header && data.header.type !== 'NONE') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'A carousel template cannot also have a header.' });
    }
    if (data.footer) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'A carousel template cannot also have a footer.' });
    }
    if (data.limitedTimeOffer) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'A carousel template cannot also be a limited-time offer.' });
    }
    // Meta: "if any card includes a card body text, then all cards must
    // include one" - checked here (cross-card), not in templateCardSchema
    // (per-card), since no single card's shape alone can tell this is
    // wrong.
    const bodyTextCount = data.cards.filter((c) => c.bodyText).length;
    if (bodyTextCount > 0 && bodyTextCount < data.cards.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'If any card has body text, every card must have body text - Meta does not allow mixing.' });
    }
    // Meta: "all cards defined on a template must have the same
    // components" - every card needs the same button count/types/order.
    const firstButtonShape = JSON.stringify((data.cards[0].buttons || []).map((b) => b.type));
    const mismatchedCard = data.cards.find((c) => JSON.stringify((c.buttons || []).map((b) => b.type)) !== firstButtonShape);
    if (mismatchedCard) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['cards'], message: 'Every card must have the same number and types of buttons, in the same order - Meta does not allow cards to differ.' });
    }
  }

  if (data.limitedTimeOffer) {
    if (data.category !== 'Marketing') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['limitedTimeOffer'], message: 'A limited-time offer is only allowed on a Marketing template.' });
    }
    if (data.header && data.header.type !== 'NONE') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['limitedTimeOffer'], message: 'A limited-time offer template cannot also have a header - Meta renders the offer strip in the header\'s place.' });
    }
    // Confirmed live against Meta - footer components aren't supported on
    // an LTO template at all, not just "usually omitted."
    if (data.footer) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['limitedTimeOffer'], message: 'A limited-time offer template cannot also have a footer - Meta does not support one here.' });
    }
  }

  if (!data.body) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['body'], message: 'Body is required.' });
    return;
  }

  // Deliberately NOT checking bodyParamExamples coverage here: extracting
  // "every {{...}} in the body" at the schema layer can't yet tell a
  // numbered {{1}} from a real named parameter (that distinction is
  // validateTemplateText's job), so doing the coverage check here produced
  // a confusing "sample value required for: 1" instead of the correct
  // "numbered parameters aren't allowed" - and did it via a raw ZodError,
  // bypassing the route's friendly {error, details: [string,...]} shape
  // entirely. routes/templates.js checks sample-value coverage itself,
  // after validateTemplateText has already confirmed the body's params are
  // well-formed named ones.

  if (data.header?.type === 'TEXT' && !data.header.text) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['header'], message: 'Header text is required when header type is TEXT.' });
  }

  if (data.buttons?.length) {
    const urlCount = data.buttons.filter((b) => b.type === 'URL').length;
    const phoneCount = data.buttons.filter((b) => b.type === 'PHONE_NUMBER').length;
    if (urlCount > 2) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'At most 2 URL buttons allowed.' });
    if (phoneCount > 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'At most 1 phone number button allowed.' });
    for (const b of data.buttons) {
      if (b.type === 'URL' && !b.url) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'A URL button requires a url.' });
      if (b.type === 'PHONE_NUMBER' && !b.phone_number) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'A phone number button requires a phone_number.' });
    }
  }
});

// Editable subset of messageTemplateCreateSchema's fields - name/category/
// language are fixed once a template exists (routes/templates.js's
// PUT /:id reads those three from the existing row instead; Meta's own
// edit endpoint doesn't accept them either, since the template id already
// identifies all three). header.type accepts IMAGE/VIDEO/DOCUMENT as of the
// media-header edit feature (2026-11-23) - same shape as
// messageTemplateCreateSchema's header, since Meta's edit endpoint is a
// full-replace PATCH (confirmed by this app's own existing edit behavior:
// a NONE/TEXT edit always resends header explicitly, even as NONE) and a
// media header component requires a fresh upload handle on every call
// regardless of whether the picture is actually changing - routes/
// templates.js's PUT /:id is the real authoritative boundary for the
// actual upload requirement (a file is required whenever header.type is a
// media type and the template is live on Meta - multer populates req.files
// outside this JSON-only schema, same as POST /).
//
// The button-count/url/phone-required checks below are duplicated from
// messageTemplateCreateSchema's superRefine rather than shared - that
// schema is a ZodEffects (from its own .superRefine), which zod doesn't
// allow calling .omit() on to build this narrower one. Category-branching
// (Authentication has none of these fields) is enforced in the route
// instead, where the existing template's real category is already known
// - this schema alone can't tell which category a given PUT is for.
const messageTemplateUpdateSchema = z.object({
  body: z.string().min(1).max(1024).optional(),
  bodyParamExamples: z.record(z.string()).optional(),
  header: z.object({
    type: z.enum(['NONE', 'TEXT', 'IMAGE', 'VIDEO', 'GIF', 'DOCUMENT']),
    text: z.string().max(60).optional(),
  }).optional(),
  footer: z.string().max(60).optional(),
  buttons: z.array(templateButtonSchema).max(10).optional(),

  // Authentication only.
  codeExpirationMinutes: z.number().int().positive().max(90).optional(),
  addSecurityDisclaimer: z.boolean().optional(),
  otpButtonType: z.enum(['COPY_CODE']).optional(),
}).superRefine((data, ctx) => {
  if (data.header?.type === 'TEXT' && !data.header.text) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['header'], message: 'Header text is required when header type is TEXT.' });
  }

  if (data.buttons?.length) {
    const urlCount = data.buttons.filter((b) => b.type === 'URL').length;
    const phoneCount = data.buttons.filter((b) => b.type === 'PHONE_NUMBER').length;
    if (urlCount > 2) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'At most 2 URL buttons allowed.' });
    if (phoneCount > 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'At most 1 phone number button allowed.' });
    for (const b of data.buttons) {
      if (b.type === 'URL' && !b.url) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'A URL button requires a url.' });
      if (b.type === 'PHONE_NUMBER' && !b.phone_number) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['buttons'], message: 'A phone number button requires a phone_number.' });
    }
  }
});

const supportTicketCreateSchema = z.object({
  subject: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(5000),
  page: z.string().trim().max(60).optional(),
});

const ticketStatusUpdateSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
});

const teamMemberCreateSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  role: z.string().optional(),
});

const teamAcceptInviteSchema = z.object({
  token: z.string().min(1),
  password: z.string().min(8),
});

const teamLoginSchema = z.object({
  tenantSlug: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(1),
});

const contactAttributeCreateSchema = z.object({
  name: z.string().min(1),
  type: z.enum(['text', 'number', 'date', 'boolean']).optional(),
});

// PLAN.md item 7 - the request body itself is always a plain string
// (matches contact_attribute_values.value's own text column); the
// per-type format check (number/date/boolean) is a separate step in
// routes/contacts.js run against the attribute's declared type, since that
// isn't known statically here.
const contactAttributeValueSetSchema = z.object({
  value: z.string(),
});

// Write-time validation per item 7's casting strategy: contact_attribute_values.value
// stays text always, but must match its attribute's declared type's format
// before being written, so item 9's query-time comparisons can generally
// assume clean data (item 9 still applies its own defensive regex guard
// before casting, per that item's own note, as belt-and-suspenders against
// a row written before this validation existed).
const CONTACT_ATTRIBUTE_VALUE_VALIDATORS = {
  text: () => true,
  number: (v) => /^-?\d+(\.\d+)?$/.test(v),
  boolean: (v) => v === 'true' || v === 'false',
  date: (v) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  },
};
function validateContactAttributeValue(type, value) {
  const validator = CONTACT_ATTRIBUTE_VALUE_VALIDATORS[type] || CONTACT_ATTRIBUTE_VALUE_VALIDATORS.text;
  return validator(value);
}

// PLAN.md item 8 - multi-tag contacts.
const contactTagAddSchema = z.object({
  tagId: uuid,
});

const bulkContactTagsSchema = z.object({
  contactIds: z.array(uuid).min(1).max(20000),
  tagId: uuid,
  action: z.enum(['add', 'remove']),
});

const bulkContactDeleteSchema = z.object({
  contactIds: z.array(uuid).min(1).max(20000),
});

// Contacts import window (build-docs/features/csv-import-mapping.md): which
// column is what. Columns are 0-based indexes into the file's header row.
const importColumn = z.number().int().min(0).max(499);
const contactImportMappingSchema = z.object({
  phone: importColumn,
  name: importColumn.nullable().optional(),
  tags: importColumn.nullable().optional(),
  optIn: importColumn.nullable().optional(),
  fields: z.array(z.union([
    z.object({ col: importColumn, attributeId: uuid }).strict(),
    z.object({ col: importColumn, newName: z.string().trim().min(1).max(60) }).strict(),
  ])).max(50).default([]),
}).strict();

// PLAN.md item 9 - AND/OR audience segment builder. Shape validation only;
// an 'attribute' condition's op/value are further checked against that
// attribute's real declared type by utils/segmentFilter.js (the client
// can't be trusted to state the type correctly), not here - this schema
// can't know a specific attributeId's type without a DB lookup.
const segmentConditionSchema = z.discriminatedUnion('field', [
  z.object({ field: z.literal('tag'), op: z.literal('eq'), value: uuid }),
  z.object({ field: z.literal('opt_in_status'), op: z.literal('eq'), value: z.enum(['unknown', 'opted_in', 'opted_out']) }),
  z.object({ field: z.literal('attribute'), attributeId: uuid, op: z.enum(['eq', 'gt', 'lt', 'contains']), value: z.string() }),
  // Recently engaged (features/recently-engaged-segment.md): the contact wrote in within N days.
  z.object({ field: z.literal('last_reply'), op: z.literal('within_days'), value: z.number().int().min(1).max(365) }),
]);
const segmentFilterSchema = z.object({
  combinator: z.enum(['AND', 'OR']),
  conditions: z.array(segmentConditionSchema).min(1, 'A segment needs at least one condition.'),
});
const contactSegmentCreateSchema = z.object({
  name: z.string().min(1),
  filterJson: segmentFilterSchema,
});
const contactSegmentPreviewSchema = z.object({
  filterJson: segmentFilterSchema,
});

const paymentLinkCreateSchema = z.object({
  title: z.string().min(1),
  amount_inr: z.number().int().positive(),
});

// events is required, not defaulted - see migration
// 015_explicit_forward_events.js for why: a subscription that doesn't say
// which events it wants isn't implicitly "all of them," it's invalid.
const clientWebhookSchema = z.object({
  callback_url: z.string().url(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1),
});

const hubForwardConfigSchema = z.object({
  forward_to_url: z.string().url(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1),
});

// Blocks the single highest-value SSRF target with zero legitimate use case
// (independent Auditor + QA both found target_url accepted this unguarded -
// the cloud-metadata endpoint on every major provider, reachable only from
// inside that provider's own network, is how a real SSRF turns into stolen
// instance credentials). Scoped narrowly to link-local (169.254.0.0/16,
// which covers 169.254.169.254) rather than the full private-range set
// (127.0.0.1, 10.x, 172.16-31.x, 192.168.x): this project's own webhook
// forwarding test suite (webhookForwarding.test.js, apiV1Subscriptions.test.js)
// deliberately targets local http.createServer instances on loopback to
// capture and verify real deliveries - blocking those hosts here would
// break that established, legitimate test pattern with no config escape
// hatch. Broader private-range blocking (env-gated, so tests can opt in)
// is a real follow-up, not silently skipped - see CLAUDE.md Known Gaps.
// The SAME gap exists on wabas.forward_to_url/client_webhooks' callback_url
// (hubForwardConfigSchema/clientWebhookSchema above, both bare z.string().url()
// with no host check) - pre-existing, inherited by this new schema rather
// than introduced by it, and out of this narrow fix's scope to also close.
function isLinkLocalHost(url) {
  try {
    const { hostname } = new URL(url);
    if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
    if (hostname === '[fe80::1]' || hostname.toLowerCase().startsWith('fe80:')) return true;
    return false;
  } catch {
    return false;
  }
}

// Zapier REST Hook subscribe (build plan Phase 4) - event is fixed to
// 'message.received' rather than reusing the full WEBHOOK_EVENT_TYPES enum:
// that's the only trigger actually built (see wasi-master-plan.md §3.1's
// single-trigger scope), and migration 040's own CHECK constraint agrees.
// Widen both together if a second Zapier trigger ships later, same
// discipline as migration 032 widening WEBHOOK_EVENT_TYPES itself.
const zapierSubscribeSchema = z.object({
  target_url: z.string().url()
    .refine((url) => /^https?:\/\//i.test(url), { message: 'target_url must use http or https.' })
    .refine((url) => !isLinkLocalHost(url), { message: 'target_url may not point at a link-local address.' }),
  event: z.enum(['message.received']).default('message.received'),
});

// Client self-serve API key creation (build plan Phase 4) - routes/
// apiKeys.js. app_name is the only input; everything else (the raw key
// itself, key_hash) is generated server-side, same as admin.js's own
// POST /api-keys.
const apiKeySelfCreateSchema = z.object({
  app_name: z.string().min(1).max(100),
});

const tagCreateSchema = z.object({
  name: z.string().min(1),
  bg: z.string().optional(),
  color: z.string().optional(),
});

// A single reply button on an interactive send (apiMessageSendSchema below)
// - id/title length caps match Meta's own documented limits for a button
// message (id up to 256 bytes, title up to 20 characters) so an oversized
// request is rejected here with a clear message, not sent to Meta to fail
// there with a less obvious error.
const interactiveButtonSchema = z.object({
  id: z.string().min(1).max(256),
  title: z.string().min(1).max(20),
});

// One row within a list message's section - id/title/description caps
// match Meta's own documented limits for a list message.
const listRowSchema = z.object({
  id: z.string().min(1).max(200),
  title: z.string().min(1).max(24),
  description: z.string().max(72).optional(),
});

// A section groups rows under an optional title (up to 10 sections per
// message, capped where `sections` is used below). Only a floor on row
// count is enforced per section (at least 1) - the real Meta ceiling is 10
// rows TOTAL across every section combined, not 10 per section, which
// can't be expressed as a per-item constraint here and is checked
// separately in the cross-section refine below.
const listSectionSchema = z.object({
  title: z.string().min(1).max(24).optional(),
  rows: z.array(listRowSchema).min(1),
});

// How a business collected a contact's opt-in - shared by the bulk/CSV
// opt-in routes and the Hub API's opt-in (see bulkConsentOptInSchema below).
// Defined here, above apiMessageSendSchema, because that schema uses it.
const CONSENT_METHODS = ['website_form', 'in_store', 'existing_customer_agreement', 'other'];

// Hub API opt-in (build-docs/features/marketing-consent-attestation.md): the
// caller asserts it collected this contact's opt-in, and how.
const apiOptInSchema = z.object({
  method: z.enum(CONSENT_METHODS),
  note: z.string().max(500).optional(),
}).strict();

// POST /api/v1/contacts/consent. method is required for an opt-in (the
// evidence of how it was collected) and ignored for an opt-out.
const apiContactConsentSchema = z.object({
  phone: z.string().min(1),
  status: z.enum(['opted_in', 'opted_out']),
  method: z.enum(CONSENT_METHODS).optional(),
  note: z.string().max(500).optional(),
}).strict().refine((d) => d.status !== 'opted_in' || Boolean(d.method), {
  message: `method is required when status is opted_in (one of: ${CONSENT_METHODS.join(', ')})`,
  path: ['method'],
});

// Hub API send endpoint (build plan Phase 5). client_id is optional (the
// API key already resolves the client); when sent, routes/apiV1Messages.js
// rejects it if it doesn't match the key's own client_id, catching a caller
// that's confused about which key it's using.
const apiMessageSendSchema = z.object({
  // Optional: the API key already identifies the client. If sent, it must
  // match (apiV1Messages.js, 403 client_id_mismatch).
  client_id: uuid.optional(),
  to: z.string().min(1),
  type: z.enum(['text', 'template', 'interactive', 'image', 'video', 'document']).default('text'),
  template: z.string().optional(),
  params: z.record(z.any()).optional(),
  body: z.string().optional(),
  // A media-header template only. The calling CRM's own document/image/video
  // for this one send (server/src/services/mediaHeaderService.js's
  // resolveMediaIdFromUrl fetches it, uploads it to Meta, and sends with the
  // resulting id) - the alternative to first uploading through this app's UI.
  headerMediaUrl: z.string().url().startsWith('https://').optional(),
  // Required only when the template being sent has limited_time_offer.
  // hasExpiration true - see messagingService.sendChatMessage's own check.
  limitedTimeOfferExpirationMs: z.number().int().positive().optional(),
  // interactive (type: 'interactive') only - two distinct Meta shapes
  // sharing this one type value, decided by which fields are present:
  // `buttons` -> interactive.type: "button" (metaClient.sendInteractiveMessage),
  // `sections` -> interactive.type: "list" (metaClient.sendListMessage). A
  // request setting both is rejected below - never sent as a mixed/ambiguous
  // type. header/footer length caps (60 chars) and the 1024-char body cap
  // (enforced below, not here - `body` is shared with text/template, which
  // have different limits) match Meta's own documented limits for an
  // interactive message, list or button alike.
  header: z.string().min(1).max(60).optional(),
  footer: z.string().min(1).max(60).optional(),
  buttons: z.array(interactiveButtonSchema).min(1).max(3, 'WhatsApp allows at most 3 reply buttons per interactive message').optional(),
  // List-message only - action.button in Meta's shape, the label on the
  // list-opening button itself (distinct from the reply `buttons` above).
  button: z.string().min(1).max(20).optional(),
  sections: z.array(listSectionSchema).min(1).max(10).optional(),
  // Optional: record this contact's marketing opt-in before sending.
  optIn: apiOptInSchema.optional(),
  // image/video/document only: a public https file, an optional caption, and
  // (documents) the file name the recipient sees.
  mediaUrl: z.string().url().startsWith('https://', 'mediaUrl must be an https:// URL').optional(),
  caption: z.string().min(1).max(1024).optional(),
  filename: z.string().min(1).max(240).optional(),
}).refine(
  (data) => !['image', 'video', 'document'].includes(data.type) || Boolean(data.mediaUrl),
  { message: "mediaUrl is required for type 'image', 'video' or 'document'", path: ['mediaUrl'] }
).refine(
  (data) => ['image', 'video', 'document'].includes(data.type) || (!data.mediaUrl && !data.caption && !data.filename),
  { message: "mediaUrl, caption and filename are only for type 'image', 'video' or 'document' (for a template's image header use headerMediaUrl)", path: ['mediaUrl'] }
).refine(
  (data) => data.type === 'document' || !data.filename,
  { message: "filename is only for type 'document'", path: ['filename'] }
).refine(
  (data) => {
    if (['image', 'video', 'document'].includes(data.type)) return true;
    if (data.type === 'text') return Boolean(data.body);
    if (data.type === 'template') return Boolean(data.template);
    // interactive: exactly one of buttons/sections, never both, never neither.
    if (data.buttons && data.sections) return false;
    if (data.sections) return Boolean(data.body) && Boolean(data.button) && data.sections.length > 0;
    return Boolean(data.body) && Array.isArray(data.buttons) && data.buttons.length > 0;
  },
  {
    message:
      "body is required for type 'text'; template is required for type 'template'; " +
      "an interactive send needs either 1-3 buttons, or body+button+sections for a list - never both buttons and sections together",
  }
).refine(
  (data) => data.type !== 'interactive' || !data.body || data.body.length <= 1024,
  { message: 'body must be at most 1024 characters for an interactive message' }
).refine(
  (data) => {
    if (data.type !== 'interactive' || !data.sections) return true;
    const totalRows = data.sections.reduce((sum, s) => sum + s.rows.length, 0);
    return totalRows <= 10;
  },
  // Deliberately a single combined-total message, not a per-section one -
  // this check is a sum across every section, so there is no one section to
  // blame in the error; see listSectionSchema's comment for why this can't
  // be a per-item schema constraint instead.
  { message: 'WhatsApp allows at most 10 rows total across all sections combined, not per section' }
);

// Deliberately its own schema, not part of contactUpdateSchema - consent
// changes require a source (an explicit declaration, an inbound STOP, etc.)
// and go through consentRepo.recordEvent so the change and its evidence are
// always written together. See server/src/repositories/consentRepo.js.
const consentEventCreateSchema = z.object({
  event: z.enum(['opted_in', 'opted_out']),
  source: z.string().min(1),
  evidence: z.record(z.any()).optional(),
});

// Consent hardening Phase 2 - bulk "Mark as opted in" in Contacts.
// `confirmed: true` is a defense-in-depth literal assertion mirroring the
// UI's own required-checkbox gate - a caller bypassing the UI (a script,
// the Hub API in a future phase) still has to explicitly assert this, not
// just send a bare list of ids. `method` is the consent-collection method
// the client is attesting to, shown in the confirmation modal's dropdown;
// `note` is optional free text, mainly meaningful for 'other'. Both are
// stored verbatim in each row's consent_events.evidence, alongside the
// exact statement text shown (see app.js's CONSENT_STATEMENT usage) - the
// route, not this schema, is what actually assembles that evidence object.
// 20000 is a generous, not a tight, cap - this app's own no-pagination
// convention means a "select all" in the UI is the client's whole contact
// list; the cap exists only to reject a truly pathological request.
const bulkConsentOptInSchema = z.object({
  contactIds: z.array(uuid).min(1).max(20000),
  method: z.enum(CONSENT_METHODS),
  note: z.string().max(500).optional(),
  confirmed: z.literal(true, { errorMap: () => ({ message: 'confirmed must be true - this endpoint requires an explicit consent confirmation, not just a list of contact ids' }) }),
});

// PLAN.md item 15 - Meta conversation pricing / cost calculator. category
// matches Meta's real conversation-category constants (uppercase,
// including SERVICE - a conversation category, unlike a message template's
// own category, which never includes SERVICE) - deliberately a separate
// enum from messageTemplateCreateSchema's Marketing/Utility/Authentication.
const conversationPricingUpsertSchema = z.object({
  category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE']),
  countryCode: z.string().min(1),
  rateInr: z.coerce.number().positive(),
});

// GET /api/analytics/cost-estimate - an explicit what-if calculator, not a
// real cost breakdown: usage_logs.conversations_billed has no category or
// country dimension (see CLAUDE.md's Known Gaps), so category/countryCode
// are REQUIRED here - the caller states which single rate to apply against
// the month's total billed count, rather than this endpoint guessing or
// fabricating a per-category split with no real data behind it.
const costEstimateQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/, 'month must be YYYY-MM'),
  category: z.enum(['MARKETING', 'UTILITY', 'AUTHENTICATION', 'SERVICE']),
  countryCode: z.string().min(1),
});

module.exports = {
  uuid,
  contactImportMappingSchema,
  conversationPricingUpsertSchema,
  costEstimateQuerySchema,
  clientCreateSchema,
  clientUpdateSchema,
  contactCreateSchema,
  contactUpdateSchema,
  chatCreateSchema,
  chatUpdateSchema,
  chatAssignSchema,
  chatNoteCreateSchema,
  cannedResponseCreateSchema,
  messageSendSchema,
  reactionSchema,
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  checkoutSchema,
  couponCheckSchema,
  wabaConnectSchema,
  wabaConnectIncompleteSchema,
  resolveWabaSchema,
  businessProfileUpdateSchema,
  broadcastCreateSchema,
  broadcastRescheduleSchema,
  broadcastAudiencePreviewSchema,
  broadcastFollowUpSchema,
  contactListCreateSchema,
  automationRuleCreateSchema,
  automationRuleUpdateSchema,
  ruleTriggerSchema,
  sequenceCreateSchema,
  sequenceUpdateSchema,
  sequenceStepsSchema,
  sequenceEnrolSchema,
  automationFlowCreateSchema,
  automationFlowUpdateSchema,
  flowNodeCreateSchema,
  flowGenerateSchema,
  setupAgentMessageSchema,
  flowNodeUpdateSchema,
  flowEdgeCreateSchema,
  flowEdgeUpdateSchema,
  messageTemplateCreateSchema,
  messageTemplateUpdateSchema,
  supportTicketCreateSchema,
  ticketStatusUpdateSchema,
  tagCreateSchema,
  teamMemberCreateSchema,
  teamAcceptInviteSchema,
  teamLoginSchema,
  contactAttributeCreateSchema,
  contactAttributeValueSetSchema,
  validateContactAttributeValue,
  contactTagAddSchema,
  bulkContactTagsSchema,
  bulkContactDeleteSchema,
  segmentFilterSchema,
  contactSegmentCreateSchema,
  contactSegmentPreviewSchema,
  paymentLinkCreateSchema,
  clientWebhookSchema,
  hubForwardConfigSchema,
  consentEventCreateSchema,
  bulkConsentOptInSchema,
  CONSENT_METHODS,
  apiMessageSendSchema,
  apiContactConsentSchema,
  zapierSubscribeSchema,
  apiKeySelfCreateSchema,
};
