// Shared harness for the automation fix-plan tests (build-docs/features/
// automation-fix-plan.md). A throwaway embedded Postgres with every migration,
// the real app on an ephemeral port, one registered client with a connected
// WABA, and the real webhook -> flowEngine -> automationEngine path.
// messagingService.sendChatMessage is replaced so nothing ever reaches Meta:
// each send is recorded in `sends` and stored as an outbound message row.
const crypto = require('crypto');
const { startEmbeddedPostgres } = require('./embeddedPostgres');

const APP_SECRET = 'test-meta-app-secret';
const realFetch = global.fetch;

async function startHarness(tag) {
  const stamp = Date.now();
  const h = { sends: [], stamp, realFetch, waba: `test_waba_${tag}_${stamp}` };
  h.pgServer = await startEmbeddedPostgres();
  Object.assign(process.env, {
    DATABASE_URL: h.pgServer.url, TEST_DATABASE_URL: h.pgServer.url,
    JWT_SECRET: process.env.JWT_SECRET || 'test-jwt-secret', SERVER_SECRET: process.env.SERVER_SECRET || 'test-server-secret',
    META_APP_SECRET: APP_SECRET,
  });
  // Any Graph call that slips past the send stub answers success, never the network.
  global.fetch = async (url, opts) => (String(url).includes('graph.facebook.com')
    ? { ok: true, status: 200, json: async () => ({ success: true }), text: async () => '{"success":true}' }
    : realFetch(url, opts));
  const { createApp } = require('../../src/app');
  h.pool = require('../../src/db/pool').pool;
  h.messagingService = require('../../src/services/messagingService');
  h.flowEngine = require('../../src/services/flowEngine');
  h.flowRunner = require('../../src/services/flowRunner');
  h.realSend = h.messagingService.sendChatMessage;
  h.messagingService.sendChatMessage = async (db, clientId, chat, m) => {
    h.sends.push({ chatId: chat.id, ...m });
    return (await db.query(
      "insert into messages (client_id, chat_id, direction, body, status, sent_at) values ($1, $2, 'out', $3, 'sent', now()) returning *",
      [clientId, chat.id, m.body || m.templateName || m.type]
    )).rows[0];
  };

  h.server = createApp().listen(0);
  await new Promise((r) => h.server.once('listening', r));
  h.base = `http://127.0.0.1:${h.server.address().port}`;
  const reg = await (await realFetch(`${h.base}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ businessName: `Automation ${tag}`, email: `auto-${tag}-${stamp}@wasi.local`, password: 'test-suite-password-12345' }),
  })).json();
  h.clientId = reg.client.id; h.token = reg.token;
  await h.pool.query("update clients set status = 'active' where id = $1", [h.clientId]);
  await h.pool.query("insert into wabas (client_id, waba_id, status) values ($1, $2, 'connected')", [h.clientId, h.waba]);

  h.one = async (sql, params) => (await h.pool.query(sql, params)).rows[0];
  h.all = async (sql, params) => (await h.pool.query(sql, params)).rows;
  h.api = (path, opts = {}) => realFetch(`${h.base}${path}`, {
    ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${h.token}`, ...(opts.headers || {}) },
  });

  // A fresh phone per test keeps runs and consent apart.
  let n = 0;
  h.newPhone = () => `9190${String(stamp).slice(-6)}${String(n += 1).padStart(2, '0')}`;

  // Posts one inbound WhatsApp message through the real signed webhook.
  // m: a string (text) or { buttonId, buttonTitle } (a button tap).
  h.inbound = async (phone, m) => {
    const message = typeof m === 'string'
      ? { type: 'text', text: { body: m } }
      : { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: m.buttonId, title: m.buttonTitle } } };
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: h.waba, changes: [{ field: 'messages', value: {
        messaging_product: 'whatsapp', metadata: { display_phone_number: '917339561631', phone_number_id: `pn_${h.waba}` },
        contacts: [{ wa_id: phone, profile: { name: 'Test customer' } }],
        messages: [{ from: phone, id: `wamid.${crypto.randomUUID()}`, timestamp: String(Math.floor(Date.now() / 1000)), ...message }],
      } }] }],
    });
    const res = await realFetch(`${h.base}/webhooks/meta`, {
      method: 'POST', body,
      headers: { 'Content-Type': 'application/json', 'x-hub-signature-256': `sha256=${crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex')}` },
    });
    if (res.status !== 200) throw new Error(`webhook answered ${res.status}`);
  };

  // Builds an active flow. nodes: { key: { type, config } }; edges:
  // [fromKey, toKey, conditionType, conditionValue]. The first node is the entry.
  h.buildFlow = async (name, nodes, edges = [], { status = 'active', channel } = {}) => {
    const flow = await h.one(
      `insert into automation_flows (client_id, name, status${channel ? ', channel' : ''}) values ($1, $2, $3${channel ? ', $4' : ''}) returning *`,
      channel ? [h.clientId, name, status, channel] : [h.clientId, name, status]
    );
    const ids = {};
    for (const [key, node] of Object.entries(nodes)) {
      ids[key] = (await h.one(
        'insert into flow_nodes (flow_id, client_id, type, config) values ($1, $2, $3, $4) returning id',
        [flow.id, h.clientId, node.type, JSON.stringify(node.config || {})]
      )).id;
    }
    for (const [from, to, type, value] of edges) {
      await h.pool.query(
        'insert into flow_edges (flow_id, client_id, from_node_id, to_node_id, condition_type, condition_value) values ($1, $2, $3, $4, $5, $6)',
        [flow.id, h.clientId, ids[from], ids[to], type, value ?? null]
      );
    }
    await h.pool.query('update automation_flows set entry_node_id = $1 where id = $2', [ids[Object.keys(nodes)[0]], flow.id]);
    return { id: flow.id, nodes: ids };
  };

  h.rule = async (trigger, { action = null, flowId = null, matchMode = 'whole_word', status = 'Enabled' } = {}) => (await h.one(
    `insert into automation_rules (client_id, title, trigger, action, flow_id, match_mode, status)
     values ($1, $2, $3, $4, $5, $6, $7) returning *`,
    [h.clientId, `rule ${trigger}`, trigger, action, flowId, matchMode, status]
  ));

  h.contact = (phone) => h.one('select * from contacts where client_id = $1 and phone = $2', [h.clientId, phone]);
  h.run = async (phone) => {
    const c = await h.contact(phone);
    return c ? h.one('select * from contact_flow_state where contact_id = $1 order by created_at desc limit 1', [c.id]) : null;
  };
  h.events = async (phone) => {
    const c = await h.contact(phone);
    return (await h.all('select event_type, detail from flow_events where contact_id = $1 order by created_at, id', [c.id]));
  };
  h.sentTo = async (phone) => {
    const c = await h.contact(phone);
    const chat = c && await h.one('select id from chats where client_id = $1 and contact_id = $2', [h.clientId, c.id]);
    return chat ? h.sends.filter((s) => s.chatId === chat.id).map((s) => s.body || s.templateName) : [];
  };
  // Makes a resting run due now and runs one flowRunner pass.
  h.makeDue = async (phone) => {
    const c = await h.contact(phone);
    await h.pool.query("update contact_flow_state set due_at = now() - interval '1 minute' where contact_id = $1 and status = 'active'", [c.id]);
    await h.flowRunner.tick();
  };

  h.stop = async () => {
    h.messagingService.sendChatMessage = h.realSend;
    global.fetch = realFetch;
    // Kept-alive test connections would otherwise hold server.close() open.
    if (h.server) { h.server.closeAllConnections?.(); await new Promise((r) => h.server.close(r)); }
    await h.pool?.end().catch(() => {});
    if (h.pgServer) await h.pgServer.stop();
  };
  return h;
}

module.exports = { startHarness };
