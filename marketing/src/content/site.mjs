// Single source of truth for the Leadbase marketing site: routes, navigation,
// exact copy from docs/LEADBASE-MARKETING-BLUEPRINT.md, sample records and
// publication configuration. Every link destination comes from here.

export const APP_SIGN_IN_URL = "https://leadbase.aeternatechlabs.com/login/?start=microsoft";

export const SITE = {
  name: "Leadbase",
  tagline: "A CRM for WhatsApp conversations, calls and sales follow-ups.",
  homeTitle: "Leadbase CRM | WhatsApp, calls and sales follow-ups",
  homeDescription:
    "See how Leadbase brings WhatsApp conversations, calls and follow-up tasks together. Follow a sample enquiry from first reply to next action.",
};

// Nine features. `group` controls the two-column Product menu.
export const FEATURES = [
  {
    slug: "leads",
    name: "Leads",
    group: "Sales",
    h1: "Know who owns the next step.",
    lead: "Keep contacts, companies and sales activity together.",
    index:
      "Contacts, companies, stages, notes and activity on one record, with an owner and a next step.",
    title: "Leads | Leadbase CRM",
    description:
      "Keep contacts, companies and sales activity on one lead record, with an owner, a stage and a next task.",
    next: "tasks",
  },
  {
    slug: "tasks",
    name: "Tasks and follow-ups",
    group: "Sales",
    h1: "Keep the promise you made on the call.",
    lead: "Turn an agreed follow-up into a task with an owner and a due time.",
    index:
      "Follow-ups with an owner and a due time, so a promise made on a call becomes work on the list.",
    title: "Tasks and follow-ups | Leadbase CRM",
    description:
      "Turn an agreed follow-up into a task with an owner and a due time, so a promise made on a call stays on the list.",
    next: "performance",
  },
  {
    slug: "sourcing",
    name: "Lead sourcing",
    group: "Sales",
    h1: "Review the business before you assign it.",
    lead: "Separate incomplete records from prospects your team can review for outreach.",
    index:
      "Saved searches and a review step before a business becomes a prospect your team can call.",
    title: "Lead sourcing | Leadbase CRM",
    description:
      "Review business details, resolve missing information and assign prospects to an eligible owner before any call.",
    next: "leads",
  },
  {
    slug: "performance",
    name: "Team performance",
    group: "Sales",
    h1: "See what still needs attention.",
    lead: "Review outstanding work alongside calls and outcomes.",
    index: "Pending work, calls and outcomes for the team, with each count linked to its records.",
    title: "Team performance | Leadbase CRM",
    description:
      "Review pending work, calls and outcomes for the team, with every count linked to the records behind it.",
    next: "sourcing",
  },
  {
    slug: "whatsapp",
    name: "WhatsApp",
    group: "Conversations",
    h1: "Pick up the conversation with context.",
    lead: "Read the exchange, see who owns it and take over when needed.",
    index:
      "Conversations with the 24-hour window, approved templates and a clear handoff to a person.",
    title: "WhatsApp inbox | Leadbase CRM",
    description:
      "Read the WhatsApp exchange, see who owns the conversation and take over from the assistant when a customer needs a person.",
    next: "ai-receptionist",
  },
  {
    slug: "ai-receptionist",
    name: "AI receptionist",
    group: "Conversations",
    h1: "Give the first reply a clear handoff.",
    lead: "The assistant draws on approved business information and can bring in a person.",
    index: "An assistant that answers from approved knowledge and brings in a person when needed.",
    title: "AI receptionist | Leadbase CRM",
    description:
      "An AI assistant that answers from approved business information and brings in a team member when a customer needs one.",
    next: "knowledge",
  },
  {
    slug: "knowledge",
    name: "Knowledge base",
    group: "Conversations",
    h1: "Decide what the assistant can draw on.",
    lead: "Keep the information behind customer answers in one place.",
    index: "Versioned answers the assistant can draw on, with draft, approved and live states.",
    title: "Knowledge base | Leadbase CRM",
    description:
      "Keep approved business information in one versioned place, with draft, approved and live states the team controls.",
    next: "whatsapp",
  },
  {
    slug: "calling",
    name: "Calling",
    group: "Conversations",
    h1: "Bring the customer record to the call.",
    lead: "Review the request, place a team call and record what happened.",
    index: "The dialer, call history, outcomes and optional recording for team calls.",
    title: "Calling and dialer | Leadbase CRM",
    description:
      "Review the customer request, place a team call from the record and save the outcome with the next step.",
    next: "ai-calls",
  },
  {
    slug: "ai-calls",
    name: "AI calls",
    group: "Conversations",
    h1: "A callback starts with a request.",
    lead: "Explore how an AI assistant can handle eligible callbacks when enabled.",
    index:
      "Callback campaigns for eligible contacts, with outcomes, transcripts and recordings reviewed by the team.",
    title: "AI callbacks | Leadbase CRM",
    description:
      "See how an AI assistant can handle eligible callbacks when enabled, then let the team review the outcome in Leadbase.",
    next: "calling",
  },
];

