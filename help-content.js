// Page help for the "?" button next to each page title, and the first-login
// tour (build-docs/features/pro-redesign-program.md, phase 4). All help text
// lives here so it is edited in one place. Plain words, short sentences: the
// reader may be using Wasi for the first time.
//
// Shape per page: { title, intro, steps: [...], notes: [...] }. Rendered with
// textContent only, never as HTML.
(function () {
  const HELP = {
    home: {
      title: 'Home',
      intro: 'Your first screen. It shows what needs you now and, for owners and managers, how your WhatsApp is doing.',
      steps: [
        'Work through "Needs you now" first. Each line has a button that takes you straight to it.',
        'New account? Follow the setup checklist at the top. It ticks itself as you finish each step.',
        'Change the period (7, 30 or 90 days) to see the numbers for that time.',
      ],
      notes: [
        'All days are in India time.',
        'Numbers marked "too few to judge yet" become percentages once there are at least 20 messages.',
      ],
    },
    chat: {
      title: 'Chats',
      intro: 'Every WhatsApp conversation with your customers, in one shared inbox for your team.',
      steps: [
        'Pick a conversation on the left to read it and reply.',
        'Use the tabs to see chats waiting for someone, chats assigned to you, or all chats.',
        'Assign a chat to a team member so everyone knows who is handling it.',
        'Mark a chat resolved when the customer has what they need.',
      ],
      notes: [
        'You can send a normal reply only within 24 hours of the customer\'s last message. After that, WhatsApp only allows an approved template.',
        'Internal notes are seen by your team only, never by the customer.',
      ],
    },
    contacts: {
      title: 'Contacts',
      intro: 'The people you talk to on WhatsApp. Everyone who messages you is added automatically.',
      steps: [
        'Add one person with Add contact, or many at once with Import contacts (an Excel or CSV file).',
        'Tag contacts (for example "VIP" or "Lead") so you can send a campaign to just that group.',
        'Select several contacts to tag them or mark them as opted in, all at once.',
      ],
      notes: [
        'Someone who sends STOP is marked opted out and will not get marketing messages.',
      ],
    },
    campaigns: {
      title: 'Campaigns',
      intro: 'Send one approved template to many people at once: a tag, a contact list or a segment.',
      steps: [
        'Make sure you have an approved template first (Templates page).',
        'Press New Campaign and follow the steps: audience, template, values, timing, review.',
        'Open View on any campaign to see who received it, who saw it and why some did not get it.',
      ],
      notes: [
        'WhatsApp limits how many new people you can message in 24 hours. The sending-limit card tells you your current limit.',
        'People who opted out are skipped automatically.',
      ],
    },
    template: {
      title: 'Templates',
      intro: 'Message formats that WhatsApp (Meta) reviews and approves. You need one to start a conversation or send a campaign.',
      steps: [
        'Press Create Template, write your message and add sample values for any {{variables}}.',
        'Fix anything the form flags in red before you submit; those would be rejected.',
        'Wait for approval. Most templates are reviewed within minutes, some take longer.',
      ],
      notes: [
        'Pick the right category: Marketing for offers, Utility for order or account updates, Authentication for one-time codes.',
        'Meta can move a template to a different category. Wasi shows a note when that happens.',
      ],
    },
    'template-library': {
      title: 'Template Library',
      intro: 'Ready-made templates you can use as a starting point instead of writing one from scratch.',
      steps: [
        'Browse by industry, or filter by category and use case.',
        'Press Use this template to open it in the create form, then edit it to fit your business.',
        'Submit it for approval like any other template.',
      ],
      notes: [],
    },
    automation: {
      title: 'Automation',
      intro: 'Reply automatically: keyword rules answer common messages, and flows run a step-by-step conversation.',
      steps: [
        'Press New Rule: choose a keyword (for example "price") and what to reply, or which flow to start.',
        'Press New Flow for anything with several steps, like collecting a name and a date.',
        'Switch a rule on or off with its toggle. Only rules that are on will run.',
      ],
      notes: [
        'A rule with the keyword * replies to any message that no other rule matched, at most once a day per chat.',
      ],
    },
    support: {
      title: 'Support',
      intro: 'Ask the Wasi team for help. Your tickets and their answers are listed here.',
      steps: [
        'Press New Ticket and describe what went wrong, and on which page.',
        'The Wasi team replies here. Check back for the status of each ticket.',
      ],
      notes: [],
    },
    ecommerce: {
      title: 'Ecommerce',
      intro: 'Connect your WooCommerce store to send order updates on WhatsApp automatically.',
      steps: [
        'Connect your store.',
        'Choose an approved Utility template for each order event (placed, shipped and so on).',
        'Match each template variable to an order field, then switch the event on.',
      ],
      notes: [],
    },
    'whatsapp-flows': {
      title: 'Forms',
      intro: 'Forms that open inside WhatsApp, for leads, bookings, feedback or onboarding.',
      steps: [
        'Create a form from a ready-made type or build your own, question by question.',
        'Publish it, then send it from a chat or from a bot flow.',
        'Answers appear in the chat and in the form\'s responses list.',
      ],
      notes: [],
    },
    payments: {
      title: 'Payments & UPI',
      intro: 'Create payment links you can send to customers on WhatsApp.',
      steps: [
        'Press Create Payment Link and enter the amount and a description.',
        'Send the link to the customer in a chat.',
        'Paid links show their status here.',
      ],
      notes: [],
    },
    analytics: {
      title: 'Analytics',
      intro: 'How your messages, tags and team are doing over time.',
      steps: [
        'Pick a period to see how many messages were sent, delivered and seen.',
        'Read the "why did some messages not reach people" list to fix the most common problem first.',
      ],
      notes: [
        'Seen only counts people who have read receipts switched on, so the real number can be higher.',
      ],
    },
    settings: {
      title: 'Settings',
      intro: 'Your WhatsApp connection, team, consent, billing and other account settings.',
      steps: [
        'WhatsApp: connect your number and edit your business profile.',
        'Team: invite people and choose their role (Admin, Manager or Agent).',
        'Marketing consent: confirm your contacts agreed to hear from you, so marketing messages can be sent.',
      ],
      notes: [
        'Only the owner and Admins can change consent and billing.',
      ],
    },
    integrations: {
      title: 'Integrations',
      intro: 'Which outside tools are connected to your WhatsApp: webhooks, Zapier, Google Sheets, API keys and payments.',
      steps: [
        'Press a card to open its setup screen.',
        'Google Sheets: connect your Google account, and new enquiries, leads and form answers are added to a sheet in your own Drive.',
      ],
      notes: [],
    },
    ctwa: {
      title: 'Ads',
      intro: 'Leads from your Facebook and Instagram ads: lead forms, and chats started from an ad.',
      steps: [
        'Lead forms: connect the Facebook Page that runs your lead ads. New leads appear here within seconds.',
        'A lead with a phone number is also added to Contacts with the tag "Lead Ads".',
        'Use Import past leads once to bring in leads Facebook still keeps (up to 90 days).',
      ],
      notes: ['A lead form is not consent to WhatsApp marketing messages. Record consent separately before sending marketing templates.'],
    },
    instagram: {
      title: 'Instagram',
      intro: 'Comments, mentions and DMs from your Instagram account, and what Wasi replied.',
      steps: [
        'Connect your Instagram professional account (Admin or Manager). It must be linked to your Facebook Page (Page settings, Linked accounts, Instagram); Wasi checks this and warns you if not.',
        'Comments: every comment and mention in one list, with the ones still to answer first. Press Reply, write, and press Send.',
        'Open a conversation to see everything that person sent and every reply.',
        'Reply to a comment publicly or in DM, or send a DM inside 24 hours of their last message.',
        'Rules (Admin or Manager): reply automatically when a comment, DM or story reply has a keyword, publicly and/or by DM. A rule that replies by DM can also send a PDF, photo, video or audio file.',
        'Send to past comments, on a comment rule, sends that rule to people who commented in the last 7 days and got no answer.',
        'Hide or delete a comment from its conversation. A hidden comment can be shown again; a deleted one cannot.',
        'Clean-up (Admin or Manager): hide links, bad words, your own words or phone numbers automatically. Check "Try it on your comments" before you turn it on.',
        'Settings: pause, hourly and daily limits, blocked words, and AI replies to DMs no rule answered.',
        'Needs a person: the AI handed over, or a blocked word came in. Reply, then Mark done.',
      ],
      notes: [
        'Instagram allows one DM reply per comment, within 7 days of the comment, and DMs only within 24 hours of the person\'s last message.',
        'Someone who sends STOP in a DM gets no more automatic messages until they send START. Your team can still reply.',
        'One automatic reply per person every 10 minutes, so nobody gets flooded.',
        'Replies over your hourly or daily limit wait in line and go out when there is room.',
        'AI replies use your WhatsApp AI assistant\'s knowledge and monthly limit.',
      ],
    },
  };

  // First-login tour. `target` is a CSS selector; a step whose target is not
  // on screen (for example the sidebar on a phone) is shown without a
  // highlight. `manageOnly` steps are skipped for Agents.
  const TOUR = [
    { title: 'Welcome to Wasi', body: 'This is Home. It shows what needs you now. Here is a quick look around - it takes under a minute.', target: '#home-greeting' },
    { title: 'Everything is in the menu', body: 'Chats, Contacts, Campaigns, Templates and more are in the menu: on the left, or under the menu button on a phone. Press any of them to open it.', target: '.sidebar-nav' },
    { title: 'Your customers\' messages', body: 'Chats is the shared inbox where you and your team reply to customers.', target: '.sidebar-nav .nav-item[data-view="chat"]' },
    { title: 'Get set up step by step', body: 'Follow this checklist to send your first campaign. It ticks itself as you go.', target: '#home-setup', manageOnly: true },
    { title: 'Help is always here', body: 'Press the ? next to any page title for a short guide to that page.', target: '#view-home .page-help-btn' },
  ];

  const out = { HELP, TOUR };
  if (typeof module !== 'undefined' && module.exports) module.exports = out;
  else if (typeof window !== 'undefined') window.WasiHelp = out;
})();
