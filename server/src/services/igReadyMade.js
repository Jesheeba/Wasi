// Ready-made Instagram flows (build-docs/features/instagram-ready-made.md): the person
// fills in a short form and gets a working flow. One shape for both kinds:
//   intro -> question with buttons -> (answer for that button) -> WhatsApp number -> thanks -> team
// It starts with text because a flow started by a comment must (one text-only private reply).
// The flow is active but does nothing until a rule starts it.
const automationFlowsRepo = require('../repositories/automationFlowsRepo');
const flowNodesRepo = require('../repositories/flowNodesRepo');
const flowEdgesRepo = require('../repositories/flowEdgesRepo');
const { validateFlow } = require('./flowValidation');
const { layout } = require('./aiFlowBuilder');

const KINDS = {
  fees: { name: 'Fees enquiry', team: 'New fees enquiry on Instagram. The number and choice are in this chat.' },
  demo: { name: 'Demo request', team: 'New demo request on Instagram. Confirm the time with them.' },
};

function graph(b) {
  const nodes = [
    { key: 'intro', type: 'send_text', config: { body: b.intro } },
    { key: 'ask', type: 'send_interactive_buttons', config: { body: b.question, buttons: b.options.map((o, i) => ({ id: `opt_${i + 1}`, title: o.title })) } },
    ...b.options.flatMap((o, i) => (o.text ? [{ key: `answer${i}`, type: 'send_text', config: { body: o.text } }] : [])),
    { key: 'number', type: 'ask_whatsapp_number', config: { body: b.numberText } },
    { key: 'thanks', type: 'send_text', config: { body: b.thanks } },
    { key: 'team', type: 'notify_team', config: { message: KINDS[b.kind].team } },
    { key: 'end', type: 'end', config: {} },
  ];
  const edge = (from, to, condition_type = 'always', condition_value) => ({ from, to, condition_type, condition_value });
  const edges = [
    edge('intro', 'ask'),
    ...b.options.flatMap((o, i) => (o.text
      ? [edge('ask', `answer${i}`, 'button_id', `opt_${i + 1}`), edge(`answer${i}`, 'number')]
      : [edge('ask', 'number', 'button_id', `opt_${i + 1}`)])),
    edge('ask', 'number', 'default'), // typed something else: still get to a person
    edge('number', 'thanks'), edge('thanks', 'team'), edge('team', 'end'),
  ];
  return { entry: 'intro', nodes, edges };
}

// On the caller's transaction. Returns { id, name }.
async function create(db, clientId, b) {
  const g = graph(b);
  const flow = await automationFlowsRepo.create(db, clientId, { name: KINDS[b.kind].name, channel: 'instagram' });
  const at = layout(g);
  const ids = {};
  for (const n of g.nodes) ids[n.key] = (await flowNodesRepo.create(db, clientId, flow.id, { type: n.type, config: n.config, position: at.get(n.key) })).id;
  for (const [priority, e] of g.edges.entries()) {
    await flowEdgesRepo.create(db, clientId, flow.id, { from_node_id: ids[e.from], to_node_id: ids[e.to], condition_type: e.condition_type, condition_value: e.condition_value, priority });
  }
  await automationFlowsRepo.update(db, clientId, flow.id, { entry_node_id: ids.intro });
  const issues = await validateFlow(db, clientId, await flowNodesRepo.listByFlowId(db, clientId, flow.id), await flowEdgesRepo.listByFlowId(db, clientId, flow.id), 'instagram');
  // Only a mistake in graph() gets here: a throw is a 500, which rolls the transaction back.
  if (issues.length) throw new Error(`Ready-made flow is not valid: ${issues.map((i) => i.message).join(' ')}`);
  await automationFlowsRepo.update(db, clientId, flow.id, { status: 'active' });
  return { id: flow.id, name: flow.name };
}

module.exports = { create, KINDS };
