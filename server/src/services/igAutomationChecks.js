// What stops an Instagram automation from going live, and advice that never stops it.
// The browser shows the same things earlier; this is the check that counts. Works on the
// draft document (services/igAutomationDrafts.js). Each finding is { stepId, code, message },
// stepId null when it is about the whole automation; `start` is the index of the start.
// Steps a person can't reach from the first step are not checked, only named in the advice.
const instagram = require('./instagramService');
const flowEngine = require('./flowEngine');
const { validateFlow, unknownVariableProblem } = require('./flowValidation');
const { checkMediaConfig } = require('../utils/flowSteps');
const { linksIn, MAX_TEXT } = require('../utils/igLinkButtons');
const { renderVariables, variablesIn } = require('../utils/renderVariables');
const { ruleVersion } = require('./igPastComments');
const { isOptOutMessage } = require('../utils/optOutKeywords');
const { alwaysStops, isSource, isNext } = require('../utils/igMatch');
const contactAttributesRepo = require('../repositories/contactAttributesRepo');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');

const MAX_BYTES = instagram.LIMITS.dm;
const MAX_WAIT_MIN = 23 * 60; // Instagram blocks messages 24 hours after the person's last one
const NAME_BYTES = 30; // {{customer_name}} is their Instagram handle, at most 30 letters
const MAX_WORDS = 20;
const NO_STARTERS = 'People who never wrote to you do not get this from your link yet. Add a starter question first: Instagram needs one.';

// Steps with text that wait for an answer, and every step that sends something.
const QUESTIONS = new Set(['send_interactive_buttons', 'capture_reply', 'ask_whatsapp_number']);
const TEXTS = new Set(['send_text', ...QUESTIONS]);
const SENDS = new Set([...TEXTS, 'send_media']);
// These are checked by flowValidation, the same as in the old editor.
const CHECKED_THERE = new Set(['action', 'condition', 'randomizer', 'http_request', 'go_to_flow', 'notify_team']);

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const buttonsOf = (step) => (step.type === 'send_interactive_buttons' && Array.isArray(step.config.buttons) ? step.config.buttons.filter(Boolean) : []);
const fold = (v) => str(v).normalize('NFC').toLowerCase();
const isInvite = (step) => step.type === 'send_text' && step.config.skip_followers === true;
const isGate = (step) => step.type === 'send_interactive_buttons' && step.config.must_follow === true;
const PROFILE_LINK = `\n\nhttps://www.instagram.com/${'x'.repeat(NAME_BYTES)}/`; // igFlowSteps adds it to the follow step
const timeoutMinutes = (step) => (Number(step.config.timeout_minutes) > 0 ? Number(step.config.timeout_minutes) : 0);

// The text as igFlowSteps sends it, the choices written out under it: the longer of "we know
// their name" and "we know nothing", where every {{variable|fallback}} becomes its fallback.
function sentBytes(step, text) {
  const names = buttonsOf(step).map((b) => str(b.title));
  if (isGate(step)) text += PROFILE_LINK;
  const full = names.length ? `${text}\n\n${names.join(' / ')}` : text;
  return Math.max(...[{ customer_name: 'x'.repeat(NAME_BYTES) }, {}].map((vars) => Buffer.byteLength(renderVariables(full, vars), 'utf8')));
}
function tooLong(step, text) {
  const over = sentBytes(step, text) - MAX_BYTES;
  if (over <= 0) return null;
  return `This message is ${over} too long. Instagram allows 1,000.${buttonsOf(step).length ? ' The names of the buttons count too.' : ''}${/[^\x00-\x7f]/.test(text) ? ' A Tamil or Hindi letter counts as 3.' : ''}`;
}

// Branches of a button that was taken out are dropped: nobody can choose them any more.
function tidy(doc) {
  const buttons = new Map(doc.steps.map((s) => [s.id, new Set(buttonsOf(s).map((b) => b.id))]));
  return { ...doc, edges: doc.edges.filter((e) => e.type !== 'button_id' || !buttons.has(e.from) || buttons.get(e.from).has(e.value)) };
}

