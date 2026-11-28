import { describe, expect, it } from "vitest";
import { apiErrorSchema } from "./errors.js";

describe("apiErrorSchema", () => {
  it("accepts the standard error shape", () => {
    const parsed = apiErrorSchema.parse({ error: { code: "not_found", message: "Not found" } });
    expect(parsed.error.code).toBe("not_found");
  });

  it("rejects unknown codes", () => {
    expect(() => apiErrorSchema.parse({ error: { code: "teapot", message: "x" } })).toThrow();
  });
});
