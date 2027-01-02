# Picture type check

**Purpose.** On 1 Jan 2027 two New Year campaigns reached nobody: the picture was a WebP file named `.jpg`. Wasi trusted the name, Meta accepted the upload, then failed every message (131053). Wrong pictures must be refused when they are chosen.

**Architecture.** `mediaHeaderService.checkPicture(buffer)` reads the first bytes. JPG and PNG pass; WebP, GIF, HEIC and AVIF are refused by name, anything else as "not a real JPG or PNG". `checkHeaderFile` (IMAGE only) and `fetchPublicMediaFile` call it. A PNG named `.jpg` is accepted and given to Meta as a PNG. No migration.

**Impact map.**
- `routes/templates.js`: create, edit, carousel cards, campaign/chat file. Its four copies of the type/size check now use `checkHeaderFile`.
- `routes/apiV1Templates.js` (`invalid_header_media`) and Hub API `mediaUrl` / `headerMediaUrl` (`media_resolution_failed`): same error codes, new reason.
- `routes/onboarding.js`: WhatsApp profile picture.
- `app.js`: campaign step 3 and the chat Send template box stop while the chosen file is not uploaded. Before, a refused file was replaced by the template's default without a word.
- Not touched: flow files and Instagram files (they already check), videos and PDFs, pictures uploaded before this change.

**Edge cases.** Empty or one-byte file: refused. Upload still running: cannot go on yet. Damaged JPG with a correct start, or CMYK colours: not detected, Meta decides.

**Acceptance criteria.**
- AC1 Real JPG/PNG pass, others are refused by name; video and PDF unchanged.
- AC2 Refused on every upload route, nothing reaches Meta, nothing saved.
- AC3 PNG named `.jpg` is sent to Meta as PNG.
- AC4 Same for picture links from the API.
- AC5 Campaign and chat do not go on with the default picture after a refusal.
