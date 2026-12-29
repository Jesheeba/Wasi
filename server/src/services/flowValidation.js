// Checks a flow's nodes/edges for configurations that are broken today, not
// just "look incomplete" - every issue here is something confirmed against
// flowEngine.js's actual runtime behavior, not a style preference. Two
// callers: routes/automationFlows.js's GET /:id (surfaced in the step
// editor, informational) and its PATCH /:id (blocks a transition to
// status: 'active').
const messageTemplatesRepo = require('../repositories/messageTemplatesRepo');
const contactAttributesRepo = require('../repositories/contactAttributesRepo');
const whatsappFlowsRepo = require('../repositories/whatsappFlowsRepo');
const tagsRepo = require('../repositories/tagsRepo');
const { validateContactAttributeValue } = require('../utils/validate');
const { checkConditionConfig } = require('../utils/flowCondition');
const flowFiles = require('./flowFiles');
const { checkMediaConfig, checkListConfig, checkRandomizerConfig, checkNotifyConfig } = require('../utils/flowSteps');
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const teamMembersRepo = require('../repositories/teamMembersRepo');
const sequencesRepo = require('../repositories/sequencesRepo');
const { checkHttpConfig } = require('../utils/flowHttp');
const aiAgentRepo = require('../repositories/aiAgentRepo');
const aiConfig = require('./aiAgent/config');
const { unknownVariables, variablesIn, keyOf, BUILT_IN } = require('../utils/renderVariables');
const wabasRepo = require('../repositories/wabasRepo');
const { gifProblem } = require('./mediaHeaderService');
const { unmappedParams } = require('../utils/templateParamMapping');

// Every text a step sends or saves that can hold {{variables}} (fix plan A4). Button names
// and the text for asking again are filled in on Instagram only; WhatsApp sends them as typed.
function variableTexts(node, channel) {
  const c = node.config || {};
  if (node.type === 'notify_team') return [c.message];
  if (node.type === 'send_media') return [c.caption];
  if (node.type === 'action') return c.kind === 'set_field' ? [c.value] : [];
  if (channel !== 'instagram') return [c.body];
  const titles = node.type === 'send_interactive_buttons' && Array.isArray(c.buttons) ? c.buttons.map((b) => b?.title) : [];
  return [c.body, c.retry_body, ...titles];
}

// null, or the message about {{names}} that are neither built in nor a contact field.
function unknownVariableProblem(texts, fieldNames) {
  const unknown = [...new Set(texts.flatMap((text) => unknownVariables(text, fieldNames)))];
  return unknown.length ? `{{${unknown.join('}}, {{')}}} is not a contact field. Use {{customer_name}}, {{customer_phone}} or the name of a contact field.` : null;
}

// {{names}} that are not built in and not a contact field; and a variable
// saved into a number / yes-no / date field that isn't a field of that type.
// The field list is read only when a name isn't built in.
async function variableIssues(db, clientId, node, texts, attributeList) {
  const issue = (code, message) => ({ nodeId: node.id, edgeId: null, code, message });
  const out = [];
  const keys = texts.flatMap(variablesIn);
  const custom = keys.some((k) => !BUILT_IN.includes(k));
  const attributes = custom ? await attributeList() : [];
  const unknown = unknownVariableProblem(texts, attributes.map((a) => a.name));
  if (unknown) out.push(issue('unknown_variable', unknown));
  const c = node.config || {};
  if (node.type === 'action' && c.kind === 'set_field' && variablesIn(c.value).length && c.attribute_id) {
    const target = await contactAttributesRepo.findById(db, clientId, c.attribute_id);
    if (target && target.type !== 'text') {
      const byKey = new Map(attributes.map((a) => [keyOf(a.name), a]));
      const only = String(c.value).trim().match(/^\{\{[^{}]*\}\}$/) ? byKey.get(variablesIn(c.value)[0]) : null;
      if (!only || only.type !== target.type) {
        out.push(issue('action_value_variable_type', `"${target.name}" holds a ${target.type}; fill it only from another ${target.type} field.`));
      }
    }
  }
  return out;
}

