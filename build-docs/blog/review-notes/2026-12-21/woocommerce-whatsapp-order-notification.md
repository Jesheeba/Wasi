# Notes: woocommerce-whatsapp-order-notification

## (a) Wasi product claims and where they were verified
- Status: CLAUDE.md feature table "WooCommerce order messages (Ecommerce page)": verified against a fake store and fake Meta, not yet tried with a real store. Post says "tested against a test store and a simulated Meta API, not yet with a live store". MANUAL_TESTS.md #2 still PENDING.
- Nav label "Ecommerce": index.html:308-311 (no "Soon" badge).
- "Store address", placeholder, "Connect store", hint "You'll be taken to your store to approve access...": index.html:1080-1086.
- "Use API keys instead", path text "WooCommerce > Settings > Advanced > REST API > Add key, with Read/Write permission", "Consumer key", "Consumer secret", "Connect with keys": index.html:1088-1096.
- Store address must start with https://: server/src/utils/publicUrl.js:37 ("The store address must start with https://").
- Role Owner/Admin/Manager: server/src/routes/ecommerce.js:17 requireRole('Admin','Manager') (Owner always passes).
- Two webhooks named "Wasi order.created" / "Wasi order.updated": server/src/services/wooClient.js createWebhook (name `Wasi ${topic}`), ecommerceService.js WEBHOOK_TOPICS.
- Signed webhooks, 401 on bad signature, answers 200 before sending: server/src/routes/wooWebhook.js:30-45; ecommerceService.verifySignature.
- "Order messages" table, columns When/Template/Status, buttons "Set up"/"Edit": index.html:1110-1118, app.js renderEcommerce (~14155-14165).
- Event labels "Order placed", "Status: pending|processing|on hold|completed|cancelled|refunded|failed": server/src/utils/wooOrders.js:6-10.
- Only approved Utility templates listed; Marketing refused: app.js openWooRuleDrawer (usable filter), ecommerceService.resolveRuleTemplate (error "Order messages must use a Utility template..."), drawer subtitle index.html:3328.
- "Template", "Fill each variable from the order", "Choose an order field", "Send this message", Save: index.html:3336-3348, app.js:14240.
- Order field list (full name, first name, order number, total, currency, status, items, date, payment method, shipping city): wooOrders.js ORDER_FIELDS lines 14-25.
- Auto-pick when variable name equals field key: app.js renderWooRuleVars (`fields.some((fl) => fl.key === v) ? v : ''`).
- order_total is a plain number formatted en-IN, no currency symbol (hence ₹ outside the variable): wooOrders.js fieldsFromOrder.
- Recent order events: last 50 (ecommerceRepo.listEvents limit 50), columns Order/Event/Customer/Result/When (index.html:1123-1127), results Sent/Skipped/No message set/Failed (app.js WOO_EVENT_STATUS ~14113), reason shown (e.detail).
- Each status at most once per order: wooOrders.triggerFor dedupe key `order:<id>:status:<status>`; ecommerceRepo.claimEvent.
- Order placed + Status: processing both send for a paid order: different dedupe keys (created vs status:processing), both rules independent.
- Phone: 10 digits (IN/blank country) or 0+10 get 91; 91+10 kept; + kept; non-IN without + and 10 digits skipped: wooOrders.normalizePhone.
- STOP'd contact skipped: ecommerceService.handleWooEvent (opt_in_status === 'opted_out').
- Plugin-added status -> no rule -> "No message set": triggerFor returns `status_<custom>`, findRule returns null -> finish('no_rule').
- No abandoned-cart messages: build-docs/features/woocommerce-integration.md "Out of scope".
- Failed reasons (template not approved, variable not mapped): handleWooEvent.

## (b) Platform facts NOT in facts.md, with official URLs
- https://woocommerce.com/document/managing-orders/order-statuses/ (read 2026-12-21):
  - Pending payment: "The order has been received, but no payment has been made."
  - Processing: "Payment has been received (paid), and the stock has been reduced."
  - Completed: "The order has been fulfilled and is complete."
  - On hold: "The order is awaiting payment confirmation. Stock is reduced, but you need to confirm payment."
  - Cancelled: "The order was cancelled by an admin or the customer."
  - Refunded: "An admin or shop manager has fully refunded the order's value after payment."
  - Failed: "The customer's payment failed or was declined, and no payment has been successfully made."
  - No "shipped" status listed; fulfilment: "This is the store owner's or warehouse's cue to ship the order and manually update the status to Completed."
