import { createHmac } from "node:crypto";
import type { Request } from "express";
import { afterAll, describe, expect, it } from "vitest";
import { testPrisma } from "./helpers.js";
import { verifyPlivoWebhook } from "../src/webhooks/plivo-security.js";

describe("Plivo callback security", () => {
  const prisma = testPrisma();
  const token = "synthetic-plivo-token-0123456789";
  const nonce = `offline-${Date.now()}`;
  const url = "https://api.example.test/webhooks/plivo/hangup";
  const fields = { CallUUID: "call-1", CallStatus: "completed" };
  const post = Object.keys(fields)
    .sort()
    .map((key) => `${key}${fields[key as keyof typeof fields]}`)
    .join("");
  // SDK V3 canonicalization adds '?' before POST fields when the callback URL has no query.
  const signature = createHmac("sha256", token).update(`${url}?${post}.${nonce}`).digest("base64");
  const req = {
    method: "POST",
    originalUrl: "/webhooks/plivo/hangup",
    get: (name: string) => {
      const values: Record<string, string> = {
        "content-type": "application/x-www-form-urlencoded",
        "x-plivo-signature-v3": signature,
        "x-plivo-signature-v3-nonce": nonce,
      };
      return values[name.toLowerCase()];
    },
    body: Buffer.from("CallUUID=call-1&CallStatus=completed"),
  } as unknown as Request;

  afterAll(async () => {
    await prisma.webhookNonce.deleteMany({ where: { key: `plivo:${nonce}` } });
  });

  it("accepts a valid signed POST once and rejects a replay", async () => {
    await expect(
      verifyPlivoWebhook(req, { prisma, authToken: token, publicBase: "https://api.example.test" }),
    ).resolves.toEqual(fields);
    await expect(
      verifyPlivoWebhook(req, { prisma, authToken: token, publicBase: "https://api.example.test" }),
    ).rejects.toThrow(/Replayed/);
  });

  it("rejects altered body and query before nonce claim", async () => {
    const altered = {
      ...req,
      originalUrl: "/webhooks/plivo/hangup?altered=1",
      body: Buffer.from("CallUUID=call-2&CallStatus=completed"),
    } as unknown as Request;
    await expect(
      verifyPlivoWebhook(altered, {
        prisma,
        authToken: token,
        publicBase: "https://api.example.test",
      }),
    ).rejects.toThrow(/signature/i);
  });
});