// Deliberately NOT flagged: send_text/send_template/action nodes with zero
// outgoing edges. flowEngine.js's runToRest treats that as a legitimate,
// silent implicit end ("no outgoing edge = implicit end") - a
// one-message-and-stop flow is a valid design, not a bug. 'delay' and
// 'send_interactive_buttons' don't get the same pass: a delay node ALWAYS
// needs its 'always' edge to ever advance - flowRunner's advanceDueNode
// confirms a delay with no matching edge logs 'stalled' and parks the
// contact there permanently, a real runtime failure, checked below.
// send_interactive_buttons CAN legitimately end automation with zero edges
// (e.g. "send this, then a human takes over" - the same pattern action's
// human_handoff kind already uses), so it isn't flagged for that either -
// only its unrouted-button case is, since that one has a confirmed live
// example (the Stage 7 spike) of silently dropping a real reply.

// Action steps (mc-1). These all fail at runtime (stall) when their tag or
// field is gone, so they are caught before activation instead.
const ACTION_KINDS = new Set(['add_tag', 'assign_tag', 'remove_tag', 'set_field', 'clear_field', 'set_opt_in', 'human_handoff', 'subscribe_sequence', 'unsubscribe_sequence']);
async function actionIssues(db, clientId, node) {
  const c = node.config || {};
  const issue = (code, message) => ({ nodeId: node.id, edgeId: null, code, message });
  if (!ACTION_KINDS.has(c.kind)) return [issue('action_kind_unknown', `Unknown action "${c.kind || ''}".`)];
  if (['add_tag', 'assign_tag', 'remove_tag'].includes(c.kind)) {
    if (!c.tag_id) return [issue('action_tag_missing', 'No tag selected for this step.')];
    if (!(await tagsRepo.findById(db, clientId, c.tag_id))) return [issue('action_tag_not_found', 'The tag this step uses no longer exists.')];
  }
  if (c.kind === 'set_field' || c.kind === 'clear_field') {
    if (!c.attribute_id) return [issue('action_field_missing', 'No contact field selected for this step.')];
    const attribute = await contactAttributesRepo.findById(db, clientId, c.attribute_id);
    if (!attribute) return [issue('action_field_not_found', 'The contact field this step uses no longer exists.')];
    if (c.kind === 'set_field') {
      const value = String(c.value ?? '').trim();
      if (!value) return [issue('action_value_missing', `No value set for "${attribute.name}".`)];
      // A {{customer_name}} value is only known at run time; check plain values now.
      if (!value.includes('{{') && !validateContactAttributeValue(attribute.type, value)) {
        return [issue('action_value_invalid', `"${value}" is not a valid ${attribute.type} for "${attribute.name}".`)];
      }
    }
  }
  if (c.kind === 'subscribe_sequence' || c.kind === 'unsubscribe_sequence') {
    if (!c.sequence_id) return [issue('action_sequence_missing', 'No sequence selected for this step.')];
    const sequence = await sequencesRepo.findById(db, clientId, c.sequence_id);
    if (!sequence) return [issue('action_sequence_not_found', 'The sequence this step uses no longer exists.')];
    // A draft or paused sequence may be activated later; an archived one never takes contacts.
    if (c.kind === 'subscribe_sequence' && sequence.status === 'archived') {
      return [issue('action_sequence_archived', `The sequence "${sequence.name}" is archived.`)];
    }
  }
  if (c.kind === 'set_opt_in' && !['opted_in', 'opted_out'].includes(c.opt_in_event)) {
    return [issue('action_opt_in_invalid', 'Choose Opted In or Opted Out for this step.')];
  }
  return [];
}

