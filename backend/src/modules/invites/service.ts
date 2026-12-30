import type { PrismaClient } from "@leadbase/db";
import type { Env } from "../../config/env.js";
import { writeAudit, type AuditEntry } from "../../lib/audit.js";
import { randomToken, sha256 } from "../../lib/crypto.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { renderEmail, type Mailer } from "../../lib/mailer.js";
import type { AuthContext } from "../auth/types.js";
import { INVITE_TTL_MS, isAllowedEmail } from "../auth/policy.js";
import type { CreateInviteInput } from "./schema.js";
import type { GuestDirectory } from "./entra.js";
import { validateGuestAccess } from "../access/guest.js";

type Meta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;

export type InviteStatus = "pending" | "accepted" | "revoked" | "expired";

type InviteRow = {
  id: string;
  email: string;
  roleId: string;
  teamId: string | null;
  businessLineIds: string[];
  entraGuestOid: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  createdAt: Date;
  role: { id: string; name: string };
  invitedBy: { id: string; name: string };
};

export function inviteStatus(
  invite: Pick<InviteRow, "acceptedAt" | "revokedAt" | "expiresAt">,
  now = new Date(),
): InviteStatus {
  if (invite.acceptedAt) return "accepted";
  if (invite.revokedAt) return "revoked";
  if (invite.expiresAt <= now) return "expired";
  return "pending";
}

function serialize(invite: InviteRow) {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    teamId: invite.teamId,
    businessLineIds: invite.businessLineIds,
    external: invite.entraGuestOid !== null,
    invitedBy: invite.invitedBy,
    status: inviteStatus(invite),
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
    createdAt: invite.createdAt,
  };
}

const include = {
  role: { select: { id: true, name: true } },
  invitedBy: { select: { id: true, name: true } },
} as const;

