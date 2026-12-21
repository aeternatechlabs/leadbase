import { afterEach, expect, it, vi } from "vitest";
import { ApifyError, apifyErrorMessage, createApifyClient } from "./apify.js";

afterEach(() => vi.unstubAllGlobals());

it("validates actor input without submitting a run and preserves the rejection", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ error: { type: "invalid-input", message: "Unsupported industry" } }),
        { status: 400 },
      ),
    );
  vi.stubGlobal("fetch", fetch);
  const client = createApifyClient("synthetic-token");
  await expect(
    client.validateInput!("code_crafter/leads-finder", { company_industry: ["manufacturing"] }),
  ).rejects.toMatchObject({
    status: 400,
    type: "invalid-input",
    message: "Apify 400: Unsupported industry",
  });
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0]?.[0]).toBe(
    "https://api.apify.com/v2/actors/code_crafter~leads-finder/validate-input",
  );
});

it("loads the provider industry choices from the default build schema", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            inputSchema: JSON.stringify({
              properties: {
                company_industry: { items: { enum: ["machinery", "industrial automation"] } },
              },
            }),
          },
        }),
      ),
    ),
  );
  expect(
    await createApifyClient("synthetic-token").inputIndustries!("code_crafter/leads-finder"),
  ).toEqual(["machinery", "industrial automation"]);
});

it("redacts credentials and webhook URLs from submission diagnostics", () => {
  const message = apifyErrorMessage(
    new ApifyError(
      400,
      "invalid-input",
      "Rejected apify_api_fake-secret https://example.test/webhooks/apify/private-secret Bearer private-token",
    ),
  );
  expect(message).toContain("invalid-input");
  expect(message).not.toMatch(/fake-secret|private-secret|private-token/);
  expect(apifyErrorMessage(new Error("fetch failed", { cause: { code: "ECONNRESET" } }))).toContain(
    "ECONNRESET",
  );
});
