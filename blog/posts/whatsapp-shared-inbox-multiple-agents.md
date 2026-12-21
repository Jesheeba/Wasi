---
{
  "title": "WhatsApp shared inbox for multiple agents: one number, five staff",
  "description": "How a WhatsApp shared inbox for multiple agents works: assignment, queues, internal notes and roles, with a worked example of five staff on one number.",
  "slug": "whatsapp-shared-inbox-multiple-agents",
  "cluster": "basics",
  "primary_keyword": "whatsapp shared inbox multiple agents",
  "author": "Wasi Team",
  "publish_date": "2026-12-21",
  "status": "ready",
  "reviewed_by": "agent review (fact, product, SEO)",
  "reviewed_on": "2026-12-21",
  "sources": [
    {
      "title": "WhatsApp Help Centre: About linked devices on WhatsApp Business",
      "url": "https://faq.whatsapp.com/647349420360876"
    },
    {
      "title": "WhatsApp Help Centre: About multi-agent",
      "url": "https://faq.whatsapp.com/395911122612120"
    },
    {
      "title": "WhatsApp Business Messaging Policy (escalation paths for automation)",
      "url": "https://whatsappbusiness.com/policy/"
    },
    {
      "title": "Meta: Send messages (customer service windows, message quality)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages"
    },
    {
      "title": "Meta: Onboard WhatsApp Business app users (coexistence)",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users"
    },
    {
      "title": "Meta: WhatsApp Business Platform pricing",
      "url": "https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing"
    }
  ],
  "claims_to_check": [],
  "faq": [
    {
      "q": "Can multiple agents use one WhatsApp Business number?",
      "a": "Yes. The free WhatsApp Business app runs on one phone plus up to four linked devices, and WhatsApp's paid multi-agent option allows up to 10 devices with chat assignment where it is available. On the WhatsApp Business Platform (API), a shared inbox gives each agent their own login on the same number."
    },
    {
      "q": "How many agents can a WhatsApp shared inbox have?",
      "a": "On the API, agents sign in to the provider's software rather than linking devices to the WhatsApp account, so the number of logins is set by the provider, not by WhatsApp's linked-device count."
    },
    {
      "q": "Can two agents reply to the same WhatsApp customer at once?",
      "a": "Yes, nothing technically stops it, which is why assignment matters. Give each chat one owner and agree that only the owner replies; anyone else adds an internal note instead."
    },
    {
      "q": "Do customers see which agent replied?",
      "a": "Not in Wasi. Every reply arrives from the business's own WhatsApp number and display name, and internal notes are never sent to the customer."
    }
  ]
}
---
A WhatsApp shared inbox lets several people answer customers from one business number, each with their own login, so every chat has one owner and nobody replies twice. The usual way to get one is to connect your number to the WhatsApp Business Platform (the API) through a provider whose web inbox your team signs in to. The pieces that make it work are a queue of unanswered chats, assignment, internal notes, roles and saved replies.

> **Key takeaways**
> - The free WhatsApp Business app runs on one phone plus four linked devices. WhatsApp's paid multi-agent option raises that to 10 and adds chat assignment, where it is offered.
> - The rule that prevents double replies is simple: one chat, one owner. Everyone else writes an internal note.
> - Roles decide who can assign, close chats and change settings. Front-line agents need chats and contacts, not campaigns or billing.
> - Decide in writing who empties the Unassigned queue and when. Software shows the queue; it does not staff it.

## Why does one phone stop working at five people?

Many small businesses start with one phone at the counter. Then come WhatsApp Web on a couple of laptops and more staff reading chats on the same account. WhatsApp's help centre says the Business app can be used on **one phone and up to four linked devices at a time**. Its paid multi-agent feature, included in some Meta Verified or Meta One subscriptions, allows up to 10 devices and lets you assign chats to agents, but WhatsApp says the premium version "may not be available to you yet".

The device count is the smaller problem. The bigger ones show up as soon as two people answer the same number:

- **Double replies.** Two staff see the same unread enquiry and both answer, sometimes with different fees or dates.
- **No replies.** Everyone assumes someone else has it. The chat sits read but unanswered.
- **No context.** A customer who spoke to Kavya yesterday writes again today, and Arun has no idea what was promised.
- **No accountability.** Nobody can say who answered how many customers, or how fast.

A shared inbox tackles these by giving every chat an owner and every person their own login.

## How does a shared inbox work on the WhatsApp API?

Your number is connected to the WhatsApp Cloud API through a provider. Customer messages then arrive in the provider's web inbox, and your team logs in there. Customers notice no difference: replies still come from your number and your business name.

A working shared inbox has six parts:

1. **Queues.** Views that answer "what needs me?": chats nobody owns, chats assigned to me, all open chats and closed ones.
2. **Assignment.** A chat belongs to one person. Others can read it but should not reply.
3. **Internal notes.** Comments on a chat that only your team sees, for handovers and questions.
4. **Roles.** Who can assign, close chats, run campaigns or change settings.
5. **Saved replies.** Short answers to common questions, inserted with a shortcut.
6. **A "needs a person" signal.** When an automated flow cannot help, the chat is flagged for a human. WhatsApp's Business Messaging Policy requires businesses that automate to have "prompt, clear, and direct escalation paths" available, and a transfer to a human agent is one of the paths it names.

## Who can do what? Roles in Wasi's team inbox

Wasi is a WhatsApp CRM on Meta's Cloud API, and its inbox is the **Chat** page. You invite people from **Settings > Team > Invite Member** and give each one a role: Admin, Manager or Agent. They get an email to set a password, then sign in with "Log in as a team member". The Owner is the account itself.

