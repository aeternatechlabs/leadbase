import type { Prisma, PrismaClient } from "@leadbase/db";
import { writeAudit, type AuditEntry } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import { liveCallOfWhere } from "../sourcing/in-call.js";
import type { UpdateUserInput } from "./schema.js";
import { validateGuestAccess } from "../access/guest.js";

type Meta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;
type Tx = Prisma.TransactionClient;

const include = {
  roleRef: { select: { id: true, name: true } },
  team: { select: { id: true, name: true } },
} as const;

type UserRow = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  status: "active" | "deactivated";
  onDuty: boolean;
  mobileE164: string | null;
  isBreakGlass: boolean;
  entraGuestOid: string | null;
  businessLineIds: string[];
  lastSignInAt: Date | null;
  deactivatedAt: Date | null;
  createdAt: Date;
  roleRef: { id: string; name: string };
  team: { id: string; name: string } | null;
};

function serialize(u: UserRow) {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    image: u.image,
    status: u.status,
    onDuty: u.onDuty,
    mobileE164: u.mobileE164,
    isBreakGlass: u.isBreakGlass,
    isGuest: u.entraGuestOid !== null,
    businessLineIds: u.businessLineIds,
    lastSignInAt: u.lastSignInAt,
    deactivatedAt: u.deactivatedAt,
    createdAt: u.createdAt,
    role: u.roleRef,
    team: u.team,
  };
}

const ADMIN = "Admin";

/** At least one active Microsoft admin must always exist (MASTER-PLAN §8.1). Break-glass does not count. */
async function assertAnotherAdmin(tx: Tx, excludingUserId: string) {
  const others = await tx.user.count({
    where: {
      status: "active",
      isBreakGlass: false,
      roleRef: { name: ADMIN },
      NOT: { id: excludingUserId },
    },
  });
  if (others === 0) {
    throw new AppError(
      "conflict",
      "At least one admin must remain. Make someone else an admin first.",
    );
  }
}

/**
 * Hands over the prospects of someone who stops working them (deactivated, or moved to a role
 * without them): untouched prospects and retries go back to the pool; follow-ups and their open
 * tasks go to `toId`, else the person's team lead, else the pool (owner decision, 4 Dec 2026).
 */
export type HandOver = (
  tx: Tx,
  userId: string,
  toId: string | null,
  actorId: string | null,
) => Promise<{
  pool: number;
  handedOver: number;
  toChosen: number;
  toTeamLead: number;
  inCall: number;
  to: string | null;
}>;

/** True when the role receives prospects: it holds sourcing.work and is not Admin. */
async function roleWorksProspects(tx: Tx, roleId: string) {
  const role = await tx.role.findUnique({
    where: { id: roleId },
    select: { name: true, permissions: { where: { permission: "sourcing.work" } } },
  });
  return Boolean(role && role.name !== ADMIN && role.permissions.length);
}

