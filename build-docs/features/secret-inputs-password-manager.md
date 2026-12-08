# Secret inputs vs the browser password manager

## Purpose
Chrome saved an OpenAI key from Settings > AI Assistant as the login password
for the account and autofilled it on the login page (found 2026-12-08). The
key then sits in the user's synced password store and can be sent to
`/api/auth/login` by mistake.

## Cause
Chrome ignores `autocomplete="off"` on `type="password"` and offers to save
any password field it sees submitted.

## Fix
- `#ai-key-input` and `#woo-key-cs` are `type="text"` with `.secret-input`
  (`-webkit-text-security: disc`, in `design-system.css`) plus
  `data-1p-ignore`, `data-lpignore`, `data-form-type="other"`.
- Login fields carry `autocomplete="username"` / `"current-password"`.
- Rule: never use `type="password"` for an API key or secret in the CRM.

## Impact map
`index.html` (two inputs, four login attributes), `design-system.css`. No JS,
API or DB change. Playwright `page.fill` in `aiAgentUI`/`woocommerceUI` tests
works the same on text inputs.

## Edge cases
- A browser without `-webkit-text-security` shows the key while typing (it is
  the user's own screen; the key is still cleared after save and never shown
  again).
- Credentials already saved wrongly stay in the browser until the user
  deletes them (MANUAL_TESTS #42).

## Acceptance
- Only the two login password inputs are `type="password"`.
- `server/test/secretInputsNoPasswordSave.test.js` passes.
