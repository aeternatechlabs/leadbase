import {
  handoffReasons,
  templateLanguages,
  WINDOW_MS,
  type HandoffReason,
  type TemplateLanguage,
} from "@leadbase/shared";
import type { AiReply } from "../../integrations/gemini.js";
import type { AiSettings, HoursSettings } from "../settings/schema.js";

// WhatsApp rules from MASTER-PLAN §3.3 and §11.2. Pure functions, unit-tested without a database;
// the services apply their results.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The 24-hour customer service window opened by the customer's latest message (§3.3). */
export function windowExpiry(lastInboundAt: Date): Date {
  return new Date(lastInboundAt.getTime() + WINDOW_MS);
}

/** Free-form messages are allowed only while the window is open; otherwise only templates. */
export function isWindowOpen(windowExpiresAt: Date | null, now: Date): boolean {
  return windowExpiresAt !== null && windowExpiresAt.getTime() > now.getTime();
}

/** Lower-cases and strips punctuation and spaces at the ends, so "Stop." and " stop " match. */
function normalise(text: string): string {
  return text
    .normalize("NFC")
    .trim()
    .replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, "")
    .toLowerCase();
}

/**
 * An opt-out (§3.2, §11.2): the whole message is one of the keywords. "Stop calling me" also
 * counts, but "don't stop" or a long message that happens to contain "stop" does not, so an
 * ordinary question is never treated as a withdrawal.
 */
export function isOptOut(text: string | null, keywords: string[]): boolean {
  if (!text) return false;
  const msg = normalise(text);
  if (!msg) return false;
  const keys = keywords.map(normalise).filter(Boolean);
  if (keys.includes(msg)) return true;
  const words = msg.split(/\s+/);
  if (words.length > 4) return false;
  const first = words[0] ?? "";
  return keys.includes(first) && !/^(don'?t|do not|never)$/.test(first);
}

/** True when `now` is inside the window's days and times, in IST. */
export function isWithinHours(w: HoursSettings["support"], now: Date): boolean {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  if (!w.days.includes(ist.getUTCDay())) return false;
  const hhmm = `${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
  return hhmm >= w.start && hhmm < w.end;
}

/** The IST calendar day, used for daily budgets. */
export function istDay(now: Date): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export type HandoffDecision = { handoff: false } | { handoff: true; reason: HandoffReason };

const asReason = (v: string | null | undefined): HandoffReason | null =>
  v && (handoffReasons as readonly string[]).includes(v) ? (v as HandoffReason) : null;

/**
 * Whether the AI hands the conversation to a person (§11.2 step 6): the topic is price,
 * negotiation, a complaint or legal; the customer asked for a person; the model is not confident
 * enough; or the model itself asked for a handoff. The budget check runs before the model call.
 */
export function decideHandoff(
  reply: Pick<AiReply, "intent" | "confidence" | "handoff" | "handoffReason">,
  settings: Pick<AiSettings, "confidenceThreshold" | "handoffTopics">,
): HandoffDecision {
  const topic = asReason(reply.intent);
  if (topic && settings.handoffTopics.includes(topic)) return { handoff: true, reason: topic };
  if (reply.handoff) {
    const reason = asReason(reply.handoffReason) ?? "other";
    return { handoff: true, reason };
  }
  if (reply.confidence < settings.confidenceThreshold)
    return { handoff: true, reason: "low_confidence" };
  return { handoff: false };
}

/**
 * The price rule (§11.2 step 8): the AI never states prices. A reply that mentions an amount of
 * money is not sent; the conversation goes to a person instead.
 */
export function mentionsPrice(text: string): boolean {
  return /(₹|rs\.?\s?\d|inr\s?\d|\$\s?\d|\d[\d,.]*\s?(rs|inr|rupees?|lakhs?|lacs?|crores?|k\b|usd|dollars?))/i.test(
    text,
  );
}

/** The template language for a customer language: its own if we have it, else English (§2). */
export function templateLanguageFor(language: string | null | undefined): TemplateLanguage {
  return (templateLanguages as readonly string[]).includes(language ?? "")
    ? (language as TemplateLanguage)
    : "en";
}

export type TemplateVariable = { name: string; example: string };

/** Named variables in a template body, in order of first use: {{customer_name}} → customer_name. */
export function templateVariables(body: string): string[] {
  return [...new Set([...body.matchAll(/\{\{([a-z_][a-z0-9_]*)\}\}/g)].map((m) => m[1] ?? ""))];
}

/**
 * Meta's rules for a template body (templates review doc): named variables only, no variable at
 * the very start or end, and a sample for each. Returns the problems, empty when valid.
 */
export function templateProblems(body: string, variables: TemplateVariable[]): string[] {
  const problems: string[] = [];
  const text = body.trim();
  if (!text) problems.push("The body is empty.");
  if (text.length > 1024) problems.push("The body is longer than 1,024 characters.");
  if (/^\{\{/.test(text) || /\}\}$/.test(text))
    problems.push("The body can't start or end with a variable.");
  if (/\{\{\s*\d+\s*\}\}/.test(text)) problems.push("Use named variables like {{customer_name}}.");
  const used = templateVariables(text);
  for (const name of used) {
    const v = variables.find((x) => x.name === name);
    if (!v?.example.trim()) problems.push(`Add a sample value for {{${name}}}.`);
  }
  return problems;
}

/** Fills named variables for a preview or the stored copy of a sent template. */
export function fillTemplate(body: string, params: Record<string, string>): string {
  return body.replace(/\{\{([a-z_][a-z0-9_]*)\}\}/g, (all, name: string) => params[name] ?? all);
}

/** Daily cap state for a provider (§4.1): alerts at 80%, automated actions stop at 100%. */
export function budgetState(spent: number, cap: number): "ok" | "warn" | "exhausted" {
  if (cap <= 0) return "exhausted";
  if (spent >= cap) return "exhausted";
  if (spent >= cap * 0.8) return "warn";
  return "ok";
}
