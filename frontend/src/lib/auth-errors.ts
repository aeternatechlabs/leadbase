/** Messages for the ?error= codes the API sends back to the login page (backend/src/modules/auth/policy.ts). */
const messages: Record<string, string> = {
  not_invited: "This account hasn't been invited to Leadbase. Ask an admin to send you an invite.",
  invite_email_mismatch:
    "The Microsoft account you used doesn't match the invited email address. Sign in with the invited account.",
  domain_not_allowed: "Use your company account or an invited Microsoft guest account.",
  wrong_tenant: "Use your company account or redeem your Microsoft guest invitation first.",
  account_deactivated: "This account has been deactivated. Ask an admin if you need access again.",
  method_not_allowed: "This account can't sign in this way.",
  guest_access_unavailable:
    "Ask your Leadbase administrator to check your guest invitation and access.",
  access_denied: "Sign-in was cancelled.",
  session_expired: "Your session has ended. Sign in again to continue.",
};

const fallback = "Sign-in didn't complete. Please try again.";

export function signInErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return messages[code] ?? fallback;
}
