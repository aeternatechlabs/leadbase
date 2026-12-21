import type { PrismaClient } from "@leadbase/db";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError } from "better-auth/api";
import { admin, twoFactor } from "better-auth/plugins";
import type { Env } from "../../config/env.js";
import { writeAudit } from "../../lib/audit.js";
import { sha256 } from "../../lib/crypto.js";
import type { Logger } from "../../lib/logger.js";
import { renderEmail, type Mailer } from "../../lib/mailer.js";
import { currentRequestMeta, getRequestValue, setRequestValue } from "../../lib/request-context.js";
import { cookieConfig } from "./cookies.js";
import { authDiagnosticLogger } from "./diagnostics.js";
import {
  isAllowedEmail,
  isMethodAllowed,
  isRefusalCode,
  refusalMessages,
  SESSION_IDLE_SECONDS,
  signInMethodForPath,
  type RefusalCode,
} from "./policy.js";

export type AuthDeps = { env: Env; prisma: PrismaClient; logger: Logger; mailer: Mailer };

const PROFILE_REFUSAL = "auth.profileRefusal";

/** Better Auth endpoints we do not use. Everything else about users goes through our own API. */
const disabledPaths = [
  "/sign-up/email",
  "/request-password-reset",
  "/reset-password",
  "/change-password",
  "/change-email",
  "/update-user",
  "/delete-user",
  "/delete-user/callback",
  "/send-verification-email",
  "/verify-email",
  "/link-social",
  "/unlink-account",
  "/list-accounts",
  "/account-info",
  "/get-access-token",
  "/refresh-token",
  "/list-sessions",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/update-session",
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/get-totp-uri",
  "/two-factor/send-otp",
  "/two-factor/verify-otp",
  "/two-factor/generate-backup-codes",
  "/admin/set-role",
  "/admin/get-user",
  "/admin/create-user",
  "/admin/update-user",
  "/admin/list-users",
  "/admin/list-user-sessions",
  "/admin/unban-user",
  "/admin/ban-user",
  "/admin/impersonate-user",
  "/admin/stop-impersonating",
  "/admin/revoke-user-session",
  "/admin/revoke-user-sessions",
  "/admin/remove-user",
  "/admin/set-user-password",
  "/admin/has-permission",
];

