# Inbox: cards for photos, voice, files, locations and contacts

**Purpose:** what customers share was plain text and grey buttons (owner, 2026-12-25: "I want a good design"). Display only: no server, API or database change.

## Design
- One card width (272px) inside a tight bubble; colours come from the bubble, so light and dark both work.
- **Photo / sticker:** opens by itself when scrolled into view (messages under 30 days old, two at a time, once per chat opening), in a fixed frame so the chat never jumps. Click for full size with Save.
- **Video:** loads on click only, plays in the full-size viewer.
- **Voice:** play/pause, seek bar, time. One player outside the message list, so a new message never stops it.
- **Document:** type badge, name, download. Still only saved, never opened.
- **Location:** drawn map tile, name, address (or coordinates), Google Maps link. No real map: the customer's position goes to no map company until someone opens it.
- **Contact:** initials, name, company, each number and email with Copy.
- Settings > WhatsApp shows the phone number with Copy (it showed only Meta's Phone ID).
- Also: the date strip is only a pill, "Conversations" is now "Chats" (it ran into its help icon), initials ignore symbols.

## Impact
- `app.js` (`sharedHtml`, `mediaHtml`, `renderMessages`, `initialsFor`), `index.css`, `index.html` (`#media-viewer`).
- More file requests to Meta than before: photos on screen now load without a click.
- Extends inbox-media-and-unsupported.md (AC7: photo opens by itself) and inbox-shared-location-contacts.md.

## Edge cases
- File deleted by WhatsApp: "No longer on WhatsApp". Other failure: tap to try again. Chat switched while loading: result dropped.
- A browser that can't play WhatsApp's voice format gets a plain message.

## Acceptance criteria
- AC1 a photo shows by itself, is fetched once, opens full size.
- AC2 a voice message plays, pauses, seeks, and keeps playing when a new message arrives.
- AC3 contact details copy with one click.
- AC4 the location card is one link and loads nothing from outside.
- AC5 deleted, failed and old photos say so; a failed one can be retried.
- AC6 a video loads only on click.
- AC7 cards fit a 375px phone, light and dark.
- AC8 Settings > WhatsApp shows the phone number.
