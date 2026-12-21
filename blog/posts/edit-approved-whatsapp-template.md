---
{
  "title": "Edit approved WhatsApp templates without deleting them",
  "description": "How to edit approved WhatsApp template content without deleting it: what Meta lets you change, the 24-hour and 30-day edit limits, and what review means.",
  "slug": "edit-approved-whatsapp-template",
  "cluster": "templates",
  "primary_keyword": "edit approved whatsapp template",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {"title": "Meta: Template management (edit and delete templates)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management"},
    {"title": "Meta: Templates overview (template review and status)", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview"},
    {"title": "Meta: Template review", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review"},
    {"title": "Meta: Template pausing", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-pausing"},
    {"title": "Meta: Template components", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/components"},
    {"title": "Meta: Configure message time-to-live", "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/time-to-live"}
  ],
  "claims_to_check": [],
  "faq": [
    {"q": "Can I edit a WhatsApp template after it is approved?", "a": "Yes. Meta's template management page lets you edit approved, rejected and paused templates, from WhatsApp Manager or the API. The edited template goes through review again."},
    {"q": "How many times can I edit an approved WhatsApp template?", "a": "Meta's template management page says approved templates can be edited up to 10 times in a 30-day window, or once in a 24-hour window. Rejected and paused templates can be edited any number of times."},
    {"q": "Can I change the name or language of a WhatsApp template?", "a": "No. Meta allows edits to a template's category, components and time-to-live only, so the name and language stay as they are. To change them, create a new template."},
    {"q": "Can I change the category of an approved template?", "a": "No. Meta's page says the category of an approved template cannot be edited. Create a new template in the right category instead."},
    {"q": "What happens if I delete an approved template instead?", "a": "Meta says you cannot create a new template with the same name for 30 days after deleting an approved one, and a delete by name removes every language that shares that name."}
  ]
}
---
You can edit an approved WhatsApp template in place: open it in WhatsApp Manager, or call Meta's template edit endpoint, change the text, header, footer or buttons, and resubmit. The template keeps its name and language, and goes back through review. Meta allows an approved template to be edited up to 10 times in 30 days, or once in 24 hours, so make every change you need in a single edit.

> **Key takeaways**
> - Approved, rejected and paused templates can be edited. Name and language cannot change, and an approved template's category cannot change.
> - An edit replaces every component. Anything you leave out, including the header, is removed.
> - Approved templates: up to 10 edits in 30 days, or one in 24 hours. Rejected or paused: no limit.
> - Deleting instead costs you the name for 30 days, so edit whenever the change fits.

## Why edit instead of delete and recreate?

Delete-and-recreate looks simpler, but two of Meta's delete rules, from its template management page, make it costly:

1. **You lose the name for 30 days.** After you delete an approved template, you "cannot create a new template with the same name for 30 days". Any automation, app or integration that sends `order_update` by name has to wait, or be switched to a new name.
2. **A delete by name removes every language.** If `order_update` exists in English and Tamil, deleting it by name deletes both. Only a delete by template ID removes a single language.

An edit keeps the same template, the same name and every language variant you did not touch.

## What you can and cannot change

At the time of writing (December 2026), Meta's template management page sets these rules:

| Part of the template | Can you edit it? | Note |
| --- | --- | --- |
| Body, header, footer, buttons | Yes | Sent as a full set: anything you leave out is removed |
| Sample values | Yes | Needed again for every variable, as at creation |
| Time-to-live | Yes | How long WhatsApp keeps retrying delivery of a message |
| Category | Not on an approved template | An approved template's category is locked |
| Name | No | Create a new template |
| Language | No | Add a new template in the other language |
| Status needed | Approved, rejected or paused | Pending templates wait for their decision first |

The "full set" rule matters most. Meta's page says the edit "replaces all components with the components in the edit request payload". If you send a new body but no `HEADER`, the header and its example are deleted. Anyone editing through the API, or a tool built on it, has to resend the parts that are not changing.

## The edit limits: once a day, 10 a month

Meta allows an approved template to be edited **up to 10 times in a 30-day window, or once in a 24-hour window**. Rejected and paused templates can be edited without limit.

In practice: plan the change, check it, and send it as one edit. If you change the body at 11 am and spot a typo at noon, the second fix may have to wait until tomorrow. Read the new text aloud and check every sample value before you submit.

## What happens after you submit an edit

Meta's overview says templates are "automatically reviewed upon creation or after editing", and the template management page says an edited approved or paused template is re-approved automatically "unless it fails template review". Review takes up to 24 hours.

Meta's pages do not say what happens to sends of an approved template while its edit is in review, or which wording a customer receives in that time. If the change matters, such as a corrected price or date, wait for the new approval before the next campaign.

Meta reviews the template as you submit it, which is every component, so check the parts you did not change as well as the new ones. If the edit is rejected, the rejection reason works as it does for a new template; [why WhatsApp templates get rejected](/blog/whatsapp-template-rejected) lists each reason with a fix. Rejected templates can be edited without limit, so fix and resubmit.

Paused templates (paused automatically after a low quality rating) are a special case. Meta's template pausing page says that once you edit one and resubmit it, its status changes to In Review and it cannot be sent until it is approved again. Edit a paused template only if the change fixes what customers were reacting to.

## Worked example: a Tiruppur clothing brand's order confirmation

Say a clothing brand in Tiruppur sells online and has an approved Utility template, `order_confirmed`:

```
Hi {{customer_name}}, thank you for your order {{order_id}}. It will be
shipped within 3 working days through our courier partner. We will message
you again with the tracking link.
```

The brand now ships the same day and wants a **Track order** button. Deleting and recreating would cost it the name for 30 days. Instead, it edits once, with every change in the same request:

```
Hi {{customer_name}}, thank you for your order {{order_id}}. It will be
shipped today if you ordered before 2 pm IST, otherwise the next working
day. Tap the button below to see where your parcel is.

Button: Track order (URL)
```

Three checks before submitting:

1. **Still Utility.** No offer or discount slipped in. A promotional line here could make Meta treat the whole template as Marketing; see [Utility template changed to Marketing](/blog/whatsapp-utility-template-changed-to-marketing).
2. **Every part included.** Body, button, any footer, and sample values for `customer_name` and `order_id`.
3. **One edit.** Wording, button and samples go together, so the 24-hour limit is never a problem.

You can compare the wording with a ready [order confirmation template](/whatsapp-templates/e-commerce/order-confirmation).

## Editing templates in Wasi

In Wasi, click the pencil icon on the template's card in **Templates**. The **Edit Template** dialog opens with the name, category and language locked and everything else filled in, runs the same while-you-type checks as creation, and saves with **Save & Resubmit for Review**. Wasi sends this through Meta's edit endpoint, not delete-and-recreate, and the template shows as pending again. Wasi does not block sends of a template Meta approved before while its edit is in review; what Meta then delivers is Meta's decision. If Meta refuses the edit request, Wasi shows Meta's own error message.

Two limits to know. For a template with an image, video or document header, Wasi asks you to choose the file again on every edit, even for a footer change, because the edit resends the header with a fresh upload. And Wasi does not edit carousel templates: the pencil icon is disabled, so a carousel is deleted and created again instead, though **Manage Images** swaps a card's picture or video without resubmitting the template. Developers get the same rules through `PUT /api/v1/templates/{id}` in Wasi's API. To manage your own templates this way, [create a Wasi account](/marketing/signup.html).
