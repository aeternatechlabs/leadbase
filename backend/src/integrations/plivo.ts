import { Client } from "plivo";
import { audioKind } from "./vobiz.js";

export type PlivoCallAccepted = { requestUuid: string };
export type PlivoClient = {
  readonly callerId: string;
  readonly callerId140: string | null;
  makeCall(input: {
    to: string;
    answerUrl: string;
    hangupUrl: string;
    ringTimeoutSec: number;
    timeLimitSec: number;
    from?: string;
  }): Promise<PlivoCallAccepted>;
  ownsNumber(e164: string): Promise<boolean>;
  cancelRequest(requestUuid: string): Promise<void>;
  hangup(callUuid: string): Promise<void>;
  startRecording(
    callUuid: string,
    callbackUrl: string,
  ): Promise<{ recordingId: string; url: string }>;
  stopRecording(callUuid: string): Promise<void>;
  play(callUuid: string, url: string, legs: "aleg" | "bleg"): Promise<void>;
  speak(callUuid: string, text: string, language: string, legs: "aleg" | "bleg"): Promise<void>;
  downloadRecording(url: string): Promise<{ bytes: Buffer; mime: string; ext: "mp3" | "wav" }>;
  deleteRecording(recordingId: string): Promise<void>;
  balance(): Promise<{ available: number; currency: string }>;
  configureInbound(input: {
    answerUrl: string;
    hangupUrl: string;
    applicationId?: string;
  }): Promise<{ appId: string; previousAppId: string | null }>;
};

export type PlivoConfig = {
  authId: string;
  authToken: string;
  callerId: string;
  callerId140: string | null;
};

export class PlivoApiError extends Error {
  constructor(readonly status: number) {
    super(`Plivo call request was rejected (${status}).`);
    this.name = "PlivoApiError";
  }
}

const wireNumber = (value: string) => value.replace(/^\+/, "");
const rawUuid = (value: string) => value.replace(/^plivo:/, "");