function startProblems(starts, add) {
  const live = starts.map((s, i) => ({ ...s, i })).filter((s) => s.enabled !== false);
  if (!live.length) add(null, 'no_start', 'Nothing starts this automation. Choose what starts it.');
  for (const s of live) {
    const at = (code, message) => add(null, code, message, { start: s.i });
    const any = s.words.includes('*');
    if (s.kind === 'link' && !s.key) at('no_link_name', 'Give your link a name.');
    if (isSource(s.kind) && live.some((o) => o.i < s.i && o.kind === s.kind && (o.key || null) === (s.key || null))) at('same_source', s.kind === 'link' ? 'This link is here twice. Remove one.' : 'This ad is here twice. Remove one.');
    if (s.kind !== 'story_mention' && !isSource(s.kind)) {
      if (!s.words.length) at('no_words', ['comment', 'live'].includes(s.kind) ? 'Add at least one word, or choose "Any comment".' : 'Add at least one word for messages.');
      if (!['comment', 'live'].includes(s.kind)) { // igAutomation: STOP is read before anything starts
        for (const word of s.words.filter(isOptOutMessage)) at('stop_word', `"${word}" means "no more messages" here, so it cannot start anything. Choose another word.`);
      }
      if (any && s.words.length > 1) at('any_with_words', '"*" is not a word. Choose "Any comment" or keep only the words.');
    }
    if (s.kind === 'comment' && s.publicReply.on && !s.publicReply.texts.length) at('public_reply_empty', 'Write the reply under the comment, or switch it off.');
  }
  return live;
}

// One step on its own: texts, buttons, file, wait, and a branch for every way out.
function stepProblems(step, out, files, add) {
  const c = step.config;
  const bad = (code, message) => add(step.id, code, message);
  const has = (type, value) => out.some((e) => e.type === type && (value === undefined || e.value === value));
  const ending = (name) => bad('branch_empty', `Nothing happens after "${name}". Add a step under it.`);

  if (TEXTS.has(step.type)) {
    const question = step.type === 'capture_reply' || step.type === 'ask_whatsapp_number';
    if (!str(c.body)) bad('text_empty', question ? 'Write the question.' : 'Write the message.');
    for (const text of [str(c.body), str(c.retry_body)]) {
      const long = tooLong(step, text);
      if (long) bad('text_too_long', long);
    }
    if (question && !has('always')) bad('branch_empty', 'Nothing happens after the answer. Add a step under it.');
    if (has('timeout') && !timeoutMinutes(step) && step.type !== 'ask_whatsapp_number') bad('timeout_missing', 'Choose how long to wait for an answer.');
  }
  if (step.type === 'send_interactive_buttons') {
    const buttons = buttonsOf(step);
    if (isGate(step) && buttons.length > 1) bad('too_many_buttons', 'The follow step has one button only.');
    if (!buttons.length) bad('no_buttons', 'Add at least one button.');
    if (buttons.length > instagram.QUICK_REPLY.max) bad('too_many_buttons', `Instagram allows ${instagram.QUICK_REPLY.max} buttons.`);
    const seen = new Set();
    for (const b of buttons) {
      const title = str(b.title);
      const shown = renderVariables(title, {});
      if (!title || !str(b.id)) { bad('button_unnamed', 'Give this button a name.'); continue; }
      if (shown.length > instagram.QUICK_REPLY.title) bad('button_too_long', `The button "${title}" is too long. Use up to ${instagram.QUICK_REPLY.title} letters.`);
      if (seen.has(fold(title))) bad('button_twice', `Two buttons are named "${title}". Rename one.`);
      seen.add(fold(title));
      // One button with "any answer goes on" needs no branch of its own.
      if (!has('button_id', b.id) && !(buttons.length === 1 && has('default'))) bad('button_empty', `They tap "${title}" and get nothing. Add a step after it.`);
    }
    if (new Set(buttons.map((b) => b.id)).size !== buttons.length) bad('button_same_id', 'Two buttons share one id. Remove one and add it again.');
  }
  if (step.type === 'send_media') {
    if (c.file_id) {
      if (!files.has(c.file_id)) bad('file_missing', 'The file of this step is gone. Choose it again.');
    } else if (!str(c.media_url)) bad('no_file', 'Choose the file to send.');
    else checkMediaConfig({ ...c, caption: '' }).forEach((m) => bad('file_invalid', m));
    const long = tooLong(step, str(c.caption));
    if (long) bad('text_too_long', long);
  }
  if (step.type === 'delay') {
    const minutes = Number(c.duration_minutes);
    if (!(minutes > 0 && minutes <= MAX_WAIT_MIN)) bad('wait_too_long', 'Choose 1 to 23 hours. After 24 hours Instagram blocks the message.');
    if (!has('always')) bad('branch_empty', 'Nothing happens after the wait. Add a step under it.');
  }
  if (step.type === 'condition') {
    if (!has('true')) ending('Yes');
    if (!has('false')) ending('No');
  }
  for (const e of out) {
    if (!e.to) bad('goto_missing', 'Choose the step to go to.');
    else if (!flowEngine.isEdgeTypeLegalForNode(step.type, e.type)) bad('branch_not_allowed', 'This step cannot have that branch. Remove it and add it again.');
  }
}

