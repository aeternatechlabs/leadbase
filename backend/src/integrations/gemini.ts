import { GoogleGenAI, Type, type Schema } from "@google/genai";

// Google Gemini through the official Gen AI SDK (MASTER-PLAN §2, §5), paid tier only. The model
// name comes from GEMINI_MODEL. Replies are structured JSON (§11.2).

/** Paid-tier price of gemini-3.1-flash-lite in micro-USD per token (§19: $0.25 / $1.50 per 1M). */
export const GEMINI_PRICE = { inputMicroUsdPerToken: 0.25, outputMicroUsdPerToken: 1.5 };

export type AiReply = {
  reply: string;
  /** A key from @leadbase/shared languages */
  language: string;
  intent: string;
  confidence: number;
  handoff: boolean;
  handoffReason: string | null;
};

export type AiUsage = { inputTokens: number; outputTokens: number; cachedTokens: number };

export type AiResult = { reply: AiReply; usage: AiUsage; model: string };

export type ChatTurn = { role: "user" | "model"; text: string };

export type AiModel = {
  readonly model: string;
  generate(input: { system: string; turns: ChatTurn[] }): Promise<AiResult>;
};

export const replySchema: Schema = {
  type: Type.OBJECT,
  properties: {
    reply: { type: Type.STRING, description: "The message to send to the customer." },
    language: {
      type: Type.STRING,
      description:
        "ISO 639-1 code of the customer's language: en, hi, kn, ta, te, bn, mr, gu, ml, pa, or, as.",
    },
    intent: {
      type: Type.STRING,
      description:
        "One of: greeting, service_info, process, contact, price, negotiation, complaint, legal, human_request, out_of_scope, other.",
    },
    confidence: {
      type: Type.NUMBER,
      description:
        "0 to 1: how sure you are that the reply is correct and fully backed by the knowledge.",
    },
    handoff: { type: Type.BOOLEAN, description: "True when a person must take over." },
    handoffReason: {
      type: Type.STRING,
      nullable: true,
      description:
        "When handoff is true, one of: price, negotiation, complaint, legal, human_request, other. Otherwise null.",
    },
  },
  required: ["reply", "language", "intent", "confidence", "handoff", "handoffReason"],
  propertyOrdering: ["reply", "language", "intent", "confidence", "handoff", "handoffReason"],
};

export function costMicroUsd(u: AiUsage): number {
  // Cached input is billed at the full input price here: an upper bound, never an underestimate.
  return Math.ceil(
    u.inputTokens * GEMINI_PRICE.inputMicroUsdPerToken +
      u.outputTokens * GEMINI_PRICE.outputMicroUsdPerToken,
  );
}

/** Reads the model's JSON, tolerating stray fences. Throws when it is not the expected shape. */
export function parseReply(text: string): AiReply {
  const raw = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```$/, "");
  const v = JSON.parse(raw) as Partial<AiReply>;
  if (typeof v.reply !== "string" || typeof v.language !== "string")
    throw new Error("AI reply is missing fields");
  return {
    reply: v.reply.trim(),
    language: v.language.trim().toLowerCase().slice(0, 5),
    intent: typeof v.intent === "string" ? v.intent : "other",
    confidence: typeof v.confidence === "number" ? Math.max(0, Math.min(1, v.confidence)) : 0,
    handoff: v.handoff === true,
    handoffReason: typeof v.handoffReason === "string" ? v.handoffReason : null,
  };
}

// Gemini answers 503 ("high demand") or 504 when it is busy: 2 of the first 3 production replies
// on 24 Dec 2026. The SDK retries 408, 429 and 5xx with backoff; 3 attempts of at most 20 s each
// keep the wait to about a minute before the conversation goes to a person. fetchImpl is for tests.
export function createGeminiModel(
  apiKey: string,
  model: string,
  fetchImpl?: typeof fetch,
): AiModel {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout: 20_000,
      retryOptions: { attempts: 3, initialDelay: 1, maxDelay: 4 },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    },
  });
  return {
    model,
    async generate({ system, turns }) {
      const res = await ai.models.generateContent({
        model,
        contents: turns.map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
        config: {
          // The system text is identical for every call on one knowledge version, so Gemini's
          // implicit prompt caching reuses it; cached tokens are reported in usage.
          systemInstruction: system,
          responseMimeType: "application/json",
          responseSchema: replySchema,
          temperature: 0.2,
          maxOutputTokens: 1024,
        },
      });
      const u = res.usageMetadata;
      return {
        reply: parseReply(res.text ?? ""),
        usage: {
          inputTokens: u?.promptTokenCount ?? 0,
          outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
          cachedTokens: u?.cachedContentTokenCount ?? 0,
        },
        model: res.modelVersion ?? model,
      };
    },
  };
}
