// Every message Wasi sends to its own sales leads (build-docs/features/sales-leads.md).
// WhatsApp texts are Meta templates: changing one here does not change the
// approved copy, so give a changed text a new template name.
const SITE = 'https://wasi.sirahagents.com';
const DEMO_PAGE = `${SITE}/marketing/book-demo.html`;
const SIGNUP_PAGE = `${SITE}/marketing/signup.html`;
const APP = `${SITE}/app`;

const CODE_TEMPLATE = 'wasi_lead_code';
const STOP_FOOTER = 'Reply STOP to stop these messages';

const wa = (template, subject, text) => ({ channel: 'whatsapp', template, subject, text });
const email = (subject, text) => ({ channel: 'email', subject, text });

// Shown when the team moves a card; sent only when they choose to. WhatsApp and
// email carry the same words.
const STAGE_MESSAGES = {
  contacted: wa('wasi_lead_contacted', 'Your Wasi demo: what comes next',
    'Hi {{name}}, thank you for speaking with us. Next is a 45-minute demo of Wasi, using the way your business answers customers today. Reply with a day and time that suits you, and we will set it up. - Team Wasi'),
  not_attended: wa('wasi_lead_not_attended', 'We missed you at your Wasi demo',
    `Hi {{name}}, we were ready for your Wasi demo but could not connect with you. No problem. Pick a new time here: ${DEMO_PAGE} or reply and we will set it up. - Team Wasi`),
  demo_done: wa('wasi_lead_demo_done', 'Thank you for joining the Wasi demo',
    `Hi {{name}}, thank you for joining the Wasi demo. When you are ready, start here: ${SIGNUP_PAGE} We help you connect your number, import your contacts and train your team, at no extra charge. Reply if you have a question. - Team Wasi`),
  won: wa('wasi_lead_won', 'Welcome to Wasi',
    'Welcome to Wasi, {{name}}. Your next step is connecting your WhatsApp number, and we will help you with it. Reply here whenever you need us. - Team Wasi'),
  lost: wa('wasi_lead_lost', 'Thank you for looking at Wasi',
    'Hi {{name}}, thank you for taking the time to look at Wasi. If things change, reply to this message and we will pick up from there. We wish your business well. - Team Wasi'),
};

// afterHours counts from the moment the lead entered the stage. A WhatsApp step
// goes by email when WhatsApp is not possible for that lead.
const SEQUENCES = {
  A: {
    stage: 'didnt_book',
    steps: [
      { key: 'A1', afterHours: 1, ...wa('wasi_lead_a1', 'Your Wasi demo: only the time is missing',
        `Hi {{name}}, you were one step away from your Wasi demo: only the time was missing. It takes 45 minutes and is built around how your business answers customers today. Pick a time: ${DEMO_PAGE} - Team Wasi`) },
      { key: 'A2', afterHours: 24, ...email("One phone works for 10 chats a day. Then it doesn't.",
        `Hi {{name}},

Most businesses start with WhatsApp on one phone. It works until two people need to reply, a customer is answered twice, or an enquiry from last night is found at noon.

Wasi puts your WhatsApp chats in one inbox for your whole team. You can see who is handling each chat, set replies for common questions, and send a campaign and see the result for each person.

See it with your own business in 45 minutes: ${DEMO_PAGE}

Team Wasi`) },
      { key: 'A3', afterHours: 72, ...wa('wasi_lead_a3', 'Which of these takes most of your time?',
        'Hi {{name}}, a quick question. Which of these takes most of your time? 1. Answering the same questions 2. Chats spread over several phones 3. Following up with people who went quiet. Reply 1, 2 or 3 and we will show you how Wasi handles it. - Team Wasi') },
      { key: 'A4', afterHours: 144, ...email('Your demo request, before we close it',
        `Hi {{name}},

This is our last note about your demo request. If you start with Wasi, we help you with the setup at no extra charge:
- connecting your WhatsApp number
- importing your contacts
- training you and your team

Pick a time: ${DEMO_PAGE}

Not the right time? Reply "later" and tell us when.

Team Wasi`) },
    ],
  },
  S: {
    stage: 'signed_up',
    steps: [
      { key: 'S1', afterHours: 3, ...email('Your Wasi account is waiting for one step',
        `Hi {{name}},

Your Wasi account is created. It opens as soon as the payment is done: ${APP}

Did something go wrong while paying, or do you have a question first? Reply to this email and a person will help you.

Team Wasi`) },
      { key: 'S2', afterHours: 48, ...email('Would you like to see Wasi first?',
        `Hi {{name}},

If you want to look before you pay, ask for a 45-minute demo. We will show you Wasi with your own business in mind: ${DEMO_PAGE}

Team Wasi`) },
      { key: 'S3', afterHours: 144, ...email('Shall we help you start?',
        `Hi {{name}},

This is our last note about your account. If setup is what is holding you back, we connect your number, import your contacts and train your team with you, at no extra charge.

Finish here: ${APP} or reply and tell us what is missing.

Team Wasi`) },
    ],
  },
  C: {
    stage: 'not_attended',
    steps: [
      { key: 'C2', afterHours: 24, ...email('Missed the call? Here is the short version',
        `Hi {{name}},

Business days get busy. This is what you would have seen:
- One inbox: your team answers WhatsApp together and sees who has each chat
- Bot flows and keyword replies: common questions are answered without you
- Campaigns: send an approved message to a group and see who received, read or missed it
- Contacts: import your CSV or Excel file and sort people with tags

Want the full walkthrough? Pick a new time: ${DEMO_PAGE}

Team Wasi`) },
      { key: 'C3', afterHours: 72, ...wa('wasi_lead_c3', 'Would another time suit you better?',
        `Hi {{name}}, would another time suit you better? Reply with a day and time and we will do our best to fit you in, or pick one here: ${DEMO_PAGE} - Team Wasi`) },
      { key: 'C4', afterHours: 168, ...email('Closing your demo request',
        `Hi {{name}},

We will stop following up after this note. If you start with Wasi later, we still help you connect your number, import your contacts and train your team, at no extra charge.

Ask for a demo any time: ${DEMO_PAGE}

Team Wasi`) },
    ],
  },
  D: {
    stage: 'demo_done',
    steps: [
      { key: 'D2', afterHours: 48, ...email('We do the setup with you',
        `Hi {{name}},

After a demo, the question is often "when will I find time to set this up?"

We do it with you: we connect your number, import your contacts and train your team, at no extra charge.

Choose your plan: ${SITE}/#pricing

Team Wasi`) },
      { key: 'D3', afterHours: 120, ...wa('wasi_lead_d3', 'What is stopping you from starting?',
        'Hi {{name}}, what is stopping you from starting with Wasi this week? If it is the setup, we do it with you at no extra charge. If it is something else, tell us. Reply YES and we will start your setup. - Team Wasi') },
      { key: 'D4', afterHours: 336, ...email('Should we close your file?',
        `Hi {{name}},

We will stop here. One favour: reply with one word.
- "Yes": we start your setup
- "Later": tell us when, and we will check back then
- "No": and if you can, what would have changed your mind

Team Wasi`) },
    ],
  },
};