- https://woocommerce.com/document/webhooks/ (read 2026-12-21):
  - Webhooks managed at "WooCommerce > Settings > Advanced > Webhooks."
  - Secret field generates a hash of each delivery, included in the request headers (header name/algorithm not stated on that page; post does not name them).
  - Responses outside 200-302 count as failures; "the seventh consecutive failed delivery disables the webhook" (default, filter woocommerce_max_webhook_delivery_failures).
- https://woocommerce.com/document/woocommerce-rest-api/ (read 2026-12-21):
  - Keys at "WooCommerce > Settings > Advanced > REST API"; permissions Read, Write, Read/Write.
  - "The Consumer Secret is shown only once."
  - Permalinks must be anything other than Plain before generating keys.

## (c) Unsure / for reviewers
- Utility rate ₹0.115 (facts.md section 2) quoted with "at the time of writing (December 2026)"; product-notes says never quote a Meta rupee price "as a Wasi fact" - it is quoted as Meta's list rate, citing Meta. Reviewer may prefer to drop the ₹207 worked figure.
- Did not mention Wasi's plan limit (3,000/month counts outbound sends incl. order messages) because product-notes says to ask the owner before explaining "conversations".
- Woo marked as not yet tried with a real store; the post says so in the setup section.
- Brand "Sanganer Threads" and "Meera" are invented examples, not clients.

## Review (agent review: fact, product, SEO; 2026-12-21)

Result: status set to ready; checker reports zero issues.

Changes made:
- Webhook failure rule re-read on woocommerce.com/document/webhooks: "By default in WooCommerce 11.4, the seventh consecutive failed delivery disables the webhook"; connection errors also count as failures. Body now says "At the time of writing (December 2026), its documentation says that by default the seventh failed delivery in a row disables the webhook", and adds connection errors.
- Order statuses page also lists Draft (temporary block-checkout record). Table intro now mentions it; key takeaway "core has seven statuses" replaced with "core has no Shipped status".
- Cost example recomputed. Original "three messages on each of 600 orders = ₹207" was wrong in substance (a cancelled order is not also shipped). Now: two messages per typical order, 1,200 x ₹0.115 = ₹138, each cancellation adds ₹0.115. Rate matches facts.md section 2 exactly; "before GST" changed to "before taxes" (facts.md: whether GST applies is not confirmed); inline link to Meta's pricing page added; added the facts.md-confirmed point that Utility is charged inside the 24h window since 1 Oct 2026 (also in FAQ).
- Sample value "#5310" changed to "5310", with a note that #, $ and % inside variables are a Meta rejection reason (facts.md section 6). Wasi's order_number field carries no "#".
- "Marketing ... needs stricter consent" removed (not in facts.md); kept "costs more per message".
- "a prepaid order gets both messages" softened to "can get both" (depends on how the gateway creates the order).
- Phone bullet made exact to wooOrders.normalizePhone: 91 is added only when billing country is India or blank.
- FAQ "WooCommerce itself does not send WhatsApp messages" (unsourced negative) reworded.
- Example brand marked "call it Sanganer Threads (an invented name)".
- Sources added: WhatsApp rate calculator, Meta template review, Meta template pausing. claims_to_check emptied.
- Kept the honest line that the connection has been tested against a test store and simulated Meta, not a live store.

Product checks (all matched code): nav "Ecommerce" (no Soon badge); Store address / Connect store / Use API keys instead / Consumer key / Consumer secret / Connect with keys (index.html 1080-1096); Owner/Admin/Manager (ecommerce.js requireRole); webhooks named "Wasi order.created"/"Wasi order.updated" (wooClient.createWebhook); Order messages table, Set up/Edit, trigger labels (wooOrders TRIGGERS); Utility + approved only (resolveRuleTemplate); "Fill each variable from the order", auto-pick by matching name, "Send this message", Save (index.html 3336-3348, app.js renderWooRuleVars); 10 order fields; Recent order events last 50 with Sent/Skipped/No message set/Failed and reason; once per order+status (triggerFor dedupe); STOP skip; custom status -> No message set; abandoned cart out of scope.

Platform facts used that are NOT in facts.md (all read 2026-12-21):
- https://woocommerce.com/document/webhooks/ : managed at WooCommerce > Settings > Advanced > Webhooks; secret generates a hash included in the request headers; 200-302 success, connection error or other code = failure; "By default in WooCommerce 11.4, the seventh consecutive failed delivery disables the webhook" (filter woocommerce_max_webhook_delivery_failures).
- https://woocommerce.com/document/managing-orders/order-statuses/ : the eight status descriptions incl. Draft; no Shipped status; "cue to ship the order and manually update the status to Completed".
- https://woocommerce.com/document/woocommerce-rest-api/ : keys at WooCommerce > Settings > Advanced > REST API; Read / Write / Read/Write; "The Consumer Secret is shown only once."; permalinks must be any option other than Plain.
