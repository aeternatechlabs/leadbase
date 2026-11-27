import { z } from "zod";

/** Every API error uses this shape (MASTER-PLAN §16). */
export const errorCodes = [
  "bad_request",
  "validation_failed",
  "unauthenticated",
  "forbidden",
  "reauth_required",
  "not_found",
  "conflict",
  "csrf_failed",
  "rate_limited",
  "payload_too_large",
  "internal_error",
  "service_unavailable",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(errorCodes),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
