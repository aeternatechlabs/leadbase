import {
  callModeSchema,
  defaultOptOutKeywords,
  defaultLanguageStates,
  languageStatesSchema,
  leadStageSchema,
} from "@leadbase/shared";
import { z } from "zod";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, for example 09:30.");
/** 0 = Sunday ... 6 = Saturday, as in Date#getDay. */
const weekday = z.number().int().min(0).max(6);

const window = z
  .object({ days: z.array(weekday).min(1).max(7), start: time, end: time })
  .refine((w) => w.start < w.end, { error: "The end time must be after the start time." });

/** Support, outbound calling and lead generation hours, in IST (MASTER-PLAN §2, §13). */
export const hoursSchema = z.object({
  support: window,
  outbound: window,
  /** Lead-generation work clock and Get more assignment window. */
  staffShift: window.default({ days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "17:00" }),
  /** ISO dates (YYYY-MM-DD) when outbound calls stop. */
  holidays: z.array(z.iso.date()).max(100),
});
export type HoursSettings = z.infer<typeof hoursSchema>;

export const defaultHours: HoursSettings = {
  support: { days: [0, 1, 2, 3, 4, 5, 6], start: "09:30", end: "22:00" },
  outbound: { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "19:00" },
  staffShift: { days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "17:00" },
  holidays: [],
};

/** Relationship bases and the two call switches (MASTER-PLAN §3.1, §13). */
export const complianceSchema = z.object({
  /** TCCCPR §2(bb)(ii): enquiry basis, default 7 days. */
  enquiryDays: z.number().int().min(1).max(90),
  /** TCCCPR §2(bb)(iii): application basis, default 3 months (90 days). */
  applicationDays: z.number().int().min(1).max(365),
  /** Lead stages that start a basis. Pending the Phase 9 lawyer's confirmation. */
  stageBasis: z.object({
    application: z.array(leadStageSchema),
    relationship: z.array(leadStageSchema),
  }),
  /** Off until the A2P declaration and Consent Register questions are answered. */
  aiCallsToCustomers: z.boolean(),
  /** Off until Vobiz confirms in writing which number series may be used. */
  teamCallsToCustomers: z.boolean(),
  /** E.164 numbers that may be called while the switches are off. */
  testNumbers: z.array(z.string().regex(/^\+[1-9]\d{7,14}$/)).max(20),
  /**
   * Phase 8A: human calls to Apify prospects from the 140-series number (§3.1). Off until the
   * 140 number is live; settings saved before Phase 8A read it as off.
   */
  prospectCalls: z.boolean().default(false),
  /**
   * Phase 8A.1: agents call prospects from their own phones (management decision, 2 Dec 2026,
   * §3.1). Admin only, off by default; settings saved before 8A.1 read it as off.
   */
  manualProspectCalls: z.boolean().default(false),
  /**
   * OUTREACH-BLUEPRINT §2.2: promotional calls use the ordinary number while no 140-series number
   * is set. Admin only, off by default, every change audited.
   */
  ordinaryUntil140: z.boolean().default(false),
  /** Allows the ordinary Sarvam caller for automatic cold AI calls until a 140 number is set. */
  sarvamOrdinaryUntil140: z.boolean().default(false),
});
export type ComplianceSettings = z.infer<typeof complianceSchema>;

const number140 = z
  .string()
  .regex(/^\+91140\d{7}$/, "A 140-series number starts with +91140 and has 7 more digits.")
  .nullable()
  .default(null);
const promotionalCap = z.number().int().min(0).max(2000);

/** Settings → Calls → Numbers (OUTREACH-BLUEPRINT §2.1): 140 numbers and promotional caps. */
export const numbersSchema = z.object({
  vobiz140: number140,
  plivo140: number140,
  /** A Sarvam 140 number comes through a Plivo or SIP connection; used by AI calls (O6). */
  sarvam140: number140,
  sarvam140ConnectionId: z.string().trim().min(1).max(100).nullable().default(null),
  /** Promotional calls per ordinary number per IST day (§2.3). */
  caps: z
    .object({ vobiz: promotionalCap, plivo: promotionalCap, sarvam: promotionalCap })
    .default({ vobiz: 200, plivo: 200, sarvam: 200 }),
});
export type NumbersSettings = z.infer<typeof numbersSchema>;

