import type { ApiError, ErrorCode } from "@leadbase/shared";
import { ZodError, z } from "zod";

const statusByCode: Record<ErrorCode, number> = {
  bad_request: 400,
  validation_failed: 400,
  unauthenticated: 401,
  forbidden: 403,
  reauth_required: 403,
  not_found: 404,
  conflict: 409,
  csrf_failed: 403,
  rate_limited: 429,
  payload_too_large: 413,
  internal_error: 500,
  service_unavailable: 503,
};

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
    this.status = statusByCode[code];
  }
}

export const notFound = (what: string) => new AppError("not_found", `${what} not found`);

/**
 * A call to Meta, Gemini or Sarvam failed. Their errors carry an HTTP status, which the generic
 * handler below would turn into "Malformed request." without logging, so callers wrap them: a 503
 * with the provider's own reason, so the CRM shows why and the log records it.
 */
export function providerError(provider: "Meta" | "Gemini" | "Sarvam", err: unknown): AppError {
  if (err instanceof AppError) return err;
  const e = err as { message?: unknown; code?: unknown } | null;
  const message = typeof e?.message === "string" ? e.message.slice(0, 300) : "no details";
  const code = typeof e?.code === "number" ? ` (code ${String(e.code)})` : "";
  return new AppError("service_unavailable", `${provider} refused the request: ${message}${code}`);
}

type HttpError = { status?: number; statusCode?: number; type?: string; expose?: boolean };

function isHttpError(err: unknown): err is HttpError {
  return typeof err === "object" && err !== null && ("status" in err || "statusCode" in err);
}

/** Maps any thrown value to the standard `{error: {code, message}}` shape (MASTER-PLAN §16). */
export function toErrorResponse(err: unknown): { status: number; body: ApiError } {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details === undefined ? {} : { details: err.details }),
        },
      },
    };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      body: {
        error: {
          code: "validation_failed",
          message: "Some fields are invalid.",
          details: z.flattenError(err).fieldErrors,
        },
      },
    };
  }
  if (isHttpError(err)) {
    if (err.type === "entity.too.large") {
      return {
        status: 413,
        body: { error: { code: "payload_too_large", message: "Request body is too large." } },
      };
    }
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return {
        status: 400,
        body: { error: { code: "bad_request", message: "Malformed request." } },
      };
    }
  }
  return {
    status: 500,
    body: { error: { code: "internal_error", message: "Something went wrong. Please try again." } },
  };
}
