import type { CookieOptions, Request, RequestHandler } from "express";
import { randomToken, safeEqual } from "../lib/crypto.js";
import { AppError } from "../lib/errors.js";

export const CSRF_HEADER = "x-csrf-token";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type Csrf = { cookieName: string; issue: RequestHandler; verify: RequestHandler };

function readCookie(req: Request, name: string): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Double-submit CSRF protection (MASTER-PLAN §4.2). The CRM reads the token from
 * GET /api/csrf and echoes it in the x-csrf-token header on every state-changing request.
 * The Origin header must also be an allowed origin.
 */
export function createCsrf({
  secure,
  allowedOrigins,
}: {
  secure: boolean;
  allowedOrigins: string[];
}): Csrf {
  // __Host- needs Secure, so plain http in development uses an unprefixed name.
  const cookieName = secure ? "__Host-leadbase.csrf" : "leadbase.csrf";
  const cookieOptions: CookieOptions = { httpOnly: true, secure, sameSite: "lax", path: "/" };

  const issue: RequestHandler = (req, res) => {
    const existing = readCookie(req, cookieName);
    const token = existing && existing.length >= 32 ? existing : randomToken();
    if (token !== existing) res.cookie(cookieName, token, cookieOptions);
    res.set("cache-control", "no-store").json({ token });
  };

  const verify: RequestHandler = (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.get("origin");
    if (origin && !allowedOrigins.includes(origin)) {
      next(new AppError("csrf_failed", "Request origin is not allowed."));
      return;
    }
    const cookie = readCookie(req, cookieName);
    const header = req.get(CSRF_HEADER);
    if (!cookie || !header || !safeEqual(cookie, header)) {
      next(
        new AppError(
          "csrf_failed",
          "Missing or invalid CSRF token. Reload the page and try again.",
        ),
      );
      return;
    }
    next();
  };

  return { cookieName, issue, verify };
}