// mc-3 steps. go_to_flow only refuses a missing, self or archived target: a
// draft target stalls at run time (with the reason), because two flows that
// go to each other could otherwise never be activated.
// Steps a channel can't send (mc-6). Instagram has no templates, Forms or list
// messages, and WhatsApp opt-in is a WhatsApp consent action.
const NOT_ON_INSTAGRAM = { send_template: 'Send Template', send_form: 'Send Form', send_list: 'Send List', ai_step: 'AI step' };
// Instagram allows messages only within 24 hours of the person's last message,
// so a longer wait means the next message can't be sent (mc-6b).
const IG_MAX_DELAY_MINUTES = 23 * 60;
function channelIssues(node, channel) {
  const issue = (message) => [{ nodeId: node.id, edgeId: null, code: 'step_not_on_channel', message }];
  if (channel !== 'instagram') {
    return node.type === 'ask_whatsapp_number' ? issue('Ask for WhatsApp number is an Instagram step: on WhatsApp the number is already known.') : [];
  }
  if (node.type === 'delay' && Number(node.config?.duration_minutes) > IG_MAX_DELAY_MINUTES) {
    return [{ nodeId: node.id, edgeId: null, code: 'instagram_delay_too_long', message: 'Instagram only allows messages within 24 hours of the person\'s last message. Keep this wait at 23 hours or less.' }];
  }
  if (NOT_ON_INSTAGRAM[node.type]) return issue(`${NOT_ON_INSTAGRAM[node.type]} is a WhatsApp step and can't run in an Instagram flow.`);
  if (node.type === 'action' && node.config?.kind === 'set_opt_in') return issue('Set opt-in is a WhatsApp step and can\'t run in an Instagram flow.');
  return [];
}

async function moreStepIssues(db, clientId, node, outgoing, flowId, channel = 'whatsapp') {
  const c = node.config || {};
  const issue = (code, message) => ({ nodeId: node.id, edgeId: null, code, message });
  const all = (code, problems) => problems.map((m) => issue(code, m));
  if (node.type === 'send_media') {
    const problem = c.file_id ? await flowFiles.fileProblem(db, clientId, c) : null;
    return all('send_media_invalid', [...checkMediaConfig(c), ...(problem ? [problem] : [])]);
  }
  if (node.type === 'send_list') return all('send_list_invalid', checkListConfig(c));
  if (node.type === 'notify_team') {
    const out = all('notify_team_invalid', checkNotifyConfig(c));
    if (c.team_member_id && !(await teamMembersRepo.findById(db, clientId, c.team_member_id))) {
      out.push(issue('notify_team_member_not_found', 'The team member this step notifies no longer exists.'));
    }
    return out;
  }
  if (node.type === 'randomizer') {
    const problems = checkRandomizerConfig(c);
    if (problems.length) return all('randomizer_invalid', problems);
    return c.paths.filter((p) => p.weight > 0 && !outgoing.some((e) => e.condition_type === 'path' && e.condition_value === p.id))
      .map((p) => issue('randomizer_path_missing', `Path "${p.label}" has no branch - contacts picked for it stop.`));
  }
  if (node.type === 'http_request') {
    const attributeIds = new Set((await contactAttributesRepo.list(db, clientId)).map((a) => a.id));
    return all('http_request_invalid', checkHttpConfig(c, attributeIds));
  }
  if (node.type === 'go_to_flow') {
    if (!c.flow_id) return [issue('go_to_flow_missing', 'Choose the flow this step goes to.')];
    if (flowId && c.flow_id === flowId) return [issue('go_to_flow_self', 'A flow cannot go to itself.')];
    const target = await automationFlowsRepo.findById(db, clientId, c.flow_id);
    if (!target) return [issue('go_to_flow_not_found', 'The flow this step goes to no longer exists.')];
    if (target.status === 'archived') return [issue('go_to_flow_archived', `The flow "${target.name}" is archived.`)];
    if ((target.channel || 'whatsapp') !== channel) return [issue('go_to_flow_channel', `The flow "${target.name}" is for another channel.`)];
  }
  return [];
}

