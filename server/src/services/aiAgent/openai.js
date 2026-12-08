// OpenAI as a second provider (build-docs/features/openai-provider.md), on the
// Responses API with plain fetch. Each call returns the SAME shape as its
// Anthropic twin in model.js, and takes/returns messages in the Anthropic
// shape (text, tool_use and tool_result blocks), so nothing above model.js
// needs to know which provider ran. Reached only through model.js.
const URL_BASE = 'https://api.openai.com/v1';

class OpenAIError extends Error {
  constructor(status, message) { super(message); this.status = status; this.name = 'OpenAIError'; }
}

const RETRYABLE = (status) => status === 408 || status === 409 || status === 429 || status >= 500;

// One retry on 408/409/429/5xx and connection errors, like the Anthropic SDK
// with maxRetries 1. The key goes only in the Authorization header.
async function post(path, apiKey, body, timeoutMs) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(`${URL_BASE}${path}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (attempt === 0 && err.name !== 'TimeoutError') continue;
      throw err;
    }
    if (res.ok) return res.json();
    const detail = await res.json().catch(() => ({}));
    if (attempt === 0 && RETRYABLE(res.status)) continue;
    throw new OpenAIError(res.status, detail?.error?.message || `OpenAI returned ${res.status}`);
  }
}

const blocks = (content) => (typeof content === 'string' ? [{ type: 'text', text: content }] : content || []);
const textOf = (content) => blocks(content).filter((b) => b.type === 'text').map((b) => b.text).join('');

// Anthropic-shaped messages -> Responses input items. Thinking blocks are
// Anthropic-only and dropped; tool ids are reused as call ids.
function toInput(messages) {
  const items = [];
  for (const m of messages) {
    const text = textOf(m.content);
    if (text) items.push({ role: m.role, content: text });
    for (const b of blocks(m.content)) {
      if (b.type === 'tool_use') {
        items.push({ type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input || {}) });
      } else if (b.type === 'tool_result') {
        items.push({ type: 'function_call_output', call_id: b.tool_use_id, output: typeof b.content === 'string' ? b.content : textOf(b.content) });
      }
    }
  }
  return items;
}

// Responses output -> Anthropic-shaped content blocks plus a stop reason
// (end_turn / tool_use / max_tokens / refusal).
function fromOutput(res) {
  const content = [];
  let refused = false;
  for (const item of res.output || []) {
    if (item.type === 'message') {
      for (const part of item.content || []) {
        if (part.type === 'output_text' && part.text) content.push({ type: 'text', text: part.text });
        if (part.type === 'refusal') refused = true;
      }
    } else if (item.type === 'function_call') {
      let input;
      try { input = JSON.parse(item.arguments || '{}'); } catch { input = { _invalid_arguments: String(item.arguments || '') }; }
      content.push({ type: 'tool_use', id: item.call_id, name: item.name, input });
    }
  }
  let stopReason = 'end_turn';
  if (refused) stopReason = 'refusal';
  else if (content.some((b) => b.type === 'tool_use')) stopReason = 'tool_use';
  else if (res.status === 'incomplete') stopReason = res.incomplete_details?.reason === 'content_filter' ? 'refusal' : 'max_tokens';
  return { content, stopReason };
}

function usageOf(res) {
  const u = res.usage || {};
  return { tokensIn: u.input_tokens || 0, tokensCached: u.input_tokens_details?.cached_tokens || 0, tokensOut: u.output_tokens || 0 };
}

// The system prompt may be Anthropic text blocks (the assistant's prompt);
// instructions must be one string.
const instructionsOf = (system) => blocks(system).filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');

const request = (model, system, messages, maxTokens, extra = {}) => ({
  model,
  instructions: instructionsOf(system),
  input: toInput(messages),
  max_output_tokens: maxTokens,
  // 'none' is rejected by some current models; 'low' is accepted by all.
  reasoning: { effort: 'low' },
  store: false,
  ...extra,
});

async function callModel({ apiKey, model, system, messages, maxTokens, timeoutMs }) {
  const started = Date.now();
  const res = await post('/responses', apiKey, request(model, system, messages, maxTokens), timeoutMs);
  const out = fromOutput(res);
  return { text: textOf(out.content).trim(), stopReason: out.stopReason, ...usageOf(res), latencyMs: Date.now() - started };
}

// strict: false - strict mode needs every property required; the callers
// check every answer themselves (checkDraft).
async function callStructured({ apiKey, model, system, messages, schema, maxTokens, timeoutMs }) {
  const res = await post('/responses', apiKey, request(model, system, messages, maxTokens, {
    text: { format: { type: 'json_schema', name: 'answer', schema, strict: false } },
  }), timeoutMs);
  const out = fromOutput(res);
  const text = textOf(out.content);
  let json = null;
  if (out.stopReason === 'end_turn') {
    try { json = JSON.parse(text); } catch { json = null; }
  }
  return { json, text, stopReason: out.stopReason, ...usageOf(res) };
}

// Anthropic tool definitions ({name, description, input_schema}) -> function
// tools. strict: false for the same reason; card inputs are zod-checked.
async function callTools({ apiKey, model, system, messages, tools, maxTokens, timeoutMs }) {
  const res = await post('/responses', apiKey, request(model, system, messages, maxTokens, {
    tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema, strict: false })),
    tool_choice: 'auto',
  }), timeoutMs);
  const out = fromOutput(res);
  return { content: out.content, stopReason: out.stopReason, ...usageOf(res) };
}

async function countTokens({ apiKey, model, text, timeoutMs }) {
  const res = await post('/responses/input_tokens', apiKey, { model, input: [{ role: 'user', content: text || '.' }] }, timeoutMs);
  return res.input_tokens;
}

module.exports = { callModel, callStructured, callTools, countTokens, toInput, fromOutput, OpenAIError };
