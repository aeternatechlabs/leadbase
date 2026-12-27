import { createHmac } from "node:crypto";
import { parse } from "csv-parse/sync";
import { safeEqual } from "../lib/crypto.js";

// Sarvam Voice Agents over plain HTTPS (MASTER-PLAN §5, §11.3). Every call sends the Voice Agents
// API key in X-API-Key; the key never appears in logs or errors. Endpoints and fields follow
// https://docs.sarvam.ai/voice-agents/api/introduction.

const BASE = "https://apps.sarvam.ai/api";

/** Signed deliveries are rejected when their timestamp is older than this (Sarvam's guidance). */
export const SARVAM_MAX_SKEW_SEC = 5 * 60;

/**
 * Sarvam refuses a campaign whose start_timestamp is less than 120 s ahead (HTTP 422, seen live
 * on 29 Nov 2026; the dashboard's "Now" also starts about two minutes later). We ask for 180 s,
 * leaving a minute for clock differences and request time.
 */
export const SARVAM_MIN_START_LEAD_SEC = 120;

/** Campaign statuses after which Sarvam allows no action, not even cancel (HTTP 422). */
export const SARVAM_FINISHED_STATUSES = ["ended", "cancelled"];
export const SARVAM_START_LEAD_SEC = 180;

/**
 * Sarvam-Signature check: "sha256=<hex>" of HMAC-SHA256("<Sarvam-Timestamp>.<raw body>") with the
 * webhook config's signing secret, and a timestamp within 5 minutes.
 */
export function verifySarvamSignature(
  secret: string,
  signature: string | undefined,
  timestamp: string | undefined,
  rawBody: Buffer,
  now = Date.now(),
): boolean {
  if (!signature || !timestamp || !/^\d{9,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > SARVAM_MAX_SKEW_SEC) return false;
  const expected = createHmac("sha256", secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest("hex");
  return safeEqual(`sha256=${expected}`, signature.trim().toLowerCase());
}

export class SarvamApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "SarvamApiError";
  }
}

/** One campaign attempt result, as posted to the stored webhook config (campaign webhook payload). */
export type SarvamAttempt = {
  app_id: string;
  app_version: number;
  attempt_id: string;
  campaign_id: string;
  cohort_id: string;
  /** "completed" | "partial" | "failed" */
  completion_status: string;
  connectivity_status: "connected" | "busy" | "no_answer" | "failed" | null;
  next_action_status: string | null;
  failure_reason: string | null;
  user_identifier: string;
  user_phone_number: string;
  agent_phone_number: string | null;
  duration: number | null;
  interaction_id: string | null;
  retry_attempt: number;
  executed_at: string | null;
  start_datetime: string | null;
  end_datetime: string | null;
  initial_agent_variables: Record<string, unknown> | null;
  final_agent_variables: Record<string, unknown> | null;
  output_agent_variables: Record<string, unknown> | null;
  interaction_transcript: { role: string; en_text: string }[] | null;
  metadata: Record<string, unknown> | null;
};

export type SarvamCohortUser = {
  user_phone_number: string;
  user_identifier: string;
  app_variables: Record<string, string>;
  app_overrides?: { initial_language_name?: string };
};

export type SarvamSchedule = {
  allowed_start_time: string;
  allowed_end_time: string;
  allowed_days: string[];
  timezone: string;
};

export type SarvamTranscriptMessage = {
  turn_id: number;
  /** "assistant" | "user" */
  role: string;
  content: string;
  language_name: string;
};

export type SarvamDndClient = {
  scope: string;
  list(): Promise<Map<string, string>>;
  add(phone: string, reason: string): Promise<void>;
  remove(phone: string): Promise<void>;
};

export type SarvamClient = {
  readonly appId: string;
  readonly appVersion?: number;
  /** The ordinary number and its connection (SARVAM_AGENT_NUMBER, SARVAM_CONNECTION_ID). */
  readonly agentNumber?: string;
  readonly connectionId?: string;
  /**
   * Creates a campaign that starts SARVAM_START_LEAD_SEC after the request, by the real clock.
   * Rows streamed in before then are dialled once it starts.
   */
  createCampaign(input: {
    name: string;
    description: string;
    end: Date;
    schedule: SarvamSchedule;
    metadata: Record<string, string>;
    agent?: { appId?: string; appVersion?: number };
    caller?: { number: string; connectionId: string };
  }): Promise<{ campaignId: string; status: string }>;
  streamCohort(
    campaignId: string,
    name: string,
    users: SarvamCohortUser[],
  ): Promise<{ cohortId: string; status: string }>;
  cohortResult?(
    campaignId: string,
    cohortId: string,
  ): Promise<{
    status: string;
    rejected: { memberId: string; reason: string }[];
  }>;
  cancelCampaign(campaignId: string): Promise<void>;
  /** The campaign's status at Sarvam: scheduled, active, paused, ended or cancelled. */
  getCampaignStatus(campaignId: string): Promise<string>;
  getRecording(interactionId: string, appId?: string): Promise<Buffer | null>;
  getTranscript(interactionId: string, appId?: string): Promise<SarvamTranscriptMessage[]>;
  /** Cheap authenticated read, for Settings → Integrations "Test". */
  health(): Promise<{ campaigns: number }>;
};

