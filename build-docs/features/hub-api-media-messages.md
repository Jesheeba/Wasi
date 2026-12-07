# Hub API media messages + self-hosted MCP download

Triggered by a client developer's review (2026-12-04): no way to send a plain
image, a daily poster would be re-uploaded per recipient, unclear `client_id` /
message id / webhooks, and the MCP config pointed at `@wasi/mcp-server`, a name
that is unclaimed on npm (anyone could publish under it, and `npx -y` would run it).

## Purpose
- Send an image, video or document by URL through `POST /api/v1/messages`.
- Upload the same file to Meta once per number, not once per recipient.
- Never point anyone at npm for the MCP server.
- Answer the client's questions on the public docs page.

## Architecture
- `validate.js` `apiMessageSendSchema`: `type` adds `image|video|document`;
  `mediaUrl` (https, required for those), `caption` (<=1024), `filename`
  (documents only). Media fields on any other type are a 400.
- `messagingService.sendChatMessage`: media types are free-form (24h window
  enforced like text). The file is fetched and uploaded before the message row
  is created (`mediaHeaderService.resolveMessageMediaFromUrl`, same SSRF guard,
  type and size limits as `headerMediaUrl`). Failure -> `media_resolution_failed`.
  Stored body: `[image] <caption>`.
- `metaClient.sendMediaMessage`: Meta shape `{type: kind, [kind]: {id, caption?, filename?}}`.
- `mediaHeaderService.uploadOnce`: in-memory cache keyed by
  `phone_number_id + sha256(bytes)`, 24h TTL, 500 entries, concurrent callers
  share one upload, a failed upload is evicted. Also used by template
  `headerMediaUrl` sends (an unchanged poster is not re-uploaded or re-stored as
  an asset row).
- Retry queue: `sendMediaMessage` is replayable (stored media id). The inbox
  Retry refuses a failed media message (`cannot_retry_media`) instead of
  resending `[image] ...` as text.
- MCP: Dockerfile stage `mcp-pack` runs `npm pack` on `mcp-server/`
  (`files: src, README.md`); output served at `/downloads/wasi-mcp-server-<version>.tgz`.
  Every config snippet (CRM Settings > Developer, admin API Guide, docs, README)
  uses that URL.
- `/api` -> 302 `/developers`. Docs page: "Common questions" and
  "Images & documents" sections.

## Impact map
- `sendChatMessage` is shared by inbox, flows, broadcasts, Hub API: new params
  are optional, other types unchanged. Media types reachable only via Hub API.
- Retry runner: one more allowed function name; rows from before are unaffected.
- Cache is per process; a restart only costs one extra upload.
- Dockerfile: new build stage; final image gains `./downloads` only.

## Edge cases
- Outside 24h window: `session_window_closed` before any download.
- Wrong Content-Type / too large / private host / http: `media_resolution_failed`
  (or 400 for http), nothing uploaded.
- Poster changed at the same URL: new bytes, new hash, new upload.
- Meta media ids expire after 30 days; the 24h TTL is well inside that.

## Acceptance criteria
1. Schema accepts image/video/document with https `mediaUrl`; rejects missing,
   http, misplaced `caption`/`filename`/`mediaUrl`.
2. `sendMediaMessage` sends Meta's media shape.
3. Same file + same number -> one upload (also concurrently); changed file or
   other number -> new upload; failed upload not reused.
4. Wrong file type refused before upload.
5. Retry refuses a failed media message; queued media sends are replayable.
6. `/api` redirects to `/developers`.
7. Every MCP snippet runs `npx -y @sirahdigital/wasi-mcp-server`; none runs
   `npx -y @wasi/mcp-server`; Dockerfile still builds the tarball.
- 2026-12-04: package renamed `@sirahdigital/wasi-mcp-server` (owner's npm scope), ready for `npm publish`; Docker renames the packed file so `/downloads/wasi-mcp-server-<v>.tgz` is unchanged. Snippets stay on the download until it is published.
- 2026-12-07: published to npm (0.1.0, checked with an `npx` MCP handshake: 12 tools); snippets switched to `npx -y @sirahdigital/wasi-mcp-server`; AC7 updated.