// A comment opens no 24-hour window: it allows one message, text only, and nothing more
// until the person answers. So every path must come to a text first, and what runs without
// an answer after it (the "no answer" branch) must not send.
function commentProblems(entry, byId, outOf, add) {
  const seen = new Set();
  const todo = [[entry, false]];
  while (todo.length) {
    const [id, sent] = todo.pop();
    const step = byId.get(id);
    if (!step || seen.has(`${id}${sent}`)) continue;
    seen.add(`${id}${sent}`);
    const firstText = !sent && TEXTS.has(step.type);
    if (sent && (SENDS.has(step.type) || step.type === 'go_to_flow')) {
      add(id, 'needs_answer_first', 'After a comment, Instagram allows one message until they answer. This step would send another one without an answer.');
      continue;
    }
    if (!sent && step.type === 'send_media') { add(id, 'file_first', 'After a comment, the first thing must be a message. Instagram does not allow a file first.'); continue; }
    if (!sent && (step.type === 'delay' || step.type === 'go_to_flow')) { add(id, 'message_first', 'After a comment, the first thing must be a message.'); continue; }
    for (const e of outOf(id)) {
      if (firstText && isInvite(step)) todo.push([e.to, false]); // a follower does not get it
      if (!firstText || (e.type === 'timeout' && timeoutMinutes(step))) todo.push([e.to, sent || firstText]);
    }
  }
}

// The steps a run can come to, own and in the live automations "Go to" leads to (a draft over
// there does not count). A paused one is followed too: it can be switched on again any time.
async function followGoTo(db, clientId, flowId, entry, own, ownOut) {
  const flows = new Map([[flowId, { name: null, entry }]]);
  const steps = [...own];
  const out = new Map(own.map((s) => [s.id, ownOut(s.id)]));
  const flowOf = new Map();
  for (const step of steps) { // grows while it runs
    if (step.type !== 'go_to_flow') continue;
    const id = step.config.flow_id;
    if (id && !flows.has(id)) {
      const flow = await automationFlowsRepo.findById(db, clientId, id);
      flows.set(id, flow);
      if (flow?.channel === 'instagram' && flow.entry_node_id) {
        flow.entry = flow.entry_node_id;
        const nodes = new Map((await flowNodesRepo.listByFlowId(db, clientId, id)).map((n) => [n.id, n]));
        const edges = await flowEdgesRepo.listByFlowId(db, clientId, id);
        const found = new Set(nodes.has(flow.entry) ? [flow.entry] : []);
        for (const at of found) {
          const next = edges.filter((e) => e.from_node_id === at && nodes.has(e.to_node_id)).map((e) => ({ from: at, to: e.to_node_id, type: e.condition_type, value: e.condition_value }));
          next.forEach((e) => found.add(e.to));
          out.set(at, next);
          flowOf.set(at, flow);
          steps.push({ ...nodes.get(at), config: nodes.get(at).config || {} });
        }
      }
    }
    const target = flows.get(id)?.entry;
    out.set(step.id, out.has(target) ? [{ from: step.id, to: target, type: 'always' }] : []);
  }
  return { steps, outOf: (id) => out.get(id) || [], flowOf, flows };
}