export function createInviteService(deps: {
  env: Env;
  prisma: PrismaClient;
  mailer: Mailer;
  logger: Logger;
  guestDirectory: GuestDirectory;
}) {
  const { env, prisma, mailer, logger, guestDirectory } = deps;

  function inviteEmail(to: string, inviter: string, roleName: string, url: string) {
    return {
      to: [to],
      subject: `${inviter} invited you to Leadbase`,
      text: `${inviter} invited you to Leadbase, the Aeterna Tech Labs CRM, as ${roleName}.\n\nAccept the invite: ${url}\n\nSign in with your Microsoft account ${to}. The link works once and expires in 48 hours.`,
      html: renderEmail({
        heading: "You're invited to Leadbase",
        paragraphs: [
          `${inviter} invited you to Leadbase, the Aeterna Tech Labs CRM, as ${roleName}.`,
          `Sign in with your Microsoft account ${to}. The link works once and expires in 48 hours.`,
        ],
        action: { label: "Accept invite", url },
      }),
    };
  }

  return {
    async list() {
      const invites = await prisma.invite.findMany({
        include,
        orderBy: { createdAt: "desc" },
        take: 200,
      });
      return invites.map(serialize);
    },

    async create(
      input: CreateInviteInput,
      actor: AuthContext,
      meta: Meta,
      delivery: "email" | "link" = "email",
    ) {
      const email = input.email;
      if (delivery === "link" && input.external) {
        throw new AppError(
          "validation_failed",
          "Invite links are for company Microsoft accounts.",
          {
            email: [`Enter an @${env.ALLOWED_EMAIL_DOMAIN} Microsoft sign-in address.`],
          },
        );
      }
      if (!input.external && !isAllowedEmail(email, env.ALLOWED_EMAIL_DOMAIN)) {
        throw new AppError("validation_failed", "Some fields are invalid.", {
          email: [`Only @${env.ALLOWED_EMAIL_DOMAIN} addresses can be invited.`],
        });
      }
      const role = await prisma.role.findUnique({ where: { id: input.roleId } });
      if (!role)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          roleId: ["Role not found."],
        });
      if (input.teamId && !(await prisma.team.findUnique({ where: { id: input.teamId } }))) {
        throw new AppError("validation_failed", "Some fields are invalid.", {
          teamId: ["Team not found."],
        });
      }
      const lineIds = [...new Set(input.businessLineIds)];
      if (input.external) {
        await validateGuestAccess(prisma, {
          roleId: role.id,
          teamId: input.teamId ?? null,
          businessLineIds: lineIds,
        });
      }
      if (
        lineIds.length &&
        (await prisma.businessLine.count({ where: { id: { in: lineIds } } })) !== lineIds.length
      )
        throw new AppError("validation_failed", "Some fields are invalid.", {
          businessLineIds: ["Business line not found."],
        });
      const existing = await prisma.user.findUnique({ where: { email } });
      if (existing) {
        throw new AppError(
          "conflict",
          existing.status === "active"
            ? "This person already has a Leadbase account."
            : "This person has a deactivated account. Reactivate it from the user list instead.",
        );
      }

      const token = randomToken(32);
      const returnUrl = `${env.APP_URL}/invite/?token=${encodeURIComponent(token)}`;
      let guest: Awaited<ReturnType<GuestDirectory["invite"]>> | undefined;
      if (input.external) {
        try {
          guest = await guestDirectory.invite(email, returnUrl);
        } catch {
          logger.error("Microsoft guest invitation failed");
          throw new AppError(
            "service_unavailable",
            "Microsoft could not prepare the guest invitation. Try again or ask your Entra administrator.",
          );
        }
      }
      const invite = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"invite:" + email}))`;
        if (await tx.user.findUnique({ where: { email } }))
          throw new AppError("conflict", "This person already has a Leadbase account.");
        if (guest) {
          const linked = await tx.user.findFirst({
            where: {
              OR: [
                { entraGuestOid: guest.objectId },
                { accounts: { some: { providerId: "microsoft", accountId: guest.objectId } } },
              ],
            },
            select: { id: true },
          });
          if (linked)
            throw new AppError(
              "conflict",
              "This Microsoft identity already has a Leadbase account.",
            );
        }
        // A new invite replaces any earlier pending invite for the same email.
        await tx.invite.updateMany({
          where: { email, acceptedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        const created = await tx.invite.create({
          data: {
            email,
            entraGuestOid: guest?.objectId,
            roleId: role.id,
            teamId: input.teamId ?? null,
            businessLineIds: lineIds,
            tokenHash: sha256(token),
            expiresAt: new Date(Date.now() + INVITE_TTL_MS),
            invitedById: actor.user.id,
          },
          include,
        });
        await writeAudit(tx, {
          ...meta,
          action: delivery === "link" ? "invite.link_created" : "invite.created",
          entity: "invite",
          entityId: created.id,
          after: {
            email,
            role: role.name,
            teamId: created.teamId,
            businessLineIds: lineIds,
            external: input.external,
          },
        });
        return created;
      });

      if (delivery === "link") return { invite: serialize(invite), activationUrl: returnUrl };

      try {
        await mailer.send(
          inviteEmail(email, actor.user.name, role.name, guest?.redemptionUrl ?? returnUrl),
        );
      } catch (err) {
        logger.error({ err, inviteId: invite.id }, "invite email failed");
        await prisma.invite.updateMany({
          where: { id: invite.id, acceptedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new AppError(
          "service_unavailable",
          "The invite could not be emailed. Try again in a few minutes.",
        );
      }
      return { invite: serialize(invite) };
    },

    async revoke(id: string, meta: Meta) {
      const invite = await prisma.invite.findUnique({ where: { id }, include });
      if (!invite) throw notFound("Invite");
      if (inviteStatus(invite) !== "pending")
        throw new AppError("conflict", "Only pending invites can be revoked.");
      const updated = await prisma.invite.updateMany({
        where: { id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (!updated.count) throw new AppError("conflict", "Only pending invites can be revoked.");
      await writeAudit(prisma, {
        ...meta,
        action: "invite.revoked",
        entity: "invite",
        entityId: id,
        before: { status: "pending" },
        after: { status: "revoked", email: invite.email },
      });
      return serialize(await prisma.invite.findUniqueOrThrow({ where: { id }, include }));
    },

    /** Checks an invite token from the email link. The token itself is only ever compared as a hash. */
    async check(token: string) {
      const invite = await prisma.invite.findUnique({
        where: { tokenHash: sha256(token) },
        include,
      });
      if (!invite || inviteStatus(invite) !== "pending") {
        throw new AppError(
          "not_found",
          "This invite link is invalid or has expired. Ask an admin for a new one.",
        );
      }
      return { email: invite.email, role: invite.role.name, expiresAt: invite.expiresAt };
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