export function createAuth({ env, prisma, logger, mailer }: AuthDeps) {
  const cookies = cookieConfig(env);

  async function refuse(
    code: RefusalCode,
    email: string | null,
    userId: string | null = null,
  ): Promise<never> {
    const meta = currentRequestMeta();
    await writeAudit(prisma, {
      actorId: null,
      action: "auth.sign_in_refused",
      entity: "user",
      entityId: userId,
      after: { email, reason: code },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw new APIError("FORBIDDEN", { code, message: refusalMessages[code] });
  }

  /** Refuses if the Microsoft profile in this request failed the tenant or domain check. */
  async function enforceProfile(email: string | null, userId: string | null = null) {
    const reason = getRequestValue(PROFILE_REFUSAL);
    if (isRefusalCode(reason)) await refuse(reason, email, userId);
  }

  async function findPendingInvite(token: string | null | undefined) {
    if (!token) return null;
    const invite = await prisma.invite.findUnique({ where: { tokenHash: sha256(token) } });
    if (!invite || invite.acceptedAt || invite.revokedAt || invite.expiresAt <= new Date())
      return null;
    return invite;
  }

  async function notifyBreakGlassUse(userId: string, email: string) {
    const admins = await prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        roleRef: { name: "Admin" },
        NOT: { id: userId },
      },
      select: { email: true },
    });
    if (!admins.length) return;
    const meta = currentRequestMeta();
    await mailer.send({
      to: admins.map((a) => a.email),
      subject: "Leadbase: break-glass admin account was used",
      text: `The break-glass admin account (${email}) signed in at ${new Date().toISOString()} from ${meta.ip ?? "an unknown address"}. If this was not expected, deactivate it and review the audit log.`,
      html: renderEmail({
        heading: "The break-glass admin account was used",
        paragraphs: [
          `The break-glass account ${email} signed in at ${new Date().toUTCString()} from ${meta.ip ?? "an unknown address"}.`,
          "This account is only for Microsoft outages. If this was not expected, deactivate it and review the audit log.",
        ],
        action: { label: "Open the audit log", url: `${env.APP_URL}/audit/` },
      }),
    });
  }

  return betterAuth({
    appName: "Leadbase",
    baseURL: env.API_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [
      env.APP_URL,
      ...(env.NODE_ENV === "production" ? [] : ["http://localhost:3000"]),
    ],
    database: prismaAdapter(prisma, { provider: "postgresql" }),
    telemetry: { enabled: false },
    logger: env.NODE_ENV === "development" ? authDiagnosticLogger(logger) : { disabled: true },
    disabledPaths,
    onAPIError: { errorURL: `${env.APP_URL}/login/` },
    emailAndPassword: {
      // Only the break-glass account has a password; it is created by the CLI.
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 16,
      maxPasswordLength: 128,
    },
    socialProviders: {
      microsoft: {
        clientId: env.MS_CLIENT_ID,
        clientSecret: env.MS_CLIENT_SECRET,
        tenantId: env.MS_TENANT_ID,
        authority: env.MS_AUTHORITY,
        prompt: "select_account",
        disableProfilePhoto: true,
        mapProfileToUser(profile) {
          const email = (profile.email ?? profile.preferred_username).toLowerCase();
          // Errors thrown here become a JSON 403 instead of a redirect to the login page, so the
          // decision is recorded and enforced by the account, user and session hooks below.
          const reason: RefusalCode | null =
            profile.tid !== env.MS_TENANT_ID
              ? "wrong_tenant"
              : !isAllowedEmail(email, env.ALLOWED_EMAIL_DOMAIN)
                ? "domain_not_allowed"
                : null;
          setRequestValue(PROFILE_REFUSAL, reason);
          // Accounts from the company tenant on the company domain are verified by Microsoft.
          return { email, name: profile.name, emailVerified: reason === null };
        },
      },
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        trustedProviders: ["microsoft"],
        allowDifferentEmails: false,
      },
    },
    session: {
      expiresIn: SESSION_IDLE_SECONDS,
      updateAge: 5 * 60,
    },
    user: {
      additionalFields: {
        roleId: { type: "string", required: false, input: false },
        teamId: { type: "string", required: false, input: false },
      },
    },
    advanced: {
      // __Host- cookies (MASTER-PLAN §4.2): Secure, host-only, Path=/. Better Auth's own secure
      // prefix is __Secure-, so it is turned off and the prefix and Secure flag are set here.
      useSecureCookies: false,
      cookiePrefix: cookies.prefix,
      defaultCookieAttributes: {
        secure: cookies.secure,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
      database: { generateId: false },
    },
    databaseHooks: {
      account: {
        create: {
          // Never link a Microsoft account from another tenant or domain to an existing user.
          async before(account) {
            if (account.providerId !== "microsoft") return;
            const user = await prisma.user.findUnique({ where: { id: account.userId } });
            await enforceProfile(user?.email ?? null, account.userId);
          },
        },
      },
      user: {
        create: {
          // Invite-only: a Microsoft account becomes a user only with a valid invite for that email.
          async before(user, ctx) {
            const email = user.email.toLowerCase();
            await enforceProfile(email);
            const invite = await findPendingInvite(ctx?.getCookie(cookies.invite.name));
            if (!invite) return refuse("not_invited", email);
            if (invite.email !== email) return refuse("invite_email_mismatch", email);
            return { data: { ...user, email, roleId: invite.roleId, teamId: invite.teamId } };
          },
          async after(user, ctx) {
            const invite = await findPendingInvite(ctx?.getCookie(cookies.invite.name));
            const meta = currentRequestMeta();
            if (invite) {
              await prisma.invite.updateMany({
                where: { id: invite.id, acceptedAt: null },
                data: { acceptedAt: new Date() },
              });
              // The business lines chosen on the invite (owner decision, 4 Dec 2026). Better
              // Auth writes only the fields it knows, so they are set once the user exists.
              if (invite.businessLineIds.length)
                await prisma.user.update({
                  where: { id: user.id },
                  data: { businessLineIds: invite.businessLineIds },
                });
              await writeAudit(prisma, {
                actorId: user.id,
                action: "invite.accepted",
                entity: "invite",
                entityId: invite.id,
                after: { email: user.email },
                ...meta,
              });
            }
            await writeAudit(prisma, {
              actorId: user.id,
              action: "user.created",
              entity: "user",
              entityId: user.id,
              after: {
                email: user.email,
                name: user.name,
                roleId: invite?.roleId,
                teamId: invite?.teamId,
                businessLineIds: invite?.businessLineIds,
              },
              ...meta,
            });
          },
        },
      },
      session: {
        create: {
          async before(session, ctx) {
            const user = await prisma.user.findUnique({ where: { id: session.userId } });
            if (!user) return false;
            await enforceProfile(user.email, user.id);
            if (user.status !== "active") return refuse("account_deactivated", user.email, user.id);
            const method = signInMethodForPath(ctx?.path);
            if (
              !isMethodAllowed(
                { isBreakGlass: user.isBreakGlass, twoFactorEnabled: user.twoFactorEnabled },
                method,
              )
            ) {
              return refuse("method_not_allowed", user.email, user.id);
            }
          },
          async after(session, ctx) {
            const method = signInMethodForPath(ctx?.path);
            // The password step of break-glass sign-in is replaced by a TOTP challenge; log the real sign-in only.
            if (method === "break_glass_password") return;
            const meta = currentRequestMeta();
            const user = await prisma.user.update({
              where: { id: session.userId },
              data: { lastSignInAt: new Date() },
            });
            await writeAudit(prisma, {
              actorId: user.id,
              action: method === "break_glass_totp" ? "auth.break_glass_used" : "auth.sign_in",
              entity: "user",
              entityId: user.id,
              after: { method },
              ...meta,
            });
            if (method === "break_glass_totp") {
              notifyBreakGlassUse(user.id, user.email).catch((err: unknown) => {
                logger.error({ err }, "break-glass alert email failed");
              });
            }
          },
        },
      },
    },
    plugins: [
      admin({ defaultRole: "user", adminRoles: ["admin"] }),
      twoFactor({ issuer: "Leadbase", allowPasswordless: false }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
