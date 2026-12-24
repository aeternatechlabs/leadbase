import { describe, expect, it } from "vitest";
import { createGeminiModel } from "./gemini.js";

// Gemini answers 503 or 504 when it is busy. A busy model is retried a few times before the
// conversation goes to a person; a bad request is not retried.

const answer = {
  reply: "We build websites, mobile apps and business automation.",
  language: "en",
  intent: "service_info",
  confidence: 0.9,
  handoff: false,
  handoffReason: null,
};

const input = {
  system: "Answer from the knowledge.",
  turns: [{ role: "user" as const, text: "What services do you offer?" }],
};

/** Answers each call with the next status; the last one repeats. */
function fakeGemini(statuses: number[]) {
  let calls = 0;
  const fetchImpl = (() => {
    const status = statuses[Math.min(calls, statuses.length - 1)] ?? 200;
    calls++;
    const body =
      status === 200
        ? {
            candidates: [
              {
                content: { role: "model", parts: [{ text: JSON.stringify(answer) }] },
                finishReason: "STOP",
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
            modelVersion: "gemini-3.1-flash-lite",
          }
        : {
            error: {
              code: status,
              message: status === 400 ? "Invalid request." : "The model is busy.",
              status: status === 400 ? "INVALID_ARGUMENT" : "UNAVAILABLE",
            },
          };
    return Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as typeof fetch;
  return {
    model: createGeminiModel("test-key", "gemini-3.1-flash-lite", fetchImpl),
    calls: () => calls,
  };
}

describe("Gemini when it is busy", () => {
  it("retries a 503 and returns the reply", async () => {
    const g = fakeGemini([503, 200]);
    await expect(g.model.generate(input)).resolves.toMatchObject({
      reply: { reply: answer.reply },
    });
    expect(g.calls()).toBe(2);
  });

  it("gives up after 3 attempts, so the conversation goes to a person", async () => {
    const g = fakeGemini([504, 503]);
    await expect(g.model.generate(input)).rejects.toMatchObject({ status: 503 });
    expect(g.calls()).toBe(3);
  });

  it("does not retry a bad request", async () => {
    const g = fakeGemini([400]);
    await expect(g.model.generate(input)).rejects.toMatchObject({ status: 400 });
    expect(g.calls()).toBe(1);
  });
});