export function createUserService(prisma: PrismaClient, deps: { handOver: HandOver }) {
  /** Checks the person chosen to take over follow-ups: active and working prospects. */
  async function assertTaker(tx: Tx, toId: string, fromId: string) {
    const to = await tx.user.findUnique({
      where: { id: toId },
      select: { status: true, roleId: true, entraGuestOid: true },
    });
    if (
      !to ||
      toId === fromId ||
      to.entraGuestOid !== null ||
      to.status !== "active" ||
      !(await roleWorksProspects(tx, to.roleId))
    )
      throw new AppError("validation_failed", "Some fields are invalid.", {
        handOverTo: ["Choose an active colleague who works prospects."],
      });
  }

  async function load(tx: Tx, id: string) {
    const user = await tx.user.findUnique({ where: { id }, include });
    if (!user) throw notFound("User");
    return user;
  }

  return {
    async list() {
      const users = await prisma.user.findMany({
        include,
        orderBy: [{ status: "asc" }, { name: "asc" }],
      });
      return users.map(serialize);
    },

    async update(id: string, { handOverTo, ...input }: UpdateUserInput, meta: Meta) {
      return prisma.$transaction(async (tx) => {
        if (handOverTo) await assertTaker(tx, handOverTo, id);
        const before = await load(tx, id);
        if (
          before.entraGuestOid &&
          (input.roleId !== undefined ||
            input.teamId !== undefined ||
            input.businessLineIds !== undefined)
        ) {
          await validateGuestAccess(tx, {
            roleId: input.roleId ?? before.roleId,
            teamId: input.teamId === undefined ? before.teamId : input.teamId,
            businessLineIds: input.businessLineIds ?? before.businessLineIds,
          });
        } else if (!before.entraGuestOid && input.businessLineIds !== undefined) {
          throw new AppError(
            "validation_failed",
            "Manage employee business lines from their sourcing profile.",
          );
        }
        if (input.roleId !== undefined && input.roleId !== before.roleId) {
          const role = await tx.role.findUnique({ where: { id: input.roleId } });
          if (!role)
            throw new AppError("validation_failed", "Some fields are invalid.", {
              roleId: ["Role not found."],
            });
          if (before.isBreakGlass)
            throw new AppError("conflict", "The break-glass account is always an admin.");
          if (before.roleRef.name === ADMIN && role.name !== ADMIN && before.status === "active") {
            await assertAnotherAdmin(tx, id);
          }
        }
        if (input.teamId && !(await tx.team.findUnique({ where: { id: input.teamId } }))) {
          throw new AppError("validation_failed", "Some fields are invalid.", {
            teamId: ["Team not found."],
          });
        }
        const after = await tx.user.update({ where: { id }, data: input, include });
        if (
          !before.entraGuestOid &&
          input.roleId !== undefined &&
          input.roleId !== before.roleId &&
          !(await roleWorksProspects(tx, input.roleId))
        )
          await deps.handOver(tx, id, handOverTo ?? null, meta.actorId ?? null);
        const changed = Object.keys(input) as Exclude<keyof UpdateUserInput, "handOverTo">[];
        const pick = (u: UserRow) =>
          Object.fromEntries(
            changed.map((k) => [
              k,
              k === "roleId" ? u.roleRef.name : k === "teamId" ? (u.team?.name ?? null) : u[k],
            ]),
          );
        await writeAudit(tx, {
          ...meta,
          action:
            input.roleId !== undefined && input.roleId !== before.roleId
              ? "user.role_changed"
              : "user.updated",
          entity: "user",
          entityId: id,
          before: pick(before),
          after: pick(after),
        });
        return serialize(after);
      });
    },

    /** Deactivation ends every session at once (MASTER-PLAN §8.1). Users are never hard-deleted. */
    async deactivate(id: string, meta: Meta, handOverTo: string | null = null) {
      return prisma.$transaction(async (tx) => {
        const before = await load(tx, id);
        if (before.status === "deactivated") return serialize(before);
        if (before.roleRef.name === ADMIN && !before.isBreakGlass) await assertAnotherAdmin(tx, id);
        if (handOverTo) await assertTaker(tx, handOverTo, id);
        // Someone on a live call is not deactivated mid-call (owner decision, 5 Dec 2026); an open
        // Manual attempt is cancelled the way "Didn't call" does it.
        const now = new Date();
        if (
          !before.entraGuestOid &&
          (await tx.call.findFirst({ where: liveCallOfWhere(id, now), select: { id: true } }))
        )
          throw new AppError("conflict", "Wait until their call ends.");
        await tx.call.deleteMany({
          where: { agentId: id, manual: true, status: "manual_pending", outcome: null },
        });
        const after = await tx.user.update({
          where: { id },
          data: { status: "deactivated", deactivatedAt: new Date(), onDuty: false },
          include,
        });
        const { count } = await tx.session.deleteMany({ where: { userId: id } });
        const handed = await deps.handOver(tx, id, handOverTo, meta.actorId ?? null);
        await writeAudit(tx, {
          ...meta,
          action: "user.deactivated",
          entity: "user",
          entityId: id,
          before: { status: "active" },
          after: {
            status: "deactivated",
            sessionsEnded: count,
            prospectsToPool: handed.pool,
            followUpsHandedOver: handed.handedOver,
            followUpsTo: handed.to,
          },
        });
        return serialize(after);
      });
    },

    async reactivate(id: string, meta: Meta) {
      return prisma.$transaction(async (tx) => {
        const before = await load(tx, id);
        if (before.status === "active") return serialize(before);
        const after = await tx.user.update({
          where: { id },
          data: { status: "active", deactivatedAt: null },
          include,
        });
        await writeAudit(tx, {
          ...meta,
          action: "user.reactivated",
          entity: "user",
          entityId: id,
          before: { status: "deactivated" },
          after: { status: "active" },
        });
        return serialize(after);
      });
    },
  };
}

export type UserService = ReturnType<typeof createUserService>;
