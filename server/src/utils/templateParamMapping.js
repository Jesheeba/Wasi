// Resolves a template's {{named}} parameters to real per-contact values.
// Shared between broadcastRunner.js (the priority fix - a broadcast's
// param_mappings, set once at creation) and flowEngine.js (a send_template
// node's config.paramMappings) - same mapping shape, same resolution rules,
// so both places stay consistent rather than drifting into two slightly
// different implementations.
const metaClient = require('./metaClient');
const { extractPlaceholders } = require('./templateParams');
const { phoneOnly } = require('./waAddress');

// Pure - no DB, no network (server/test/broadcastParamMapping.test.js).
// `mappings` is { [paramName]: {source, field, attributeId, value} }, already
// validated complete against the template wherever mappings are authored
// (broadcast creation, flow node save) - this doesn't re-validate coverage,
// it just resolves whatever's there. An unresolvable entry (unknown source,
// a contact_field naming a field the contact doesn't have, or a
// contact_attribute id with no value for this contact) falls back to ''
// rather than throwing, so one bad mapping degrades a single recipient's
// message instead of failing the whole batch.
//
// `attributeValuesByAttributeId` ({ [attributeId]: value }) is optional and
// defaults to {} - broadcastRunner.js is the only caller that passes it
// (fetched per-recipient, only when the broadcast actually uses a
// contact_attribute mapping; see its own comment for the fetch-failure
// fallback). flowEngine.js's call site doesn't pass it, so a
// contact_attribute mapping on a flow's send_template node resolves to ''
// today, same as any other unresolvable case - flows don't need this
// capability yet, this just keeps that call site working unchanged.
function resolveParamValues(mappings, contact, attributeValuesByAttributeId = {}) {
  const resolved = {};
  for (const [name, mapping] of Object.entries(mappings || {})) {
    if (mapping.source === 'contact_field') {
      resolved[name] = phoneOnly(contact[mapping.field]);
    } else if (mapping.source === 'contact_attribute') {
      resolved[name] = attributeValuesByAttributeId[mapping.attributeId] || '';
    } else if (mapping.source === 'static') {
      resolved[name] = mapping.value || '';
    }
  }
  return resolved;
}

// Splits resolved param values into body vs header components - a
// template's body and header params are both named parameters in the same
// {{name}} syntax, but Meta sends them as separate component types
// (metaClient.buildNamedBodyComponents / buildNamedHeaderComponents).
function buildTemplateComponents(template, paramValues) {
  const bodyNames = new Set(extractPlaceholders(template.body).map((m) => m.name));
  const headerNames = template.header_type === 'TEXT' && template.header_content
    ? new Set(extractPlaceholders(template.header_content).map((m) => m.name))
    : new Set();

  const bodyValues = {};
  const headerValues = {};
  for (const [name, value] of Object.entries(paramValues)) {
    if (bodyNames.has(name)) bodyValues[name] = value;
    if (headerNames.has(name)) headerValues[name] = value;
  }

  return [
    ...metaClient.buildNamedHeaderComponents(headerValues),
    ...metaClient.buildNamedBodyComponents(bodyValues),
  ];
}

// Every {{param}} in the template's body, plus its header if it's a TEXT
// header with a variable - the two places a send actually needs a resolved
// value for (buildNamedBodyComponents / buildNamedHeaderComponents,
// metaClient.js). Deduped, since a repeated {{name}} only needs one mapping
// entry. Used by broadcasts and sequences (mc-5) before saving a mapping.
function requiredParamNames(template) {
  const names = extractPlaceholders(template.body).map((m) => m.name);
  if (template.header_type === 'TEXT' && template.header_content) {
    names.push(...extractPlaceholders(template.header_content).map((m) => m.name));
  }
  return [...new Set(names)];
}

module.exports = { resolveParamValues, buildTemplateComponents, requiredParamNames };
