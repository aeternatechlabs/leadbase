import type { AiModel, AiReply } from "../src/integrations/gemini.js";
import type { Integrations } from "../src/integrations/index.js";
import type { MetaClient } from "../src/integrations/meta.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import type { SarvamClient } from "../src/integrations/sarvam.js";

/**
 * Offline stand-ins for Meta and Gemini, for the Playwright server. The fake model answers from
 * the message text: cost questions are a price handoff, everything else a short confident reply.
 */
export function fakeIntegrations(): Integrations & { sent: { to: string; body: string }[] } {
  const sent: { to: string; body: string }[] = [];
  let n = 0;
  const meta: MetaClient = {
    sendText(to, body) {
      sent.push({ to, body });
      return Promise.resolve({ waMessageId: `wamid.e2e.${++n}` });
    },
    sendTemplate(to, t) {
      sent.push({ to, body: `template ${t.name}:${t.language}` });
      return Promise.resolve({ waMessageId: `wamid.e2e.${++n}` });
    },
    markRead: () => Promise.resolve(),
    downloadMedia: () => Promise.resolve({ bytes: Buffer.from("x"), mime: "image/jpeg" }),
    createTemplate: () =>
      Promise.resolve({ id: `tpl-${++n}`, status: "PENDING", category: "UTILITY" }),
    listTemplates: () => Promise.resolve([]),
    health: () => Promise.resolve({ phone: "+1 555-000-0000", name: "Test Number" }),
  };
  const ai: AiModel = {
    model: "gemini-e2e",
    generate({ turns }) {
      const last = turns.at(-1)?.text.toLowerCase() ?? "";
      const price = /cost|price|how much|kitna|ಎಷ್ಟು/.test(last);
      const reply: AiReply = price
        ? {
            reply: "Our team sends a written scope and quote after a free discovery call.",
            language: "en",
            intent: "price",
            confidence: 0.95,
            handoff: true,
            handoffReason: "price",
          }
        : {
            reply:
              "Hello! I'm the Aeterna Tech Labs automated assistant. Yes, we build CRMs. What would you like it to do?",
            language: "en",
            intent: "service_info",
            confidence: 0.9,
            handoff: false,
            handoffReason: null,
          };
      return Promise.resolve({
        reply,
        usage: { inputTokens: 3000, outputTokens: 60, cachedTokens: 0 },
        model: "gemini-e2e",
      });
    },
  };
  // Sarvam accepts every campaign and never dials; the specs post its signed results themselves.
  const sarvam: SarvamClient = {
    appId: "agent-e2e",
    createCampaign: () => Promise.resolve({ campaignId: `sv-e2e-${++n}`, status: "scheduled" }),
    streamCohort: () => Promise.resolve({ cohortId: `coh-e2e-${++n}`, status: "processing" }),
    cancelCampaign: () => Promise.resolve(),
    getCampaignStatus: () => Promise.resolve("active"),
    getRecording: () => Promise.resolve(Buffer.from("RIFF")),
    getTranscript: () => Promise.resolve([]),
    health: () => Promise.resolve({ campaigns: 0 }),
  };
  return {
    meta,
    ai,
    sarvam,
    vobiz: null,
    tts: null,
    store: createMemoryStore("leadbase-files"),
    configured: { meta: true, gemini: true, sarvam: true, r2: true, vobiz: false },
    sent,
  };
}
