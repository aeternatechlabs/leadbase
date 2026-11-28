import { seedSystemRoles, type PrismaClient } from "@leadbase/db";
import { createOTP } from "@better-auth/utils/otp";
import { generateRandomString, symmetricEncrypt } from "better-auth/crypto";
import { writeAudit } from "../../lib/audit.js";
import type { Auth } from "../auth/auth.js";
import { isAllowedEmail } from "../auth/policy.js";

function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

async function adminRoleId(prisma: PrismaClient): Promise<string> {
  await seedSystemRoles(prisma);
  const role = await prisma.role.findUniqueOrThrow({ where: { name: "Admin" } });
  return role.id;
}

/**
 * Seeds the first admins (MASTER-PLAN §8.1). They sign in with Microsoft; Better Auth links
 * the Microsoft account to this row because the email matches and is marked verified.
 */
export async function seedAdmins(prisma: PrismaClient, emails: string[], allowedDomain: string) {
  const roleId = await adminRoleId(prisma);
  const results: { email: string; status: "created" | "updated" }[] = [];
  for (const raw of emails) {
    const email = raw.trim().toLowerCase();
    if (!isAllowedEmail(email, allowedDomain))
      throw new Error(`${email} is not an @${allowedDomain} address`);
    const existing = await prisma.user.findUnique({ where: { email } });
    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: { roleId, status: "active", deactivatedAt: null },
        })
      : await prisma.user.create({
          data: { email, name: nameFromEmail(email), emailVerified: true, roleId },
        });
    await writeAudit(prisma, {
      action: existing ? "user.admin_reseeded" : "user.seeded",
      entity: "user",
      entityId: user.id,
      after: { email, role: "Admin" },
    });
    results.push({ email, status: existing ? "updated" : "created" });
  }
  return results;
}

/**
 * Creates or resets the single break-glass admin: a local password plus TOTP, for Microsoft
 * outages only (MASTER-PLAN §8.1). Returns the otpauth URI to add to an authenticator app
 * and one-time backup codes. Running it again rotates the password, TOTP secret and codes.
 */
export async function setupBreakGlass(
  prisma: PrismaClient,
  auth: Auth,
  { email, password }: { email: string; password: string },
) {
  const ctx = await auth.$context;
  const normalized = email.trim().toLowerCase();
  const { minPasswordLength, maxPasswordLength } = ctx.password.config;
  if (password.length < minPasswordLength || password.length > maxPasswordLength) {
    throw new Error(`Password must be ${minPasswordLength}–${maxPasswordLength} characters`);
  }

  const others = await prisma.user.count({
    where: { isBreakGlass: true, NOT: { email: normalized } },
  });
  if (others > 0) throw new Error("A break-glass account already exists with a different email");

  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing && !existing.isBreakGlass)
    throw new Error(`${normalized} is a normal user and cannot be break-glass`);

  const roleId = await adminRoleId(prisma);
  const secret = generateRandomString(32);
  const backupCodes = Array.from({ length: 10 }, () => {
    const code = generateRandomString(10, "a-z", "0-9", "A-Z");
    return `${code.slice(0, 5)}-${code.slice(5)}`;
  });
  const passwordHash = await ctx.password.hash(password);
  const encryptedSecret = await symmetricEncrypt({ key: ctx.secretConfig, data: secret });
  const encryptedCodes = await symmetricEncrypt({
    key: ctx.secretConfig,
    data: JSON.stringify(backupCodes),
  });

  const user = await prisma.$transaction(async (tx) => {
    const u = existing
      ? await tx.user.update({
          where: { id: existing.id },
          data: { roleId, status: "active", deactivatedAt: null, twoFactorEnabled: true },
        })
      : await tx.user.create({
          data: {
            email: normalized,
            name: "Break-glass admin",
            emailVerified: true,
            roleId,
            isBreakGlass: true,
            twoFactorEnabled: true,
          },
        });
    await tx.account.deleteMany({ where: { userId: u.id, providerId: "credential" } });
    await tx.account.create({
      data: { userId: u.id, providerId: "credential", accountId: u.id, password: passwordHash },
    });
    await tx.twoFactor.deleteMany({ where: { userId: u.id } });
    await tx.twoFactor.create({
      data: { userId: u.id, secret: encryptedSecret, backupCodes: encryptedCodes, verified: true },
    });
    await tx.session.deleteMany({ where: { userId: u.id } });
    await writeAudit(tx, {
      action: existing ? "user.break_glass_reset" : "user.break_glass_created",
      entity: "user",
      entityId: u.id,
      after: { email: normalized },
    });
    return u;
  });

  return {
    userId: user.id,
    totpURI: createOTP(secret).url("Leadbase", normalized),
    backupCodes,
  };
}
