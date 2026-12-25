# Send Media: upload a file (2026-12-25)

**Purpose:** the flow step took only a public https link; the owner had a PDF on the computer.

## Architecture (no migration)
- `POST /api/automation-flows/files` (Owner/Admin/Manager) -> `services/flowFiles.js`: checks type, size and signature, stores through `instagramService.storeFile` (private Supabase bucket, one `ig_files` row, shared with Instagram rules).
- Step config: `file_id`, `file_name` instead of `media_url`; `media_type` comes from the file.
- Sending: `mediaForSend` makes a fresh 1-hour signed link, then the same path as a typed link. WhatsApp and Instagram flows.
- Both editors: Upload / Replace / Remove; the link stays as an option.
- Limits: PDF 25 MB (storage limit), JPG/PNG 5 MB, MP4 16 MB. Word/Excel and audio not supported yet.

## Impact
- `flowEngine.js`, `igFlowSteps.js`, `flowValidation.js`, `flowSteps.checkMediaConfig`, flow-editor (rebuilt by the Dockerfile), Add Node in `app.js`. Flows with a link are unchanged.
- Also fixed: the Visual Editor showed an empty blue bar and stale "No entry node yet" / issue lines from the List view.

## Edge cases
- File row gone or another account's id: refused at activation, and the run stops with the reason.
- Storage not set up: 409, use a link. Storage failing: 502, nothing saved in the step.
- Replacing or removing a file leaves the old copy in storage (another step or a copied flow may use it).

## Acceptance criteria
- AC1 PDF, JPG/PNG and MP4 upload; the type comes from the file; Tamil names kept.
- AC2 wrong, fake, empty, too large or missing files are refused with a reason.
- AC3 the flow sends the file with a fresh private link, name and caption.
- AC4 links still work; neither file nor link blocks activation.
- AC5 another account's file, a missing file or a type mismatch cannot be activated or sent.
- AC6 Visual Editor: upload, replace, remove, error shown.
- AC7 List view: upload in Add Node.
