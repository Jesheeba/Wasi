# Privacy policy: proposed changes (DRAFT, not published)

For: the lawyer reviewing `marketing/privacy.html`. Prepared 2026-12-23. Nothing here is live. Items in [brackets] need an answer first.

## 1. Section 5, new entry: connected partner apps
Why: the policy says data goes only to service providers needed to run Wasi. An app a client connects (first: Zeedra) also receives data.

> **Apps you connect.** You can connect a partner app, such as Zeedra, to your Wasi account. We share data with that app only after you choose Allow. The app can then send WhatsApp messages from your number, manage your message templates, receive your incoming messages (including files your customers send) and delivery updates, read leads from the Facebook Pages you connect, and record your marketing consent confirmation when you give it in that app. The app handles this data under its own privacy policy. You can disconnect it at any time in Wasi or in the partner app; it then stops receiving new data, but keeps what it already received under its own policy.

Also change "We share data only with the service providers needed to run Wasi, and only for that purpose" to:

> We share data with the service providers needed to run Wasi, only for that purpose, and with apps you choose to connect.

## 2. Section 5: AI assistant
Why: the policy says Wasi does not currently send customers' message content to any AI provider. The AI assistant does so on accounts where it is switched on, so the sentence must be replaced before any client uses it.

Replace the paragraph starting "Wasi does not currently send your customers' message content" with:

> **AI assistant.** The AI assistant answers your customers' WhatsApp messages. It is off unless your account's owner or an admin agrees to a specific statement and switches it on. When it is on, we send the customer's message, the recent part of that conversation and the business information you provide to the AI provider of the API key used for your account (Anthropic or OpenAI), so its model can write a reply. We do not add your customers' phone numbers or contact names, but a message may contain personal details the customer typed. You can switch it off and withdraw your agreement at any time.

> We keep a record of the assistant's replies and the messages they answered for [period].

Also add AI steps in automation flows and AI-matched rules, which send message text the same way, and Instagram messages if the assistant is used there.

## 3. Section 5: hosting
- Replace "Render: application hosting" with [name of the VPS provider and country].
- "Supabase: database hosting" becomes "Supabase: database and file storage".

## 4. Section 2: data not yet listed
- Instagram direct messages and comments, for accounts that connect Instagram.
- Leads from Facebook and Instagram lead forms.
- Marketing consent confirmations: the wording accepted, the time, and the name or email of the person who confirmed.

## Questions for the lawyer
1. Are the two marketing consent statements and the AI consent statement in the app adequate under India's Digital Personal Data Protection Act, 2023?
2. Must a client tell its own customers that an AI processes their messages?
3. Is a data-sharing agreement with Zeedra needed? It should at least say that only an owner or admin confirms marketing consent, with a box that is not ticked in advance.
4. Do AI providers' retention and location terms need to be stated? [Check each provider's current terms.]
5. Do Meta's terms allow sending WhatsApp message content to these AI providers for this purpose?
6. Do existing clients need notice by email? Section 11 promises it for significant changes.