// Ways from step to step without an answer: rings, and waits that add up past the window.
// `firstWaits`: the first message to a commenter waits for an answer, but only that one time,
// so a ring that comes back to it does not wait there.
function waitProblems({ steps, outOf, flowOf }, own, firstWaits, entry, add) {
  // From each step back: the longest wait since their last answer, and the rings.
  const look = (waits) => {
    const into = new Map(steps.map((s) => [s.id, []]));
    for (const s of steps) {
      for (const e of outOf(s.id)) {
        if (waits(s) && !(e.type === 'timeout' && timeoutMinutes(s))) continue;
        const delay = s.type === 'delay' ? Number(s.config.duration_minutes) : 0;
        into.get(e.to)?.push({ from: s.id, minutes: e.type === 'timeout' ? timeoutMinutes(s) : (delay > 0 && delay <= MAX_WAIT_MIN && delay) || 0 });
      }
    }
    const longest = new Map(); // null while working it out
    const loops = new Set();
    const minutesAt = (id) => {
      if (longest.get(id) === null) { loops.add(id); return 0; }
      if (longest.has(id)) return longest.get(id);
      longest.set(id, null);
      const most = Math.max(0, ...into.get(id).map((w) => minutesAt(w.from) + w.minutes));
      longest.set(id, most);
      return most;
    };
    for (const s of steps) minutesAt(s.id);
    return { loops, longest };
  };
  // A finding in another automation is shown on the step here that leads to it.
  const found = (id, code, here, there) => {
    if (!flowOf.has(id)) return add(id, code, here);
    const leads = own.filter((s) => s.type === 'go_to_flow').find((s) => {
      const after = new Set([s.id]);
      for (const at of after) for (const e of outOf(at)) after.add(e.to);
      return after.has(id);
    });
    return leads && add(leads.id, code, `${there} (in "${flowOf.get(id).name}")`);
  };
  const question = (s) => QUESTIONS.has(s.type) && !isGate(s); // who already follows does not wait there
  const { loops } = look(question);
  for (const id of loops) found(id, 'loop', 'This goes round and round without waiting for an answer.', 'From here it goes round and round without waiting for an answer.');
  if (loops.size) return;
  const { longest } = look((s) => question(s) || (firstWaits && s.id === entry && s.type === 'send_text' && !isInvite(s)));
  for (const s of steps) {
    if (SENDS.has(s.type) && longest.get(s.id) > MAX_WAIT_MIN) {
      found(s.id, 'waits_too_long', 'The waits before this step add up to more than 23 hours. After 24 hours without an answer Instagram blocks the message.',
        'From here a message comes after waits of more than 23 hours together. After 24 hours without an answer Instagram blocks it.');
    }
  }
}

// "Go to" needs an automation that is live. A paused one is only advice: it can be switched on
// again, and until then people stop there.
function goToProblems(own, flows, flowId, add, advise) {
  for (const s of own.filter((x) => x.type === 'go_to_flow' && x.config.flow_id && x.config.flow_id !== flowId)) {
    const flow = flows.get(s.config.flow_id);
    if (!flow || flow.channel !== 'instagram' || flow.status === 'active') continue; // the first two: flowValidation
    if (flow.status === 'archived' || flow.published_at) advise(s.id, 'go_to_paused', `"${flow.name}" is paused. People who come here get nothing more until you turn it on again.`);
    else add(s.id, 'go_to_not_live', `"${flow.name}" is not live yet. Go live with it first, or choose another one.`);
  }
}

// What a draft made from a plain rule has seen of it: what it sends, and whether it is on.
const ruleState = (rule) => `${ruleVersion(rule)}${rule.enabled ? '' : '-off'}`;
const ruleChangedText = (rule) => `Your rule "${rule.name}" was ${rule.enabled ? 'changed' : 'changed or switched off'} after this draft was made. Going live puts what you see here in its place.`;

