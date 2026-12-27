import { z } from "zod";

/** Lead stages in pipeline order (MASTER-PLAN §10). Nurture and Do not contact sit outside it. */
export const leadStages = [
  "new",
  "contacted",
  "qualified",
  "discovery_booked",
  "proposal_sent",
  "won",
  "lost",
  "nurture",
  "do_not_contact",
] as const;
export type LeadStage = (typeof leadStages)[number];
export const leadStageSchema = z.enum(leadStages);

export const leadStageLabels: Record<LeadStage, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  discovery_booked: "Discovery booked",
  proposal_sent: "Proposal sent",
  won: "Won",
  lost: "Lost",
  nurture: "Nurture",
  do_not_contact: "Do not contact",
};

/** The website's 8 services with the same slugs, plus "not sure" (MASTER-PLAN §10). */
export const services = [
  { slug: "web-development", name: "Web Development" },
  { slug: "mobile-app-development", name: "Mobile Apps" },
  { slug: "business-automation", name: "Business Automation" },
  { slug: "crm-solutions", name: "CRM Solutions" },
  { slug: "lms-development", name: "LMS Development" },
  { slug: "e-commerce", name: "E-commerce" },
  { slug: "it-cloud-services", name: "IT & Cloud Services" },
  { slug: "ai-data-solutions", name: "AI & Data Solutions" },
  { slug: "not-sure", name: "Not sure yet" },
] as const;
export type ServiceSlug = (typeof services)[number]["slug"];
export const serviceSlugs = services.map((s) => s.slug) as [ServiceSlug, ...ServiceSlug[]];
export const serviceSlugSchema = z.enum(serviceSlugs);
export const serviceName = (slug: string): string =>
  services.find((s) => s.slug === slug)?.name ?? slug;

export const leadSources = [
  "website",
  "whatsapp",
  "inbound_call",
  "manual",
  "import",
  "apify",
  "cold_email",
  "ai_call",
] as const;
export type LeadSource = (typeof leadSources)[number];
export const leadSourceSchema = z.enum(leadSources);
export const leadSourceLabels: Record<LeadSource, string> = {
  website: "Website form",
  whatsapp: "Inbound WhatsApp",
  inbound_call: "Inbound call",
  manual: "Manual entry",
  import: "CSV import",
  apify: "Apify prospect",
  cold_email: "Cold email",
  ai_call: "AI call",
};

/** Channels a consent can cover (MASTER-PLAN §7). */
export const consentChannels = ["call", "ai_call", "whatsapp", "email"] as const;
export type ConsentChannel = (typeof consentChannels)[number];
export const consentChannelSchema = z.enum(consentChannels);
export const consentChannelLabels: Record<ConsentChannel, string> = {
  call: "Team call",
  ai_call: "AI call",
  whatsapp: "WhatsApp",
  email: "Email",
};

export const consentPurposes = ["enquiry", "promotional"] as const;
export type ConsentPurpose = (typeof consentPurposes)[number];

/** Relationship bases under TCCCPR §2(bb) as amended 18 Sep 2026 (MASTER-PLAN §3.1). */
export const consentBases = ["enquiry", "application", "relationship"] as const;
export type ConsentBasis = (typeof consentBases)[number];
export const consentBasisLabels: Record<ConsentBasis, string> = {
  enquiry: "Enquiry",
  application: "Application",
  relationship: "Existing relationship",
};

/** The reply choice on the website form (MASTER-PLAN §3.5). */
export const replyChoices = ["phone", "whatsapp", "email"] as const;
export type ReplyChoice = (typeof replyChoices)[number];
export const replyChoiceSchema = z.enum(replyChoices);

/** Channels each reply choice grants for the enquiry (MASTER-PLAN §3.5). */
export const channelsForChoice: Record<ReplyChoice, ConsentChannel[]> = {
  phone: ["call", "ai_call"],
  whatsapp: ["whatsapp"],
  email: ["email"],
};

export const taskTypes = ["follow_up", "callback", "meeting", "send_info", "other"] as const;
export type TaskType = (typeof taskTypes)[number];
export const taskTypeSchema = z.enum(taskTypes);
export const taskTypeLabels: Record<TaskType, string> = {
  follow_up: "Follow-up",
  callback: "Callback",
  meeting: "Meeting",
  send_info: "Send info",
  other: "Other",
};

export const languages = [
  "en",
  "hi",
  "kn",
  "ta",
  "te",
  "bn",
  "mr",
  "gu",
  "ml",
  "pa",
  "or",
  "as",
] as const;
export type Language = (typeof languages)[number];
export const languageSchema = z.enum(languages);
export const languageLabels: Record<Language, string> = {
  en: "English",
  hi: "Hindi",
  kn: "Kannada",
  ta: "Tamil",
  te: "Telugu",
  bn: "Bengali",
  mr: "Marathi",
  gu: "Gujarati",
  ml: "Malayalam",
  pa: "Punjabi",
  or: "Odia",
  as: "Assamese",
};

/** Starting tags, agreed with the owner (§10). Admins manage the list in Settings. */
export const defaultTags = ["priority", "referral", "partner"] as const;

export const notificationKinds = [
  "lead_assigned",
  "task_due",
  "system",
  "handoff_assigned",
  "handoff_escalated",
  "budget_alert",
  "ai_call_result",
  "call_result",
  "sourcing",
] as const;
export type NotificationKind = (typeof notificationKinds)[number];
