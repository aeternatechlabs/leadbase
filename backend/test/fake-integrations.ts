import { ApifyError, type ApifyClient } from "../src/integrations/apify.js";
import type { AiModel, AiReply } from "../src/integrations/gemini.js";
import type { Integrations } from "../src/integrations/index.js";
import type { MetaClient } from "../src/integrations/meta.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import type { SarvamClient } from "../src/integrations/sarvam.js";
import type { VobizClient } from "../src/integrations/vobiz.js";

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
    health: () =>
      Promise.resolve({
        phone: "+1 555-000-0000",
        name: "Test Number",
        qualityRating: null,
        messagingLimit: null,
      }),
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
  // Vobiz accepts every call and never rings a phone; the specs post its signed callbacks.
  const vobiz: VobizClient = {
    callerId: "+918064264631",
    makeCall: () => Promise.resolve({ callUuid: `vobiz-e2e-${String(++n)}` }),
    ownsNumber: (e164) => Promise.resolve(e164.startsWith("+91140")),
    hangup: () => Promise.resolve(),
    // The spec knows the call UUID, so it can post this segment's signed recording callback.
    startRecording: (callUuid) =>
      Promise.resolve({ recordingId: `rec-${callUuid}`, url: "https://media.vobiz.test/r.mp3" }),
    stopRecording: () => Promise.resolve(),
    play: () => Promise.resolve(),
    speak: () => Promise.resolve(),
    downloadRecording: () =>
      Promise.resolve({
        bytes: Buffer.from([0xff, 0xe3, 0x18, 0xc4]),
        mime: "audio/mpeg",
        ext: "mp3",
      }),
    deleteRecording: () => Promise.resolve(),
    balance: () => Promise.resolve({ available: 25, currency: "INR" }),
    configureInbound: () => Promise.resolve({ appId: "app-e2e" }),
  };
  // Apify: every run finishes at once with three Koramangala places, one with no phone. The spec
  // posts the run webhook itself; the server then fetches this run, as it does from Apify.
  const runs = new Map<string, string>();
  const apify: ApifyClient = {
    inputIndustries: () => Promise.resolve(["machinery", "electrical/electronic manufacturing"]),
    validateInput: (actor, input) =>
      actor === "code_crafter/leads-finder" &&
      (input.company_industry as string[] | undefined)?.includes("manufacturing")
        ? Promise.reject(
            new ApifyError(
              400,
              "invalid-input",
              "Unsupported industry manufacturing. Choose a supported industry.",
            ),
          )
        : Promise.resolve(),
    startRun({ actor }) {
      const id = `E2ERUN${String(++n).padStart(4, "0")}`;
      runs.set(id, (actor === "code_crafter/leads-finder" ? "STRICT" : "E2EDS") + String(n));
      return Promise.resolve({
        id,
        status: "RUNNING",
        datasetId: runs.get(id) ?? null,
        usageTotalUsd: null,
      });
    },
    getRun: (id) =>
      Promise.resolve({
        id,
        status: "SUCCEEDED",
        datasetId: runs.get(id) ?? null,
        usageTotalUsd: 0.02,
      }),
    // Place IDs and phones differ per run, so a spec run twice on one server still imports three.
    datasetItems: (datasetId) => {
      if (datasetId.startsWith("STRICT"))
        return Promise.resolve([
          {
            company_name: "Synthetic Works",
            company_city: "Bangalore",
            company_state: "Karnataka",
            company_country: "India",
            company_domain: "synthetic.example",
            full_name: "Asha Sample",
            job_title: "CEO",
            industry: "machinery",
            company_size: "51-100",
            mobile_number: "+919876540123",
          },
        ]);
      const k = String(Number(datasetId.replace(/\D/g, "")) % 10_000).padStart(4, "0");
      return Promise.resolve([
        {
          placeId: `e2e-place-1-${k}`,
          title: "Third Wave Coffee",
          countryCode: "IN",
          state: "Karnataka",
          city: "Bengaluru",
          categoryName: "Cafe",
          phone: `080 4112 ${k}`,
          // A social page is not its own website (5 Dec 2026), so a "without website" search keeps it.
          website: `https://www.facebook.com/thirdwave${k}`,
          address: "80 Feet Road, Koramangala, Bengaluru 560034",
          totalScore: 4.4,
          reviewsCount: 812,
        },
        {
          placeId: `e2e-place-2-${k}`,
          title: "Koramangala Bakes",
          countryCode: "IN",
          state: "Karnataka",
          city: "Bengaluru",
          website: null,
          categoryName: "Bakery",
          categories: ["Cafe", "Bakery"],
          phone: `098450 2${k}`,
          address: "5th Block, Koramangala, Bengaluru 560095",
          totalScore: 4.1,
          reviewsCount: 210,
        },
        {
          placeId: `e2e-place-3-${k}`,
          title: "No Phone Kitchen",
          countryCode: "IN",
          state: "Karnataka",
          city: "Bengaluru",
          website: null,
          categoryName: "Cafe",
          address: "1st Block, Koramangala, Bengaluru 560034",
          totalScore: 3.9,
          reviewsCount: 40,
        },
      ]);
    },
    me: () => Promise.resolve({ username: "e2e", plan: "STARTER" }),
    limits: () =>
      Promise.resolve({
        cycleStart: new Date(Date.now() - 86400000).toISOString(),
        cycleEnd: new Date(Date.now() + 86400000).toISOString(),
        usedUsd: 0,
        maxUsd: 5,
      }),
  };
  return {
    meta,
    ai,
    sarvam,
    vobiz,
    tts: null,
    apify,
    network: {
      provider: "Fixture",
      supports: (n) => n.startsWith("+91"),
      check: () => Promise.resolve({ status: "reachable", chargedMicro: 7000 }),
    },
    store: createMemoryStore("leadbase-files"),
    configured: { meta: true, gemini: true, sarvam: true, r2: true, vobiz: true, apify: true },
    sent,
  };
}
