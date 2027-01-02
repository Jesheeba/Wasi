// Instagram automations as one document: a draft next to the live rows, and the publish that
// puts it live. The flow is the only stored truth; its starts are ig_rules rows with
// action 'start_flow'.
//   { name, starts: [{ id?, kind, mediaId, words, publicReply: { on, texts }, enabled? }],
//     entry, steps: [{ id, type, config, position? }], edges: [{ from, to, type, value?, priority? }] }
// A draft made from a plain rule also keeps fromRule { id, version }: going live puts it in that
// rule's place. Saving a draft touches nothing that runs. Tenant connection (req.db, one transaction):
// a Refusal thrown after a write is rolled back by the caller.
const crypto = require('crypto');
const { z } = require('zod');
const { flowNodeCreateSchema, flowEdgeCreateSchema } = require('../utils/validate');
const { sealHeaders, maskNode } = require('../utils/flowHttp');
const objectStorage = require('../utils/objectStorage');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const instagram = require('./instagramService');
const igAutomation = require('./igAutomation');
const igPastComments = require('./igPastComments');
const { waitFromNow } = require('./igNextPost');
const { startRule, matchesTrigger, isSource, isNext } = require('../utils/igMatch');
const { firstButtonOpen } = require('../utils/socialMeta');
const checks = require('./igAutomationChecks');
const { validateFlow } = require('./flowValidation');

const MAX_RULES = 100; // the same as in the Rules tab (routes/instagram.js)

class Refusal extends Error {
  constructor(status, code, message, extra = {}) { super(message); Object.assign(this, { status, code, extra }); }
}
const notFound = () => new Refusal(404, 'not_found', 'Automation not found.');
const conflict = (version) => new Refusal(409, 'version_conflict', 'Somebody else changed this automation. Open it again to see the latest version.', { version });

// --- The document ---

const uuid = z.string().uuid().transform((v) => v.toLowerCase());
// Unknown in a draft is null; Postgres can't store NUL or half an emoji.
const clean = (body) => JSON.parse(JSON.stringify(body ?? {}), (k, v) => (typeof v === 'string' ? v.replace(/[\0\p{Surrogate}]/gu, '') : v));
const words = z.array(z.string().trim().max(60)).max(60).default([])
  .transform((list) => [...new Map(list.filter(Boolean).map((w) => [w.normalize('NFC').toLowerCase(), w])).values()])
  .refine((list) => list.length <= checks.MAX_WORDS, `Use at most ${checks.MAX_WORDS} words.`);
const startSchema = z.object({
  id: uuid.nullish(),
  kind: z.enum(['comment', 'dm', 'story', 'story_mention', 'link', 'ad', 'live']),
  key: z.string().trim().toLowerCase().regex(/^[a-z0-9_=-]{0,60}$/, 'Use only English letters, numbers and - in the name of a link.').nullish(), // the name in the link, or the ad's id (null = any ad)
  mediaId: z.string().regex(/^(\d{1,30}|next(:\d{1,15})?)$/).nullish(), // "next": igNextPost.js
  words,
  publicReply: z.object({
    on: z.boolean().default(false),
    texts: z.array(z.string().trim().max(2200)).max(10).default([]).transform((t) => t.filter(Boolean)),
  }).default({}),
  enabled: z.boolean().optional(), // false only for a start switched off in the Rules tab
}).transform(({ id, enabled, key, ...s }) => ({
  ...(id && { id }), ...s,
  mediaId: (s.kind === 'comment' && s.mediaId) || null, // only comments belong to a post
  words: s.kind === 'story_mention' || isSource(s.kind) ? ['*'] : s.words, // any mention; whatever they write
  ...(isSource(s.kind) && { key: key || null }),
  publicReply: s.kind === 'comment' ? s.publicReply : { on: false, texts: [] },
  ...(enabled === false && { enabled }),
}));
// Ids in a step's settings are looked up later: a wrong one is a mistake, not a server error.
const CONFIG_IDS = ['attribute_id', 'tag_id', 'sequence_id', 'flow_id', 'file_id', 'team_member_id'];
const stepSchema = z.object({
  id: uuid,
  type: flowNodeCreateSchema.shape.type,
  config: z.record(z.string(), z.any()).default({}),
  position: flowNodeCreateSchema.shape.position.nullish(),
}).superRefine((s, ctx) => {
  for (const key of CONFIG_IDS) {
    if (s.config[key] && !uuid.safeParse(s.config[key]).success) ctx.addIssue({ code: 'custom', path: ['config', key], message: 'This is not a valid id.' });
  }
  if (s.config.headers && !(Array.isArray(s.config.headers) && s.config.headers.every((h) => h && typeof h === 'object'))) ctx.addIssue({ code: 'custom', path: ['config', 'headers'], message: 'Headers must be a list.' });
});
const edgeSchema = z.object({
  from: uuid,
  to: uuid.nullish().transform((v) => v || null), // not chosen yet
  type: flowEdgeCreateSchema.shape.condition_type,
  value: z.string().max(200).nullish(),
  priority: z.number().int().min(0).max(10000).nullish(),
});
const docSchema = z.preprocess(clean, z.object({
  name: z.string().trim().max(120).default('').transform((v) => v || 'New automation'),
  starts: z.array(startSchema).max(10).default([]),
  entry: uuid.nullish().transform((v) => v || null),
  steps: z.array(stepSchema).max(100).default([]),
  edges: z.array(edgeSchema).max(400).default([]),
}).superRefine((d, ctx) => {
  if (new Set(d.steps.map((s) => s.id)).size !== d.steps.length) ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Two steps have the same id.' });
}));