export type SarvamConfig = {
  apiKey: string;
  orgId: string;
  workspaceId: string;
  appId: string;
  appVersion: number;
  connectionId: string;
  agentNumber: string;
  webhookId: string;
};

export function createSarvamDndClient(
  cfg: Pick<SarvamConfig, "apiKey" | "orgId" | "workspaceId">,
  fetchImpl: typeof fetch = fetch,
): SarvamDndClient {
  const scoped = `orgs/${encodeURIComponent(cfg.orgId)}/workspaces/${encodeURIComponent(cfg.workspaceId)}`;
  const dndUrl = `${BASE}/user-context/v1/${scoped}/dnd/phone-numbers`;
  async function dndRequest(path: string, method: string, body?: Record<string, string>) {
    const response = await fetchImpl(dndUrl + path, {
      method,
      headers: { "X-API-Key": cfg.apiKey, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8_000),
      redirect: "error",
    });
    if (!response.ok) throw new SarvamApiError(response.status, "Sarvam DND request failed");
    return response;
  }

  return {
    scope: scoped,
    async list() {
      const csv = await (await dndRequest("/export", "GET")).text();
      if (!csv.trim()) throw new Error("Empty Sarvam DND export");
      const rows = parse<Record<string, string>>(csv, {
        bom: true,
        skip_empty_lines: true,
        trim: true,
        columns(headers) {
          if (!headers.includes("phone_number"))
            throw new Error("Unexpected Sarvam DND export columns");
          return headers;
        },
      });
      const numbers = new Map<string, string>();
      for (const row of rows) {
        if (!row.phone_number) throw new Error("Sarvam DND export row missing a recipient");
        // A missing reason or duplicate entry cannot authorize a release.
        numbers.set(row.phone_number, numbers.has(row.phone_number) ? "" : (row.reason ?? ""));
      }
      return numbers;
    },
    async add(phone, reason) {
      await dndRequest("", "POST", { phone_number: phone, reason });
    },
    async remove(phone) {
      await dndRequest("", "DELETE", { phone_number: phone });
    },
  };
}

