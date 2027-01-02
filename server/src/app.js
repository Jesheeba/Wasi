const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const { authLimiter, webhookLimiter, socialWebhookLimiter, apiLimiter } = require('./middleware/rateLimit');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');
const { apiV1NotFoundHandler, apiV1ErrorHandler } = require('./middleware/apiV1ErrorHandler');
const { requireClientAuth } = require('./middleware/requireClientAuth');
const partnerRoutes = require('./routes/partner');
const { requireClientOrTeamAuth } = require('./middleware/requireClientOrTeamAuth');
const { requireActiveSubscription } = require('./middleware/requireActiveSubscription');
const { requireAdminAuth } = require('./middleware/requireAdminAuth');
const { withTenantContext } = require('./middleware/tenantContext');

const healthRouter = require('./routes/health');
const authRouter = require('./routes/auth');
const authTeamRouter = require('./routes/authTeam');
const adminAuthRouter = require('./routes/adminAuth');
const clientsRouter = require('./routes/clients');
const contactsRouter = require('./routes/contacts');
const chatsRouter = require('./routes/chats');
const tagsRouter = require('./routes/tags');
const onboardingRouter = require('./routes/onboarding');
const metaWebhookRouter = require('./routes/metaWebhook');
const metaDataDeletionRouter = require('./routes/metaDataDeletion');
const socialWebhookRouter = require('./routes/socialWebhook');
const billingRouter = require('./routes/billing');
const razorpayWebhookRouter = require('./routes/razorpayWebhook');
const adminRouter = require('./routes/admin');
const broadcastsRouter = require('./routes/broadcasts');
const automationRulesRouter = require('./routes/automationRules');
const sequencesRouter = require('./routes/sequences');
const aiAgentRouter = require('./routes/aiAgent');
const setupAgentRouter = require('./routes/setupAgent');
const marketingConsentRouter = require('./routes/marketingConsent');
const { createBlog } = require('./routes/blog');
const automationFlowsRouter = require('./routes/automationFlows');
const templatesRouter = require('./routes/templates');
const supportTicketsRouter = require('./routes/supportTickets');
const analyticsRouter = require('./routes/analytics');
const integrationsRouter = require('./routes/integrations');
const googleSheetsRoutes = require('./routes/googleSheets');
const whatsappFlowsRouter = require('./routes/whatsappFlows');
const ecommerceRouter = require('./routes/ecommerce');
const wooWebhookRouter = require('./routes/wooWebhook');
const whatsappToolsRouter = require('./routes/whatsappTools');
const callsRouter = require('./routes/calls');
const flowsEndpointRouter = require('./routes/flowsEndpoint');
const adsRoutes = require('./routes/ads');
const leadAdsRoutes = require('./routes/leadAds');
const instagramRoutes = require('./routes/instagram');
const apiV1LeadsRouter = require('./routes/apiV1Leads');
const apiV1PagesRouter = require('./routes/apiV1Pages');
const teamMembersRouter = require('./routes/teamMembers');
const contactAttributesRouter = require('./routes/contactAttributes');
const paymentLinksRouter = require('./routes/paymentLinks');
const walletRouter = require('./routes/wallet');
const clientWebhookRouter = require('./routes/clientWebhook');
const apiKeysRouter = require('./routes/apiKeys');
const templateLibraryRouter = require('./routes/templateLibrary');
const contactListsRouter = require('./routes/contactLists');
const contactSegmentsRouter = require('./routes/contactSegments');
const cannedResponsesRouter = require('./routes/cannedResponses');
const apiV1MessagesRouter = require('./routes/apiV1Messages');
const apiV1TemplatesRouter = require('./routes/apiV1Templates');
const apiV1ConversationsRouter = require('./routes/apiV1Conversations');
const apiV1ContactsRouter = require('./routes/apiV1Contacts');
const apiV1AccountRouter = require('./routes/apiV1Account');
const apiV1SubscriptionsRouter = require('./routes/apiV1Subscriptions');
const apiV1AutomationRouter = require('./routes/apiV1Automation');
const conversationPricingRouter = require('./routes/conversationPricing');