const startOf = (r, showOff) => ({
  id: r.id, kind: r.applies_to, mediaId: r.media_id, words: r.keywords, ...(isSource(r.applies_to) && { key: r.source_key }),
  // Only comments have a public reply; a message rule keeps its answer in reply_text.
  publicReply: { on: Boolean(r.applies_to === 'comment' && r.reply_text && r.action !== 'private_reply'), texts: r.applies_to === 'comment' && r.reply_text ? [r.reply_text, ...(r.reply_variants || [])] : [] },
  ...(showOff && !r.enabled && { enabled: false }),
});

async function liveDoc(db, clientId, flow) {
  const nodes = await flowNodesRepo.listByFlowId(db, clientId, flow.id);
  const edges = await flowEdgesRepo.listByFlowId(db, clientId, flow.id);
  const { rows } = await db.query('select * from ig_rules where client_id = $1 and flow_id = $2 order by created_at, id', [clientId, flow.id]);
  return {
    name: flow.name, starts: rows.map((r) => startOf(r, true)), entry: flow.entry_node_id,
    steps: nodes.map((n) => ({ id: n.id, type: n.type, config: n.config, ...(n.position && { position: n.position }) })),
    edges: edges.map((e) => ({ from: e.from_node_id, to: e.to_node_id, type: e.condition_type, ...(e.condition_value !== null && { value: e.condition_value }), priority: e.priority })),
  };
}

async function find(db, clientId, id, { lock = false } = {}) {
  if (!uuid.safeParse(id).success) throw notFound();
  const { rows: [flow] } = await db.query(
    `select * from automation_flows where client_id = $1 and id = $2 and channel = 'instagram' ${lock ? 'for no key update' : ''}`, [clientId, id]);
  if (!flow) throw notFound();
  return flow;
}
// The page makes the id of a new automation, and one for every save. When an answer is lost it
// can then ask again without making a second one, and see which of its saves arrived.
const idSchema = z.object({ id: uuid.nullish(), saveId: uuid.nullish() });
async function docOf(db, clientId, flow) {
  if (!flow.draft) return liveDoc(db, clientId, flow);
  // A draft from before the next post was found gets that post.
  const { starts } = flow.draft;
  if (!starts?.some((s) => s.id && isNext(s.mediaId))) return flow.draft;
  const { rows } = await db.query('select id, media_id from ig_rules where client_id = $1 and flow_id = $2', [clientId, flow.id]);
  return { ...flow.draft, starts: starts.map((s) => ({ ...s, mediaId: postOf(s, rows.find((r) => r.id === s.id)) })) };
}
// "next" is a new choice; "next:<time>" is the one that is live already, so the live row knows better.
const postOf = (s, row) => (s.mediaId?.startsWith('next:') ? row?.media_id || 'next' : s.mediaId);

// --- Lists and views ---

const INSIDE = "status in ('active', 'processing')";

async function sending(db, clientId) {
  const settings = await igAutomation.getSettings(clientId, db);
  const { rowCount } = await db.query("select 1 from ig_accounts where client_id = $1 and status = 'active' limit 1", [clientId]);
  return { paused: settings.auto_paused, connected: rowCount > 0 };
}
// Draft / Paused / "Not sending" / "Nothing starts it" / Live.
function statusOf(flow, hasStart, { paused, connected }) {
  if (flow.status !== 'active') return flow.published_at || flow.status === 'archived' ? 'paused' : 'draft';
  if (paused || !connected) return 'not_sending';
  return hasStart ? 'live' : 'nothing_starts';
}

// What a row of the list says it sends: the choices, else the file, else a message.
function sendsOf(steps) {
  const choices = steps.find((s) => s.type === 'send_interactive_buttons' && s.buttons > 1);
  if (choices) return { kind: 'choices', count: choices.buttons };
  const file = steps.find((s) => s.type === 'send_media');
  if (file) return { kind: 'file', name: file.file_name };
  return steps.length ? { kind: 'message' } : null;
}
const ruleSends = (r) => (r.file_id ? { kind: 'file', name: r.file_name } : { kind: r.applies_to === 'comment' && r.action === 'public_reply' ? 'public_reply' : 'message' });