export function createSarvamClient(
  cfg: SarvamConfig,
  fetchImpl: typeof fetch = fetch,
  clock: () => number = Date.now,
): SarvamClient {
  const scoped = `orgs/${encodeURIComponent(cfg.orgId)}/workspaces/${encodeURIComponent(cfg.workspaceId)}`;
  const analytics = (appId = cfg.appId) =>
    `${BASE}/analytics/v1/${encodeURIComponent(cfg.orgId)}/${encodeURIComponent(cfg.workspaceId)}/${encodeURIComponent(appId)}`;

  async function send(url: string, init: { method?: string; body?: string } = {}) {
    const headers: Record<string, string> = { "X-API-Key": cfg.apiKey };
    if (init.body) headers["content-type"] = "application/json";
    const res = await fetchImpl(url, {
      method: init.method ?? "GET",
      headers,
      body: init.body,
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok && res.status !== 404) {
      const text = await res.text().catch(() => "");
      throw new SarvamApiError(res.status, describe(res.status, text));
    }
    return res;
  }

  async function json<T>(url: string, init: { method?: string; body?: string } = {}): Promise<T> {
    const res = await send(url, init);
    if (res.status === 404) throw new SarvamApiError(404, "Not found");
    return (await res.json()) as T;
  }

  return {
    appId: cfg.appId,
    appVersion: cfg.appVersion,
    agentNumber: cfg.agentNumber,
    connectionId: cfg.connectionId,

    async createCampaign(input) {
      // Taken here, just before the request, so checks that ran earlier don't eat the margin.
      const start = new Date(clock() + SARVAM_START_LEAD_SEC * 1000);
      if (input.end.getTime() <= start.getTime())
        throw new Error("The campaign must end after it starts.");
      const body = {
        name: input.name,
        description: input.description.slice(0, 150),
        start_timestamp: start.toISOString(),
        end_timestamp: input.end.toISOString(),
        allowed_schedule: input.schedule,
        app_config: {
          app_id: input.agent?.appId ?? cfg.appId,
          app_version: input.agent?.appVersion ?? cfg.appVersion,
          app_type: "agent",
          attempts_per_second: 1,
          connection_configs: [
            {
              connection_id: input.caller?.connectionId ?? cfg.connectionId,
              phone_numbers: [input.caller?.number ?? cfg.agentNumber],
              weight: 1,
            },
          ],
          // Leadbase places the second attempt itself, at least 24 hours later (§3.1), so Sarvam
          // never retries. Internal errors would retry by default; that is turned off too.
          retry_config: {
            max_retries: 0,
            retry_on: {
              busy: { enabled: false },
              failed: { enabled: false },
              no_answer: { enabled: false },
              short_duration: { enabled: false, threshold_seconds: 30 },
              provider_error: { enabled: false, max_retries: 1, retry_interval_minutes: 5 },
              internal_error: { enabled: false, max_retries: 1, retry_interval_minutes: 5 },
            },
          },
          // A stored config, so every result is HMAC-signed. Never an unsigned inline URL.
          webhook_config: { webhook_id: cfg.webhookId, metadata: input.metadata },
        },
      };
      const out = await json<{ campaign_id: string; status: string }>(
        `${BASE}/scheduling/v1/${scoped}/campaigns`,
        { method: "POST", body: JSON.stringify(body) },
      );
      return { campaignId: out.campaign_id, status: out.status };
    },

    async streamCohort(campaignId, name, users) {
      const out = await json<{ cohort_id: string; status: string }>(
        `${BASE}/scheduling/v1/${scoped}/campaigns/${encodeURIComponent(campaignId)}/cohorts/stream`,
        { method: "POST", body: JSON.stringify({ name, users }) },
      );
      return { cohortId: out.cohort_id, status: out.status };
    },

    async cohortResult(campaignId, cohortId) {
      const url = `${BASE}/scheduling/v1/${scoped}/campaigns/${encodeURIComponent(campaignId)}/cohorts/${encodeURIComponent(cohortId)}`;
      const cohort = await json<{ status: string; result?: { rejected_records: number } }>(url);
      if (!cohort.result?.rejected_records) return { status: cohort.status, rejected: [] };
      const file = await send(`${url}/files?file_type=rejected_records`);
      if (!file.ok) throw new SarvamApiError(file.status, "Cohort rejection file is unavailable");
      const records = parse<Record<string, string>>(await file.text(), {
        columns: true,
        skip_empty_lines: true,
        bom: true,
      });
      const rejected = records.map((row) => ({
        memberId: row.user_identifier ?? "",
        reason: (row.rejected_reason ?? "Rejected by Sarvam")
          .replace(/\+?\d[\d.() -]{7,}\d/g, "[number]")
          .slice(0, 250),
      }));
      if (rejected.some((row) => !row.memberId))
        throw new Error("Sarvam did not include row identifiers in the rejection file");
      return { status: cohort.status, rejected };
    },

    async cancelCampaign(campaignId) {
      await json(
        `${BASE}/scheduling/v1/${scoped}/campaigns/${encodeURIComponent(campaignId)}/status`,
        { method: "PUT", body: JSON.stringify({ action: "cancel" }) },
      );
    },

    async getCampaignStatus(campaignId) {
      const out = await json<{ status: string }>(
        `${BASE}/scheduling/v1/${scoped}/campaigns/${encodeURIComponent(campaignId)}`,
      );
      return out.status;
    },

    async getRecording(interactionId, appId) {
      const res = await send(`${analytics(appId)}/recordings/${encodeURIComponent(interactionId)}`);
      if (res.status === 404) return null;
      return Buffer.from(await res.arrayBuffer());
    },

    async getTranscript(interactionId, appId) {
      const out = await json<{ messages?: SarvamTranscriptMessage[] }>(
        `${analytics(appId)}/transcripts/${encodeURIComponent(interactionId)}`,
      );
      return out.messages ?? [];
    },

    async health() {
      const out = await json<{ items?: unknown[] } | unknown[]>(
        `${BASE}/scheduling/v1/${scoped}/campaigns`,
      );
      return { campaigns: Array.isArray(out) ? out.length : (out.items?.length ?? 0) };
    },
  };
}

/** A short, key-free description of a Sarvam error response. */
function describe(status: number, text: string): string {
  let detail = text.slice(0, 300);
  try {
    const j = JSON.parse(text) as {
      detail?: unknown;
      error?: { message?: unknown; data?: { details?: unknown } };
    };
    const msg =
      (typeof j.error?.data?.details === "string" && j.error.data.details) ||
      (typeof j.error?.message === "string" && j.error.message) ||
      (typeof j.detail === "string" && j.detail) ||
      (j.detail ? JSON.stringify(j.detail).slice(0, 300) : "");
    if (msg) detail = msg;
  } catch {
    // Not JSON; keep the text.
  }
  // Sarvam prefixes validation messages with an empty field path (": start_timestamp must…").
  detail = detail
    .replace(/^[\s:]+/, "")
    .replace(/\+?\d[\d.() -]{7,}\d/g, "[number]")
    .replace(/whsec_[\w-]+/g, "[secret]")
    .slice(0, 300);
  return `HTTP ${String(status)}: ${detail || "no details"}`;
}