| Role | Inbox | Assign chats | Close (Resolve) and reopen chats | Saved replies | Campaigns, automation, analytics, settings |
| --- | --- | --- | --- | --- | --- |
| Owner (the account itself) | Yes | Yes, to anyone | Yes | Add and delete | Yes |
| Admin | Yes | Yes, to anyone | Yes | Add and delete | Yes |
| Manager | Yes | Yes, to anyone | Yes | Add and delete | Yes ("Same access as Admin today") |
| Agent | Yes, plus contacts | Only to themselves | No | Use only | No |

Two details matter when you plan roles. Agents can claim a chat but cannot hand it to someone else, and they cannot close it. And chats are assigned to invited team members, so the Owner login has no chats of its own in the **Mine** queue. Anyone who answers customers day to day should have their own team login.

## How does a chat move through the inbox?

The Chat page has five queues along the top: **Unassigned**, **Mine**, **All**, **Needs a person** and **Resolved**.

### A new message arrives

A first message lands in **Unassigned** and **All**. Someone opens it and uses **Assign to** in the chat's menu. An Agent assigns it to themselves; an Admin or Manager can pick anyone. It now appears in that person's **Mine**.

### The owner replies

The owner answers in the composer. Typing `/` opens a picker with the team's **Canned Responses** (set up in **Settings > Canned Responses**, each with a shortcut such as `/fees`) and the account's approved templates. A canned response drops its text into the composer, where you can edit it before sending. Replies inside the [24-hour customer service window](/blog/whatsapp-24-hour-window) can be free-form; after it closes, only an approved template goes through.

### Someone else needs to know something

Anyone can open **Internal notes** from the chat menu and write, for example, "Asked for a fee waiver, waiting on the director". Typing `@` lets you tag a teammate by name, and the tag shows on the note. A mention does not send them an alert, so tell them yourself or ask them to check their chats. Notes are never sent to the customer.

### The chat is done

An Owner, Admin or Manager clicks **Resolve**. The chat moves to **Resolved**. If the customer writes again, the chat reopens on its own and keeps its owner, so the same person picks it up.

### A flow hands over

If you use Wasi's bot flows, the **Hand Off to a Human** step flags the chat with a reason you set. It appears under **Needs a person**, the Chat menu item shows a count, and people who are logged in get a pop-up with an **Open** button. The flag clears when a person replies, assigns or resolves the chat.

## A worked example: five counsellors at a Madurai coaching institute

Here is an illustrative setup, not a real customer. A coaching institute in Madurai runs on one WhatsApp number printed on its banners. The director owns the account. An admissions head and four counsellors answer enquiries from 9 am to 7 pm IST, and many parents write after office hours.

**Roles.** The admissions head is a Manager. The four counsellors are Agents: they can answer chats and update contacts, but cannot launch campaigns or change settings.

**Saved replies.** The admissions head adds four canned responses: `/fees`, `/batches`, `/demo` and `/location`. Counsellors stop retyping the fee structure, and every parent gets the same figures.

**Morning routine, 9:15 am.** The admissions head opens **Unassigned**: 23 chats from the night. She assigns parents asking about the NEET batch to Kavya and Tamil-medium enquiries to Arun, and leaves the rest for counsellors to claim.

**House rule.** Counsellors work from **Mine** first, then claim from **Unassigned**. Nobody replies to a chat that has an owner. If a counsellor knows something useful, they write a note: "@Kavya, this parent's elder son studied here in 2024."

**Evening, 8:30 pm.** A bot flow answers "fees" and "timings" after hours. A parent asks about a scholarship, which the flow cannot answer, so its **Hand Off to a Human** step flags the chat "Scholarship question". The next morning it is waiting under **Needs a person**.

**End of day, 7 pm.** The admissions head resolves finished chats. A parent who writes back two days later reopens their chat with Kavya still the owner.

**Weekly check.** The director opens **Analytics > Team / SLA**, which lists each team member's average first response and average resolution time, and moves enquiries towards whoever has spare time.

## What a shared inbox does not do for you

A good inbox makes the work visible. It does not decide who does it. In Wasi specifically:

- **No automatic assignment.** Chats are assigned by a person. Someone must own the Unassigned queue at set times of day.
- **No lock while typing.** Two people can still open and answer the same chat. Assignment plus the house rule is what stops it.
- **Mentions are silent.** An @mention marks the note; it does not notify the person.
- **Phone replies are not in the inbox.** If your number also runs on the WhatsApp Business app through coexistence, replies sent from that phone do not appear in Wasi today. Our guide to [using the Business app and API on the same number](/blog/whatsapp-business-app-and-api-same-number) suggests a written rule for who answers where.

Team size does not change Meta's bill. Meta charges per delivered message, not per agent, so what you pay Meta depends on how many messages you send, not on how many people send them. Wasi's plan has its own monthly price. You can [sign up for Wasi](/marketing/signup.html), connect your number and invite your team from Settings.

## A checklist before you switch the team over

- Invite each person with the narrowest role that fits their work. Most front-line staff are Agents.
- Write the house rule down: one chat, one owner; everyone else uses notes.
- Name who empties **Unassigned** and **Needs a person**, and at what times.
- Add five to ten canned responses for the questions you answer every day.
- Agree on who may close chats, since Agents cannot.
- If the owner still answers from the phone, decide which customers stay on the phone and which move to the inbox.
- Review response times weekly and rebalance chats instead of guessing who is busy.