export const defaultNumbers: NumbersSettings = {
  vobiz140: null,
  plivo140: null,
  sarvam140: null,
  sarvam140ConnectionId: null,
  caps: { vobiz: 200, plivo: 200, sarvam: 200 },
};

export const defaultCompliance: ComplianceSettings = {
  enquiryDays: 7,
  applicationDays: 90,
  stageBasis: { application: ["proposal_sent"], relationship: ["won"] },
  aiCallsToCustomers: false,
  teamCallsToCustomers: false,
  testNumbers: [],
  prospectCalls: false,
  manualProspectCalls: false,
  ordinaryUntil140: false,
  sarvamOrdinaryUntil140: false,
};

/** Lead sourcing (MASTER-PLAN §11.5, §13; owner decision 1 Dec 2026). Times are IST. */
export const sourcingSchema = z.object({
  // The daily allowance and holding capacity live on teams and employee profiles
  // (OUTREACH-BLUEPRINT §3.2, §3.4); the team-lead limit became each team lead's own allowance.
  recycleDays: z.number().int().min(1).max(90),
  unansweredBeforeClose: z.number().int().min(1).max(20),
  distributionTime: time,
  /** Daily planner times in IST (OUTREACH-BLUEPRINT §3.7). */
  planTime: time.default("18:30"),
  topUpTime: time.default("07:00"),
  middayTime: time.default("12:30"),
  /** Kept while older saved settings are parsed; the O3 planner uses topUpTime. */
  searchTime: time.default("07:00"),
  attentionTime: time,
  attentionAgeDays: z.number().int().min(1).max(60),
  defaultMaxPlaces: z.number().int().min(1).max(1000),
  /** Apify's price per 1,000 places scraped, in USD */
  pricePer1000Usd: z.number().min(0).max(100),
  /** Apify's add-on price per 1,000 places for each filter used (owner decision, 1 Dec 2026) */
  filterPricePer1000Usd: z.number().min(0).max(100).default(1),
  /** maxTotalChargeUsd on every run. Apify refuses caps under $0.50 for this actor. */
  runCapUsd: z.number().min(0.5).max(100),
  monthlyBudgetUsd: z.number().min(0).max(10_000),
  /** Off and hidden until the Phase 9 lawyer review; enrichment input stays 0 while off */
  companySizeEnrichment: z.boolean(),
  // Refill and team settings (owner decision, 2 Dec 2026). Defaults keep earlier saves valid.
  /** The line new agents get, and new searches start on */
  defaultLineId: z.string().min(1).max(64).default("bl_study_abroad"),
  /** Suggested states per language for the profile form (§3.4); never a matching filter */
  languageStates: languageStatesSchema.default(defaultLanguageStates),
  /** Automatic refill keeps this many days of supply in each line's pool */
  refillDays: z.number().int().min(1).max(14).default(2),
  /** An area is searched again only after this many days */
  areaCooldownDays: z.number().int().min(1).max(365).default(90),
  planningBufferPercent: z.number().int().min(0).max(50).default(15),
  maxParallelRuns: z.number().int().min(1).max(10).default(3),
  exhaustionPercent: z.number().int().min(1).max(100).default(20),
  exhaustionRestDays: z.number().int().min(1).max(365).default(180),
  // Call modes, Phase 8A.1 (owner decision, 2 Dec 2026, §11.5 step 11).
  /** The mode of agents with no mode of their own */
  defaultCallMode: callModeSchema.default("manual"),
  /** An Automatic agent may call in Manual when automatic calling is unavailable */
  manualFallback: z.boolean().default(true),
});
export type SourcingSettings = z.infer<typeof sourcingSchema>;

