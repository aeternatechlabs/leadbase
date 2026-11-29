import type { Env } from "../config/env.js";
import { createGeminiModel, type AiModel } from "./gemini.js";
import { createMetaClient, type MetaClient } from "./meta.js";
import { createMemoryStore, createR2Store, type ObjectStore } from "./r2.js";
import { createSarvamClient, type SarvamClient } from "./sarvam.js";

/** The external providers this process talks to. Tests pass fakes instead. */
export type Integrations = {
  meta: MetaClient | null;
  ai: AiModel | null;
  sarvam: SarvamClient | null;
  store: ObjectStore;
  /** Which providers have their keys set, for Settings → Integrations (§13). */
  configured: { meta: boolean; gemini: boolean; sarvam: boolean; r2: boolean };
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
    configured: {
      meta: metaReady,
      gemini: Boolean(env.GEMINI_API_KEY),
      sarvam: sarvam !== null,
      r2: r2Ready,
    },
  };
}

/** No providers: every send fails clearly, every AI reply becomes a handoff, no AI calls. */
export const noIntegrations = (): Integrations => ({
  meta: null,
  ai: null,
  sarvam: null,
  store: createMemoryStore(),
  configured: { meta: false, gemini: false, sarvam: false, r2: false },
});
