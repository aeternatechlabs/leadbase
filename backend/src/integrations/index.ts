import type { NetworkAdapter } from "../modules/sourcing/research.js";
import type { Env } from "../config/env.js";
import { createApifyClient, type ApifyClient } from "./apify.js";
import { createGeminiModel, type AiModel } from "./gemini.js";
import { createMetaClient, type MetaClient } from "./meta.js";
import { createMemoryStore, createR2Store, type ObjectStore } from "./r2.js";
import {
  createSarvamClient,
  createSarvamDndClient,
  type SarvamClient,
  type SarvamDndClient,
} from "./sarvam.js";
import { createSarvamTts, type SpeechModel } from "./sarvam-tts.js";
import { createVobizClient, type VobizClient } from "./vobiz.js";
import { createPlivoClient, type PlivoClient } from "./plivo.js";

/** The external providers this process talks to. Tests pass fakes instead. */
export type Integrations = {
  meta: MetaClient | null;
  ai: AiModel | null;
  sarvam: SarvamClient | null;
  sarvamDnd?: SarvamDndClient;
  vobiz: VobizClient | null;
  plivo?: PlivoClient | null;
  humanCallProvider?: "vobiz" | "plivo";
  plivoMode?: "test" | "service";
  plivoMaxLegs?: number;
  plivoOutboundCps?: number;
  plivoMissingKeys?: string[];
  /** Sarvam text-to-speech for the recording notice clips (§3.4); null falls back to Vobiz voices. */
  tts: SpeechModel | null;
  store: ObjectStore;
  backupStore?: ObjectStore | null;
  /** Apify for lead sourcing (§11.5); null until APIFY_TOKEN is set. */
  network?: NetworkAdapter;
  apify: ApifyClient | null;
  /** Which providers have their keys set, for Settings → Integrations (§13). */
  configured: {
    meta: boolean;
    gemini: boolean;
    sarvam: boolean;
    r2: boolean;
    vobiz: boolean;
    plivo?: boolean;
    apify?: boolean;
    backups?: boolean;
  };
};

