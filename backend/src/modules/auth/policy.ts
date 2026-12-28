/** Sign-in refusal codes. The CRM login page shows a message for each (frontend/src/lib/auth-errors.ts). */
export const refusalCodes = [
  "not_invited",
  "invite_email_mismatch",
  "domain_not_allowed",
  "wrong_tenant",
  "account_deactivated",
  "method_not_allowed",
  "guest_access_unavailable",
] as const;
export type RefusalCode = (typeof refusalCodes)[number];

export function isRefusalCode(value: unknown): value is RefusalCode {
  return typeof value === "string" && (refusalCodes as readonly string[]).includes(value);
}

export const refusalMessages: Record<RefusalCode, string> = {
  not_invited: "This account has not been invited to Leadbase.",
  invite_email_mismatch: "The Microsoft account does not match the invited email address.",
  domain_not_allowed: "Use your company account or an invited Microsoft guest account.",
  wrong_tenant: "Use your company account or redeem your Microsoft guest invitation first.",
  account_deactivated: "This account has been deactivated.",
  method_not_allowed: "This sign-in method is not allowed for this account.",
  guest_access_unavailable:
    "Guest access is unavailable. Ask a Leadbase administrator to check your invitation and access.",
};

/** Session lifetime (MASTER-PLAN §8.1): 12 hours idle, 7 days maximum. */
export const SESSION_IDLE_SECONDS = 12 * 60 * 60;
export const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** Role changes and sensitive settings need a sign-in this recent. */
export const FRESH_SIGN_IN_MS = 12 * 60 * 60 * 1000;
/** Invite links are single use and expire after 48 hours. */
export const INVITE_TTL_MS = 48 * 60 * 60 * 1000;

export function emailDomain(email: string): string {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase();
}

export function isAllowedEmail(email: string, allowedDomain: string): boolean {
  return /^[^@\s]+@[^@\s]+$/.test(email) && emailDomain(email) === allowedDomain.toLowerCase();
}

export function isSessionPastMaxAge(createdAt: Date, now = Date.now()): boolean {
  return now - createdAt.getTime() > SESSION_MAX_AGE_MS;
}

export function isFresh(createdAt: Date, now = Date.now()): boolean {
  return now - createdAt.getTime() <= FRESH_SIGN_IN_MS;
}

export type SignInMethod = "microsoft" | "break_glass_password" | "break_glass_totp";

/** Maps the Better Auth endpoint that is creating a session to a sign-in method. */
export function signInMethodForPath(path: string | undefined): SignInMethod | null {
  if (!path) return null;
  if (path.startsWith("/callback/")) return "microsoft";
  if (path === "/sign-in/email") return "break_glass_password";
  if (path === "/two-factor/verify-totp" || path === "/two-factor/verify-backup-code")
    return "break_glass_totp";
  return null;
}

type SessionCandidate = { isBreakGlass: boolean; twoFactorEnabled: boolean | null };

/**
 * Which accounts may create a session through which endpoint.
 * Microsoft accounts only through the Microsoft callback; the break-glass account only
 * through password + TOTP. The password step is allowed only because the two-factor
 * plugin then replaces that session with a TOTP challenge.
 */
export function isMethodAllowed(user: SessionCandidate, method: SignInMethod | null): boolean {
  if (method === null) return false;
  if (!user.isBreakGlass) return method === "microsoft";
  if (method === "break_glass_password") return user.twoFactorEnabled === true;
  return method === "break_glass_totp";
}