export const defaultSourcing: SourcingSettings = {
  recycleDays: 7,
  unansweredBeforeClose: 3,
  distributionTime: "09:00",
  planTime: "18:30",
  topUpTime: "07:00",
  middayTime: "12:30",
  searchTime: "07:00",
  attentionTime: "14:00",
  attentionAgeDays: 3,
  defaultMaxPlaces: 100,
  pricePer1000Usd: 4,
  filterPricePer1000Usd: 1,
  runCapUsd: 1,
  monthlyBudgetUsd: 150,
  companySizeEnrichment: false,
  defaultLineId: "bl_study_abroad",
  languageStates: defaultLanguageStates,
  refillDays: 2,
  areaCooldownDays: 90,
  planningBufferPercent: 15,
  maxParallelRuns: 3,
  exhaustionPercent: 20,
  exhaustionRestDays: 180,
  defaultCallMode: "manual",
  manualFallback: true,
};

/** AI receptionist settings (MASTER-PLAN §11.2, §13). The model itself is GEMINI_MODEL in env. */
export const aiSchema = z.object({
  enabled: z.boolean(),
  /** Below this the AI hands off instead of replying. */
  confidenceThreshold: z.number().min(0).max(1),
  /** Intents that always go to a person. */
  handoffTopics: z.array(z.string().trim().min(1).max(40)).max(20),
  tone: z.string().trim().max(300),
  /** Minutes before an unaccepted handoff escalates to admins, during business hours. */
  escalateAfterMinutes: z.number().int().min(5).max(240),
  /** Recent messages sent to the model with each reply. */
  historyMessages: z.number().int().min(2).max(40),
});
export type AiSettings = z.infer<typeof aiSchema>;

export const defaultAi: AiSettings = {
  enabled: true,
  confidenceThreshold: 0.7,
  handoffTopics: ["price", "negotiation", "complaint", "legal", "human_request"],
  tone: "Warm, clear and professional. Short sentences. No emojis unless the customer uses them.",
  escalateAfterMinutes: 30,
  historyMessages: 12,
};

/** WhatsApp settings (§11.2, §13). */
export const whatsappSchema = z.object({
  optOutKeywords: z.array(z.string().trim().min(1).max(40)).min(1).max(30),
  /** Sent after STOP, in English plus the customer's language when known. */
  optOutConfirmation: z.string().trim().min(10).max(500),
  /** Sent when a person is needed outside support hours. {start} becomes the opening time. */
  outOfHoursReply: z.string().trim().min(10).max(500),
  /** Sent when the AI hands off during support hours. */
  handoffReply: z.string().trim().min(10).max(500),
});
export type WhatsappSettings = z.infer<typeof whatsappSchema>;

export const defaultWhatsapp: WhatsappSettings = {
  optOutKeywords: [...defaultOptOutKeywords],
  optOutConfirmation:
    "You won't get any more messages or calls from Aeterna Tech Labs. If you change your mind, email info@aeternatechlabs.com.",
  outOfHoursReply:
    "Thanks for your message. A member of our team will reply when we open at {start} IST.",
  handoffReply: "Thanks. A member of our team will reply to you here shortly.",
};

/** Daily caps per paid provider (§4.1, §19). Gemini in USD, Meta and Sarvam in INR. */
export const budgetsSchema = z.object({
  geminiUsdPerDay: z.number().min(0).max(1000),
  metaInrPerDay: z.number().min(0).max(100_000),
  /** Added in Phase 4; settings saved before then get the default. */
  sarvamInrPerDay: z.number().min(0).max(100_000).default(1500),
});
export type BudgetSettings = z.infer<typeof budgetsSchema>;

export const defaultBudgets: BudgetSettings = {
  geminiUsdPerDay: 1,
  metaInrPerDay: 100,
  sarvamInrPerDay: 1500,
};

/** AI call settings (MASTER-PLAN §3.1, §11.3, §13). */
export const aiCallsSchema = z.object({
  /** Sarvam records every connected AI call; this decides whether Leadbase stores and shows it (§11.3 step 8). */
  storeRecordings: z.boolean(),
  /** "Speak to a person" during support hours (§11.3 step 5). Empty turns transfers off. */
  transferNumber: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .nullable(),
  maxAttempts: z.number().int().min(1).max(3),
  hoursBetweenAttempts: z.number().int().min(4).max(72),
  callingWindow: window.nullable().default(null),
  monthlyBudgetUsd: z.number().nonnegative().default(20),
  /**
   * Retention moved to the recording settings in Phase 5, one value for AI and team calls (§13).
   * Kept optional so settings saved in Phase 4 still parse.
   */
  retentionDays: z.number().int().min(1).max(730).optional(),
});
export type AiCallSettings = z.infer<typeof aiCallsSchema>;

