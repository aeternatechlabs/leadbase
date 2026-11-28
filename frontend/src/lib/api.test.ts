import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Call = { url: string; init: RequestInit | undefined };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("api client", () => {
  let calls: Call[];

  beforeEach(() => {
    calls = [];
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stub(responder: (url: string, init?: RequestInit) => Response) {
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(responder(url, init));
    });
  }

  it("sends cookies and a CSRF header on writes only", async () => {
    stub((url) =>
      url.endsWith("/api/csrf") ? json(200, { token: "tok" }) : json(200, { ok: true }),
    );
    const { api } = await import("./api");
    await api("/api/me");
    await api("/api/teams", { method: "POST", body: { name: "Sales" } });
    const get = calls.find((c) => c.url.endsWith("/api/me"));
    const post = calls.find((c) => c.url.endsWith("/api/teams"));
    expect(get?.init?.credentials).toBe("include");
    expect((get?.init?.headers as Record<string, string>)["x-csrf-token"]).toBeUndefined();
    expect((post?.init?.headers as Record<string, string>)["x-csrf-token"]).toBe("tok");
  });

  it("refreshes the CSRF token once and retries", async () => {
    let tokens = 0;
    let posts = 0;
    stub((url) => {
      if (url.endsWith("/api/csrf")) return json(200, { token: `tok${++tokens}` });
      posts++;
      return posts === 1
        ? json(403, { error: { code: "csrf_failed", message: "x" } })
        : json(201, { ok: true });
    });
    const { api } = await import("./api");
    await expect(api("/api/teams", { method: "POST", body: {} })).resolves.toEqual({ ok: true });
    expect(tokens).toBe(2);
  });

  it("throws ApiError with the standard error shape", async () => {
    stub(() =>
      json(400, {
        error: { code: "validation_failed", message: "Bad", details: { email: ["No"] } },
      }),
    );
    const { api, ApiError } = await import("./api");
    const err = await api("/api/me").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 400,
      code: "validation_failed",
      details: { email: ["No"] },
    });
  });

  it("reports network failures clearly", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    const { api } = await import("./api");
    await expect(api("/api/me")).rejects.toMatchObject({ code: "network_error" });
  });
});
