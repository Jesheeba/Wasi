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
};

export const FLOW_EDGE_TYPE_LABELS = {
  always: 'Always',
  button_id: 'Button tapped',
  keyword: 'Keyword match',
  default: 'Default (fallback)',
  timeout: 'Timeout',
};

// Edge colours per condition type: distinguishable, harmonised with the WASI
// palette (green / blue / amber / red / grey, matching design-system.css).
export const CONDITION_COLORS = {
  button_id: 'var(--wf-edge-button-id)',
  keyword: 'var(--wf-edge-keyword)',
  default: 'var(--wf-edge-default)',
  timeout: 'var(--wf-edge-timeout)',
  always: 'var(--wf-edge-always)',
};

export const NODE_TYPE_LABELS = {
  send_text: 'Send Text',
  send_interactive_buttons: 'Send Buttons',
  send_template: 'Send Template',
  delay: 'Delay',
  action: 'Action',
  end: 'End',
  capture_reply: 'Capture Reply',
  send_form: 'Send Form',
};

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
  { paletteId: 'capture_reply', type: 'capture_reply', label: 'Capture Reply', defaultConfig: { body: '', attribute_id: '' } },
  { paletteId: 'send_form', type: 'send_form', label: 'Send Form', defaultConfig: { form_id: '', body: 'Please fill in this short form.', cta: 'Open form' } },
  { paletteId: 'end', type: 'end', label: 'End', defaultConfig: {} },
];

export function legalEdgeTypesFor(nodeType) {
  return FLOW_EDGE_TYPES_BY_NODE_TYPE[nodeType] || [];
}
