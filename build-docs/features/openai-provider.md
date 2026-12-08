# OpenAI as a second AI provider

Status: approved 2026-12-08 ("yes build"); built + tested locally with a faked
OpenAI API; live check pending an OpenAI key (`MANUAL_TESTS.md` #39).

## Purpose
- Every AI feature (AI assistant replies, AI flow builder, Change with AI,
  setup assistant) runs only on an Anthropic key today. Owner wants clients
  (and the demo account) to be able to bring an OpenAI key instead.

## Decisions
- The key decides the provider: `sk-ant-...` is Anthropic, any other key is
  OpenAI. No provider picker, no migration; the provider is derived from the
  decrypted key wherever it is needed.
- OpenAI **Responses API** (`POST /v1/responses`), raw `fetch`, no new
  dependency. OpenAI's reasoning guide: Chat Completions does not support
  function calling on some current models, and the setup assistant needs it.
- Models (OpenAI pricing page, read 2026-12-08, USD per 1M in / out):
  replies `gpt-6-luna` (0.10 / 0.50, default), `gpt-6.1-terra` (1 / 5),
  `gpt-6.2-sol` (2 / 10); builders `gpt-6.2-sol` (same price as Sonnet 5.5).
  Not `gpt-5-mini`/`gpt-5-nano`: retired 2026-12-11.
- `reasoning.effort: 'low'` everywhere (`none` is rejected by 6.2 Sol/Astra);
  reasoning tokens count against `max_output_tokens`, so the reply budget is
  1,500 (the 60-word limit is in the prompt), not Anthropic's 300.
- Structured output and tools use `strict: false`: strict mode needs every
  property required, and the flow schema / card schemas have optional fields.
  Safe because every answer is already checked server-side (`checkDraft`,
  the card zod schemas).
- Platform key stays Anthropic only (`ANTHROPIC_API_KEY`); an OpenAI key is
  always the account's own (Settings > AI Assistant).

## Architecture
- `services/aiAgent/openai.js`: the four calls (`callModel`,
  `callStructured`, `callTools`, `countTokens`) with the SAME return shapes as
  the Anthropic ones. Messages stay in the Anthropic shape everywhere else:
  this file converts them to Responses input items (text, `function_call`,
  `function_call_output`) and converts the output back (`text`, `tool_use`
  blocks, stop reasons `end_turn` / `tool_use` / `max_tokens` / `refusal`).
- `services/aiAgent/model.js`: `providerOf(apiKey)`; each call routes to
  `openai.js` for an OpenAI key and picks a model of that provider
  (`modelFor`); results carry the `model` actually used so `ai_replies` and
  `ai_builder_calls` record it; `describeError` also classifies OpenAI errors.
- Key save: validated with the provider's free-standing call (Anthropic token
  count; OpenAI `POST /v1/responses/input_tokens`); saving a key of the other
  provider resets the reply model to that provider's default.
- Settings: model list and labels follow the key's provider.
- Privacy policy and the in-app disclosures name OpenAI as well.

## Impact map
| Touches | Risk |
|---|---|
| `model.js` (all AI calls) | Anthropic path must be unchanged: every existing AI test must pass as is |
| `agentService.js`, `routes/aiAgent.js` | Reply recorded with the real model; key save / test / knowledge count per provider |
| `aiFlowBuilder.js` `recordCall`, `setupAgent.js` | `ai_builder_calls.model` must be the model used |
| `setupAgent` tool loop | Anthropic-shaped history must round-trip through the converter |
| Settings > AI Assistant UI | Model list per provider; key card wording |
| `marketing/privacy.html`, disclosures | Must name OpenAI; still draft, not legal-reviewed |

## Edge cases
- Random string pasted as a key: sent to OpenAI for validation, rejected,
  nothing stored.
- Stored model from the other provider (key switched): the call uses the
  key's provider default, never sends a Claude id to OpenAI or vice versa.
- OpenAI returns `status: incomplete` (max output) or a refusal part: treated
  like Anthropic `max_tokens` / `refusal` (reply hands over, builder 422).
- Tool call arguments that are not valid JSON: the call is answered with an
  error result, the card is not created.
- Timeouts: same limits as Anthropic (10 s reply, 90 s builder, 60 s setup).

## Acceptance criteria
1. Saving an OpenAI key validates it with OpenAI and stores it; Settings shows
   OpenAI models; an invalid key is refused, nothing stored.
2. With an OpenAI key, an AI assistant reply goes to `/v1/responses` with
   `gpt-6-luna`, and `ai_replies` records that model and its cost.
3. Describe a flow and Change with AI produce drafts through OpenAI
   (`gpt-6.2-sol`), recorded in `ai_builder_calls`.
4. The setup assistant's tool loop works on OpenAI: tool calls become cards,
   tool results go back, the final text is shown.
5. With an Anthropic key everything behaves exactly as before.
6. No Claude model id is ever sent to OpenAI and no OpenAI id to Anthropic.