export const FEATURE_GROUPS = [
  { name: "Sales", slugs: FEATURES.filter((f) => f.group === "Sales").map((f) => f.slug) },
  {
    name: "Conversations",
    slugs: FEATURES.filter((f) => f.group === "Conversations").map((f) => f.slug),
  },
];

export const ROLES = [
  {
    slug: "sales",
    name: "For sales reps",
    short: "Sales",
    h1: "Start with the follow-up that’s due.",
    question: "Who am I calling next?",
    title: "Leadbase CRM for sales | Leadbase CRM",
    description:
      "Start the day with the follow-up that is due: review the task, open the request and save the outcome on the record.",
    feature: "calling",
  },
  {
    slug: "managers",
    name: "For managers",
    short: "Managers",
    h1: "See where the team needs help.",
    question: "Which follow-ups still need attention?",
    title: "Leadbase CRM for sales managers | Leadbase CRM",
    description:
      "Review pending work, inspect the records behind it and check the owner when follow-ups need attention.",
    feature: "performance",
  },
  {
    slug: "lead-generation",
    name: "For lead generation teams",
    short: "Lead generation",
    h1: "Make the handoff to sales clear.",
    question: "Which prospects are ready for review?",
    title: "Leadbase CRM for lead generation | Leadbase CRM",
    description:
      "Check missing business details, verify the prospect record and assign an eligible owner before outreach begins.",
    feature: "sourcing",
  },
  {
    slug: "owners",
    name: "For business owners",
    short: "Owners",
    h1: "Trace an enquiry from first reply to follow-up.",
    question: "What happened after the first message?",
    title: "Leadbase CRM for business owners | Leadbase CRM",
    description:
      "See the assistant’s first reply, identify the person who owns the enquiry and review the outcome of the follow-up.",
    feature: "leads",
  },
];

export const FAQS = [
  {
    q: "What is Leadbase?",
    a: "Leadbase is a sales CRM that brings leads, WhatsApp conversations, calls and follow-up tasks into one workspace.",
  },
  {
    q: "Can a person take over from AI?",
    a: "Yes. A team member can review the conversation and take over the reply.",
  },
  {
    q: "How do AI callbacks work?",
    a: "Where enabled, an AI assistant can handle eligible callbacks. The team can review the outcome in Leadbase. A prospect assignment alone does not authorise a call.",
  },
  {
    q: "Can we bring existing records into Leadbase?",
    a: "Leadbase includes an import workflow. Ask about supported fields and file preparation for your records.",
  },
  {
    q: "How can I see the product?",
    a: "Follow the sample enquiry in the product tour or prepare a demo request for your team.",
  },
  {
    q: "Can we limit what team members can do?",
    a: "Roles and permissions control access to features and actions.",
  },
  {
    q: "What does Leadbase cost?",
    a: "Public pricing is not listed here. Include your team size and the features you need in your demo request.",
  },
  {
    q: "Does the tour contact real people?",
    a: "No. It uses fictional records and makes no calls or messages.",
  },
];

// Table snapshot at 2:12 pm (§6).
export const TABLE_ROWS = [
  {
    name: "Kavya Rao",
    company: "Luma Paper",
    stage: "Contacted",
    owner: "Priya Shah",
    task: "Call at 4:15 pm",
  },
  {
    name: "Dev Malik",
    company: "Elm Stationery",
    stage: "New",
    owner: "Asha Roy",
    task: "Review enquiry",
  },
  {
    name: "Meera Sen",
    company: "Fieldstone Print",
    stage: "Qualified",
    owner: "Priya Shah",
    task: "Prepare proposal",
  },
  {
    name: "Omar Das",
    company: "Kite Paper",
    stage: "Proposal sent",
    owner: "Asha Roy",
    task: "Follow up tomorrow",
  },
];

export const TOUR_STEPS = [
  {
    n: 1,
    key: "enquiry",
    label: "Enquiry",
    time: "2:08 pm",
    title: "Kavya asks about the plans",
    proves: "The assistant identifies its role.",
  },
  {
    n: 2,
    key: "handoff",
    label: "Handoff",
    time: "2:09 pm",
    title: "The request reaches Priya",
    proves: "A person sees the original request.",
  },
  {
    n: 3,
    key: "owner",
    label: "Owner",
    time: "2:12 pm",
    title: "Priya commits to a time",
    proves: "The commitment belongs to a named person.",
  },
  {
    n: 4,
    key: "call",
    label: "Call",
    time: "4:15 pm",
    title: "Priya makes the team call",
    proves: "The illustrated call is human.",
  },
  {
    n: 5,
    key: "outcome",
    label: "Outcome",
    time: "4:24 pm",
    title: "The record gets a new next step",
    proves: "The same record now has a new action.",
  },
];

