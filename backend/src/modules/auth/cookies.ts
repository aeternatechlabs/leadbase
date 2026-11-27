import type { CookieOptions } from "express";
import type { Env } from "../../config/env.js";

/**
 * Cookie naming (MASTER-PLAN §4.2): host-only `__Host-` cookies over https.
 * `__Host-` requires Secure, so plain-http development uses an unprefixed name.
 */
export function cookieConfig(env: Env) {
  const secure = env.API_URL.startsWith("https://");
  const prefix = secure ? "__Host-leadbase" : "leadbase";
  const base: CookieOptions = { httpOnly: true, secure, sameSite: "lax", path: "/" };
  return {
    secure,
    prefix,
    /** Carries a pending invite token from /api/invites/accept to the Microsoft callback. */
    invite: { name: `${prefix}.invite`, options: { ...base, maxAge: 15 * 60_000 } },
  };
}
