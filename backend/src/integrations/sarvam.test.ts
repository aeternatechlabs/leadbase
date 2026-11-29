import { describe, expect, it } from "vitest";
import {
  createSarvamClient,
  SARVAM_MIN_START_LEAD_SEC,
  SarvamApiError,
  type SarvamConfig,
} from "./sarvam.js";

// The campaign request Leadbase sends to Sarvam (MASTER-PLAN §11.3 step 3). Sarvam's own rules are
// not testable offline, so this pins the fields Sarvam has refused or that compliance depends on.

const cfg: SarvamConfig = {
  apiKey: "sk_samvaad_test",
  orgId: "org",
  workspaceId: "ws",
  appId: "agent",
  appVersion: 2,
  connectionId: "conn",
  agentNumber: "+918000000000",
  webhookId: "wh-1",
};
const NOW = Date.parse("2026-11-29T10:30:00Z");

function capture(status = 200, response: unknown = { campaign_id: "c1", status: "scheduled" }) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetchImpl = ((url: string, init?: RequestInit) => {
    const raw = typeof init?.body === "string" ? init.body : "{}";
    sent.push({ url, body: JSON.parse(raw) as Record<string, unknown> });
    return Promise.resolve(
      new Response(JSON.stringify(response), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  }) as typeof fetch;
  return { sent, client: createSarvamClient(cfg, fetchImpl, () => NOW) };
}

const input = {
  name: "leadbase-x",
  description: "test",
  end: new Date(NOW + 3 * 24 * 60 * 60 * 1000),
  schedule: {
    allowed_start_time: "00:00",
    allowed_end_time: "23:59",
    allowed_days: ["Sunday"],
    timezone: "Asia/Kolkata",
  },
  metadata: { campaignId: "x" },
};

describe("Sarvam createCampaign", () => {
  it("starts at least 120 s ahead, as Sarvam requires, with a margin", async () => {
    const { sent, client } = capture();
    await client.createCampaign(input);
    const start = Date.parse(String(sent[0]?.body.start_timestamp));
    expect(start - NOW).toBeGreaterThanOrEqual((SARVAM_MIN_START_LEAD_SEC + 30) * 1000);
    expect(start - NOW).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it("uses the signed stored webhook and leaves retries to Leadbase (§3.1)", async () => {
    const { sent, client } = capture();
    await client.createCampaign(input);
    const app = sent[0]?.body.app_config as Record<string, unknown>;
    expect(app.webhook_config).toEqual({ webhook_id: "wh-1", metadata: { campaignId: "x" } });
    expect(app).toMatchObject({ app_id: "agent", app_version: 2 });
    expect((app.retry_config as { max_retries: number }).max_retries).toBe(0);
  });

  it("refuses an end before the start without calling Sarvam", async () => {
    const { sent, client } = capture();
    await expect(client.createCampaign({ ...input, end: new Date(NOW + 60_000) })).rejects.toThrow(
      /end after it starts/,
    );
    expect(sent).toHaveLength(0);
  });

  it("reports Sarvam's validation message cleanly", async () => {
    const { client } = capture(422, {
      error: { code: "422", message: ": start_timestamp must be at least 120.0 seconds from now." },
    });
    const err = await client.createCampaign(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SarvamApiError);
    expect((err as Error).message).toBe(
      "HTTP 422: start_timestamp must be at least 120.0 seconds from now.",
    );
  });
});
