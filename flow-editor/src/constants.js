// Mirrors app.js's FLOW_EDGE_TYPES_BY_NODE_TYPE / FLOW_EDGE_TYPE_LABELS /
// FLOW_NODE_TYPE_LABELS exactly - same reasoning as that file's own
// comment: the server re-validates on POST .../edges regardless, this only
// drives what the UI offers so a legal-but-wrong-looking option is never
// shown. Kept as a literal duplicate rather than a shared import - the two
// projects (this one and app.js) deliberately don't share a build step.
export const FLOW_EDGE_TYPES_BY_NODE_TYPE = {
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

export const FLOW_EDGE_TYPE_LABELS = {
  always: 'Always',
  button_id: 'Button tapped',
  keyword: 'Keyword match',
  default: 'Default (fallback)',
  timeout: 'Timeout',
  true: 'Yes',
  false: 'No',
  path: 'Path',
  success: 'Succeeded',
  failure: 'Failed',
};

// Edge colours per condition type: distinguishable, harmonised with the WASI
// palette (green / blue / amber / red / grey, matching design-system.css).
export const CONDITION_COLORS = {
  button_id: 'var(--wf-edge-button-id)',
  keyword: 'var(--wf-edge-keyword)',
  default: 'var(--wf-edge-default)',
  timeout: 'var(--wf-edge-timeout)',
  always: 'var(--wf-edge-always)',
  true: 'var(--wf-edge-button-id)',
  false: 'var(--wf-edge-timeout)',
  path: 'var(--wf-edge-keyword)',
  success: 'var(--wf-edge-button-id)',
  failure: 'var(--wf-edge-timeout)',
};

// Condition step (mc-2) - mirrors server/src/utils/flowCondition.js OPS.
export const CONDITION_SUBJECTS = [['tag', 'Tag'], ['field', 'Contact field'], ['opt_in', 'Opt-in status'], ['time', 'Time (India)']];
export const CONDITION_OPS = {
  tag: [['has', 'has the tag'], ['has_not', "doesn't have the tag"]],
  field: [['is', 'is'], ['is_not', 'is not'], ['contains', 'contains'], ['gt', 'is greater than'], ['lt', 'is less than'], ['is_set', 'has a value'], ['is_empty', 'is empty']],
  opt_in: [['is', 'is'], ['is_not', 'is not']],
  time: [['inside', 'is inside'], ['outside', 'is outside']],
};
export const OPT_IN_STATUSES = [['opted_in', 'Opted in'], ['opted_out', 'Opted out'], ['unknown', 'Unknown']];
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Maps a source handle id to the edge it creates, and back.
export function edgeFromHandle(handleId) {
  const h = handleId || '';
  if (h.startsWith('button-')) return { condition_type: 'button_id', condition_value: h.replace('button-', '') };
  if (h.startsWith('path-')) return { condition_type: 'path', condition_value: h.replace('path-', '') };
  if (h === 'cond-true') return { condition_type: 'true' };
  if (h === 'http-success') return { condition_type: 'success' };
  if (h === 'http-failure') return { condition_type: 'failure' };
  if (h === 'default') return { condition_type: 'default' };
  if (h === 'cond-false') return { condition_type: 'false' };
  return { condition_type: 'always' };
}
export function handleFromEdge(edge) {
  if (edge.condition_type === 'button_id') return `button-${edge.condition_value}`;
  if (edge.condition_type === 'path') return `path-${edge.condition_value}`;
  if (edge.condition_type === 'true' || edge.condition_type === 'false') return `cond-${edge.condition_type}`;
  if (edge.condition_type === 'success' || edge.condition_type === 'failure') return `http-${edge.condition_type}`;
  if (edge.condition_type === 'default') return 'default';
  return 'always';
}

export const NODE_TYPE_LABELS = {
  send_text: 'Send Text',
  send_interactive_buttons: 'Send Buttons',
  send_template: 'Send Template',
  delay: 'Delay',
  action: 'Action',
  end: 'End',
  capture_reply: 'Capture Reply',
  send_form: 'Send Form',
  condition: 'Condition',
  send_media: 'Send Media',
  send_list: 'Send List',
  randomizer: 'Randomizer',
  go_to_flow: 'Go to Flow',
  notify_team: 'Notify Team',
  http_request: 'Webhook',
  ask_whatsapp_number: 'Ask for WhatsApp number',
  ai_step: 'AI step',
};
// "Ask for WhatsApp number" can ask for an email instead (config.collect).
export const nodeLabelOf = (n) => (n?.config?.collect === 'email' ? 'Ask for email' : NODE_TYPE_LABELS[n?.type]);

// Palette entries - one per creatable node shape. 'action' nodes carry a
// config.kind (add_tag/remove_tag/set_field/clear_field/set_opt_in/human_handoff, see flowEngine.js's
// executeAction); the palette exposes each kind as its own button so
// picking one also fixes the kind, rather than a node-type dropdown
// followed by a second kind dropdown.
export const PALETTE_ITEMS = [
  { paletteId: 'send_text', type: 'send_text', label: 'Send Text', defaultConfig: { body: '' } },
  { paletteId: 'send_interactive_buttons', type: 'send_interactive_buttons', label: 'Send Buttons', defaultConfig: { body: '', buttons: [] } },
  { paletteId: 'send_template', type: 'send_template', label: 'Send Template', defaultConfig: { templateName: '' } },
  { paletteId: 'delay', type: 'delay', label: 'Delay', defaultConfig: { duration_minutes: 5 } },
  { paletteId: 'add_tag', type: 'action', label: 'Add Tag', defaultConfig: { kind: 'add_tag', tag_id: '' } },
  { paletteId: 'remove_tag', type: 'action', label: 'Remove Tag', defaultConfig: { kind: 'remove_tag', tag_id: '' } },
  { paletteId: 'set_field', type: 'action', label: 'Set Contact Field', defaultConfig: { kind: 'set_field', attribute_id: '', value: '' } },
  { paletteId: 'clear_field', type: 'action', label: 'Clear Contact Field', defaultConfig: { kind: 'clear_field', attribute_id: '' } },
  { paletteId: 'set_opt_in', type: 'action', label: 'Set Opt-In', defaultConfig: { kind: 'set_opt_in', opt_in_event: 'opted_in' } },
  { paletteId: 'human_handoff', type: 'action', label: 'Hand Off to Human', defaultConfig: { kind: 'human_handoff' } },
  { paletteId: 'subscribe_sequence', type: 'action', label: 'Add to Sequence', defaultConfig: { kind: 'subscribe_sequence', sequence_id: '' } },
  { paletteId: 'unsubscribe_sequence', type: 'action', label: 'Remove from Sequence', defaultConfig: { kind: 'unsubscribe_sequence', sequence_id: '' } },
  { paletteId: 'capture_reply', type: 'capture_reply', label: 'Capture Reply', defaultConfig: { body: '', attribute_id: '' } },
  { paletteId: 'ask_whatsapp_number', type: 'ask_whatsapp_number', label: 'Ask for WhatsApp number', defaultConfig: { body: "What's your WhatsApp number? Please include the country code, for example +91 98765 43210." } },
  { paletteId: 'ask_email', type: 'ask_whatsapp_number', label: 'Ask for email', defaultConfig: { collect: 'email', body: 'What is your email address? I will send the details right after.' } },
  { paletteId: 'send_form', type: 'send_form', label: 'Send Form', defaultConfig: { form_id: '', body: 'Please fill in this short form.', cta: 'Open form' } },
  { paletteId: 'condition', type: 'condition', label: 'Condition', defaultConfig: { match: 'all', rules: [{ subject: 'tag', op: 'has', ref: '' }] } },
  { paletteId: 'send_media', type: 'send_media', label: 'Send Media', defaultConfig: { media_type: 'image', media_url: '' } },
  { paletteId: 'send_list', type: 'send_list', label: 'Send List', defaultConfig: { body: '', button: 'See options', rows: [] } },
  { paletteId: 'randomizer', type: 'randomizer', label: 'Randomizer', defaultConfig: { paths: [{ id: 'path_1', label: 'A', weight: 50 }, { id: 'path_2', label: 'B', weight: 50 }] } },
  { paletteId: 'go_to_flow', type: 'go_to_flow', label: 'Go to Flow', defaultConfig: { flow_id: '' } },
  { paletteId: 'notify_team', type: 'notify_team', label: 'Notify Team', defaultConfig: { message: '' } },
  { paletteId: 'http_request', type: 'http_request', label: 'Webhook', defaultConfig: { method: 'POST', url: '', headers: [], body: '', save: [] } },
  { paletteId: 'ai_step', type: 'ai_step', label: 'AI step', defaultConfig: { mode: 'classify', paths: [{ id: 'outcome_1', label: '' }, { id: 'outcome_2', label: '' }] } },
  { paletteId: 'end', type: 'end', label: 'End', defaultConfig: {} },
];

// Steps Instagram cannot send (mc-6), and the Instagram-only step (mc-6b); the
// server refuses each on the other channel too.
const NOT_ON_INSTAGRAM = new Set(['send_template', 'send_form', 'send_list', 'set_opt_in', 'ai_step']);
const ONLY_ON_INSTAGRAM = new Set(['ask_whatsapp_number', 'ask_email']);
export function paletteFor(channel) {
  const hidden = channel === 'instagram' ? NOT_ON_INSTAGRAM : ONLY_ON_INSTAGRAM;
  return PALETTE_ITEMS.filter((p) => !hidden.has(p.paletteId));
}

export function legalEdgeTypesFor(nodeType) {
  return FLOW_EDGE_TYPES_BY_NODE_TYPE[nodeType] || [];
}