// Same-origin static pages (this app.js, admin/, marketing/) never send an
// Origin header Express sees as cross-site, so this allowlist only matters
// for the split-origin local dev setup (`npm start` on :3000 hitting :4000)
// and any future separately-hosted frontend. No entry here = browser fetches
// from that origin are rejected; server-to-server calls (Meta/Razorpay
// webhooks, curl) have no Origin header and are always allowed through.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

const REPO_ROOT = path.join(__dirname, '..', '..');

function createApp() {
  const app = express();
  // Without this, express-rate-limit's default keyGenerator (req.ip) resolves
  // to the immediate socket peer - the proxy in front of us (ngrok locally,
  // Render's load balancer in production) - not the real client, so every
  // distinct caller shares one rate-limit bucket instead of getting their
  // own. `1` trusts exactly one hop of X-Forwarded-For, matching both of
  // those single-proxy setups.
  app.set('trust proxy', 1);
  // Cherry-picked from the unmerged origin/gap-fixes-a-e branch (see
  // CLAUDE.md Known Gaps for why only this piece, not the rest of that
  // branch, was brought in). CSP left off deliberately: the root/admin/
  // marketing static pages (no build step) rely on inline scripts/styles,
  // and a default CSP would break them without a real audit of every
  // inline block first - a separate, riskier follow-up. Every other helmet
  // default (HSTS, X-Content-Type-Options, X-Frame-Options, X-Powered-By
  // removal, etc.) is safe to enable immediately.
  //
  // crossOriginOpenerPolicy overridden 2026-09-07 - DO NOT REMOVE OR REVERT
  // TO HELMET'S DEFAULT ('same-origin'). This is the confirmed root cause of
  // a 4-day WhatsApp Embedded Signup outage (12+ real onboarding attempts
  // across multiple clients/browsers/machines, escalated to Meta support,
  // who confirmed our app config was correct - the actual bug was here the
  // whole time). This line was introduced 2026-08-29 (git log -S "helmet(" --
  // exactly one commit), squarely between the last confirmed successful
  // Coexistence connection (2026-08-24) and the first confirmed failure
  // (early September) - closing the "what changed" question definitively.
  // Mechanism, confirmed against MDN's own COOP reference: with the
  // default 'same-origin', a cross-origin popup this page opens (Meta's
  // FB.login() dialog, window.open() to facebook.com) is placed in a NEW
  // browsing context group - window.opener is severed from the popup's own
  // side, silently blocking every postMessage the popup tries to send back
  // (window.opener.postMessage(...) has nothing to send to). This explains
  // every symptom that made this look like a Meta-side issue: the popup
  // itself renders and completes normally (its own UI never touches
  // window.opener), while zero WA_EMBEDDED_SIGNUP postMessages ever arrive,
  // on every browser and machine, identically, because it's a header on
  // OUR origin, not anything account- or browser-specific.
  // 'same-origin-allow-popups' is MDN's own documented fix for this exact
  // class of integration ("when using a cross-origin service for OAuth or
  // payments") - it keeps this page cross-origin-isolated from things that
  // open IT, while still letting it retain window.opener with things IT
  // opens, which is exactly what Embedded Signup's popup needs.
  // Cross-Origin-Embedder-Policy and Cross-Origin-Resource-Policy were
  // checked and ruled out as contributing factors: COEP isn't sent by
  // helmet's defaults at all (confirmed via live response headers, not
  // assumed), and CORP governs only whether OTHER origins can load THIS
  // origin's subresources (images/scripts/fetches) - it has no effect on
  // window.open() or postMessage (confirmed against MDN's CORP reference)
  // - so leaving CORP at its default here is unrelated and safe.
  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    // helmet's default 'no-referrer' hid our address from Google, which then
    // refused "Continue with Google" ("origin is not allowed"). This sends
    // other sites our address only, never the page or its ?token=.
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }));
  // Captures raw bytes alongside the parsed body - needed to verify the
  // Razorpay and Meta webhook signatures, which are computed over the exact
  // raw payload.
  app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
  // Meta's data deletion callback posts as a URL-encoded form field
  // (`signed_request`), not JSON.
  app.use(express.urlencoded({ extended: false }));

  app.use('/health', healthRouter);

  // authLimiter is no longer applied blanket here - routes/auth.js applies
  // it per-route now, since GET /me (called on every page load to resume a
  // session) needs a much more generous limiter than /login /register do -
  // see rateLimit.js's sessionCheckLimiter for why.
  app.use('/api/auth', authRouter);
  // Team-member login/accept-invite (PLAN.md item 1) - issues its own JWT
  // type ('team_member'), no auth required to reach these two handlers
  // themselves, same as /api/auth's own /login and /register.
  app.use('/api/auth/team', authTeamRouter);
  app.use('/api/admin/auth', authLimiter, adminAuthRouter);

  // Tenant-scoped: real client JWT required. withTenantContext runs every
  // request inside its own transaction as the restricted `wasi_app` role
  // with app.current_client_id set (migration 013_tenant_isolation.js) -
  // RLS is the actual enforcement, this just makes the connection subject
  // to it.
  //
  // Two auth middlewares are deliberately in play here, not one (PLAN.md
  // item 1): requireClientAuth accepts ONLY a `type: 'client'` (owner) JWT -
  // a team_member token is rejected at the JWT-type check itself, before
  // any role logic runs. requireClientOrTeamAuth additionally accepts a
  // `type: 'team_member'` JWT, paired with requireRole(...) at each
  // individual route inside that router (never router-wide) to gate exactly
  // which team roles reach it. Routers kept on requireClientAuth
  // (onboarding, billing, wallet, client-webhook, api-keys, payment-links)
  // are the highest-blast-radius actions - Meta token, billing, wallet,
  // Hub API credentials, integration secrets - and stay unreachable by any
  // team-member role at all, including one titled Admin (a deliberate,
  // stricter-than-the-reference-spec choice, not an oversight).
  // requireActiveSubscription runs on every one of these EXCEPT billing -
  // a suspended client must still be able to pay their way out (see
  // build-docs/features/client-suspension-paywall.md). It reads
  // req.clientStatus, set by the auth middleware just before it, so it adds
  // no extra query.
  app.use('/api/contacts', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, contactsRouter);
  app.use('/api/chats', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, chatsRouter);
  app.use('/api/tags', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, tagsRouter);
  app.use('/api/onboarding', requireClientAuth, requireActiveSubscription, withTenantContext, onboardingRouter);
  app.use('/api/billing', requireClientAuth, withTenantContext, billingRouter);
  // Connect with Wasi (build-docs/features/partner-connect.md): the public part
  // (connect-link lookup, the partner server's code exchange) needs no session.
  app.use('/api/partner', partnerRoutes.publicRouter);
  app.use('/api/partner', requireClientOrTeamAuth, partnerRoutes.router);
  app.use('/api/broadcasts', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, broadcastsRouter);
  app.use('/api/contact-lists', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, contactListsRouter);
  app.use('/api/contact-segments', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, contactSegmentsRouter);
  app.use('/api/automation-rules', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, automationRulesRouter);
  app.use('/api/sequences', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, sequencesRouter);
  app.use('/api/ai-agent', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, aiAgentRouter);
  app.use('/api/setup-agent', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, setupAgentRouter);
  app.use('/api/marketing-consent', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, marketingConsentRouter);
  app.use('/api/automation-flows', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, automationFlowsRouter);
  app.use('/api/templates', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, templatesRouter);
  app.use('/api/support-tickets', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, supportTicketsRouter);
  app.use('/api/analytics', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, analyticsRouter);
  app.use('/api/integrations', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, integrationsRouter);
  app.use('/api/whatsapp-flows', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, whatsappFlowsRouter);
  app.use('/api/ecommerce', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, ecommerceRouter);
  app.use('/api/whatsapp-tools', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, whatsappToolsRouter);
  app.use('/api/calls', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, callsRouter);
  // The ads sign-in callback is a public browser redirect from Meta (signed state), so it is mounted before the authenticated /api/ads routes.
  app.use('/api/ads/callback', webhookLimiter, adsRoutes.callbackRouter);
  app.use('/api/lead-ads/callback', webhookLimiter, leadAdsRoutes.callbackRouter);
  app.use('/api/lead-ads', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, leadAdsRoutes.router);
  app.use('/api/instagram/callback', webhookLimiter, instagramRoutes.callbackRouter);
  app.use('/api/instagram', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, instagramRoutes.router);
  app.use('/api/google-sheets/callback', webhookLimiter, googleSheetsRoutes.callbackRouter);
  app.use('/api/google-sheets', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, googleSheetsRoutes.router);
  app.use('/api/ads', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, adsRoutes.router);
  app.use('/api/team-members', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, teamMembersRouter);
  app.use('/api/contact-attributes', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, contactAttributesRouter);
  app.use('/api/payment-links', requireClientAuth, requireActiveSubscription, withTenantContext, paymentLinksRouter);
  app.use('/api/wallet', requireClientAuth, requireActiveSubscription, withTenantContext, walletRouter);
  app.use('/api/client-webhook', requireClientAuth, requireActiveSubscription, withTenantContext, clientWebhookRouter);
  app.use('/api/api-keys', requireClientAuth, requireActiveSubscription, withTenantContext, apiKeysRouter);
  app.use('/api/template-library', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, templateLibraryRouter);
  app.use('/api/canned-responses', requireClientOrTeamAuth, requireActiveSubscription, withTenantContext, cannedResponsesRouter);

  // Meta calls these directly (no client JWT available).
  app.use('/webhooks/meta/data-deletion', webhookLimiter, metaDataDeletionRouter);
  // Social Meta app (Lead Ads + Instagram): its own URL and secret, so the
  // WhatsApp webhook below never sees or verifies these deliveries.
  app.use('/webhooks/meta-social', socialWebhookLimiter, socialWebhookRouter);
  app.use('/webhooks/meta', webhookLimiter, metaWebhookRouter);
  app.use('/webhooks/razorpay', webhookLimiter, razorpayWebhookRouter);
  app.use('/webhooks/woocommerce', webhookLimiter, wooWebhookRouter);
  app.use('/webhooks/flows', webhookLimiter, flowsEndpointRouter);

  // Admin-only: internal team, gated by admin JWT.
  app.use('/api/clients', requireAdminAuth(), clientsRouter);
  // Mounted before the broader /api/admin below - Express matches in
  // registration order, and this is the more specific prefix.
  app.use('/api/admin/conversation-pricing', requireAdminAuth(), conversationPricingRouter);
  app.use('/api/book-demo', require('./routes/salesPublic'));
  app.use('/api/admin-calendar/callback', webhookLimiter, require('./routes/salesLeads').callbackRouter);
  app.use('/api/admin/sales-leads', requireAdminAuth(), require('./routes/salesLeads'));
  app.use('/api/admin', requireAdminAuth(), adminRouter);

  // Hub API (build plan Phase 5): other Sirah applications, authenticated by
  // a Wasi-issued API key (requireApiKey), not a client JWT - always the
  // privileged connection, see middleware/requireApiKey.js.
  app.use('/api/v1/messages', apiLimiter, apiV1MessagesRouter);
  app.use('/api/v1/templates', apiLimiter, apiV1TemplatesRouter);
  app.use('/api/v1/conversations', apiLimiter, apiV1ConversationsRouter);
  app.use('/api/v1/contacts', apiLimiter, apiV1ContactsRouter);
  app.use('/api/v1/leads', apiLimiter, apiV1LeadsRouter);
  app.use('/api/v1/pages', apiLimiter, apiV1PagesRouter);
  app.use('/api/v1/account', apiLimiter, apiV1AccountRouter);
  // Zapier REST Hook subscribe/unsubscribe (build plan Phase 4) - same Hub
  // API shape as the five routers above, not a client-facing resource.
  app.use('/api/v1/subscriptions', apiLimiter, apiV1SubscriptionsRouter);
  // Switch automation rules/flows on and off from outside Wasi.
  app.use('/api/v1/automation', apiLimiter, apiV1AutomationRouter);
  // Catches unmatched /api/v1/* paths and any error thrown inside the six
  // routers above (Zod validation, Postgres constraint violations, an
  // uncaught error) - both in the {error: {code, message}} shape, before
  // falling through to the app-wide handlers below, which stay on the old
  // {error: 'string'} shape for every other route in this app.
  app.use('/api/v1', apiV1NotFoundHandler);
  app.use('/api/v1', apiV1ErrorHandler);

  // Static frontends (no build step) - mounted explicitly by directory
  // rather than serving the whole repo root, so server/.env, node_modules,
  // etc. are never reachable over HTTP even by path-guessing.
  //
  // The public domain root is the marketing landing page, not the CRM app -
  // a first-time visitor to wasi.sirahagents.com should see the pitch, not
  // an unauthenticated app shell. The CRM app itself (this same root
  // index.html/app.js) is reachable at /app; marketing's own "Log in" links
  // point there (marketing/index.html, marketing/signup.html).
  app.get('/', (req, res) => res.sendFile(path.join(REPO_ROOT, 'marketing', 'index.html')));
  // Search and AI-answer-engine files (build-docs/features/seo-aeo.md). Served
  // from marketing/seo/ at the root paths crawlers look for. The IndexNow key
  // file lets us notify Bing/Yandex of changed URLs; it is a public ownership
  // proof, not a secret.
  const SEO_DIR = path.join(REPO_ROOT, 'marketing', 'seo');
  app.get('/robots.txt', (req, res) => res.type('text/plain').sendFile(path.join(SEO_DIR, 'robots.txt')));
  // Blog + template pages (build-docs/features/blog-site.md). The sitemap is the
  // static marketing/seo/sitemap.xml plus every released post and template page.
  const blog = createBlog({ distDir: path.join(REPO_ROOT, 'blog', 'dist'), staticSitemapFile: path.join(SEO_DIR, 'sitemap.xml') });
  app.get('/sitemap.xml', blog.sitemap);
  app.use(blog.router);
  app.get('/llms.txt', (req, res) => res.type('text/plain').sendFile(path.join(SEO_DIR, 'llms.txt')));
  app.get('/dc70f954122d4687b16109d54191de3a.txt', (req, res) => res.type('text/plain').sendFile(path.join(SEO_DIR, 'indexnow-key.txt')));
  // Google Search Console ownership files (URL-prefix property https://wasi.sirahagents.com/),
  // one per verified Google account. Keep them: removing one unverifies that account.
  const GOOGLE_VERIFY = new Set(['googleaf8086af7d959fad', 'google8e3af917605c766e']);
  app.get(/^\/(google[a-f0-9]{16})\.html$/, (req, res, next) => {
    const name = req.params[0];
    if (!GOOGLE_VERIFY.has(name)) return next();
    res.type('text/html').send(`google-site-verification: ${name}.html`);
  });
  // Public API reference (build-docs/features/public-api-docs.md) - no auth.
  // Bare /api is where developers guess first - send them to the docs.
  app.get(['/api', '/api/'], (req, res) => res.redirect(302, '/developers'));
  // MCP server tarball, packed from mcp-server/ by the Dockerfile's mcp-pack
  // stage. Served from our own domain because the npm name is unclaimed.
  app.use('/downloads', express.static(path.join(REPO_ROOT, 'downloads')));
  app.get(['/developers', '/developers/', '/docs', '/docs/api'], (req, res) => res.sendFile(path.join(REPO_ROOT, 'marketing', 'developers.html')));
  // Guide for clients: Instagram automation and its rules (build-docs/features/instagram-guide-page.md).
  app.get(['/guides/instagram', '/guides/instagram/'], (req, res) => res.sendFile(path.join(REPO_ROOT, 'marketing', 'instagram-guide.html')));
  app.get(['/app', '/app/', '/app/index.html'], (req, res) => res.sendFile(path.join(REPO_ROOT, 'index.html')));
  app.get('/index.html', (req, res) => res.sendFile(path.join(REPO_ROOT, 'index.html')));
  app.get('/index.css', (req, res) => res.sendFile(path.join(REPO_ROOT, 'index.css')));
  app.get('/breakpoints.css', (req, res) => res.sendFile(path.join(REPO_ROOT, 'breakpoints.css')));
  app.get('/design-system.css', (req, res) => res.sendFile(path.join(REPO_ROOT, 'design-system.css')));
  app.get('/app.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'app.js')));
  app.get('/charts.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'charts.js')));
  // Draws the QR code of an Instagram link in the browser (MIT, qrcode-generator).
  app.get('/qrcode.js', (req, res) => res.sendFile(require.resolve('qrcode-generator')));
  app.get('/ig-automations.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'ig-automations.js')));
  app.get('/ig-comments.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'ig-comments.js')));
  app.get('/help-content.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'help-content.js')));
  app.get('/embeddedSignup.js', (req, res) => res.sendFile(path.join(REPO_ROOT, 'embeddedSignup.js')));
  // The Razorpay payment window loads our logo from its own site.
  app.use('/img', (req, res, next) => { res.set('Cross-Origin-Resource-Policy', 'cross-origin'); next(); }, express.static(path.join(REPO_ROOT, 'img')));
  // Served as-is from its real location (server/src/utils/, not a
  // frontend-owned file) so the Create/Edit Template modal's live "flag
  // while typing" validation (app.js) runs the EXACT same functions
  // routes/templates.js's validateStandardTemplateFields calls at submit
  // time - one source of truth, not a hand-duplicated client-side copy
  // that can drift. Safe to serve raw: pure validation logic, no secrets,
  // no server-only code path.
  app.get('/templateParams.js', (req, res) => res.sendFile(path.join(__dirname, 'utils', 'templateParams.js')));
  // Same static-asset pattern as templateParams.js immediately above -
  // consent hardening Phase 2's shared opt-in confirmation wording (see
  // consentStatement.js's own module comment).
  app.get('/consentStatement.js', (req, res) => res.sendFile(path.join(__dirname, 'utils', 'consentStatement.js')));
  // The Instagram automation Test: the server's own matching (utils/igMatch.js), which needs
  // optOutKeywords.js loaded first.
  app.get('/optOutKeywords.js', (req, res) => res.sendFile(path.join(__dirname, 'utils', 'optOutKeywords.js')));
  app.get('/igMatch.js', (req, res) => res.sendFile(path.join(__dirname, 'utils', 'igMatch.js')));
  // Same static-asset pattern again - the "why can't my client send" banner
  // (root CRM app) and admin's client-detail view both need the exact same
  // plain-English mapping of a Meta sendability error code, not two
  // hand-written copies that can drift apart. See sendabilityMessages.js's
  // own module comment.
  app.get('/sendabilityMessages.js', (req, res) => res.sendFile(path.join(__dirname, 'utils', 'sendabilityMessages.js')));
  // PDFs sent on Instagram open here (instagram-comment-rule-files.md) - no login.
  app.use('/f', require('./routes/publicFile').router);
  // Counted links in Instagram messages (instagram-link-clicks.md) - no login.
  app.use('/l', require('./services/igLinks').router);
  app.use('/marketing', express.static(path.join(REPO_ROOT, 'marketing')));
  app.use('/admin', express.static(path.join(REPO_ROOT, 'admin')));
  // Style guide (pro-redesign-program phase 1): static, no data, no auth.
  app.use('/design', express.static(path.join(REPO_ROOT, 'design')));
  // Postman collection + environment template for the admin panel's API
  // Guide view to link to directly - static files, no auth needed (no
  // secrets in them, placeholders only; see postman/README.md).
  app.use('/postman', express.static(path.join(REPO_ROOT, 'postman')));
  // Stage 1 spike (flow-editor/) - the one build-step exception in this
  // repo, served from its own path exactly like marketing/admin above, not
  // injected into index.html/app.js's existing load path. Built by the
  // Dockerfile's separate flow-editor-build stage; this directory won't
  // exist until that runs (`npm run build` inside flow-editor/), so it's
  // absent in a plain `git clone` - expected, not a bug.
  app.use('/flow-editor', express.static(path.join(REPO_ROOT, 'flow-editor/dist')));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