export const defaultAiCalls: AiCallSettings = {
  storeRecordings: true,
  transferNumber: null,
  maxAttempts: 2,
  hoursBetweenAttempts: 24,
  callingWindow: null,
  monthlyBudgetUsd: 20,
};

/** Call recording (MASTER-PLAN §3.4, §11.4, §13). Call types and their rules are a table. */
export const recordingSchema = z.object({
  /** Records every team call, except contacts marked "Do not record" (§11.4 step 3). */
  recordAll: z.boolean(),
  /** What the customer hears when recording starts, per language (§3.4). */
  notice: z.object({
    en: z.string().trim().min(10).max(300),
    hi: z.string().trim().min(10).max(300),
    kn: z.string().trim().min(10).max(300),
  }),
  /** Recordings are deleted after this many days unless marked Keep (§3.4). AI and team calls. */
  retentionDays: z.number().int().min(1).max(730),
});
export type RecordingSettings = z.infer<typeof recordingSchema>;

/** Notice wording approved by the owner on 29 Nov 2026; native-speaker review in Phase 9. */
export const defaultRecording: RecordingSettings = {
  recordAll: false,
  notice: {
    en: "This call is recorded for quality and our records.",
    hi: "यह कॉल गुणवत्ता और हमारे रिकॉर्ड के लिए रिकॉर्ड की जा रही है।",
    kn: "ಈ ಕರೆಯನ್ನು ಗುಣಮಟ್ಟ ಮತ್ತು ನಮ್ಮ ದಾಖಲೆಗಳಿಗಾಗಿ ರೆಕಾರ್ಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ.",
  },
  retentionDays: 90,
};

/** The team dialer (§3.1, §11.4, §13). Agent mobiles live on each user. */
export const dialerSchema = z.object({
  /** Active human calling provider. Defaults to the server setting until an admin selects one. */
  provider: z.enum(["vobiz", "plivo"]).optional(),
  vobizCallerId: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .nullable()
    .optional(),
  plivoCallerId: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .nullable()
    .optional(),
  plivoMode: z.enum(["test", "service"]).optional(),
  /** Unanswered attempts to one number before it must wait (§3.1: no more than 2). */
  maxAttempts: z.number().int().min(1).max(2),
  /** At least 24 hours between unanswered attempts (§3.1). */
  hoursBetweenAttempts: z.number().int().min(24).max(168),
  /** Total unanswered calls on a website phone enquiry before one email follow-up task. */
  emailFollowUpAfterUnanswered: z.number().int().min(1).max(10).default(2),
  /** Seconds an agent gets after each call before the queue offers the next lead. */
  wrapUpSeconds: z.number().int().min(0).max(600),
  /** How inbound calls ring the on-duty agents (§11.4 step 8). */
  inboundRing: z.enum(["simultaneous", "in_order"]),
  /** Seconds each phone rings before it counts as not answered. */
  ringSeconds: z.number().int().min(10).max(60),
});
export type DialerSettings = z.infer<typeof dialerSchema>;

export const defaultDialer: DialerSettings = {
  maxAttempts: 2,
  hoursBetweenAttempts: 24,
  emailFollowUpAfterUnanswered: 2,
  wrapUpSeconds: 30,
  inboundRing: "simultaneous",
  ringSeconds: 30,
};

export const settingKeys = {
  hours: "hours",
  compliance: "compliance",
  ai: "ai",
  whatsapp: "whatsapp",
  budgets: "budgets",
  aiCalls: "ai_calls",
  recording: "recording",
  dialer: "dialer",
  sourcing: "sourcing",
  numbers: "numbers",
} as const;