// Rules and other automations that listen for the same word at the same place. Who answers
// follows the live order: higher priority first, then the older one. `fromRule`: the plain
// rule whose place this one takes; it is this one, not another.
const postKey = (mediaId) => (isNext(mediaId) ? 'next' : mediaId || null); // all that wait get the same post
async function overlapAdvice(db, clientId, flowId, live, fromRule, add, advise) {
  const { rows } = await db.query(
    `select r.*, coalesce(f.name, r.name) as shown_name,
         f.id is not null and f.status <> 'active' as asleep
       from ig_rules r left join automation_flows f on f.id = r.flow_id
      where r.client_id = $1 and (r.flow_id = $2 or (r.enabled and (f.published_at is null or f.status = 'active')) or r.id = $3)`,
    [clientId, flowId, fromRule?.id || null]
  );
  const replaced = rows.find((r) => r.id === fromRule?.id && r.action !== 'start_flow');
  const own = (r) => r.flow_id === flowId || r === replaced;
  if (replaced) {
    const { asleep, shown_name: name, ...row } = replaced;
    advise(null, 'replaces_rule', `Going live replaces your rule "${name}"${row.enabled ? '' : ', which is off now, and people get answers again'}.`);
    if (ruleState(row) !== fromRule.version) advise(null, 'rule_changed', ruleChangedText(row));
  }
  for (const s of live.filter((x) => isSource(x.kind))) {
    const other = rows.find((r) => !own(r) && r.enabled && r.applies_to === s.kind && (r.source_key || null) === (s.key || null));
    if (other) add(null, 'source_taken', s.kind === 'link' ? `"${other.shown_name}" already uses a link with this name. Choose another name.` : `"${other.shown_name}" already answers ${s.key ? 'this ad' : 'people from any ad'}. Choose another ad, or pause that one first.`, { start: s.i });
  }
  for (const s of live.filter((x) => !isSource(x.kind))) {
    const mine = rows.find((r) => own(r) && r.id === s.id) || { priority: 0, created_at: new Date() };
    const words = new Set(s.words.map(fold));
    for (const r of rows) {
      if (own(r) || r.applies_to !== s.kind || postKey(r.media_id) !== postKey(s.mediaId)) continue;
      const shared = r.keywords.find((k) => words.has(fold(k)));
      if (shared === undefined) continue;
      const theirs = r.priority > mine.priority || (r.priority === mine.priority && new Date(r.created_at) < new Date(mine.created_at));
      const what = s.kind === 'story_mention' ? 'also answers story mentions' : shared === '*' ? 'also answers everything here' : `also uses the word "${shared}" here`;
      // An old rule takes the word although its flow is not active (igAutomation.enabledRules).
      if (r.asleep && theirs) advise(null, 'same_word', `"${r.shown_name}" ${what}, but its flow is not active. People get no answer until you switch that rule off.`, { start: s.i });
      else advise(null, 'same_word', `"${r.shown_name}" ${what}. Only one of them answers: ${theirs ? `"${r.shown_name}"` : 'this one'}.`, { start: s.i });
    }
  }
}

