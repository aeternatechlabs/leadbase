import type { Client } from "plivo";
import { describe, expect, it, vi } from "vitest";
import { createPlivoClient } from "../src/integrations/plivo.js";

function jsonBody(init: RequestInit | undefined): Record<string, unknown> {
  if (typeof init?.body !== "string") throw new Error("Expected JSON request body.");
  return JSON.parse(init.body) as Record<string, unknown>;
}

function clientFake(overrides: Record<string, unknown> = {}) {
  const calls = {
    create: vi.fn().mockResolvedValue({ requestUuid: ["req-accepted-1"] }),
    hangup: vi.fn().mockResolvedValue(undefined),
    record: vi
      .fn()
      .mockResolvedValue({ recordingId: "rec-1", url: "https://media.plivo.com/r.mp3" }),
    stopRecording: vi.fn().mockResolvedValue(undefined),
    playMusic: vi.fn().mockResolvedValue(undefined),
    speakText: vi.fn().mockResolvedValue(undefined),
    ...(overrides.calls as object | undefined),
  };
  const fake = {
    calls,
    numbers: { list: vi.fn().mockResolvedValue([{ number: "+919876543210" }]) },
    recordings: { delete: vi.fn().mockResolvedValue(undefined) },
    accounts: { get: vi.fn().mockResolvedValue({ cashCredits: "12.50" }) },
    ...overrides,
  };
  return fake as unknown as Client;
}

describe("Plivo telephony adapter", () => {
  const config = {
    authId: "MA00000000000000000000000000000000",
    authToken: "synthetic-plivo-token-0123456789",
    callerId: "+911234567890",
    callerId140: null,
  };

  it("returns the create request ID separately and makes one documented call request", async () => {
    const sdk = clientFake();
    const request = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        new Response(JSON.stringify({ request_uuid: "req-accepted-1" }), { status: 200 }),
      ),
    );
    const client = createPlivoClient(config, sdk, request);
    await expect(
      client.makeCall({
        to: "+919876543210",
        answerUrl: "https://api.example.test/webhooks/plivo/answer",
        hangupUrl: "https://api.example.test/webhooks/plivo/hangup",
        ringTimeoutSec: 30,
        timeLimitSec: 3600,
      }),
    ).resolves.toEqual({ requestUuid: "req-accepted-1" });
    expect(request).toHaveBeenCalledTimes(1);
    const firstRequest = request.mock.calls[0];
    if (!firstRequest) throw new Error("Expected one Plivo call request.");
    const [url, init] = firstRequest;
    expect(url).toBe("https://api.plivo.com/v1/Account/MA00000000000000000000000000000000/Call/");
    const body = init?.body;
    expect(typeof body).toBe("string");
    if (typeof body !== "string") throw new Error("Expected JSON request body.");
    expect(JSON.parse(body)).toMatchObject({
      from: "911234567890",
      to: "919876543210",
      answer_method: "POST",
      hangup_method: "POST",
      ring_timeout: 30,
    });
    expect(init?.redirect).toBe("error");
  });

  it("checks account ownership using the provider number list", async () => {
    const sdk = clientFake();
    const client = createPlivoClient(config, sdk);
    await expect(client.ownsNumber("+919876543210")).resolves.toBe(true);
    await expect(client.ownsNumber("+911111111111")).resolves.toBe(false);
  });

  it("creates a scoped inbound application and binds only the configured owned DID", async () => {
    const sdk = clientFake({
      numbers: {
        list: vi.fn().mockResolvedValue([{ number: "+911234567890", appId: null }]),
      },
    });
    const request = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(JSON.stringify({ app_id: "app-inbound-1" }), { status: 201 })),
    );
    const client = createPlivoClient(config, sdk, request);
    await expect(
      client.configureInbound({
        answerUrl: "https://api.example.test/webhooks/plivo/answer",
        hangupUrl: "https://api.example.test/webhooks/plivo/hangup",
      }),
    ).resolves.toEqual({ appId: "app-inbound-1", previousAppId: null });
    expect(request).toHaveBeenCalledTimes(2);
    const create = request.mock.calls[0];
    const attach = request.mock.calls[1];
    if (!create || !attach) throw new Error("Expected application creation and DID binding.");
    expect(create[0]).toBe(
      "https://api.plivo.com/v1/Account/MA00000000000000000000000000000000/Application/",
    );
    expect(jsonBody(create[1])).toMatchObject({
      answer_method: "POST",
      hangup_method: "POST",
      default_number_app: false,
      default_endpoint_app: false,
    });
    expect(attach[0]).toBe(
      "https://api.plivo.com/v1/Account/MA00000000000000000000000000000000/Number/911234567890/",
    );
    expect(jsonBody(attach[1])).toEqual({ app_id: "app-inbound-1" });
  });

  it("preserves the prior inbound application and updates only the selected DID binding", async () => {
    const sdk = clientFake({
      numbers: {
        list: vi.fn().mockResolvedValue([{ number: "+911234567890", appId: "app-previous" }]),
      },
    });
    const request = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 202 })));
    const client = createPlivoClient(config, sdk, request);
    await expect(
      client.configureInbound({
        answerUrl: "https://api.example.test/webhooks/plivo/answer",
        hangupUrl: "https://api.example.test/webhooks/plivo/hangup",
        applicationId: "app-leadbase",
      }),
    ).resolves.toEqual({ appId: "app-leadbase", previousAppId: "app-previous" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[0]).toContain("/Application/app-leadbase/");
    expect(jsonBody(request.mock.calls[1]?.[1])).toEqual({
      app_id: "app-leadbase",
    });
  });

  it("fails closed on an ambiguous create without retrying", async () => {
    const request = vi.fn<typeof fetch>(() => Promise.reject(new Error("timeout")));
    const client = createPlivoClient(config, clientFake(), request);
    await expect(
      client.makeCall({
        to: "+919876543210",
        answerUrl: "https://api.example.test/webhooks/plivo/answer",
        hangupUrl: "https://api.example.test/webhooks/plivo/hangup",
        ringTimeoutSec: 30,
        timeLimitSec: 3600,
      }),
    ).rejects.toThrow("timeout");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("rejects a recording URL outside Plivo's documented S3 recording path before fetching", async () => {
    const request = vi.fn<typeof fetch>(() => Promise.reject(new Error("unexpected request")));
    const client = createPlivoClient(config, clientFake(), request);
    await expect(
      client.downloadRecording("https://attacker.example/recordings_private/file.mp3"),
    ).rejects.toThrow(/host is not trusted/i);
    expect(request).not.toHaveBeenCalled();
  });

  it("cancels a pending API request through Plivo's Request UUID endpoint", async () => {
    const request = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
    const client = createPlivoClient(config, clientFake(), request);
    await client.cancelRequest("request-id-1");
    const first = request.mock.calls[0];
    if (!first) throw new Error("Expected a cancellation request.");
    expect(first[0]).toBe(
      "https://api.plivo.com/v1/Account/MA00000000000000000000000000000000/Request/request-id-1/",
    );
    expect(first[1]?.method).toBe("DELETE");
  });
});
