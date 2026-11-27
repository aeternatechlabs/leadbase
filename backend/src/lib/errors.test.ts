import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AppError, toErrorResponse } from "./errors.js";

describe("toErrorResponse", () => {
  it("maps AppError codes to statuses", () => {
    expect(toErrorResponse(new AppError("forbidden", "No")).status).toBe(403);
    expect(toErrorResponse(new AppError("conflict", "Dup")).body).toEqual({
      error: { code: "conflict", message: "Dup" },
    });
  });

  it("maps Zod errors to validation_failed with field details", () => {
    const result = z.object({ email: z.email() }).safeParse({ email: "nope" });
    const { status, body } = toErrorResponse(result.error);
    expect(status).toBe(400);
    expect(body.error.code).toBe("validation_failed");
    expect(body.error.details).toHaveProperty("email");
  });

  it("hides internal error details", () => {
    const { status, body } = toErrorResponse(new Error("db password is hunter2"));
    expect(status).toBe(500);
    expect(body.error.message).not.toContain("hunter2");
  });
});