// files: Map of file id -> row, only the client's own files that are really there.
async function check(db, clientId, { flowId, doc: raw, files }) {
  const problems = [];
  const advice = [];
  const into = (list) => (stepId, code, message, more = {}) => {
    if (!list.some((p) => p.stepId === stepId && p.code === code && p.message === message && p.start === more.start)) list.push({ stepId, code, message, ...more });
  };
  const add = into(problems);
  const advise = into(advice);
  const doc = tidy(raw);
  const byId = new Map(doc.steps.map((s) => [s.id, s]));
  const allOut = (id) => doc.edges.filter((e) => e.from === id).map((e) => (byId.has(e.to) ? e : { ...e, to: null }));
  const outOf = (id) => allOut(id).filter((e) => e.to);

  const { rows: [accounts] } = await db.query("select count(*)::int as all, count(*) filter (where status = 'active')::int as active, bool_or(status = 'active' and ice_breakers is not null) as starters from ig_accounts where client_id = $1", [clientId]);
  if (!accounts.active) add(null, 'not_connected', accounts.all ? 'Reconnect Instagram first.' : 'Connect Instagram first.');

  const live = startProblems(doc.starts, add);
  const comment = live.some((s) => ['comment', 'live'].includes(s.kind)); // the first message is a private reply
  if (!doc.steps.length) add(null, 'no_steps', 'Nothing is sent yet. Add a message.');
  else if (!byId.has(doc.entry)) add(null, 'no_first_step', 'Choose the first step.');
  else {
    const reached = new Set([doc.entry]);
    for (const id of reached) for (const e of outOf(id)) reached.add(e.to); // grows while it runs
    const steps = doc.steps.filter((s) => reached.has(s.id));
    if (!steps.some((s) => SENDS.has(s.type) || s.type === 'go_to_flow')) add(null, 'no_steps', 'Nothing is sent yet. Add a message.');

    for (const s of steps) {
      stepProblems(s, allOut(s.id), files, add);
      for (const t of TEXTS.has(s.type) ? [str(s.config.body), str(s.config.retry_body)] : []) {
        if (t && !renderVariables(t, {}).trim()) advise(s.id, 'may_be_empty', 'This message is empty when Wasi does not know the value. Add some words, or write one to use instead: {{customer_name|friend}}.');
      }
      if (s.type === 'capture_reply' && s.config.attribute_id && !(await contactAttributesRepo.findById(db, clientId, s.config.attribute_id))) {
        add(s.id, 'field_missing', 'The contact field this question saves into no longer exists. Choose another one.');
      }
    }
    const nodes = steps.map((s) => ({ id: s.id, type: s.type, config: s.config, flow_id: flowId }));
    const edges = steps.flatMap((s) => outOf(s.id)).map((e, i) => ({ id: String(i), from_node_id: e.from, to_node_id: e.to, condition_type: e.type, condition_value: e.value }));
    for (const i of await validateFlow(db, clientId, nodes, edges, 'instagram')) {
      if (['step_not_on_channel', 'unknown_variable'].includes(i.code) || (CHECKED_THERE.has(byId.get(i.nodeId)?.type) && !['condition_branch_missing', 'go_to_flow_archived'].includes(i.code))) add(i.nodeId, i.code, i.message);
    }
    if (comment) commentProblems(doc.entry, byId, outOf, add);
    const graph = await followGoTo(db, clientId, flowId, doc.entry, steps, outOf);
    goToProblems(steps, graph.flows, flowId, add, advise);
    waitProblems(graph, steps, comment, doc.entry, add);

    for (const s of steps.filter(isInvite)) {
      const after = new Set(outOf(s.id).map((e) => e.to));
      for (const id of after) for (const e of outOf(id)) after.add(e.to);
      if (s.id === doc.entry || [...after].some((id) => byId.get(id).type === 'send_media')) advise(s.id, 'invite_first', 'Give them what they asked for first, then invite them to follow.');
    }
    for (const s of steps.filter(isGate)) advise(s.id, 'follow_first', 'Instagram\'s rules do not allow "follow us to get this". Instagram can limit or block an account that does it. You can invite them to follow after they got it instead.');
    for (const s of steps.filter((x) => TEXTS.has(x.type))) {
      const text = str(s.config.body);
      const links = linksIn(text).length;
      if (links && comment && s.id === doc.entry) advise(s.id, 'link_first', 'People who do not follow you get the first message under "Message requests", where a link may not open until they accept. Safer: ask a question first, and send the link after they answer.');
      if (links && [...text].length > MAX_TEXT) advise(s.id, 'link_long', `This message is too long for a link button, so the link goes as plain text. Keep it under ${MAX_TEXT} letters.`);
      if (/(^|\s)http:\/\//i.test(text)) advise(s.id, 'link_http', 'This link starts with http://, so it goes as plain text and may not open. Use the https:// address.');
    }
    for (const s of steps) {
      const stop = buttonsOf(s).map((b) => str(b.title)).find(alwaysStops);
      if (stop) advise(s.id, 'button_stops', `Whoever chooses "${stop}" gets no more automatic messages from you. Give that choice another name if you do not mean that.`);
    }
    for (const s of doc.steps) if (!reached.has(s.id)) advise(s.id, 'not_reached', 'No step leads here, so nobody gets this one.');
  }

  for (const s of live.filter((x) => ['comment', 'live'].includes(x.kind))) {
    if (s.words.includes('*')) advise(null, 'any_comment', 'Every comment gets a message, also "Nice!" and complaints. Words are safer.', { start: s.i });
    if (s.publicReply.on && s.publicReply.texts.length === 1) advise(null, 'one_public_reply', 'Write 2 or 3 versions of the public reply. The same reply many times can look like spam.', { start: s.i });
  }
  const replies = live.filter((s) => s.publicReply.on && s.publicReply.texts.some((t) => variablesIn(t).length));
  const fields = replies.length ? (await contactAttributesRepo.list(db, clientId)).map((a) => a.name) : [];
  for (const s of replies) {
    const unknown = unknownVariableProblem(s.publicReply.texts, fields);
    if (unknown) add(null, 'unknown_variable', unknown, { start: s.i });
  }
  await overlapAdvice(db, clientId, flowId, live, raw.fromRule, add, advise);
  if (live.some((s) => s.kind === 'link') && !accounts.starters) advise(null, 'no_starters', NO_STARTERS);
  return { problems, advice };
}

// What stops one start of an automation that is live already (the Rules tab): null or the message.
function startProblem(raw, start) {
  const found = [];
  const add = (stepId, code, message) => found.push(message);
  const doc = tidy(raw);
  const byId = new Map(doc.steps.map((s) => [s.id, s]));
  startProblems([start], add);
  if (start.kind === 'comment') commentProblems(doc.entry, byId, (id) => doc.edges.filter((e) => e.from === id && byId.has(e.to)), add);
  return found[0] || null;
}

module.exports = { ruleState, ruleChangedText, check, startProblem, tidy, sentBytes, MAX_WORDS };
