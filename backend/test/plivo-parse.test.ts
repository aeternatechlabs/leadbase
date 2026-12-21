import type { Request } from "express";
import { describe, expect, it } from "vitest";
import { parsePlivoForm, plivoCallbackUrl } from "../src/webhooks/plivo-parse.js";

function request(method: string, contentType: string, body: string) {
  return {
    method,
    get: (name: string) => (name.toLowerCase() === "content-type" ? contentType : undefined),
    body: Buffer.from(body),
  } as unknown as Request;
}

describe("Plivo webhook parsing", () => {
  it("decodes plus signs from a bounded form POST", () => {
    expect(
      parsePlivoForm(
        request(
          "POST",
          "application/x-www-form-urlencoded; charset=utf-8",
          "From=%2B919876543210&CallUUID=id",
        ),
      ),
    ).toEqual({ From: "+919876543210", CallUUID: "id" });
  });

  it("rejects other methods, content types, and duplicate fields", () => {
    expect(() =>
      parsePlivoForm(request("GET", "application/x-www-form-urlencoded", "a=b")),
    ).toThrow();
    expect(() => parsePlivoForm(request("POST", "application/json", "{}"))).toThrow();
    expect(() =>
      parsePlivoForm(request("POST", "application/x-www-form-urlencoded", "CallUUID=a&CallUUID=b")),
    ).toThrow(/Duplicate/);
  });

  it("builds callback URLs from a clean HTTPS origin and opaque correlation", () => {
    expect(plivoCallbackUrl("https://api.example.test", "/webhooks/plivo/answer", "abc-123")).toBe(
      "https://api.example.test/webhooks/plivo/answer?attempt=abc-123",
    );
    expect(() =>
      plivoCallbackUrl("https://api.example.test/elsewhere", "/webhooks/plivo/answer"),
    ).toThrow();
    expect(() => plivoCallbackUrl("http://api.example.test", "/webhooks/plivo/answer")).toThrow();
  });
});
