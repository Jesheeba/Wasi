# Ordinary answer words are not consent (fix, 2026-12-21)

## Purpose
Inbound opt-in/opt-out words match the whole message, whatever the business asked.
"yes", "ஆம்"/"aam" and "resume" counted as START, and "cancel" as STOP. A button
tap arrives as its label, so a "Yes" or "Cancel" template button did the same.
Found while reviewing the STOP blog post; production had 31 contacts opted in by a
one-word "yes" (17 Nov - 21 Dec 2026, 5 accounts), one of them after sending STOP twice.
No contact had been opted out by "cancel". (Meta refused the 3 Marketing sends to the
STOP contact, so nothing reached them.)

## Change
- `server/src/utils/optOutKeywords.js`: removed "yes", "ஆம்", "aam", "resume" from
  opt-in and "cancel" from opt-out. Kept: START, SUBSCRIBE, OPTIN, OPT IN, தொடங்கு,
  THODANGU; STOP, UNSUBSCRIBE, OPTOUT, OPT OUT, STOP ALL, REMOVE ME, QUIT and the
  Tamil/Tanglish "don't want" words (open question below).
- `consentRepo.resetOptInToUnknown`: the one writer that returns a contact to "no
  recorded choice" (consent_events has no such event; an audit_log row records it).
- `server/scripts/revert-answer-word-optins.js` (dry run default, `--apply`): for each
  contact whose latest consent event is an answer-word opt-in, restores the state before
  that run of answer-word opt-ins. Earlier STOP -> opted out (new event, source
  `answer_word_revert`); nothing earlier -> no recorded choice; earlier real opt-in
  (CSV import, Hub API, START) or any later event -> unchanged.

## Impact map
- `metaWebhook.js` inbound STOP/START branches: same code, shorter lists.
- Marketing sends (`assertConsentForTemplate`), broadcasts, sequences: read the status only.
- Contacts already opted out by STOP are unaffected; START still lifts a STOP.
- Public blog post `whatsapp-stop-unsubscribe` never listed the words.

## Edge cases
- "Yes" to a marketing template asking "reply YES to get offers" no longer opts in.
  Use START, or record consent another way (bulk opt-in, CSV import, Hub API).
- Contacts with an earlier real opt-in stay opted in (production: 11).

## About the lists
- A wrong match has a price both ways: a false STOP ends messages somebody wants, a false START
  sends marketing nobody asked for. So the lists stay short and match the whole message only.
- Tamil, Tanglish and Hindi forms (also "talk to a person" in `utils/igMatch.js`) cover common
  spellings. Extend them from real messages, with a native speaker.
- `RETIRED_OPT_IN_WORDS` is used by `scripts/revert-answer-word-optins.js`.

## Open question (owner)
- "வேண்டாம்"/"venda"/"vendaam"/"vendam"/"thevaiyillai" (don't want / not needed) and
  "quit" are the same kind of risk as "cancel" (a plain "no" to any question opts out),
  but they are also how a Tamil speaker says stop. Kept; none seen in production yet.

## Acceptance criteria (server/test/consentAnswerWords.test.js)
- AC1 a one-word yes/aam/ஆம்/resume, typed or tapped, is not an opt-in.
- AC2 "cancel" is not an opt-out.
- AC3 real opt-in/opt-out words still work, whole message only.
- AC4 the lists never overlap; retired words stay out.
- AC5 the revert rule restores the right state and leaves everything else alone.
