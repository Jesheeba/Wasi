const { verifyToken } = require('../utils/auth');
const { pool } = require('../db/pool');

// Deliberately a SEPARATE middleware from requireClientAuth, not an
// extension of it - see PLAN.md item 1. requireClientAuth keeps accepting
// only `type: 'client'` and is left untouched on every router that should
// stay owner-only (onboarding, billing, wallet, client-webhook, api-keys,
// payment-links): a team_member token is rejected there at the JWT-type
// check itself, before any role logic ever runs. Only routers that should
// be reachable by SOME team-member role are switched to this middleware in
// app.js, each paired with requireRole(...) at the individual route level.
// Session invalidation (password reset item 3) - see requireAdminAuth.js's
// identical comment for the full reasoning. Checked against clients.
// token_version for an owner token, team_members.token_version (scoped to
// the token's own claimed client_id, so a team member can't be confused
// with a same-id row on some other client) for a team-member token.
async function requireClientOrTeamAuth(req, res, next) {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Missing bearer token' });
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  if (payload.type === 'client') {
    try {
      const { rows } = await pool.query('select token_version, status, whatsapp_enabled from clients where id = $1', [payload.sub]);
      const currentVersion = rows[0]?.token_version;
      if (currentVersion === undefined || (payload.tokenVersion ?? 0) !== currentVersion) {
        return res.status(401).json({ error: 'Invalid or expired token' });
      }
      req.clientStatus = rows[0].status;
      req.clientWhatsapp = rows[0].whatsapp_enabled;
    } catch (err) {
      return next(err);
    }
    req.clientId = payload.sub;
    req.actorType = 'owner';
    req.actorId = payload.sub;
    req.actorRole = 'Owner';
    return next();
  }

  if (payload.type === 'team_member') {
    try {
      // Joined to clients in one round trip - the owning CLIENT's status is
      // what gates a team member (a team member has no status of their
      // own), see requireActiveSubscription.js.
      const { rows } = await pool.query(
        `select tm.token_version, c.status as client_status, c.whatsapp_enabled
         from team_members tm join clients c on c.id = tm.client_id
         where tm.id = $1 and tm.client_id = $2`,
        [payload.sub, payload.clientId]
      );
      const currentVersion = rows[0]?.token_version;
      if (currentVersion === undefined || (payload.tokenVersion ?? 0) !== currentVersion) {
        return res.status(401).json({ error: 'Invalid or expired token' });
      }
      req.clientStatus = rows[0].client_status;
      req.clientWhatsapp = rows[0].whatsapp_enabled;
    } catch (err) {
      return next(err);
    }
    req.clientId = payload.clientId;
    req.actorType = 'team_member';
    req.actorId = payload.sub;
    req.actorRole = payload.role;
    return next();
  }

  return res.status(403).json({ error: 'Wrong token type' });
}

module.exports = { requireClientOrTeamAuth };
