---
{
  "title": "WhatsApp template with image header: files, limits and fixes",
  "description": "How to build a WhatsApp template with image header, video or PDF: the file types and sizes Meta accepts, how the sample is reviewed, and common failures.",
  "slug": "whatsapp-template-with-image-header",
  "cluster": "templates",
  "primary_keyword": "whatsapp template with image header",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Template components (media header)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components"},
    {"title": "Meta: Templates overview (media and template review)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Media (supported media types, media ID expiry)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media"},
    {"title": "Meta: Utility templates (sending a template with a media header)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates"},
    {"title": "Meta: Custom marketing templates (header types)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/custom-marketing-templates"},
    {"title": "Meta: Template review", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review"},
    {"title": "Meta: Template categorization", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization"},
    {"title": "Meta: Marketing Messages API features (GIF headers)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/marketing-messages/features"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "What size image can I use in a WhatsApp template header?", "a": "Meta's supported media types page lists JPEG and PNG images up to 5 MB, and says images must be 8-bit RGB or RGBA. Those limits apply to the file you send with each message."},
    {"q": "Can a WhatsApp template have a PDF header?", "a": "Yes. A media header can be an image, a video or a document such as a PDF. Meta's media page lists PDF files up to 100 MB, but a much smaller file opens faster on a customer's phone."},
    {"q": "Do I need a new template every time I change the image?", "a": "No. The image in the template is a sample for review. When you send the template you supply the header file in the send request, so each campaign can carry a different poster or catalogue without a new template."},
    {"q": "Can I use a GIF in a WhatsApp template header?", "a": "Only through Meta's Marketing Messages API for WhatsApp. Meta says GIF headers are MP4 files of up to 3.5 MB, and larger files are shown as video messages."},
    {"q": "How long does approval take for a template with a media header?", "a": "The same as any template. Meta reviews it with automated systems and manual review, the sample file included, and says a decision can take up to 24 hours."}
  ]
}
---
A WhatsApp template with an image header is a pre-approved message that shows a picture, video or document above its text. You upload a **sample** file when you create the template, Meta reviews that sample along with the words, and every time you send the approved template you attach the actual file for that send. For the files you send, Meta's limits at the time of writing (December 2026) are 5 MB for a JPEG or PNG image, 16 MB for an MP4 video and 100 MB for a PDF.

> **Key takeaways**
> - A media header can be an image, a video or a document such as a PDF. GIF headers exist only in Meta's Marketing Messages API.
> - The file you upload at creation is a review sample. The file your customer sees is the one attached to each send.
> - One approved template can carry a new poster or catalogue every week. You do not need a new template per campaign.
> - The usual failures are file problems: wrong format, too big, the wrong video encoding, or a stored media ID that has expired.

## What is a media header, and when should you use one?

A **template message** is a message Meta approves in advance, so you can send it first or send it after the [24-hour customer service window](/blog/whatsapp-24-hour-window) has closed. Every template has a body of up to 1,024 characters, and can add a header, a footer and buttons.

The header is the top slot. It can be text (up to 60 characters), or a **media header**: an image, a video or a document. Meta's components page says media headers "can be an image, video, gif, or a document such as a PDF", and that GIF headers are available only through the Marketing Messages API, as MP4 files of up to 3.5 MB.

Pick the header type by what the customer needs to do with it:

- **Image:** a festival poster, a product photo, a new menu.
- **Video:** a short product demo or a walkthrough of a new showroom.
- **Document (PDF):** an invoice, a price list, a catalogue, a ticket: something the customer will want to keep.

Meta's Marketing and Utility template pages both allow one optional header of any type. Authentication templates cannot carry media at all.

## Which file types and sizes does Meta accept?

Meta publishes size limits for media you upload and send through the WhatsApp Cloud API. Its template pages give no separate list for the review sample. At the time of writing (December 2026), the supported media types page lists:

| Header type | Formats Meta lists | Max size | Extra rules from Meta |
| --- | --- | --- | --- |
| Image | JPEG, PNG, static WebP | 5 MB | Images must be 8-bit, RGB or RGBA |
| Video | MP4, 3GPP | 16 MB | H.264 video and AAC audio only, with one audio stream or none |
| Document | PDF, Word, Excel, PowerPoint, plain text | 100 MB | None listed; a PDF looks the same on every phone |
| GIF (Marketing Messages API only) | MP4 | 3.5 MB | Larger files are shown as a video message |

Two of these rules catch people out. A poster your designer exported for printing may be in CMYK colour, which is not RGB. Export a web copy in RGB instead. And Meta warns that videos encoded with the H.264 "High" profile and B-frames do not play on Android WhatsApp; it recommends the "Main" profile without B-frames, or "Baseline". If a video plays on an iPhone but not on Android, re-encode it.

The maximum is not a target. A 90 MB catalogue is allowed, but a customer on mobile data may never open it. Keep images light and catalogues to a few pages.

## Sample file at review vs the file you send

This split is the reason one template can serve a whole season of campaigns.

**At creation**, Meta needs an example of the header. Its overview page says you upload the file through the Resumable Upload API to get an asset handle, include the handle in the creation request, and "the example asset will be reviewed as part of template review". Review takes up to 24 hours.

**At send time**, the send request carries the header file again. Meta's send example for a template with a media header includes a header parameter with a media ID, marked "Only required if the template uses a media header component". So the reviewer approves the template using your sample, and each message then goes out with whatever file you attach to it.

That has two practical consequences:

1. **Make the sample representative.** Meta's review page says samples help reviewers see how the template will look to customers. A blank placeholder image shows them nothing; a real poster in the style you will use is a better sample.
2. **Keep what you send in line with what was approved.** The text is fixed by the approval, and the file should fit it. A template approved as a "monthly price list" should carry price lists, not something unrelated.

One more rule matters if you or your developer store files on Meta's side: Meta says media IDs returned by its upload endpoint expire after 30 days. A media ID saved in January will not work in March. Upload again, or use a tool that refreshes it for you.

## Worked example: a Pongal catalogue PDF from Coimbatore

Say a family-run textile shop in Coimbatore wants to send its Pongal catalogue to customers who have opted in to offers. The catalogue changes every year, and the shop wants to send an updated page once stock arrives.

The template, created once under **Marketing** (it promotes a collection, so it is not Utility):

```
Name:     pongal_catalogue
Category: Marketing
Header:   Document (sample: last season's 4-page catalogue, PDF, 2 MB)
Body:     Vanakkam {{customer_name}}, our Pongal collection is here. The catalogue
          above has new silk and cotton sarees, veshtis and kidswear, with a price
          for every piece. Reply with the item code to reserve it, or visit our
          shop before 14 January.
Footer:   Reply STOP to stop offer messages
Sample:   customer_name = Lakshmi
```

The body opens and ends with fixed words, has one variable surrounded by a full sentence, and gives a sample value. Those are the formatting points behind most rejections; the full list is in [why WhatsApp templates get rejected](/blog/whatsapp-template-rejected).

Once approved, the shop sends the same template three times in the season, each time with a different PDF attached: the first catalogue in late December, an updated one when new stock arrives, and a last-days list in the second week of January. Nothing new is submitted for approval, and the wording customers see stays consistent.

## Common failures, and how to fix each

Media-header problems are usually about the file, not about policy.

- **"Unsupported file type".** A WebP poster, a .docx price list or a .mov video when the tool only accepts some formats. Convert to JPEG or PNG, MP4 or PDF, which are on Meta's list for each type.
- **File too large.** Check the size limits above. Compress the image or split the catalogue.
- **The video plays on some phones only.** Re-encode with H.264 Main or Baseline profile, without B-frames, and AAC audio.
- **The image is refused although it looks fine.** Check it is 8-bit RGB or RGBA, not CMYK or 16-bit.
- **A send fails weeks after it worked.** A stored media ID has passed Meta's 30-day expiry. Upload the file again.
- **The template was made in WhatsApp Manager, and your CRM has no file for it.** The review sample is not a media ID you can send with. Your sending tool needs its own copy, so upload the file before the first send.
- **The template itself was rejected.** That is about the words, the category or the sample, not the send. If Meta moved a Utility template to Marketing instead, see [Utility template changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing).

## How Wasi handles media-header templates

In Wasi you create one under **Templates > Create Template > Marketing / Utility**: choose **Image**, **Video** or **Document** in the **Header** list and pick a file. The dialog shows the size rule for the type ("Max 5MB - JPEG or PNG.", "Max 16MB - MP4.", "Max 100MB - PDF.") and only accepts those formats, a narrower list than Meta's. Media headers need a connected number ("Connect WhatsApp to use media headers."), because the file is uploaded to Meta straight away: once as the review sample, and once as the copy Wasi sends with. That second copy becomes the template's **default header file**. When the stored copy is more than 25 days old, the next send fetches it back from Meta and uploads it again; if Meta no longer has it, Wasi asks you to upload the file again.

When you launch a campaign, the **Fill in the content** step has a **Header file** list. Leave it on "Use the template's default / upload a new file below…", pick a file uploaded earlier, or upload a new one for this campaign; **Make this the default** promotes the chosen file. A template made in WhatsApp Manager with no file in Wasi yet asks you to upload one before it can be sent. Developers can create a media-header template through the Hub API with a file or a `headerMediaUrl`, and pass a different `headerMediaUrl` on each send, as described in Wasi's API reference. To try it with your own number, [create a Wasi account](/marketing/signup.html) and open the Templates screen.
