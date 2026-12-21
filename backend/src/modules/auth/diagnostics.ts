import type { Logger } from "../../lib/logger.js";

/** Extract only Microsoft's numeric diagnostic identifier; never serialize provider errors. */
export function microsoftErrorCodes(value: unknown): string[] {
  const codes = new Set<string>();
  const seen = new WeakSet<object>();
  function visit(item: unknown, depth: number): void {
    if (depth > 5 || codes.size >= 5) return;
    if (typeof item === "string") {
      for (const match of item.matchAll(/\bAADSTS\d{4,9}\b/g)) codes.add(match[0]);
    } else if (item && typeof item === "object" && !seen.has(item)) {
      seen.add(item);
      // Error.message is non-enumerable. Inspect only likely error fields, never output values.
      for (const key of ["message", "error_description", "error", "cause", "data", "body"]) {
        try {
          visit(Reflect.get(item, key) as unknown, depth + 1);
        } catch {
          /* Ignore getters. */
        }
      }
    }
  }
  visit(value, 0);
  return [...codes].slice(0, 5);
}

export function authDiagnosticLogger(logger: Logger) {
  return {
    level: "error" as const,
    log(level: string, message: string, ...args: unknown[]) {
      if (level !== "error" || message !== "Failed to validate authorization code") return;
      logger.error(
        { aadstsCodes: microsoftErrorCodes(args[0]) },
        "Microsoft OAuth token exchange failed",
      );
    },
  };
}
