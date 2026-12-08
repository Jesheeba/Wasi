// Who may place WhatsApp calls or ask a customer for call permission
// (build-docs/features/whatsapp-calling-phase2.md, owner decision
// 2026-12-08): calls the business places are charged by Meta, so the Owner,
// Admins and Managers may; Agents only when the account's switch
// (wabas.calling_agents_can_call, Settings > WhatsApp > Voice calls) is on.
function canPlaceCalls(req, waba) {
  if (['Owner', 'Admin', 'Manager'].includes(req.actorRole)) return true;
  return req.actorRole === 'Agent' && waba?.calling_agents_can_call === true;
}

const NOT_ALLOWED = 'Your role cannot place calls. An Owner or Admin can let Agents call in Settings > WhatsApp > Voice calls.';

module.exports = { canPlaceCalls, NOT_ALLOWED };
