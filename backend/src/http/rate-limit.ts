import { rateLimit } from "express-rate-limit";
import { toErrorResponse, AppError } from "../lib/errors.js";

export type RateLimits = { authPerMinute: number; apiPerMinute: number; webhookPerMinute?: number };

export const defaultRateLimits: RateLimits = {
  authPerMinute: 30,
  apiPerMinute: 600,
  webhookPerMinute: 60,
};

function limiter(limit: number) {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      const { status, body } = toErrorResponse(
        new AppError("rate_limited", "Too many requests. Wait a minute and try again."),
      );
      res.status(status).json(body);
    },
  });
}

/** Per-IP limits: strict on sign-in and webhooks, generous on the rest of the API (MASTER-PLAN §15). */
export function createRateLimiters(limits: RateLimits) {
  return {
    auth: limiter(limits.authPerMinute),
    api: limiter(limits.apiPerMinute),
    webhook: limiter(limits.webhookPerMinute ?? defaultRateLimits.webhookPerMinute ?? 60),
  };
}
