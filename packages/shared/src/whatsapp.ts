import { z } from "zod";

// WhatsApp, AI and handoff constants shared by the API and the CRM (MASTER-PLAN §3.3, §11.2).

/** The 24-hour customer service window (§3.3): free-form messages only inside it. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

/** Template languages (§2, owner decision 29 Nov 2026). Other languages get the English template. */
export const templateLanguages = ["en", "hi", "kn", "ta", "te"] as const;
export type TemplateLanguage = (typeof templateLanguages)[number];
export const templateLanguageSchema = z.enum(templateLanguages);

export const conversationStatuses = ["ai", "human", "closed"] as const;
export type ConversationStatus = (typeof conversationStatuses)[number];
export const conversationStatusLabels: Record<ConversationStatus, string> = {
  ai: "AI",
  human: "Team",
  closed: "Closed",
};

/** Why the AI handed a conversation to a person (§11.2). */
export const handoffReasons = [
  "price",
  "negotiation",
  "complaint",
  "legal",
  "human_request",
  "low_confidence",
  "budget",
  "ai_error",
  "other",
] as const;
export type HandoffReason = (typeof handoffReasons)[number];
export const handoffReasonSchema = z.enum(handoffReasons);
export const handoffReasonLabels: Record<HandoffReason, string> = {
  price: "Price question",
  negotiation: "Negotiation",
  complaint: "Complaint",
  legal: "Legal question",
  human_request: "Asked for a person",
  low_confidence: "AI not confident",
  budget: "AI budget used up",
  ai_error: "AI unavailable",
  other: "Outside what the AI may answer",
};

export const knowledgeStatuses = ["draft", "approved", "live", "retired"] as const;
export type KnowledgeStatus = (typeof knowledgeStatuses)[number];

/** Default opt-out keywords (§11.2), editable in Settings. Matched case-insensitively on the whole message. */
export const defaultOptOutKeywords = [
  "STOP",
  "UNSUBSCRIBE",
  "बंद करो",
  "रोको",
  "ನಿಲ್ಲಿಸಿ",
  "நிறுத்து",
  "ఆపు",
];

export const templatePurposes = ["enquiry", "service", "promotional"] as const;
export type TemplatePurpose = (typeof templatePurposes)[number];
export const templatePurposeSchema = z.enum(templatePurposes);
