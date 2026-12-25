// Append-only, mirrors consentRepo's consent_events pattern - the audit
// trail for "what did this contact's flow do," read by the contact/chat
// detail view (stall visibility) and Stage 5's super-admin failures view.
// A WhatsApp run logs against its contact, an Instagram run (mc-6) against its
// conversation; exactly one is stored (migration 137). runId is contact_flow_state.id.
async function record(db, { clientId, contactId, igConversationId = null, runId = null, flowId, nodeId, eventType, detail }) {
  await db.query(
    `insert into flow_events (client_id, contact_id, ig_conversation_id, flow_id, node_id, event_type, detail, run_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [clientId, igConversationId ? null : contactId, igConversationId, flowId, nodeId || null, eventType, detail ? JSON.stringify(detail) : '{}', runId]
  );
}

module.exports = { record };
