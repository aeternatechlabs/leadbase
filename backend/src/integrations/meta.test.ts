import { describe, expect, it, vi } from "vitest";
import { createMetaClient } from "./meta.js";

function setup() {
  const fetchMeta = vi
    .fn<typeof fetch>()
    .mockImplementation(() =>
      Promise.resolve(Response.json({ messages: [{ id: "wamid.fixture" }] })),
    );
  const meta = createMetaClient(
    {
      accessToken: "fixture-token",
      phoneNumberId: "1",
      wabaId: "2",
      graphVersion: "v25.0",
    },
    fetchMeta,
  );
  function payload(index = 0): Record<string, unknown> {
    const body = fetchMeta.mock.calls[index]?.[1]?.body;
    if (typeof body !== "string") throw new Error("Expected a JSON request body.");
    return JSON.parse(body) as Record<string, unknown>;
  }
  return { meta, fetchMeta, payload };
}

describe("WhatsApp Cloud API recipient routing", () => {
  const template = { name: "enquiry_whatsapp_reply", language: "en", params: [] };
  const scopedId = "IN.13491208655302741918";

  it("sends phone numbers in to without the plus sign", async () => {
    const { meta, payload } = setup();
    await meta.sendText("+919845012345", "Hello");
    await meta.sendTemplate("+919845012345", template);
    expect(payload(0)).toMatchObject({ to: "919845012345", type: "text" });
    expect(payload(1)).toMatchObject({ to: "919845012345", type: "template" });
    expect(payload(0)).not.toHaveProperty("recipient");
    expect(payload(1)).not.toHaveProperty("recipient");
  });

  it("preserves a scoped ID and uses recipient for text and templates", async () => {
    const { meta, payload } = setup();
    await meta.sendText(scopedId, "Hello");
    await meta.sendTemplate(`bsuid:${scopedId}`, template);
    expect(payload(0)).toMatchObject({ recipient: scopedId, type: "text" });
    expect(payload(1)).toMatchObject({ recipient: scopedId, type: "template" });
    expect(payload(0)).not.toHaveProperty("to");
    expect(payload(1)).not.toHaveProperty("to");
  });

  it("refuses an invalid address before making a provider request", async () => {
    const { meta, fetchMeta } = setup();
    await expect(meta.sendText("bsuid:null", "Hello")).rejects.toThrow(
      "Invalid WhatsApp recipient address.",
    );
    expect(fetchMeta).not.toHaveBeenCalled();
  });
});