// AI step (mc-7a). Runtime failures take the 'failure' branch, so it is
// required; the account must be inside the AI legal gate and have consented,
// or every call would fail.
const AI_STEP_MODES = new Set(['classify', 'extract', 'answer']);
async function aiStepIssues(db, clientId, node, outgoing) {
  const c = node.config || {};
  const out = [];
  const issue = (code, message) => out.push({ nodeId: node.id, edgeId: null, code, message });
  if (!AI_STEP_MODES.has(c.mode)) issue('ai_step_mode_missing', 'Choose what the AI step does: sort, pick out details, or answer.');
  if (String(c.instruction || '').length > 500) issue('ai_step_instruction_long', 'Keep the instruction to 500 characters.');
  if (c.mode === 'classify') {
    const paths = Array.isArray(c.paths) ? c.paths : [];
    const labels = paths.map((p) => String(p?.label || '').trim().toLowerCase());
    if (paths.length < 2 || paths.length > 6) issue('ai_step_outcomes_count', 'Give 2 to 6 outcomes to sort messages into.');
    if (labels.some((l) => !l)) issue('ai_step_outcome_unnamed', 'Every outcome needs a name.');
    else if (new Set(labels).size !== labels.length) issue('ai_step_outcome_duplicate', 'Two outcomes have the same name.');
    for (const p of paths) {
      if (p?.label && !outgoing.some((e) => e.condition_type === 'path' && e.condition_value === p.id)) {
        issue('ai_step_outcome_unrouted', `Outcome "${p.label}" has no branch - messages sorted there would go to the "none fits" branch, or stop.`);
      }
    }
  }
  if (c.mode === 'extract') {
    const ids = Array.isArray(c.attribute_ids) ? c.attribute_ids : [];
    if (ids.length < 1 || ids.length > 5) issue('ai_step_fields_count', 'Choose 1 to 5 contact fields to fill.');
    for (const id of ids) {
      if (!(await contactAttributesRepo.findById(db, clientId, id))) issue('ai_step_field_not_found', 'A contact field this step fills no longer exists.');
    }
  }
  if ((c.mode === 'extract' || c.mode === 'answer') && !outgoing.some((e) => e.condition_type === 'always')) {
    issue('ai_step_dead_end', 'This AI step has no branch for when it works - the flow would stop there.');
  }
  if (!outgoing.some((e) => e.condition_type === 'failure')) {
    issue('ai_step_failure_missing', 'Add a "Failed" branch: the AI step takes it when it cannot run or cannot answer.');
  }
  if (!aiConfig.pilotIncludesClient(clientId)) {
    issue('ai_step_not_enabled', 'AI steps are not turned on for this account yet.');
  } else if (!(await aiAgentRepo.findByClientId(db, clientId))?.ai_consent_at) {
    issue('ai_step_no_consent', 'Give AI consent in Settings > AI Assistant first.');
  }
  return out;
}