const featureRoutes = FEATURES.map((f) => ({
  path: `/product/${f.slug}/`,
  kind: "feature",
  slug: f.slug,
  title: f.title,
  description: f.description,
}));

const roleRoutes = ROLES.map((r) => ({
  path: `/solutions/${r.slug}/`,
  kind: "role",
  slug: r.slug,
  title: r.title,
  description: r.description,
}));

// 19 content routes including Home and Tour (§7).
export const ROUTES = [
  { path: "/", kind: "home", title: SITE.homeTitle, description: SITE.homeDescription },
  {
    path: "/product/",
    kind: "product",
    title: "Product overview | Leadbase CRM",
    description:
      "One record for the conversation and the work that follows: leads, tasks, sourcing, performance and the conversations around them.",
  },
  ...featureRoutes,
  ...roleRoutes,
  {
    path: "/tour/",
    kind: "tour",
    title: "Product tour | Leadbase CRM",
    description:
      "Follow one sample enquiry through Leadbase: the first reply, the handoff, the agreed call at 4:15 pm and the next step.",
  },
  {
    path: "/controls/",
    kind: "controls",
    title: "Controls | Leadbase CRM",
    description:
      "See how role access, approved knowledge, human takeover and audit history decide who can act and when.",
  },
  {
    path: "/faq/",
    kind: "faq",
    title: "FAQs | Leadbase CRM",
    description:
      "Answers about Leadbase: what it is, how human takeover works, AI callbacks, imports, access control and pricing.",
  },
  {
    path: "/demo/",
    kind: "demo",
    title: "Request a demo | Leadbase CRM",
    description:
      "Tell us how your team handles enquiries today and which part of Leadbase you would like to explore.",
  },
];

export const CONFIRM_ROUTE = {
  path: "/demo/confirmed/",
  kind: "confirmed",
  title: "Demo request received | Leadbase CRM",
  description: "A neutral confirmation page for a Leadbase demo request.",
};

// Publication configuration. Local preview always stays in the honest fallback
// mode: noindex, no canonical, nothing sent. Release requires each value below.
export function readConfig(env = process.env) {
  const origin = (env.MARKETING_ORIGIN ?? "").trim();
  const contact = (env.MARKETING_CONTACT_EMAIL ?? "").trim();
  const privacy = (env.MARKETING_PRIVACY_URL ?? "").trim();
  const demoEndpoint = (env.MARKETING_DEMO_ENDPOINT ?? "").trim();
  return {
    release: env.MARKETING_RELEASE === "1" || env.MARKETING_RELEASE === "true",
    origin,
    contact,
    privacy,
    demoEndpoint,
  };
}

const DUMMY =
  /^(todo|tbd|example|placeholder|changeme|test|dummy)(\b|[._-])|example\.(com|org|net)|\.invalid$/i;

export function validateRelease(config) {
  const gaps = [];
  if (!config.release) return gaps;
  if (!/^https:\/\/[a-z0-9.-]+(\.[a-z]{2,})(:\d+)?$/i.test(config.origin)) {
    gaps.push(
      "MARKETING_ORIGIN: set the verified HTTPS marketing origin (public host, distinct from the private app).",
    );
  } else {
    if (DUMMY.test(config.origin)) gaps.push("MARKETING_ORIGIN: value looks like a placeholder.");
    if (/leadbase\.aeternatechlabs\.com\/?$/i.test(new URL(config.origin).hostname)) {
      gaps.push("MARKETING_ORIGIN: must be distinct from the private CRM host.");
    }
  }
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(config.contact) || DUMMY.test(config.contact)) {
    gaps.push(
      "MARKETING_CONTACT_EMAIL: set the approved Leadbase product contact address (not a placeholder).",
    );
  }
  if (!/^https:\/\/.+/i.test(config.privacy) || DUMMY.test(config.privacy)) {
    gaps.push("MARKETING_PRIVACY_URL: set the approved product privacy information URL.");
  }
  if (config.demoEndpoint && !/^https:\/\/.+/i.test(config.demoEndpoint)) {
    gaps.push(
      "MARKETING_DEMO_ENDPOINT: must be an HTTPS endpoint, or leave it empty to use the email draft mode.",
    );
  }
  return gaps;
}

export function demoMode(config) {
  if (config.release && config.demoEndpoint) return "endpoint";
  if (config.release && config.contact) return "email";
  return "local";
}
