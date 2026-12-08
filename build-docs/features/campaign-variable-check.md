# Campaign variable check

Status: complete + verified locally 2026-12-08 (owner: "fix the logic");
live check pending (MANUAL_TESTS.md #37).

## Purpose
Campaign test1.4 (demo account, 8 contacts) sent "Hi 919092766740, your
appointment is scheduled for 919092766740": both variables were mapped to
Contact Phone. Every variable defaulted to Contact Name whatever it was
called, nothing questioned a mapping, and the review step listed the mapping
but never showed the resulting message. 586 sends in 90 days failed with
Meta 132000 (parameter mismatch), the same family of mistake.

## Behaviour
1. Smart default per variable (`templateParams.guessParamSource`):
   - a contact field with the same name (ignoring case, spaces, `_`) -> that
     Attribute (e.g. `appointment_time` <-> "Appointment time");
   - phone / mobile / whatsapp -> Contact Phone;
   - a person's name (`name`, `customer_name`, `first_name`...; not
     business/company/product/course/... names) -> Contact Name;
   - anything else -> Static Value, empty, so it must be filled in.
2. Live warning under each variable (`templateParams.paramMappingWarning`):
   Contact Phone on a non-phone variable, Contact Name on a variable that is
   not a person's name, or one Static value on a person's-name variable.
3. Review step: an example of the real message (first contact with a name,
   else labelled placeholders) and every warning.
4. Launch with warnings asks "Send anyway?" first; Cancel goes back.

## Impact map
- `server/src/utils/templateParams.js`: two new pure functions (served to the
  browser at `/templateParams.js`, also usable server-side). Existing
  functions unchanged.
- `app.js`: `renderNewCampaignParamMappings`, `renderCampaignReview`, the
  campaign submit handler. Server API and stored `param_mappings` shape are
  unchanged; Hub API callers are unaffected.
- Not changed: the flow editor's send-template step (same default) - noted
  as a follow-up.

## Edge cases
- Template with no variables: nothing shown, as today.
- No contacts loaded: example uses placeholders like `[Contact name]`.
- Variable name matching several rules: attribute match wins, then phone,
  then name.
- Warnings are advice, never a block: an unusual mapping can be intended.

## Acceptance criteria
1. `customer_name` defaults to Contact Name, `appointment_time` to Static
   (or to the "Appointment time" attribute when one exists), `phone` to
   Contact Phone, `business_name` to Static.
2. The test1.4 mapping produces two warnings; the correct mapping none.
3. Review shows the rendered example message and the warnings.
4. Launch with a warning opens a confirm; Cancel sends nothing; confirming
   launches. Launch without warnings has no extra step.

## Tests
`server/test/campaignVariableCheck.test.js`: AC1-AC2 on the rules, then the
real wizard in a browser for AC1-AC4. Results in TESTING.md.