/** Builds each client only when its keys are set, so the API still starts without them. */
export function integrationsFromEnv(env: Env): Integrations {
  const metaReady = Boolean(
    env.META_ACCESS_TOKEN && env.META_PHONE_NUMBER_ID && env.META_WABA_ID && env.META_APP_SECRET,
  );
  const r2Ready = Boolean(env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
  const sarvam =
    env.SARVAM_API_KEY &&
    env.SARVAM_ORG_ID &&
    env.SARVAM_WORKSPACE_ID &&
    env.SARVAM_APP_ID &&
    env.SARVAM_APP_VERSION &&
    env.SARVAM_CONNECTION_ID &&
    env.SARVAM_AGENT_NUMBER &&
    env.SARVAM_WEBHOOK_ID &&
    env.SARVAM_WEBHOOK_SECRET &&
    env.SARVAM_WEBHOOK_TOKEN
      ? createSarvamClient({
          apiKey: env.SARVAM_API_KEY,
          orgId: env.SARVAM_ORG_ID,
          workspaceId: env.SARVAM_WORKSPACE_ID,
          appId: env.SARVAM_APP_ID,
          appVersion: env.SARVAM_APP_VERSION,
          connectionId: env.SARVAM_CONNECTION_ID,
          agentNumber: env.SARVAM_AGENT_NUMBER,
          webhookId: env.SARVAM_WEBHOOK_ID,
        })
      : null;
  const vobiz =
    env.VOBIZ_AUTH_ID && env.VOBIZ_AUTH_TOKEN && env.VOBIZ_CALLER_ID
      ? createVobizClient({
          authId: env.VOBIZ_AUTH_ID,
          authToken: env.VOBIZ_AUTH_TOKEN,
          callerId: env.VOBIZ_CALLER_ID,
        })
      : null;
  const plivo =
    env.PLIVO_AUTH_ID && env.PLIVO_AUTH_TOKEN && env.PLIVO_CALLER_ID
      ? createPlivoClient({
          authId: env.PLIVO_AUTH_ID,
          authToken: env.PLIVO_AUTH_TOKEN,
          callerId: env.PLIVO_CALLER_ID,
        })
      : null;
  return {
    meta:
      metaReady && env.META_ACCESS_TOKEN && env.META_PHONE_NUMBER_ID && env.META_WABA_ID
        ? createMetaClient({
            accessToken: env.META_ACCESS_TOKEN,
            phoneNumberId: env.META_PHONE_NUMBER_ID,
            wabaId: env.META_WABA_ID,
            graphVersion: env.META_GRAPH_VERSION,
          })
        : null,
    ai: env.GEMINI_API_KEY ? createGeminiModel(env.GEMINI_API_KEY, env.GEMINI_MODEL) : null,
    sarvam,
    sarvamDnd:
      env.SARVAM_API_KEY && env.SARVAM_ORG_ID && env.SARVAM_WORKSPACE_ID
        ? createSarvamDndClient({
            apiKey: env.SARVAM_API_KEY,
            orgId: env.SARVAM_ORG_ID,
            workspaceId: env.SARVAM_WORKSPACE_ID,
          })
        : undefined,
    vobiz,
    plivo,
    humanCallProvider: env.TEAM_CALL_PROVIDER,
    plivoMode: env.PLIVO_LIVE_MODE,
    plivoMaxLegs: env.PLIVO_LOCAL_MAX_LEGS,
    plivoOutboundCps: env.PLIVO_OUTBOUND_CPS,
    plivoMissingKeys: [
      !env.PLIVO_AUTH_ID && "PLIVO_AUTH_ID",
      !env.PLIVO_AUTH_TOKEN && "PLIVO_AUTH_TOKEN",
      !env.PLIVO_CALLER_ID && "PLIVO_CALLER_ID",
    ].filter((key): key is string => Boolean(key)),
    tts: env.SARVAM_TTS_API_KEY ? createSarvamTts(env.SARVAM_TTS_API_KEY) : null,
    network:
      env.TWILIO_LINE_STATUS === "on" &&
      env.TWILIO_ACCOUNT_SID &&
      env.TWILIO_AUTH_TOKEN &&
      env.TWILIO_CHECK_MICRO_USD
        ? twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, env.TWILIO_CHECK_MICRO_USD)
        : undefined,
    apify: env.APIFY_TOKEN ? createApifyClient(env.APIFY_TOKEN) : null,
    // Without R2 keys, media stays in memory for this process only; production always has keys.
    store:
      r2Ready && env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY
        ? createR2Store({
            accountId: env.R2_ACCOUNT_ID,
            accessKeyId: env.R2_ACCESS_KEY_ID,
            secretAccessKey: env.R2_SECRET_ACCESS_KEY,
            bucket: env.R2_BUCKET_FILES,
          })
        : createMemoryStore(),
    backupStore:
      env.R2_ACCOUNT_ID &&
      env.R2_BUCKET_BACKUPS &&
      env.R2_BACKUPS_ACCESS_KEY_ID &&
      env.R2_BACKUPS_SECRET_ACCESS_KEY
        ? createR2Store({
            accountId: env.R2_ACCOUNT_ID,
            accessKeyId: env.R2_BACKUPS_ACCESS_KEY_ID,
            secretAccessKey: env.R2_BACKUPS_SECRET_ACCESS_KEY,
            bucket: env.R2_BUCKET_BACKUPS,
          })
        : null,
    configured: {
      meta: metaReady,
      gemini: Boolean(env.GEMINI_API_KEY),
      sarvam: sarvam !== null,
      r2: r2Ready,
      vobiz: vobiz !== null,
      plivo: plivo !== null,
      apify: Boolean(env.APIFY_TOKEN),
      backups: Boolean(
        env.R2_ACCOUNT_ID &&
        env.R2_BUCKET_BACKUPS &&
        env.R2_BACKUPS_ACCESS_KEY_ID &&
        env.R2_BACKUPS_SECRET_ACCESS_KEY,
      ),
    },
  };
}

/** No providers: every send fails clearly, every AI reply becomes a handoff, no AI calls. */
export const noIntegrations = (): Integrations => ({
  meta: null,
  ai: null,
  sarvam: null,
  vobiz: null,
  plivo: null,
  humanCallProvider: "vobiz",
  plivoMode: "test",
  plivoMaxLegs: 2,
  plivoOutboundCps: 1,
  plivoMissingKeys: ["PLIVO_AUTH_ID", "PLIVO_AUTH_TOKEN", "PLIVO_CALLER_ID"],
  tts: null,
  apify: null,
  store: createMemoryStore(),
  backupStore: null,
  configured: { meta: false, gemini: false, sarvam: false, r2: false, vobiz: false, plivo: false },
});

import { twilio } from "./twilio.js";
