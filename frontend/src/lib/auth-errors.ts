/** Messages for the ?error= codes the API sends back to the login page (backend/src/modules/auth/policy.ts). */
const messages: Record<string, string> = {
  not_invited: "This account hasn't been invited to Leadbase. Ask an admin to send you an invite.",
  invite_email_mismatch:
    "The Microsoft account you used doesn't match the invited email address. Sign in with the invited account.",
  domain_not_allowed: "Only @aeternatechlabs.com accounts can sign in to Leadbase.",
  wrong_tenant: "Only accounts from the Aeterna Tech Labs Microsoft 365 organisation can sign in.",
  account_deactivated: "This account has been deactivated. Ask an admin if you need access again.",
  method_not_allowed: "This account can't sign in this way.",
  access_denied: "Sign-in was cancelled.",
  session_expired: "Your session has ended. Sign in again to continue.",
};

const fallback = "Sign-in didn't complete. Please try again.";

export function signInErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  return messages[code] ?? fallback;
}
