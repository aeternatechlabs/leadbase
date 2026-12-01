import { createHmac } from "node:crypto";
import { VobizClient as Sdk, type Vobiz } from "@vobiz/sdk";
import { safeEqual } from "../lib/crypto.js";

// Vobiz, the team dialer's carrier (MASTER-PLAN §2, §11.4), through @vobiz/sdk. Calls bridge the
// agent's mobile (A-leg) to the customer (B-leg) with VobizXML served by /webhooks/vobiz/*.
// Every callback is signed with the account auth token; see verifyVobizSignature below.

export const VOBIZ_SIGNATURE_V1 = "x-vobiz-signature";
export const VOBIZ_SIGNATURE_V3 = "x-vobiz-signature-v3";
export const VOBIZ_NONCE_V3 = "x-vobiz-signature-v3-nonce";

/** The callback URL without its query string, which is what Vobiz signs. */
export function baseUrl(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host}${u.pathname}`;
}

/** V1: base64 HMAC-SHA1 of the base URL + "k1=v1&k2=v2…" over the decoded params sorted by name. */
export function vobizSignatureV1(
  url: string,
  params: [string, string][],
  authToken: string,
): string {
  const sorted = [...params].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const msg = baseUrl(url) + sorted.map(([k, v]) => `${k}=${v}`).join("&");
  return createHmac("sha1", authToken).update(msg).digest("base64");
}

/** V3: base64 HMAC-SHA256 of the base URL + "." + nonce. */
export function vobizSignatureV3(url: string, nonce: string, authToken: string): string {
  return createHmac("sha256", authToken)
    .update(`${baseUrl(url)}.${nonce}`)
    .digest("base64");
}

/**
 * Checks both signatures (§4.3): V3 proves the request came from Vobiz, V1 that its parameters
 * were not changed. Fails closed: a missing header or nonce is a failure. Constant-time compare.
 * The nonce replay check is separate, because it needs the database.
 */
export function verifyVobizSignature(input: {
  url: string;
  params: [string, string][];
  headers: { v1?: string; v3?: string; nonce?: string };
  authToken: string;
}): boolean {
  const { v1, v3, nonce } = input.headers;
  if (!v1 || !v3 || !nonce || !/^\d{6,40}$/.test(nonce)) return false;
  const okV3 = safeEqual(vobizSignatureV3(input.url, nonce, input.authToken), v3);
  const okV1 = safeEqual(vobizSignatureV1(input.url, input.params, input.authToken), v1);
  return okV3 && okV1;
}

export type VobizRecording = { recordingId: string; url: string };

export type VobizClient = {
  /** Caller ID for enquiry follow-ups and existing clients: the ordinary DID (§3.1). */
  readonly callerId: string;
  /** The 140-series caller ID, or null until one exists (§3.1). */
  readonly callerId140: string | null;
  /** Rings `to` with `from` as caller ID; Vobiz fetches answerUrl when it is answered. */
  makeCall(input: {
    to: string;
    answerUrl: string;
    hangupUrl: string;
    ringTimeoutSec: number;
    timeLimitSec: number;
    /** The caller ID the agent's phone sees; the ordinary DID unless given (prospect calls: 140) */
    from?: string;
  }): Promise<{ callUuid: string }>;
  /** True when the number is on this Vobiz account (§3.1: the 140 caller ID must be ours). */
  ownsNumber(e164: string): Promise<boolean>;
  hangup(callUuid: string): Promise<void>;
  /** Starts one recording segment on a live call (§11.4 step 5). */
  startRecording(callUuid: string, callbackUrl: string): Promise<VobizRecording>;
  /** Stops every running segment on the call. */
  stopRecording(callUuid: string): Promise<void>;
  /** Plays an audio file to one leg of a live call: the recording notice for the customer. */
  play(callUuid: string, url: string, legs: "aleg" | "bleg"): Promise<void>;
  speak(callUuid: string, text: string, language: string, legs: "aleg" | "bleg"): Promise<void>;
  /** The finished file. Recording URLs need the account headers; they are not public links. */
  downloadRecording(url: string): Promise<{ bytes: Buffer; mime: string; ext: "mp3" | "wav" }>;
  /** Removes Vobiz's copy once the file is in R2. */
  deleteRecording(recordingId: string): Promise<void>;
  /** Cheap authenticated read, for Settings → Integrations "Test". */
  balance(): Promise<{ available: number; currency: string }>;
  /** Points the DID's inbound calls at our answer and hangup URLs (§11.4 step 8). */
  configureInbound(input: { answerUrl: string; hangupUrl: string }): Promise<{ appId: string }>;
};

export type VobizConfig = {
  authId: string;
  authToken: string;
  callerId: string;
  callerId140: string | null;
};

const API = "https://api.vobiz.ai/api/v1";

/**
 * The container from the file's first bytes, not its URL or content-type: Vobiz notes an .mp3
 * can hold WAV audio. An MP3 frame sync is 11 bits (0xFF, then the top 3 bits of the next byte).
 */
export function audioKind(bytes: Buffer): { mime: string; ext: "mp3" | "wav" } {
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF") return { mime: "audio/wav", ext: "wav" };
  const id3 = bytes.subarray(0, 3).toString("latin1") === "ID3";
  const sync = bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0;
  if (id3 || sync) return { mime: "audio/mpeg", ext: "mp3" };
  throw new Error("The recording is not MP3 or WAV audio.");
}

export function createVobizClient(cfg: VobizConfig): VobizClient {
  const sdk = new Sdk({ apiKey: cfg.authId, authToken: cfg.authToken, maxRetries: 1 });
  const headers = { "X-Auth-ID": cfg.authId, "X-Auth-Token": cfg.authToken };
  const authId = cfg.authId;

  async function rest(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetch(`${API}/Account/${encodeURIComponent(authId)}${path}`, {
      ...init,
      headers: { ...headers, "content-type": "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Vobiz ${String(res.status)}: ${text.slice(0, 200)}`);
    return text ? (JSON.parse(text) as unknown) : null;
  }

  return {
    callerId: cfg.callerId,
    callerId140: cfg.callerId140,

    async makeCall(input) {
      // The SDK's request type lists only the required fields; Vobiz accepts the rest as well.
      const body = {
        auth_id: authId,
        from: input.from ?? cfg.callerId,
        to: input.to,
        answer_url: input.answerUrl,
        answer_method: "POST",
        hangup_url: input.hangupUrl,
        hangup_method: "POST",
        ring_timeout: input.ringTimeoutSec,
        time_limit: input.timeLimitSec,
      } as Vobiz.MakeCallRequest;
      const res = await sdk.calls.makeCall(body);
      return { callUuid: res.request_uuid };
    },

    async ownsNumber(e164) {
      // GET /numbers/{e164} answers 404 even for the account's own numbers, and the list's
      // ?search= filter is not applied (checked live, 1 Dec 2026). So list every page and match
      // the exact number.
      const norm = (v: unknown) => {
        const d = typeof v === "string" ? v.replace(/[^\d]/g, "") : "";
        return d ? `+${d}` : "";
      };
      for (let page = 1; page <= 20; page++) {
        const res = (await rest(`/numbers?page=${String(page)}&per_page=100`)) as {
          items?: { e164?: string }[];
          total?: number;
        } | null;
        const items = res?.items ?? [];
        if (items.some((n) => norm(n.e164) === e164)) return true;
        if (items.length < 100 || page * 100 >= (res?.total ?? 0)) return false;
      }
      return false;
    },

    async hangup(callUuid) {
      await sdk.liveCalls.hangupCall({ auth_id: authId, call_uuid: callUuid });
    },

    async startRecording(callUuid, callbackUrl) {
      const res = (await sdk.recordCalls.startRecording({
        auth_id: authId,
        call_uuid: callUuid,
        // Vobiz's default is 60 s; a segment runs until Stop or the end of the call.
        time_limit: 4 * 60 * 60,
        file_format: "mp3",
        callback_url: callbackUrl,
      })) as { recording_id?: string; url?: string } | null;
      if (!res?.recording_id) throw new Error("Vobiz did not return a recording id.");
      return { recordingId: res.recording_id, url: res.url ?? "" };
    },

    async stopRecording(callUuid) {
      await sdk.recordCalls.stopRecording({ auth_id: authId, call_uuid: callUuid });
    },

    async play(callUuid, url, legs) {
      await sdk.playAudio.call({ auth_id: authId, call_uuid: callUuid, urls: url, legs });
    },

    async speak(callUuid, text, language, legs) {
      await sdk.speakText.call({ auth_id: authId, call_uuid: callUuid, text, language, legs });
    },

    async downloadRecording(url) {
      const res = await fetch(url, {
        headers,
        redirect: "follow",
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`Vobiz recording download ${String(res.status)}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      return { bytes, ...audioKind(bytes) };
    },

    async deleteRecording(recordingId) {
      await sdk.recordings.deleteRecording({ auth_id: authId, recording_id: recordingId });
    },

    async balance() {
      const res = (await rest("/balance")) as {
        balances?: { currency: string; available_balance: number }[];
      };
      const inr = res.balances?.find((b) => b.currency === "INR") ?? res.balances?.[0];
      return { available: inr?.available_balance ?? 0, currency: inr?.currency ?? "INR" };
    },

    async configureInbound({ answerUrl, hangupUrl }) {
      const app = (await rest("/Application/", {
        method: "POST",
        body: JSON.stringify({
          app_name: "leadbase-inbound",
          answer_url: answerUrl,
          answer_method: "POST",
          hangup_url: hangupUrl,
          hangup_method: "POST",
        }),
      })) as { app_id?: string };
      if (!app.app_id) throw new Error("Vobiz did not return an application id.");
      await rest(`/numbers/${encodeURIComponent(cfg.callerId)}/application`, {
        method: "POST",
        body: JSON.stringify({ application_id: app.app_id }),
      });
      return { appId: app.app_id };
    },
  };
}