export function createPlivoClient(
  cfg: PlivoConfig,
  sdkOverride?: Client,
  request: typeof fetch = fetch,
): PlivoClient {
  // The Plivo SDK retries voice POSTs after 5xx responses. A retry can place a duplicate call,
  // so call creation uses the documented endpoint directly and is deliberately single-attempt.
  const sdk = sdkOverride ?? new Client(cfg.authId, cfg.authToken, { timeout: 15_000 });
  const normalize = (value: string) => `+${value.replace(/\D/g, "")}`;

  return {
    callerId: cfg.callerId,
    callerId140: cfg.callerId140,
    async makeCall(input) {
      const response = await request(
        `https://api.plivo.com/v1/Account/${encodeURIComponent(cfg.authId)}/Call/`,
        {
          method: "POST",
          headers: {
            authorization: `Basic ${Buffer.from(`${cfg.authId}:${cfg.authToken}`).toString("base64")}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            from: wireNumber(input.from ?? cfg.callerId),
            to: wireNumber(input.to),
            answer_url: input.answerUrl,
            answer_method: "POST",
            hangup_url: input.hangupUrl,
            hangup_method: "POST",
            ring_timeout: input.ringTimeoutSec,
            time_limit: input.timeLimitSec,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok) throw new PlivoApiError(response.status);
      const result = (await response.json()) as {
        request_uuid?: string | string[];
        requestUuid?: string | string[];
      };
      const rawRequestUuid = result.request_uuid ?? result.requestUuid;
      const requestUuid = Array.isArray(rawRequestUuid) ? rawRequestUuid[0] : rawRequestUuid;
      if (!requestUuid) throw new Error("Plivo did not return a call request ID.");
      return { requestUuid };
    },
    async ownsNumber(e164) {
      const expected = normalize(e164);
      for (let offset = 0; offset < 10_000; offset += 20) {
        const numbers = await sdk.numbers.list({ limit: 20, offset });
        if (
          numbers.some(
            (item) => normalize((item as unknown as { number: string }).number) === expected,
          )
        )
          return true;
        if (numbers.length < 20) return false;
      }
      throw new Error("Plivo number ownership lookup exceeded its safe page limit.");
    },
    async cancelRequest(requestUuid) {
      const response = await request(
        `https://api.plivo.com/v1/Account/${encodeURIComponent(cfg.authId)}/Request/${encodeURIComponent(requestUuid)}/`,
        {
          method: "DELETE",
          headers: {
            authorization: `Basic ${Buffer.from(`${cfg.authId}:${cfg.authToken}`).toString("base64")}`,
          },
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!response.ok)
        throw new Error(`Plivo request cancellation was not confirmed (${response.status}).`);
    },
    async hangup(callUuid) {
      await sdk.calls.hangup(rawUuid(callUuid));
    },
    async startRecording(callUuid, callbackUrl) {
      const result = (await sdk.calls.record(rawUuid(callUuid), {
        callbackUrl,
        callbackMethod: "POST",
      })) as { recordingId?: string; url?: string };
      if (!result.recordingId || !result.url)
        throw new Error("Plivo did not return recording metadata.");
      return { recordingId: result.recordingId, url: result.url };
    },
    async stopRecording(callUuid) {
      await sdk.calls.stopRecording(rawUuid(callUuid), {});
    },
    async play(callUuid, url, legs) {
      await sdk.calls.playMusic(rawUuid(callUuid), url, { legs });
    },
    async speak(callUuid, text, language, legs) {
      await sdk.calls.speakText(rawUuid(callUuid), text, { language, legs });
    },
    async downloadRecording(url) {
      const parsed = new URL(url);
      // Plivo's documented recording response uses http://s3.amazonaws.com/recordings_...;
      // upgrade that exact host/path to HTTPS. Never follow redirects or send auth elsewhere.
      if (parsed.protocol === "http:" && parsed.hostname === "s3.amazonaws.com")
        parsed.protocol = "https:";
      if (
        parsed.protocol !== "https:" ||
        parsed.hostname !== "s3.amazonaws.com" ||
        !parsed.pathname.startsWith("/recordings_") ||
        parsed.username ||
        parsed.password
      )
        throw new Error("Plivo recording URL host is not trusted.");
      const response = await fetch(parsed.toString(), {
        headers: {
          authorization: `Basic ${Buffer.from(`${cfg.authId}:${cfg.authToken}`).toString("base64")}`,
        },
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`Plivo recording download failed (${response.status}).`);
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > 25 * 1024 * 1024)
        throw new Error("Plivo recording exceeds the size limit.");
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 25 * 1024 * 1024)
        throw new Error("Plivo recording exceeds the size limit.");
      return { bytes, ...audioKind(bytes) };
    },
    async deleteRecording(recordingId) {
      await sdk.recordings.delete(rawUuid(recordingId));
    },
    async balance() {
      const account = await sdk.accounts.get();
      const available = Number(account.cashCredits);
      if (!Number.isFinite(available)) throw new Error("Plivo account balance is unavailable.");
      // The SDK account response does not include currency; never label this as INR.
      return { available, currency: "unknown" };
    },
    async configureInbound(input) {
      if (!(await this.ownsNumber(cfg.callerId)))
        throw new Error("The configured Plivo DID is not owned by this account.");
      const expected = normalize(cfg.callerId);
      let number: Record<string, unknown> | undefined;
      for (let offset = 0; offset < 10_000; offset += 20) {
        const numbers = await sdk.numbers.list({ limit: 20, offset });
        number = numbers.find((item) => {
          const value = (item as unknown as { number?: string }).number;
          return value ? normalize(value) === expected : false;
        }) as unknown as Record<string, unknown> | undefined;
        if (number || numbers.length < 20) break;
      }
      if (!number) throw new Error("The configured Plivo DID could not be read from the account.");
      const rawPrevious = number.appId ?? number.app_id;
      const previousUriValue = number.application ?? number.resourceUri;
      const previousUri = typeof previousUriValue === "string" ? previousUriValue : "";
      const uriId = /\/Application\/([^/]+)\/?$/i.exec(previousUri)?.[1];
      const previousAppId = typeof rawPrevious === "string" ? rawPrevious : (uriId ?? null);

      const authHeaders = {
        authorization: `Basic ${Buffer.from(`${cfg.authId}:${cfg.authToken}`).toString("base64")}`,
        "content-type": "application/json",
      };
      let appId = input.applicationId;
      if (appId) {
        const update = await request(
          `https://api.plivo.com/v1/Account/${encodeURIComponent(cfg.authId)}/Application/${encodeURIComponent(appId)}/`,
          {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              answer_url: input.answerUrl,
              answer_method: "POST",
              hangup_url: input.hangupUrl,
              hangup_method: "POST",
            }),
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!update.ok) throw new Error(`Plivo application update failed (${update.status}).`);
      } else {
        const create = await request(
          `https://api.plivo.com/v1/Account/${encodeURIComponent(cfg.authId)}/Application/`,
          {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              app_name: "Leadbase-Inbound",
              answer_url: input.answerUrl,
              answer_method: "POST",
              hangup_url: input.hangupUrl,
              hangup_method: "POST",
              default_number_app: false,
              default_endpoint_app: false,
            }),
            redirect: "error",
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!create.ok) throw new Error(`Plivo application creation failed (${create.status}).`);
        const result = (await create.json()) as { app_id?: string; appId?: string };
        appId = result.app_id ?? result.appId;
        if (!appId) throw new Error("Plivo did not return the inbound application ID.");
      }

      const attach = await request(
        `https://api.plivo.com/v1/Account/${encodeURIComponent(cfg.authId)}/Number/${encodeURIComponent(wireNumber(cfg.callerId))}/`,
        {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ app_id: appId }),
          redirect: "error",
          signal: AbortSignal.timeout(15_000),
        },
      );
      if (!attach.ok) throw new Error(`Plivo DID application binding failed (${attach.status}).`);
      return { appId, previousAppId };
    },
  };
}