// channel (mc-6): the flow's automation_flows.channel; defaults to WhatsApp.
async function validateFlow(db, clientId, nodes, edges, channel = 'whatsapp') {
  const issues = [];
  let lookups = null; // tags + contact fields, loaded once if a condition needs them
  let attributes = null;
  const attributeList = async () => (attributes ??= await contactAttributesRepo.list(db, clientId));
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const edgesByFromNode = new Map();
  for (const edge of edges) {
    if (!edgesByFromNode.has(edge.from_node_id)) edgesByFromNode.set(edge.from_node_id, []);
    edgesByFromNode.get(edge.from_node_id).push(edge);
  }

  // Structurally shouldn't be reachable - migration 023's flow_edges FKs
  // are ON DELETE CASCADE for both from_node_id/to_node_id - but checked
  // anyway per the explicit ask, and it's nearly free once nodes/edges are
  // already in hand.
  for (const edge of edges) {
    if (!nodeById.has(edge.from_node_id) || !nodeById.has(edge.to_node_id)) {
      issues.push({ edgeId: edge.id, nodeId: null, code: 'dangling_edge', message: 'This branch points at a node that no longer exists.' });
    }
  }

  for (const node of nodes) {
    const outgoing = (edgesByFromNode.get(node.id) || []).filter((e) => nodeById.has(e.to_node_id));

    if (node.type === 'send_interactive_buttons' || node.type === 'send_list') {
      const buttons = (node.type === 'send_list' ? node.config?.rows : node.config?.buttons) || [];
      const what = node.type === 'send_list' ? 'Option' : 'Button';
      const routedButtonIds = new Set(outgoing.filter((e) => e.condition_type === 'button_id').map((e) => e.condition_value));
      const hasDefault = outgoing.some((e) => e.condition_type === 'default');
      for (const button of buttons) {
        if (routedButtonIds.has(button.id)) continue;
        issues.push({
          nodeId: node.id,
          edgeId: null,
          code: 'unrouted_button',
          message: hasDefault
            ? `${what} "${button.title}" has no matching branch - a reply to it falls through to the default branch instead.`
            : `${what} "${button.title}" has no matching branch, and there's no default branch either - a reply to it is silently dropped.`,
        });
      }
    }

    if (node.type === 'delay' && !outgoing.some((e) => e.condition_type === 'always')) {
      issues.push({
        nodeId: node.id,
        edgeId: null,
        code: 'delay_dead_end',
        message: 'This delay has no branch to continue to - every contact who reaches it stalls here permanently.',
      });
    }

    // A template, and a free-form step's 24-hour fallback template (B4),
    // get the same checks; the fallback's codes start with window_.
    const templateChecks = async (config, prefix, label) => {
      const templateName = config?.templateName;
      const push = (code, message) => issues.push({ nodeId: node.id, edgeId: null, code: prefix + code, message });
      if (!templateName) return push('template_missing', 'No template selected for this node.');
      const template = await messageTemplatesRepo.findByNameAndClient(db, clientId, templateName);
      if (!template) return push('template_not_found', `${label} "${templateName}" no longer exists.`);
      if (template.status !== 'approved') push('template_not_approved', `${label} "${templateName}" is ${template.status}, not approved - Meta will reject sends using it.`);
      if (template.header_type === 'GIF') {
        const gifIssue = gifProblem('GIF', template.category, await wabasRepo.findByClientId(clientId));
        if (gifIssue) push('gif_not_available', gifIssue);
      }
      // Also after the template is edited to add a variable (A4).
      const missing = unmappedParams(template, config.paramMappings);
      if (missing.length) push('template_param_unmapped', `Choose a value for {{${missing.join('}}, {{')}}} in template "${templateName}".`);
      const byField = Object.entries(config.paramMappings || {}).filter(([, m]) => m?.source === 'contact_attribute' && m.attributeId);
      const fieldIds = byField.length ? new Set((await attributeList()).map((a) => a.id)) : null;
      const gone = byField.filter(([, m]) => !fieldIds.has(m.attributeId)).map(([n]) => n);
      if (gone.length) push('template_param_field_missing', `The contact field used for {{${gone.join('}}, {{')}}} no longer exists.`);
    };
    if (node.type === 'send_template') await templateChecks(node.config, '', 'Template');
    if (node.config?.window_template && channel !== 'instagram') await templateChecks(node.config.window_template, 'window_', 'The 24-hour fallback template');

    // capture_reply always needs somewhere to go - unlike
    // send_interactive_buttons, it has nothing structurally interesting to
    // do with zero outgoing edges (there's no "human takes over after this"
    // reading of "ask a question and never continue"), so it gets delay's
    // dead-end treatment. It also needs a real attribute to write the
    // answer into - flowEngine.js's captureReply() already fails soft at
    // runtime if the attribute was deleted after this flow was built, but
    // that should be caught here before activation, not discovered live.
    // send_form: zero edges is a valid "send and finish" (flowEngine.runToRest),
    // so only the form itself is checked. A deleted or retired form would
    // stall every contact who reaches this step.
    if (node.type === 'send_form') {
      const formId = node.config?.form_id;
      const form = formId ? await whatsappFlowsRepo.findById(db, clientId, formId) : null;
      if (!formId) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'send_form_missing', message: 'No form selected for this step.' });
      } else if (!form) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'send_form_not_found', message: 'The form this step sends no longer exists.' });
      } else if (!form.meta_flow_id || !['draft', 'published'].includes(form.status)) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'send_form_not_sendable', message: `The form "${form.name}" can't be sent: WhatsApp never accepted it, or it has been retired.` });
      }
    }

    if (node.type === 'action') issues.push(...(await actionIssues(db, clientId, node)));
    const texts = variableTexts(node, channel);
    if (texts.some((text) => variablesIn(text).length)) issues.push(...(await variableIssues(db, clientId, node, texts, attributeList)));
    if (node.type === 'ai_step' && channel !== 'instagram') issues.push(...(await aiStepIssues(db, clientId, node, outgoing)));
    issues.push(...(await moreStepIssues(db, clientId, node, outgoing, node.flow_id, channel)));
    issues.push(...channelIssues(node, channel));

    // Condition (mc-2): valid checks, and a branch for both outcomes - a
    // missing branch would silently end the flow for those contacts.
    if (node.type === 'condition') {
      if (!lookups) {
        lookups = {
          tagIds: new Set((await tagsRepo.list(db, clientId)).map((t) => t.id)),
          attributes: new Map((await contactAttributesRepo.list(db, clientId)).map((a) => [a.id, { name: a.name, type: a.type }])),
        };
      }
      for (const message of checkConditionConfig(node.config, lookups)) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'condition_invalid', message });
      }
      for (const outcome of ['true', 'false']) {
        if (!outgoing.some((e) => e.condition_type === outcome)) {
          issues.push({
            nodeId: node.id, edgeId: null, code: 'condition_branch_missing',
            message: `This condition has no "${outcome === 'true' ? 'Yes' : 'No'}" branch - contacts who land there stop.`,
          });
        }
      }
    }

    if (node.type === 'ask_whatsapp_number') {
      if (!outgoing.some((e) => e.condition_type === 'always')) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'ask_number_dead_end', message: 'This step has no branch for when a number is given - the flow would stop there.' });
      }
      if (!String(node.config?.body || '').trim()) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'ask_number_body_missing', message: 'No question text set for this step.' });
      }
    }

    if (node.type === 'capture_reply') {
      if (!outgoing.some((e) => e.condition_type === 'always')) {
        issues.push({
          nodeId: node.id, edgeId: null, code: 'capture_reply_dead_end',
          message: 'This question has no branch to continue to - every contact who answers it stalls here permanently.',
        });
      }
      const attributeId = node.config?.attribute_id;
      if (!attributeId) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'capture_attribute_missing', message: 'No attribute selected to save the answer into.' });
      } else if (!(await contactAttributesRepo.findById(db, clientId, attributeId))) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'capture_attribute_not_found', message: 'The attribute this question saves into no longer exists.' });
      }
      if (!node.config?.body) {
        issues.push({ nodeId: node.id, edgeId: null, code: 'capture_body_missing', message: 'No question text set for this node.' });
      }
    }
  }

  if (channel !== 'instagram') issues.push(...(await windowIssues(db, clientId, nodes, nodeById, edgesByFromNode)));
  return issues;
}

