// Idempotency-Key for Hub API writes (build-docs/features/hub-api-idempotency.md).
// A retry with the same key and body gets the first answer back instead of
// running again; the key lasts 24 hours, per API key. A 5xx frees the key so
// the retry can run; anything below 500 is stored and replayed.
const crypto = require('crypto');
const repo = require('../repositories/idempotencyKeysRepo');
const { sendApiError } = require('../utils/apiError');

const VALID_KEY = /^[\x21-\x7e]{1,255}$/;

function idempotency(req, res, next) {
  const key = req.get('idempotency-key');
  if (key === undefined) return next();
  if (!VALID_KEY.test(key)) {
    return sendApiError(res, 400, 'invalid_idempotency_key', 'Idempotency-Key must be 1-255 printable characters with no spaces.');
  }
  const hash = crypto.createHash('sha256').update(JSON.stringify(req.body ?? null)).digest('hex');
  (async () => {
    if (!(await repo.claim(req.apiKeyId, key, hash))) {
      const prior = await repo.find(req.apiKeyId, key);
      if (prior && prior.request_hash !== hash) {
        return sendApiError(res, 422, 'idempotency_key_reused', 'This Idempotency-Key was used for a different request. Use a new key.');
      }
      if (!prior || prior.status_code === null) {
        return sendApiError(res, 409, 'idempotency_key_in_progress', 'A request with this Idempotency-Key is still running. Retry in a few seconds.');
      }
      res.set('Idempotent-Replayed', 'true');
      return res.status(prior.status_code).json(prior.response);
    }
    const json = res.json.bind(res);
    res.json = (body) => {
      res.json = json;
      const status = res.statusCode;
      const done = status >= 500 ? repo.release(req.apiKeyId, key) : repo.complete(req.apiKeyId, key, status, body);
      done.catch((err) => console.error('[idempotency] could not store the result:', err.message))
        .finally(() => json(body));
      return res;
    };
    return next();
  })().catch(next);
}

module.exports = { idempotency };
