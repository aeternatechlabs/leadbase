import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyPlivoV3Signature } from "../src/integrations/plivo-signatures.js";

function signature(url: string, nonce: string, params: Record<string, string>, token: string) {
  const parsed = new URL(url);
  const path = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  const query = Object.fromEntries(parsed.searchParams.entries());
  const queryKeys = Object.keys(query).sort();
  const postKeys = Object.keys(params).sort();
  const queryPart = queryKeys.length
    ? `?${queryKeys.map((key) => `${key}=${query[key]}`).join("&")}.`
    : "";
  const canonical = `${path}${queryPart}${postKeys.map((key) => `${key}${params[key]}`).join("")}.${nonce}`;
  return createHmac("sha256", token).update(canonical).digest("base64");
}

describe("Plivo V3 callback signatures", () => {
  const token = "synthetic-plivo-auth-token";
  const nonce = "n0nce-vector-001";
  const url = "https://api.example.test/webhooks/plivo/answer?step=1&x=a%2Bb";
  const params = { CallUUID: "call-1", From: "+919876543210", To: "+911234567890" };

  it("accepts a signed POST using the complete URL and decoded form fields", () => {
    expect(
      verifyPlivoV3Signature({
        method: "POST",
        url,
        nonce,
        signature: signature(url, nonce, params, token),
        authToken: token,
        params,
      }),
    ).toBe(true);
  });

  it("rejects a changed URL, body, token, or method", () => {
    const sig = signature(url, nonce, params, token);
    expect(
      verifyPlivoV3Signature({
        method: "POST",
        url: `${url}&changed=1`,
        nonce,
        signature: sig,
        authToken: token,
        params,
      }),
    ).toBe(false);
    expect(
      verifyPlivoV3Signature({
        method: "POST",
        url,
        nonce,
        signature: sig,
        authToken: token,
        params: { ...params, To: "+911111111111" },
      }),
    ).toBe(false);
    expect(
      verifyPlivoV3Signature({
        method: "GET",
        url,
        nonce,
        signature: sig,
        authToken: token,
        params,
      }),
    ).toBe(false);
    expect(
      verifyPlivoV3Signature({
        method: "POST",
        url,
        nonce,
        signature: sig,
        authToken: "wrong-token",
        params,
      }),
    ).toBe(false);
  });

  it("supports comma separated signatures during token rotation", () => {
    const expected = signature(url, nonce, params, token);
    expect(
      verifyPlivoV3Signature({
        method: "POST",
        url,
        nonce,
        signature: `invalid, ${expected}`,
        authToken: token,
        params,
      }),
    ).toBe(true);
  });
});