// The 24-hour window (B4). A wait over 23 hours (a delay, or a reply step's
// timeout branch) closes it, so the next free-form step on that path cannot
// send unless it has a fallback template (a form: its own "Send anytime"
// template). Steps that send nothing are walked through.
const WINDOW_MINUTES = 23 * 60;
const FREE_FORM = new Set(['send_text', 'send_media', 'send_interactive_buttons', 'send_list', 'capture_reply', 'send_form']);
const PASS_THROUGH = new Set(['action', 'condition', 'randomizer', 'http_request', 'notify_team', 'delay']);
async function windowIssues(db, clientId, nodes, nodeById, edgesByFromNode) {
  const issues = [];
  const flagged = new Set();
  for (const wait of nodes) {
    const branch = wait.type === 'delay' ? (Number(wait.config?.duration_minutes) > WINDOW_MINUTES && 'always')
      : Number(wait.config?.timeout_minutes) > WINDOW_MINUTES && 'timeout';
    if (!branch) continue;
    const queue = (edgesByFromNode.get(wait.id) || []).filter((e) => e.condition_type === branch).map((e) => e.to_node_id);
    const seen = new Set();
    while (queue.length) {
      const node = nodeById.get(queue.shift());
      if (!node || seen.has(node.id)) continue;
      seen.add(node.id);
      if (FREE_FORM.has(node.type)) {
        if (flagged.has(node.id) || node.config?.window_template?.templateName) continue;
        const form = node.type === 'send_form' && node.config?.form_id ? await whatsappFlowsRepo.findById(db, clientId, node.config.form_id) : null;
        if (form?.template_name) continue;
        flagged.add(node.id);
        issues.push({
          nodeId: node.id, edgeId: null, code: 'window_closed_after_wait',
          message: 'A wait of more than 23 hours comes before this step, so the 24-hour window will have closed and it cannot be sent. Choose a template to send instead, or shorten the wait.',
        });
      } else if (PASS_THROUGH.has(node.type) && node.config?.kind !== 'human_handoff') {
        for (const e of edgesByFromNode.get(node.id) || []) queue.push(e.to_node_id);
      }
    }
  }
  return issues;
}

module.exports = { validateFlow, unknownVariableProblem, NOT_ON_INSTAGRAM };