async function list(db, clientId) {
  const now = await sending(db, clientId);
  const { rows: flows } = await db.query(
    `select f.id, f.name, f.status, f.published_at, f.draft_version, f.created_at, f.updated_at, f.draft is not null as has_draft,
       case when f.status = 'draft' then f.draft->>'name' end as draft_name, case when f.status = 'draft' then f.draft->'starts' end as draft_starts, f.draft->'fromRule'->>'id' as from_rule,
       (select count(*)::int from contact_flow_state s where s.client_id = $1 and s.flow_id = f.id and s.${INSIDE}) as inside
     from automation_flows f where f.client_id = $1 and f.channel = 'instagram'`, [clientId]);
  const { rows: steps } = await db.query(
    `select s.flow_id, s.type, i.file_name, case when jsonb_typeof(s.config->'buttons') = 'array' then jsonb_array_length(s.config->'buttons') else 0 end as buttons
     from (
       select f.id as flow_id, x->>'type' as type, x->'config' as config from automation_flows f, jsonb_array_elements(f.draft->'steps') x
        where f.client_id = $1 and f.channel = 'instagram' and f.status = 'draft'
       union all
       select f.id, n.type, n.config from automation_flows f join flow_nodes n on n.flow_id = f.id and n.removed_at is null
        where f.client_id = $1 and f.channel = 'instagram' and (f.status <> 'draft' or f.draft is null)
     ) s left join ig_files i on i.client_id = $1 and i.id::text = s.config->>'file_id'
     where s.type in ('send_text', 'send_media', 'send_interactive_buttons', 'capture_reply', 'ask_whatsapp_number')`, [clientId]);
  const { rows: rules } = await db.query(
    'select r.*, i.file_name from ig_rules r left join ig_files i on i.client_id = $1 and i.id = r.file_id where r.client_id = $1 order by r.created_at, r.id', [clientId]);
  const plain = new Set(rules.filter((r) => r.action !== 'start_flow').map((r) => r.id));
  const automations = [
    ...flows.map((f) => {
      const mine = rules.filter((r) => r.flow_id === f.id);
      return {
        kind: 'automation', id: f.id, name: f.draft_name || f.name, status: statusOf(f, mine.some((r) => r.enabled), now),
        starts: f.draft_starts || mine.map((r) => startOf(r, true)), sends: sendsOf(steps.filter((s) => s.flow_id === f.id)), peopleInside: f.inside,
        hasUnpublishedChanges: f.has_draft && f.status !== 'draft', version: f.draft_version, publishedAt: f.published_at,
        createdAt: f.created_at, updatedAt: f.updated_at, fromRuleId: plain.has(f.from_rule) ? f.from_rule : null,
      };
    }),
    ...rules.filter((r) => plain.has(r.id)).map((r) => ({
      kind: 'rule', id: r.id, name: r.name, status: statusOf({ status: r.enabled ? 'active' : 'archived' }, true, now),
      starts: [startOf(r, false)], sends: ruleSends(r), peopleInside: 0, hasUnpublishedChanges: false, version: null, publishedAt: null,
      createdAt: r.created_at, updatedAt: r.updated_at, draftId: flows.find((f) => f.from_rule === r.id)?.id || null,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);
  return { automations, sending: now, firstButton: firstButtonOpen(clientId) };
}

// Other Instagram flows (live steps or drafts) with a "Go to flow" step to this one.
async function usedBy(db, clientId, id) {
  const { rows } = await db.query(
    `select f.id, f.name from automation_flows f where f.client_id = $1 and f.id <> $2
       and (exists (select 1 from flow_nodes n where n.client_id = $1 and n.flow_id = f.id and n.removed_at is null and n.type = 'go_to_flow' and n.config->>'flow_id' = $2::text)
         or f.draft->'steps' @> jsonb_build_array(jsonb_build_object('type', 'go_to_flow', 'config', jsonb_build_object('flow_id', $2::text))))
     order by f.name`, [clientId, id]);
  return rows;
}

// The kind of an uploaded file, as the old editor and flowFiles.fileProblem want it on the step.
const MEDIA_TYPES = { image: 'image', video: 'video', file: 'document' };
const withMediaTypes = (doc, files) => ({
  ...doc,
  steps: doc.steps.map((s) => {
    const type = s.type === 'send_media' && MEDIA_TYPES[files.get(s.config.file_id)?.kind];
    return type ? { ...s, config: { ...s.config, media_type: type } } : s;
  }),
});

// The client's own files the steps use, by id.
async function filesOf(db, clientId, doc) {
  const ids = doc.steps.map((s) => s.config.file_id).filter(Boolean);
  if (!ids.length) return new Map();
  const { rows } = await db.query('select id, file_name, kind, bytes, storage_path from ig_files where client_id = $1 and id = any($2::uuid[])', [clientId, ids]);
  return new Map(rows.map((f) => [f.id, f]));
}

// What an Agent may not see: links to files and web addresses with what is sent there.
function stepForAgent(step, files) {
  const { file_id: fileId, media_url: link, url, headers, body, save, ...rest } = step.config;
  const config = step.type === 'http_request' ? rest : { ...rest, ...(body !== undefined && { body }) };
  if (fileId || link) config.file_name = files.get(fileId)?.file_name || 'File';
  return { ...step, config };
}

const shownDoc = (doc, files, agent) => ({
  doc: { ...doc, steps: doc.steps.map(maskNode).map((s) => (agent ? stepForAgent(s, files) : s)) },
  files: agent ? {} : Object.fromEntries([...files].map(([k, f]) => [k, { id: k, name: f.file_name, kind: f.kind, bytes: f.bytes }])),
});

// The rule to be replaced as it is now; sent back with Go live. Null when there is none any more.
async function stateOf(db, clientId, fromRule) {
  if (!fromRule) return null;
  const { rows: [rule] } = await db.query("select * from ig_rules where client_id = $1 and id = $2 and action <> 'start_flow'", [clientId, fromRule.id]);
  return rule ? checks.ruleState(rule) : null;
}

async function view(db, clientId, id, { agent = false } = {}) {
  const flow = await find(db, clientId, id);
  const { fromRule, saveId = null, ...doc } = await docOf(db, clientId, flow);
  const files = await filesOf(db, clientId, doc);
  const { rows: inside } = await db.query(
    `select current_node_id as id, count(*)::int as n from contact_flow_state where client_id = $1 and flow_id = $2 and ${INSIDE} group by 1`, [clientId, id]);
  const { rows: on } = await db.query('select applies_to, source_key from ig_rules where client_id = $1 and flow_id = $2 and enabled', [clientId, id]);
  return {
    id: flow.id, name: doc.name, status: statusOf(flow, on.length > 0, await sending(db, clientId)),
    version: flow.draft_version, saveId, publishedAt: flow.published_at, hasUnpublishedChanges: Boolean(flow.draft) && flow.status !== 'draft',
    liveLinks: on.filter((r) => r.applies_to === 'link').map((r) => r.source_key), // the names that answer now
    fromRuleId: fromRule?.id || null, fromRuleVersion: await stateOf(db, clientId, fromRule),
    ...shownDoc(doc, files, agent),
    peopleInside: inside.reduce((sum, r) => sum + r.n, 0),
    peopleByStep: Object.fromEntries(inside.map((r) => [r.id, r.n])),
    usedBy: await usedBy(db, clientId, id),
    ...(await checks.check(db, clientId, { flowId: flow.id, doc: { ...doc, fromRule }, files })),
  };
}

// What the "Test" of an automation needs besides its draft: everything that listens for words
// now, in the order they answer (utils/igMatch.js matchRule), and the blocked words. An Agent
// gets neither the blocked words nor the names of rules, as elsewhere.
async function matching(db, clientId, { agent = false } = {}) {
  const rules = await igAutomation.enabledRules(clientId, db);
  return {
    blocklist: agent ? [] : (await igAutomation.getSettings(clientId, db)).blocklist,
    rules: rules.map(({ id, flow_id, name, action, enabled, applies_to, media_id, source_key, keywords, priority, created_at, is_new }) => (
      { id, flow_id, name: agent ? null : name, action, enabled, applies_to, media_id, source_key, keywords, priority, created_at, is_new })),
    sending: await sending(db, clientId),
  };
}

// What the "link" and "ad" starts need: the ads people already came from (Meta names them only
// in the event), whether new people have a starter question to tap (without one Instagram does
// not say which link they opened), and whether links reach Wasi from people it already knows.
async function sources(db, clientId) {
  const { rows: [account] } = await db.query("select ice_breakers, webhook_fields from ig_accounts where client_id = $1 and status = 'active' order by connected_at limit 1", [clientId]);
  const { rows: ads } = await db.query(
    `select referral->>'key' as id, (array_agg(referral->>'title' order by created_at desc) filter (where referral->>'title' is not null))[1] as title,
       (array_agg(referral->>'photo' order by created_at desc) filter (where referral->>'photo' is not null))[1] as photo, count(distinct conversation_id)::int as people
     from ig_events where client_id = $1 and referral is not null and referral->>'type' = 'ad' and referral->>'key' is not null
     group by 1 order by max(created_at) desc limit 30`, [clientId]);
  return { ads, starters: account?.ice_breakers?.length || 0, hearsLinks: instagram.hearsLinks(account?.webhook_fields), hearsLive: instagram.hearsLive(account?.webhook_fields) };
}

// --- A plain rule as a document ---

const FOLLOW_TEXT = 'Follow us for more like this.';

async function findRule(db, clientId, id, { lock = false } = {}) {
  const { rows: [rule] } = uuid.safeParse(id).success ? await db.query(
    `select * from ig_rules where client_id = $1 and id = $2 ${lock ? 'for no key update' : ''}`, [clientId, id]) : { rows: [] };
  if (!rule) throw new Refusal(404, 'not_found', 'Rule not found.');
  if (rule.action === 'start_flow') throw new Refusal(409, 'is_automation', 'This rule starts an automation. Open the automation.', { automationId: rule.flow_id });
  return rule;
}

// The parts of a rule that no step can do yet: such a rule keeps its own form.
function cannotConvert(r, usernames) {
  const comment = r.applies_to === 'comment';
  if (r.action === 'public_reply') return 'It only replies under the comment. An automation always sends a private message.';
  if (r.cards?.length) return 'It sends picture cards.';
  if (r.quick_replies?.length) return 'It sends quick reply buttons.';
  if (r.dm_variants?.length || (!comment && r.reply_variants?.length)) return 'It takes turns with several private messages.';
  if (r.ask_whatsapp) return 'It asks for a WhatsApp number before the file.';
  if (r.reminder_hours) return 'It sends a reminder.';
  if (r.invite_follow && usernames.length !== 1) return 'It invites people to follow, and that needs exactly one connected account.';
  if (r.applies_to !== 'story_mention' && !comment && r.keywords.includes('*') && r.keywords.length > 1) return 'It listens for certain words and for everything else.';
  return null;
}

// Reply = step 1, file = step 2, then the invitation to follow. A comment's first message is
// text only and any answer brings the file, so it says how to ask for it, as the rule does.
async function ruleDoc(db, clientId, rule) {
  const comment = rule.applies_to === 'comment';
  const { rows: accounts } = await db.query("select username from ig_accounts where client_id = $1 and status = 'active' and username is not null", [clientId]);
  const { rows: [file] } = await db.query('select id, kind from ig_files where client_id = $1 and id = $2', [clientId, rule.file_id]);
  let body = (comment ? rule.dm_text : rule.reply_text) || '';
  if (comment && file && body) {
    const { word } = igAutomation.fileOffer(rule.id, file.kind, body);
    if (!matchesTrigger(word, body)) body += `\n\nReply "${word}" to get it.`;
  }
  const steps = [
    body && { type: 'send_text', config: { body } },
    file && { type: 'send_media', config: { file_id: file.id, media_type: MEDIA_TYPES[file.kind] } },
    comment && file && rule.invite_follow && { type: 'send_text', config: { body: `${rule.invite_text || FOLLOW_TEXT}\n\nhttps://www.instagram.com/${accounts[0]?.username || ''}/`, skip_followers: true } },
  ].filter(Boolean).map((s) => ({ id: crypto.randomUUID(), ...s }));
  const why = cannotConvert(rule, accounts);
  return {
    why: why && `${why} Automations cannot do that yet, so this rule keeps its own form.`,
    doc: docSchema.parse({
      name: rule.name, starts: [{ ...startOf(rule, false), ...(comment && rule.keywords.includes('*') && { words: ['*'] }) }], entry: steps[0]?.id, steps,
      edges: steps.slice(1).map((s, i) => ({ from: steps[i].id, to: s.id, type: 'always' })),
    }),
  };
}

const draftOfRule = async (db, clientId, ruleId) => (await db.query(
  "select id from automation_flows where client_id = $1 and channel = 'instagram' and draft->'fromRule'->>'id' = $2::text", [clientId, ruleId])).rows[0]?.id || null;

async function viewRule(db, clientId, id, { agent = false } = {}) {
  const rule = await findRule(db, clientId, id);
  const { doc, why } = await ruleDoc(db, clientId, rule);
  const files = await filesOf(db, clientId, doc);
  const fromRule = { id: rule.id, version: checks.ruleState(rule) };
  return {
    kind: 'rule', id: rule.id, name: rule.name, status: statusOf({ status: rule.enabled ? 'active' : 'archived' }, true, await sending(db, clientId)),
    convertible: !why, why, draftId: await draftOfRule(db, clientId, rule.id),
    ...shownDoc(doc, files, agent),
    ...(await checks.check(db, clientId, { flowId: crypto.randomUUID(), doc: { ...doc, fromRule }, files })),
  };
}

// The draft that takes the rule's place when it goes live. Until then the rule runs unchanged.
async function convertRule(db, clientId, id, body, ids = {}) {
  const rule = await findRule(db, clientId, id, { lock: true });
  const draftId = await draftOfRule(db, clientId, rule.id);
  if (draftId && draftId === idSchema.parse(ids).id) return draftId; // asked again: this is that draft
  const { doc, why } = await ruleDoc(db, clientId, rule);
  if (why) throw new Refusal(409, 'not_convertible', why);
  if (draftId) throw new Refusal(409, 'already_a_draft', 'There is already a draft for this rule. Open that one.', { automationId: draftId });
  return create(db, clientId, body ?? doc, ids, { id: rule.id, version: checks.ruleState(rule) });
}

// --- Drafts ---

// Secret header values never reach the browser; one sent back without a value keeps its own.
function keepSecrets(doc, before) {
  const old = new Map((before?.steps || []).map((s) => [s.id, s.config]));
  return { ...doc, steps: doc.steps.map((s) => (s.type === 'http_request' ? { ...s, config: { ...s.config, headers: sealHeaders(s.config.headers, old.get(s.id)?.headers) } } : s)) };
}

async function storeDraft(db, clientId, id, version, raw) {
  const doc = raw && withMediaTypes(raw, await filesOf(db, clientId, raw));
  const { rows: [r] } = await db.query(
    `update automation_flows set draft = $4, draft_version = draft_version + 1, updated_at = now()
      where client_id = $1 and id = $2 and draft_version = $3 returning draft_version`, [clientId, id, version, doc ? JSON.stringify(doc) : null]);
  if (!r) throw conflict((await find(db, clientId, id)).draft_version);
  return r.draft_version;
}

async function create(db, clientId, body, ids = {}, fromRule = undefined) {
  const { id, saveId } = idSchema.parse(ids);
  const doc = { ...keepSecrets(docSchema.parse(body), null), fromRule, saveId };
  const flow = await automationFlowsRepo.create(db, clientId, { name: doc.name, channel: 'instagram', id });
  if (!flow) return (await find(db, clientId, id)).id; // asked again: the one that is there, as it is
  await storeDraft(db, clientId, flow.id, flow.draft_version, doc);
  return flow.id;
}

async function save(db, clientId, id, version, body, ids = {}) {
  const doc = docSchema.parse(body); const { saveId } = idSchema.parse(ids);
  const flow = await find(db, clientId, id);
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  await storeDraft(db, clientId, id, version, { ...keepSecrets(doc, await docOf(db, clientId, flow)), fromRule: flow.draft?.fromRule, saveId });
}

async function discard(db, clientId, id, version) {
  const flow = await find(db, clientId, id);
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  if (!flow.published_at && !flow.entry_node_id) throw new Refusal(409, 'never_live', 'This automation was never live, so there is no earlier version to go back to. Delete it instead.');
  if (flow.draft) await storeDraft(db, clientId, id, version, null);
}

async function duplicate(db, clientId, id) {
  const doc = await docOf(db, clientId, await find(db, clientId, id));
  const ids = new Map(doc.steps.map((s) => [s.id, crypto.randomUUID()]));
  const copy = {
    name: `${doc.name.slice(0, 110)} (copy)`,
    // A link leads to one automation, so the copy gets its own.
    starts: doc.starts.map(({ id: _id, enabled: _off, ...s }) => (isNext(s.mediaId) ? { ...s, mediaId: 'next' } : s.kind === 'link' && s.key ? { ...s, key: `${s.key.slice(0, 55)}-copy` } : s)),
    entry: ids.get(doc.entry) || null,
    steps: doc.steps.map((s) => ({ ...s, id: ids.get(s.id) })), // header values stay sealed
    edges: doc.edges.filter((e) => ids.has(e.from)).map((e) => ({ ...e, from: ids.get(e.from), to: ids.get(e.to) || null })),
  };
  const flow = await automationFlowsRepo.create(db, clientId, { name: copy.name, channel: 'instagram' });
  await storeDraft(db, clientId, flow.id, flow.draft_version, copy);
  return flow.id;
}

// --- Live ---

// The uploaded files whose object is no longer in storage. Slow (one call per file), so the
// caller frees its connection first. Only a clear "not there" counts, not an outage.
async function lostFiles(files) {
  if (!files.size) return new Set();
  if (!objectStorage.isConfigured()) throw new Refusal(409, 'storage_not_set_up', 'Sending files is not set up on this Wasi server yet.');
  const lost = await Promise.all([...files.values()].map((f) => objectStorage.signedUrl(f.storage_path, 60)
    .then(() => null, (err) => (/failed \((400|404)\)/.test(err.message) ? f.id : null))));
  return new Set(lost.filter(Boolean));
}
// With a version: the draft about to go live. Without: the live version.
async function filesToCheck(db, clientId, id, version) {
  const flow = await find(db, clientId, id);
  if (version === undefined) return filesOf(db, clientId, await liveDoc(db, clientId, flow));
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  return filesOf(db, clientId, await docOf(db, clientId, flow));
}

async function writeSteps(db, clientId, flowId, doc) {
  // People may stand on it, or have answered it: another kind of step needs an id of its own.
  const { rows: [other] } = await db.query(
    `select n.id from flow_nodes n join jsonb_to_recordset($3::jsonb) as x(id uuid, type text) on x.id = n.id
      where n.client_id = $1 and n.flow_id = $2 and n.type <> x.type limit 1`, [clientId, flowId, JSON.stringify(doc.steps.map(({ id, type }) => ({ id, type })))]);
  if (other) throw new Refusal(409, 'step_type_changed', 'A step was turned into another kind of step. Remove it and add a new one.', { stepId: other.id });
  const all = JSON.stringify(doc.steps.map(({ id, type, config, position }) => ({ id, type, config, position: position || null })));
  const rowsOf = 'rows from (jsonb_to_recordset($3::jsonb) as (id uuid, type text, config jsonb, position jsonb)) with ordinality as x(id, type, config, position, n)';
  await db.query(
    `insert into flow_nodes (client_id, flow_id, id, type, config, position, created_at)
     select $1, $2, x.id, x.type, x.config, x.position, now() + x.n * interval '1 microsecond' from ${rowsOf} on conflict (id) do nothing`, [clientId, flowId, all]);
  const { rowCount } = await db.query(
    `update flow_nodes n set type = x.type, config = x.config, position = x.position, removed_at = null
       from ${rowsOf} where n.id = x.id and n.client_id = $1 and n.flow_id = $2`, [clientId, flowId, all]);
  // Not ours to write: the id is a step of another automation or another account.
  if (rowCount !== doc.steps.length) throw new Refusal(409, 'step_id_taken', 'A step of this automation belongs to another one. Remove it and add it again.');
  await db.query('update flow_nodes set removed_at = now() where client_id = $1 and flow_id = $2 and removed_at is null and id <> all($3::uuid[])', [clientId, flowId, doc.steps.map((s) => s.id)]);
  await db.query('delete from flow_edges where client_id = $1 and flow_id = $2', [clientId, flowId]);
  await db.query(
    `insert into flow_edges (client_id, flow_id, from_node_id, to_node_id, condition_type, condition_value, priority)
     select $1, $2, x.f, x.t, x.type, x.value, coalesce(x.priority, x.n)
       from rows from (jsonb_to_recordset($3::jsonb) as ("from" uuid, "to" uuid, type text, value text, priority int)) with ordinality as x(f, t, type, value, priority, n)
       join flow_nodes a on a.id = x.f and a.flow_id = $2 and a.removed_at is null join flow_nodes b on b.id = x.t and b.flow_id = $2 and b.removed_at is null`,
    [clientId, flowId, JSON.stringify(doc.edges)]);
}

// The plain rule this automation came from becomes its start, in place and in one statement:
// no moment with both or neither answering, and what the rule sent before still counts. Refused
// when the rule is not as the draft, or the person going live (`seen`), last saw it.
async function lockRule(db, clientId, fromRule, seen) {
  const { rows: [rule] } = fromRule ? await db.query(
    "select * from ig_rules where client_id = $1 and id = $2 and action <> 'start_flow' for no key update", [clientId, fromRule.id]) : { rows: [] };
  const state = rule && checks.ruleState(rule);
  if (rule && ![fromRule.version, seen].includes(state)) throw new Refusal(409, 'rule_changed', checks.ruleChangedText(rule), { ruleVersion: state });
}
const takeOverRule = (db, clientId, flowId, fromRule) => fromRule && db.query(
  "update ig_rules set action = 'start_flow', flow_id = $3 where client_id = $1 and id = $2 and action <> 'start_flow'", [clientId, fromRule.id, flowId]);

// A new start takes the row of a start that is gone when people may still need that row: the
// plain rule it came from (its history), or one whose file button they hold.
function withRows(starts, rows, fromRule) {
  const free = rows.filter((r) => (r.file_id || r.id === fromRule?.id) && !starts.some((s) => s.id === r.id));
  const out = starts.map((s) => (s.id && !rows.some((r) => r.id === s.id) ? { ...s, id: undefined } : s));
  for (const row of free) {
    const at = [out.findIndex((s) => !s.id && s.kind === row.applies_to), out.findIndex((s) => !s.id)].find((n) => n >= 0);
    if (at !== undefined) out[at] = { ...out[at], id: row.id };
  }
  return out;
}

// Returns the ids of the starts, in the order of the document.
// `paused`: a start that still waits for the next post waits from now.
async function writeStarts(db, clientId, flowId, doc, { paused = false } = {}) {
  const { rows: now } = await db.query('select id, applies_to, file_id, media_id from ig_rules where client_id = $1 and flow_id = $2 order by created_at, id for no key update', [clientId, flowId]);
  const kept = [];
  for (const s of withRows(doc.starts, now, doc.fromRule)) {
    const [first = null, ...more] = s.publicReply.on ? s.publicReply.texts : [];
    const post = postOf(s, now.find((r) => r.id === s.id));
    const mediaId = post === 'next' || (paused && isNext(post)) ? waitFromNow() : post;
    const values = [clientId, flowId, doc.name.slice(0, 80), s.kind, mediaId, s.words, first, more.length ? more : null, s.enabled !== false, s.key || null];
    const { rows: [old] } = s.id && !kept.includes(s.id) ? await db.query(
      `update ig_rules set name = $3, applies_to = $4, media_id = $5, keywords = $6, reply_text = $7, reply_variants = $8, enabled = $9, source_key = $10, updated_at = now()
        where client_id = $1 and flow_id = $2 and id = $11 returning id`, [...values, s.id]) : { rows: [] };
    // clock_timestamp: two starts keep their order, and "the older one answers" stays clear.
    const { rows: [row] } = old ? { rows: [old] } : await db.query(
      `insert into ig_rules (client_id, flow_id, name, applies_to, media_id, keywords, reply_text, reply_variants, enabled, source_key, action, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'start_flow', clock_timestamp()) returning id`, values);
    kept.push(row.id);
  }
  await db.query('delete from ig_rules where client_id = $1 and flow_id = $2 and id <> all($3::uuid[])', [clientId, flowId, kept]);
  const { rows: [{ n }] } = await db.query('select count(*)::int as n from ig_rules where client_id = $1', [clientId]);
  if (n > MAX_RULES) throw new Refusal(409, 'too_many_rules', `You can have up to ${MAX_RULES} Instagram rules and starts.`);
  return kept;
}

// "Go live". One lock on the flow, so of two publishes at once one wins and the other is told.
// `sendToPast` { commentIds, by }: these past comments are queued in the same transaction.
// `ruleSeen`: the state of the replaced rule that this person was shown (view.fromRuleVersion).
async function publish(db, clientId, id, version, lost, { sendToPast = null, ruleSeen = null } = {}) {
  const flow = await find(db, clientId, id, { lock: true });
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  let doc = checks.tidy(await docOf(db, clientId, flow));
  const files = await filesOf(db, clientId, doc);
  doc = withMediaTypes(doc, files);
  for (const fileId of lost) files.delete(fileId);
  const found = await checks.check(db, clientId, { flowId: id, doc, files });
  if (found.problems.length) throw new Refusal(400, 'not_ready', `${found.problems.length === 1 ? '1 thing' : `${found.problems.length} things`} to fix before going live.`, found);
  await lockRule(db, clientId, doc.fromRule, ruleSeen);
  await writeSteps(db, clientId, id, doc);
  await takeOverRule(db, clientId, id, doc.fromRule);
  const starts = await writeStarts(db, clientId, id, doc, { paused: flow.status !== 'active' });
  await db.query(
    `update automation_flows set name = $3, entry_node_id = $4, status = 'active', draft = null, draft_version = draft_version + 1, published_at = now(), updated_at = now()
      where client_id = $1 and id = $2`, [clientId, id, doc.name, doc.entry]);
  return sendToPast && queuePast(db, clientId, starts[doc.starts.indexOf(pastStart(doc))], sendToPast);
}

// --- People who already commented (services/igPastComments.js) ---

// The start that past comments are for: comments on one post.
function pastStart(doc) {
  const start = doc.starts.find((s) => s.kind === 'comment' && s.mediaId && !isNext(s.mediaId) && s.enabled !== false);
  if (!start) throw new Refusal(409, 'no_single_post', 'Only an automation for comments on one post can be sent to people who already commented.');
  return start;
}

async function queuePast(db, clientId, ruleId, { commentIds, by }) {
  const r = await igPastComments.queueRun(db, clientId, await igAutomation.findRule(clientId, ruleId, db), commentIds, by);
  if (r.error) throw new Refusal(r.status, r.code, r.error);
  return { queued: r.queued, skipped: r.left.length, reasons: r.left.map(({ eventId, ...x }) => ({ commentId: eventId, ...x })), runId: r.runId };
}

// "Send to past comments" of one that is live. What the list showed is what goes out: not with
// changes that are not published, and not after somebody else changed it.
async function sendToPast(db, clientId, id, version, past) {
  const flow = await find(db, clientId, id, { lock: true });
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  if (flow.draft) throw new Refusal(409, 'has_unpublished_changes', 'This automation has changes that are not published yet. Publish them first, or throw them away.');
  if (flow.status !== 'active') throw new Refusal(409, 'not_live', 'This automation is not live.');
  return queuePast(db, clientId, pastStart(await liveDoc(db, clientId, flow)).id, past);
}

// What igPastComments.overview needs for the list: { rule, preview, version }. With a draft (or
// paused) the starts count as they are in the document, in the place of the live ones.
async function pastList(db, clientId, id) {
  const flow = await find(db, clientId, id);
  const doc = await docOf(db, clientId, flow);
  const start = pastStart(doc);
  const version = flow.draft_version;
  if (!flow.draft && flow.status === 'active') return { rule: await igAutomation.findRule(clientId, start.id, db), preview: null, version };
  const { rows } = await db.query('select * from ig_rules where client_id = $1 and (flow_id = $2 or id = $3) order by created_at, id', [clientId, id, doc.fromRule?.id || null]);
  const withIds = withRows(doc.starts, rows, doc.fromRule); // as going live will do
  const mine = new Map(doc.starts.map((s, i) => {
    const row = rows.find((r) => r.id === withIds[i].id) || { id: null, client_id: clientId, created_at: new Date() };
    return [s, startRule(s, { ...row, name: doc.name, flow_id: id })];
  }));
  const others = (await igAutomation.enabledRules(clientId, db)).filter((r) => !rows.some((x) => x.id === r.id));
  const rules = [...others, ...mine.values()].sort((a, b) => b.priority - a.priority || a.created_at - b.created_at);
  return { rule: mine.get(start), preview: { rules, name: doc.name }, version };
}

// Nobody new starts (igAutomation.enabledRules leaves out a paused automation's starts, so
// another one with the same word can answer); the people inside finish, unless taken out too.
async function pause(db, clientId, id, stopInside) {
  const flow = await find(db, clientId, id, { lock: true });
  if (flow.status !== 'active') throw new Refusal(409, 'not_live', 'This automation is not live.');
  await automationFlowsRepo.update(db, clientId, id, { status: 'archived', draft_version: flow.draft_version + 1 }); // an open tab must load it again
  if (!stopInside) return 0;
  const { rowCount } = await db.query( // as contactFlowStateRepo.endActive, for everybody in one flow
    `with ended as (
       update contact_flow_state set status = 'cancelled', due_at = null, version = version + 1, updated_at = now()
        where client_id = $1 and flow_id = $2 and ${INSIDE} returning id, client_id, contact_id, ig_conversation_id, flow_id, current_node_id
     )
     insert into flow_events (client_id, contact_id, ig_conversation_id, flow_id, node_id, run_id, event_type, detail)
     select client_id, contact_id, ig_conversation_id, flow_id, current_node_id, id, 'run_ended', '{"reason": "automation_paused"}' from ended`, [clientId, id]);
  return rowCount;
}

// "Turn on again": the live version, checked again because files, tags or the account may be gone.
async function resume(db, clientId, id, lost) {
  const flow = await find(db, clientId, id, { lock: true });
  if (flow.status === 'active') return;
  if (statusOf(flow, true, {}) !== 'paused' || !flow.entry_node_id) throw new Refusal(409, 'never_live', 'This automation was never live. Use Go live.');
  let problems; let advice = [];
  if (flow.published_at) {
    const doc = await liveDoc(db, clientId, flow);
    const files = await filesOf(db, clientId, doc);
    for (const fileId of lost) files.delete(fileId);
    ({ problems, advice } = await checks.check(db, clientId, { flowId: id, doc, files }));
  } else { // made in the old editor: its own checks, as there
    const nodes = await flowNodesRepo.listByFlowId(db, clientId, id);
    const edges = await flowEdgesRepo.listByFlowId(db, clientId, id);
    problems = (await validateFlow(db, clientId, nodes, edges, 'instagram')).map((i) => ({ stepId: i.nodeId ?? null, code: i.code, message: i.message }));
  }
  if (problems.length) throw new Refusal(400, 'not_ready', 'This automation cannot be turned on as it is. Open it and fix what is shown.', { problems, advice });
  await automationFlowsRepo.update(db, clientId, id, { status: 'active', draft_version: flow.draft_version + 1 });
  await db.query("update ig_rules set media_id = $3 where client_id = $1 and flow_id = $2 and media_id like 'next:%'", [clientId, id, waitFromNow()]);
}

async function remove(db, clientId, id) {
  await find(db, clientId, id);
  const users = await usedBy(db, clientId, id);
  await automationFlowsRepo.remove(db, clientId, id);
  return users;
}

module.exports = { Refusal, docSchema, list, view, matching, sources, viewRule, convertRule, sendToPast, pastList, create, save, discard, duplicate, filesToCheck, lostFiles, liveDoc, startOf, publish, pause, resume, remove, usedBy };