// Booked demo calls. beforeMin counts back from the call; lateMin is how long
// after that moment it may still go. The words must stay true until then.
const CHANGE = 'To change the time, reply to this message. - Team Wasi';
const CALL_MESSAGES = {
  call_booked: { ...wa('wasi_demo_booked', 'Your Wasi demo is booked for {{time}}',
    `Hi {{name}}, your Wasi demo is booked for {{time}} (45 minutes). Join on Google Meet: {{link}} ${CHANGE}`), channels: ['whatsapp', 'email'] },
  call_1d: { ...wa('wasi_demo_1_day', 'Tomorrow: your Wasi demo, {{time}}',
    `Hi {{name}}, a reminder that your Wasi demo is tomorrow, {{time}} (45 minutes). Join on Google Meet: {{link}} ${CHANGE}`), channels: ['whatsapp', 'email'], beforeMin: 1440, lateMin: 120 },
  call_1h: { ...wa('wasi_demo_1_hour', 'In 1 hour: your Wasi demo',
    `Hi {{name}}, your Wasi demo starts in 1 hour, at {{time}}. Join on Google Meet: {{link}} ${CHANGE}`), channels: ['whatsapp', 'email'], beforeMin: 60, lateMin: 10, retries: 1 },
  call_5m: { ...wa('wasi_demo_5_minutes', '',
    'Hi {{name}}, your Wasi demo starts in 5 minutes, at {{time}}. Please join on Google Meet here: {{link}} We are ready for you. - Team Wasi'), channels: ['whatsapp'], beforeMin: 5, lateMin: 3, retries: 0 },
};
const whenText = (at) => new Date(at).toLocaleString('en-IN', {
  timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
});

const BY_KEY = { ...STAGE_MESSAGES, ...CALL_MESSAGES };
for (const s of Object.values(SEQUENCES)) for (const step of s.steps) BY_KEY[step.key] = step;

// What Meta has to approve before any of this can go on WhatsApp.
const TEMPLATES = [
  { name: CODE_TEMPLATE, category: 'Authentication', language: 'en', codeExpirationMinutes: 10, addSecurityDisclaimer: true, otpButtonType: 'COPY_CODE' },
  ...Object.values(CALL_MESSAGES).map((m) => ({
    name: m.template, category: 'Utility', language: 'en', body: m.text,
    bodyParamExamples: { name: 'Priya', time: 'Wed, 7 Jan, 11:00 am', link: 'https://meet.google.com/abc-defg-hij' },
  })),
  ...Object.values(BY_KEY).filter((m) => m.template && !m.channels).map((m) => ({
    name: m.template, category: 'Marketing', language: 'en', body: m.text, bodyParamExamples: { name: 'Priya' }, footer: STOP_FOOTER,
  })),
];

const fill = (text, params) => text.replace(/\{\{(\w+)\}\}/g, (_, k) => params[k] ?? '');

module.exports = { SITE, STAGE_MESSAGES, SEQUENCES, CALL_MESSAGES, BY_KEY, TEMPLATES, CODE_TEMPLATE, fill, whenText };
