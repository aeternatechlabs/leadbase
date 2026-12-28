import type { PrismaClient } from "@leadbase/db";
import type { TeamInput } from "@leadbase/shared";
import { writeAudit, type AuditEntry } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";

type Meta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;

const include = {
  _count: { select: { users: true } },
  managers: { select: { user: { select: { id: true, name: true } } } },
} as const;

type Row = {
  id: string;
  name: string;
  active: boolean;
  officeLocation: string | null;
  dailyAllowance: number;
  holdingCapacity: number;
  shiftStart: string;
  shiftEnd: string;
  workingDays: number[];
  createdAt: Date;
  _count: { users: number };
  managers: { user: { id: string; name: string } }[];
};

function serialize(t: Row) {
  return {
    id: t.id,
    name: t.name,
    active: t.active,
    officeLocation: t.officeLocation,
    managers: t.managers.map((m) => m.user),
    dailyAllowance: t.dailyAllowance,
    holdingCapacity: t.holdingCapacity,
    shiftStart: t.shiftStart,
    shiftEnd: t.shiftEnd,
    workingDays: t.workingDays,
    memberCount: t._count.users,
    createdAt: t.createdAt,
  };
}

/** Settings → Teams (OUTREACH-BLUEPRINT §3.2): name, active, office, managers and defaults. */
export function createTeamService(prisma: PrismaClient) {
  async function assertNameFree(name: string, exceptId?: string) {
    const clash = await prisma.team.findFirst({
      where: {
        name: { equals: name, mode: "insensitive" },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (clash)
      throw new AppError("validation_failed", "Some fields are invalid.", {
        name: ["A team with this name already exists."],
      });
  }

  async function assertManagers(ids: string[]) {
    if (!ids.length) return;
    const found = await prisma.user.count({ where: { id: { in: ids }, status: "active" } });
    if (found !== new Set(ids).size)
      throw new AppError("validation_failed", "Some fields are invalid.", {
        managerIds: ["Choose active users as managers."],
      });
  }

  async function load(id: string) {
    const team = await prisma.team.findUnique({ where: { id }, include });
    if (!team) throw notFound("Team");
    return team;
  }

  function fields(input: TeamInput) {
    return {
      name: input.name,
      active: input.active,
      officeLocation: input.officeLocation ?? null,
      dailyAllowance: input.dailyAllowance,
      holdingCapacity: input.holdingCapacity,
      shiftStart: input.shiftStart,
      shiftEnd: input.shiftEnd,
      workingDays: [...new Set(input.workingDays)].sort(),
    };
  }

  return {
    async list() {
      const teams = await prisma.team.findMany({ include, orderBy: { name: "asc" } });
      return teams.map(serialize);
    },

    async create(input: TeamInput, meta: Meta) {
      await assertNameFree(input.name);
      await assertManagers(input.managerIds);
      const team = await prisma.$transaction(async (tx) => {
        const created = await tx.team.create({
          data: {
            ...fields(input),
            managers: { create: [...new Set(input.managerIds)].map((userId) => ({ userId })) },
          },
          include,
        });
        await writeAudit(tx, {
          ...meta,
          action: "team.created",
          entity: "team",
          entityId: created.id,
          after: { ...fields(input), managerIds: input.managerIds },
        });
        return created;
      });
      return serialize(team);
    },

    /**
     * Deactivating stops new assignments; members keep what they hold until a manager moves or
     * returns it (§3.2). Changed defaults apply from the next planning run.
     */
    async update(id: string, input: TeamInput, meta: Meta) {
      const before = await load(id);
      await assertNameFree(input.name, id);
      await assertManagers(input.managerIds);
      const team = await prisma.$transaction(async (tx) => {
        await tx.teamManager.deleteMany({ where: { teamId: id } });
        const updated = await tx.team.update({
          where: { id },
          data: {
            ...fields(input),
            managers: { create: [...new Set(input.managerIds)].map((userId) => ({ userId })) },
          },
          include,
        });
        await writeAudit(tx, {
          ...meta,
          action: "team.updated",
          entity: "team",
          entityId: id,
          before: serialize(before),
          after: { ...fields(input), managerIds: input.managerIds },
        });
        return updated;
      });
      return serialize(team);
    },

    async remove(id: string, meta: Meta) {
      const team = await load(id);
      if (team._count.users > 0)
        throw new AppError("conflict", "Move this team's members to another team first.");
      await prisma.$transaction(async (tx) => {
        await tx.invite.updateMany({ where: { teamId: id }, data: { teamId: null } });
        await tx.team.delete({ where: { id } });
        await writeAudit(tx, {
          ...meta,
          action: "team.deleted",
          entity: "team",
          entityId: id,
          before: { name: team.name },
        });
      });
    },
  };
}

export type TeamService = ReturnType<typeof createTeamService>;
