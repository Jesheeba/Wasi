# Notes: whatsapp-template-with-image-header

## (a) Wasi claims and where verified
- Templates > Create Template > "Marketing / Utility" type card: index.html 2874-2877 (template-type picker).
- Header list options Image/Video/Document: index.html 2941-2947 (`#new-template-header-type`).
- "Connect WhatsApp to use media headers.": index.html 2948; routes/templates.js 242-247 (server refuses media header without connected WABA).
- Size hints "Max 5MB - JPEG or PNG." / "Max 16MB - MP4." / "Max 100MB - PDF.": app.js 9004 (MEDIA_HEADER_HINT; the image hint continues with a cropping sentence not quoted). Accepted MIME types: mediaHeaderService.js MEDIA_HEADER_LIMITS (jpeg/png 5MB, mp4 16MB, pdf 100MB) - narrower than Meta's list.
- Two uploads (review handle + send-time media id, seeded as default): mediaHeaderService.uploadTemplateHeaderMedia; routes/templates.js POST / 310-312 and seed.
- Refresh after 25 days by download+re-upload; failure past Meta's 30 days asks for re-upload: mediaHeaderService.resolveMediaId (REFRESH_THRESHOLD_MS = 25 days; error "could not be refreshed ... Re-upload").
- Campaign step "Fill in the content", "Header file", option "Use the template's default / upload a new file below…", "Make this the default": index.html 2695-2711; app.js 6489-6510, 7923-7972.
- Template made outside Wasi has no file: mediaHeaderService.js 163-165 ("header media was never uploaded through this app - upload it before this can be sent").
- Hub API create with multipart file or headerMediaUrl: routes/apiV1Templates.js 10-12, 79-144. Per-send headerMediaUrl: validate.js 959, apiV1Messages.js 136, documented at marketing/developers.html 178, 276.
- Status: CRM media headers live (default-row bug fixed 2026-09-10); Hub API image template live check pending (MANUAL_TESTS #17). No "proven" wording used.

## (b) Platform facts NOT in facts.md (official sources, read 2026-12-21 as raw .md)
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components : "Media headers can be an image, video, gif, or a document such as a PDF. You must upload all media with the Resumable Upload API." "Gifs are only available for Marketing Messages API for WhatsApp. Gifs are mp4 files with a max size of 3.5MB, and WhatsApp displays larger files as video messages."
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview (section Media): "If you are creating a template with a media header, you must use the Resumable Upload API to obtain an asset handle, and include this asset handle in your template creation request. The example asset will be reviewed as part of template review."
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media : supported types table - Image JPEG/PNG/static WebP 5 MB, "Images must be 8-bit, RGB or RGBA."; Video MP4/3GPP 16 MB, "Only H.264 video codec and AAC audio codec supported. Single audio stream or no audio stream only.", H.264 "High" profile + B-frames not supported by Android clients, recommend "Main" without B-frames or "Baseline"; Document txt/xls/xlsx/doc/docx/ppt/pptx/pdf 100 MB; "Media IDs returned by the API expire after 30 days."
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates : send syntax header parameter with media id, comment "Only required if the template uses a media header component".

## (c) Unsure
- Meta's media-types table is for the Media upload endpoint (send-time copy). Meta gives no separate size list for the review sample (Resumable Upload). Post says "for files uploaded to the WhatsApp Cloud API". In claims_to_check.
- Whether WebP / Word / 3GPP work as TEMPLATE header formats (vs plain media messages) is not stated on the template pages. Post lists them as Meta's media formats and recommends JPEG/PNG, PDF, MP4.
- Whether Meta reviews files attached at send time: not stated anywhere; post only says send-time file is supplied per send and advises keeping it in line with the approved text.
- CMYK/16-bit sentence is an inference from "must be 8-bit, RGB or RGBA".
- Coimbatore textile shop example is illustrative, not a client.

## Review (agent review: fact, product, SEO, 2026-12-21)
Meta pages re-read today as raw .md (all 200): templates/components, templates/overview, business-phone-numbers/media, templates/utility-templates/utility-templates, templates/marketing-templates/custom-marketing-templates, templates/template-review, templates/template-categorization, marketing-messages/features.

Changes:
- Opening: limits now framed as Meta's limits "for the files you send" (Media page), not as review-sample limits.
- Takeaway "Most failures are file problems" -> "The usual failures..." ("most" was an unsourced statistic); "stored file" -> "stored media ID".
- "A media header works in Marketing and Utility templates" now attributed to Meta's Marketing and Utility template pages ("1 header (optional; all types supported)").
- Table intro: says Meta publishes size limits for media sent through the Cloud API and gives no separate list for the review sample. Document "extra rules" cell no longer presents advice as a Meta rule.
- CMYK: "is often" -> "may be" (inference, not a Meta statement).
- Cut "This is the part most guides skip" (unverifiable competitor claim).
- Sample advice now cites Meta's review page (samples help reviewers see how the template looks).
- Worked example: "No new template, no new review" -> "Nothing new is submitted for approval" (Meta does not say send-time files are or are not reviewed).
- Failures: "the formats every tool on the platform handles" -> "which are on Meta's list for each type"; "The review sample stays with Meta" -> "is not a media ID you can send with".
- Wasi: refresh wording matched to code (mediaHeaderService.resolveMediaId: REFRESH_THRESHOLD_MS 25 days from upload/resolve, not "unused"; refresh failure asks for re-upload). /developers link removed (one Wasi link only; 3 post links + signup).
- FAQ 1: dropped unsourced "landscape picture is safest" advice; says the limits apply to the file sent with each message.
- Sources added: custom marketing templates page, Marketing Messages API features page (GIF header row). claims_to_check emptied; status ready.

Product checks (code): Create Template > "Marketing / Utility" card, Header list Image/Video/Document, "Connect WhatsApp to use media headers." (index.html 2874-2948); hints app.js 9004; MEDIA_HEADER_LIMITS jpeg/png 5MB, mp4 16MB, pdf 100MB; uploadTemplateHeaderMedia does Resumable Upload handle + Media upload (seeded default); campaign "Fill in the content" / "Header file" / "Use the template's default / upload a new file below…" / "Make this the default" (index.html 2695-2711, app.js 6496); never-uploaded error mediaHeaderService.js 164; Hub API create with file or headerMediaUrl (apiV1Templates.js 70+), per-send headerMediaUrl (developers.html 277). Hub API media templates are faked-Meta only (MANUAL_TESTS #17): described, no results claimed.

Platform facts used that are NOT in facts.md (add them):
- Media headers: image, video, GIF or document such as PDF; uploaded with the Resumable Upload API; GIFs only via Marketing Messages API, MP4 max 3.5 MB, larger shown as video. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components
- Media-header template creation needs an asset handle from the Resumable Upload API; "The example asset will be reviewed as part of template review." https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Supported media: JPEG/PNG/static WebP 5 MB, "Images must be 8-bit, RGB or RGBA"; MP4/3GPP 16 MB, H.264 + AAC only, single or no audio stream; H.264 High profile + B-frames unsupported on Android, use Main without B-frames or Baseline; documents (txt, xls/xlsx, doc/docx, ppt/pptx, pdf) 100 MB; "Media IDs returned by the API expire after 30 days." https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
- Send request for a media-header template carries a header parameter with a media ID ("Only required if the template uses a media header component"). https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates
- Marketing and Utility templates: "1 header (optional; all types supported)". https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/custom-marketing-templates and the utility page above
- Marketing message templates support a GIF header via MM API only. https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/features
- Samples make it easier for reviewers to visualise the template. https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review
