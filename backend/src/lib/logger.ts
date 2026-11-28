import { pino, type Logger } from "pino";

export type { Logger };

/** Paths that may carry secrets, tokens or OTPs. They are never logged (MASTER-PLAN §3.2, §15). */
export const redactPaths = [
  "req.headers.cookie",
  "req.headers.authorization",
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  "*.password",
  "*.token",
  "*.secret",
  "*.code",
  "*.accessToken",
  "*.refreshToken",
  "*.idToken",
];

export function createLogger(level: string): Logger {
  return pino({
    level,
    redact: { paths: redactPaths, censor: "[redacted]" },
    base: { service: "leadbase-api" },
  });
}
