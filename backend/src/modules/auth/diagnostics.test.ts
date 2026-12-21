import { describe, expect, it, vi } from "vitest";
import type { Logger } from "../../lib/logger.js";
import { authDiagnosticLogger, microsoftErrorCodes } from "./diagnostics.js";

describe("OAuth diagnostics", () => {
  it("extracts only AADSTS identifiers from nested errors", () => {
    expect(
      microsoftErrorCodes({ error: { error_description: "AADSTS7000215: secret value" } }),
    ).toEqual(["AADSTS7000215"]);
    expect(microsoftErrorCodes(new Error("network failure with token secret"))).toEqual([]);
  });

  it("never forwards raw errors or unrelated messages", () => {
    const error = vi.fn();
    const diagnostic = authDiagnosticLogger({ error } as unknown as Logger);
    diagnostic.log("error", "Failed to validate authorization code", {
      error_description: "AADSTS7000215: secret-value code-value token-value",
    });
    expect(error).toHaveBeenCalledWith(
      { aadstsCodes: ["AADSTS7000215"] },
      "Microsoft OAuth token exchange failed",
    );
    diagnostic.log("error", "unrelated secret-value");
    expect(error).toHaveBeenCalledTimes(1);
  });
});
