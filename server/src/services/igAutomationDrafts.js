// Instagram automations as one document: a draft next to the live rows, and the publish that
// puts it live. The flow is the only stored truth; its starts are ig_rules rows with
// action 'start_flow'.
//   { name, starts: [{ id?, kind, mediaId, words, publicReply: { on, texts }, enabled? }],
//     entry, steps: [{ id, type, config, position? }], edges: [{ from, to, type, value?, priority? }] }
// Saving a draft touches nothing that runs. Tenant connection (req.db, one transaction):
// a Refusal thrown after a write is rolled back by the caller.
const crypto = require('crypto');
const { z } = require('zod');
const { flowNodeCreateSchema, flowEdgeCreateSchema } = require('../utils/validate');
const { sealHeaders, maskNode } = require('../utils/flowHttp');
const objectStorage = require('../utils/objectStorage');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const igAutomation = require('./igAutomation');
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
  kind: z.enum(['comment', 'dm', 'story', 'story_mention']),
  mediaId: z.string().regex(/^\d{1,30}$/).nullish(),
  words,
  publicReply: z.object({
    on: z.boolean().default(false),
    texts: z.array(z.string().trim().max(2200)).max(10).default([]).transform((t) => t.filter(Boolean)),
  }).default({}),
  enabled: z.boolean().optional(), // false only for a start switched off in the Rules tab
}).transform(({ id, enabled, ...s }) => ({
  ...(id && { id }), ...s,
  mediaId: (s.kind === 'comment' && s.mediaId) || null, // only comments belong to a post
  words: s.kind === 'story_mention' ? ['*'] : s.words, // any mention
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
  id: r.id, kind: r.applies_to, mediaId: r.media_id, words: r.keywords,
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
const docOf = async (db, clientId, flow) => flow.draft || liveDoc(db, clientId, flow);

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

async function list(db, clientId) {
  const now = await sending(db, clientId);
  const { rows: flows } = await db.query(
    `select f.id, f.name, f.status, f.published_at, f.draft_version, f.created_at, f.updated_at, f.draft is not null as has_draft,
       case when f.status = 'draft' then f.draft->>'name' end as draft_name, case when f.status = 'draft' then f.draft->'starts' end as draft_starts,
       (select count(*)::int from contact_flow_state s where s.client_id = $1 and s.flow_id = f.id and s.${INSIDE}) as inside
     from automation_flows f where f.client_id = $1 and f.channel = 'instagram'`, [clientId]);
  const { rows: rules } = await db.query('select * from ig_rules where client_id = $1 order by created_at, id', [clientId]);
  const automations = [
    ...flows.map((f) => {
      const mine = rules.filter((r) => r.flow_id === f.id);
      return {
        kind: 'automation', id: f.id, name: f.draft_name || f.name, status: statusOf(f, mine.some((r) => r.enabled), now),
        starts: f.draft_starts || mine.map((r) => startOf(r, true)), peopleInside: f.inside,
        hasUnpublishedChanges: f.has_draft && f.status !== 'draft', version: f.draft_version, publishedAt: f.published_at,
        createdAt: f.created_at, updatedAt: f.updated_at,
      };
    }),
    ...rules.filter((r) => r.action !== 'start_flow').map((r) => ({
      kind: 'rule', id: r.id, name: r.name, status: statusOf({ status: r.enabled ? 'active' : 'archived' }, true, now),
      starts: [startOf(r, false)], peopleInside: 0, hasUnpublishedChanges: false, version: null, publishedAt: null,
      createdAt: r.created_at, updatedAt: r.updated_at,
    })),
  ].sort((a, b) => b.createdAt - a.createdAt);
  return { automations, sending: now };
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

async function view(db, clientId, id, { agent = false } = {}) {
  const flow = await find(db, clientId, id);
  const doc = await docOf(db, clientId, flow);
  const files = await filesOf(db, clientId, doc);
  const { rows: inside } = await db.query(
    `select current_node_id as id, count(*)::int as n from contact_flow_state where client_id = $1 and flow_id = $2 and ${INSIDE} group by 1`, [clientId, id]);
  const { rowCount: hasStart } = await db.query('select 1 from ig_rules where client_id = $1 and flow_id = $2 and enabled limit 1', [clientId, id]);
  const steps = doc.steps.map(maskNode);
  return {
    id: flow.id, name: doc.name, status: statusOf(flow, hasStart > 0, await sending(db, clientId)),
    version: flow.draft_version, publishedAt: flow.published_at, hasUnpublishedChanges: Boolean(flow.draft) && flow.status !== 'draft',
    doc: { ...doc, steps: agent ? steps.map((s) => stepForAgent(s, files)) : steps },
    files: agent ? {} : Object.fromEntries([...files].map(([k, f]) => [k, { id: k, name: f.file_name, kind: f.kind, bytes: f.bytes }])),
    peopleInside: inside.reduce((sum, r) => sum + r.n, 0),
    peopleByStep: Object.fromEntries(inside.map((r) => [r.id, r.n])),
    usedBy: await usedBy(db, clientId, id),
    ...(await checks.check(db, clientId, { flowId: flow.id, doc, files })),
  };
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

async function create(db, clientId, body) {
  const doc = keepSecrets(docSchema.parse(body), null);
  const flow = await automationFlowsRepo.create(db, clientId, { name: doc.name, channel: 'instagram' });
  await storeDraft(db, clientId, flow.id, flow.draft_version, doc);
  return flow.id;
}

async function save(db, clientId, id, version, body) {
  const doc = docSchema.parse(body);
  const flow = await find(db, clientId, id);
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  await storeDraft(db, clientId, id, version, keepSecrets(doc, await docOf(db, clientId, flow)));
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
    starts: doc.starts.map(({ id: _id, enabled: _off, ...s }) => s),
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

async function writeStarts(db, clientId, flowId, doc) {
  const kept = [];
  for (const s of doc.starts) {
    const [first = null, ...more] = s.publicReply.on ? s.publicReply.texts : [];
    const values = [clientId, flowId, doc.name.slice(0, 80), s.kind, s.mediaId, s.words, first, more.length ? more : null, s.enabled !== false];
    const { rows: [old] } = s.id && !kept.includes(s.id) ? await db.query(
      `update ig_rules set name = $3, applies_to = $4, media_id = $5, keywords = $6, reply_text = $7, reply_variants = $8, enabled = $9, updated_at = now()
        where client_id = $1 and flow_id = $2 and id = $10 returning id`, [...values, s.id]) : { rows: [] };
    // clock_timestamp: two starts keep their order, and "the older one answers" stays clear.
    const { rows: [row] } = old ? { rows: [old] } : await db.query(
      `insert into ig_rules (client_id, flow_id, name, applies_to, media_id, keywords, reply_text, reply_variants, enabled, action, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'start_flow', clock_timestamp()) returning id`, values);
    kept.push(row.id);
  }
  await db.query('delete from ig_rules where client_id = $1 and flow_id = $2 and id <> all($3::uuid[])', [clientId, flowId, kept]);
  const { rows: [{ n }] } = await db.query('select count(*)::int as n from ig_rules where client_id = $1', [clientId]);
  if (n > MAX_RULES) throw new Refusal(409, 'too_many_rules', `You can have up to ${MAX_RULES} Instagram rules and starts.`);
}

// "Go live". One lock on the flow, so of two publishes at once one wins and the other is told.
async function publish(db, clientId, id, version, lost) {
  const flow = await find(db, clientId, id, { lock: true });
  if (flow.draft_version !== version) throw conflict(flow.draft_version);
  let doc = checks.tidy(await docOf(db, clientId, flow));
  const files = await filesOf(db, clientId, doc);
  doc = withMediaTypes(doc, files);
  for (const fileId of lost) files.delete(fileId);
  const found = await checks.check(db, clientId, { flowId: id, doc, files });
  if (found.problems.length) throw new Refusal(400, 'not_ready', `${found.problems.length === 1 ? '1 thing' : `${found.problems.length} things`} to fix before going live.`, found);
  await writeSteps(db, clientId, id, doc);
  await writeStarts(db, clientId, id, doc);
  await db.query(
    `update automation_flows set name = $3, entry_node_id = $4, status = 'active', draft = null, draft_version = draft_version + 1, published_at = now(), updated_at = now()
      where client_id = $1 and id = $2`, [clientId, id, doc.name, doc.entry]);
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
}

async function remove(db, clientId, id) {
  await find(db, clientId, id);
  const users = await usedBy(db, clientId, id);
  await automationFlowsRepo.remove(db, clientId, id);
  return users;
}

module.exports = { Refusal, docSchema, list, view, create, save, discard, duplicate, filesToCheck, lostFiles, liveDoc, startOf, publish, pause, resume, remove, usedBy };
