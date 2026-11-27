import type { PrismaClient } from "@leadbase/db";
import { writeAudit, type AuditEntry } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";

type Meta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;

const include = { _count: { select: { users: true } } } as const;

function serialize(t: { id: string; name: string; createdAt: Date; _count: { users: number } }) {
  return { id: t.id, name: t.name, memberCount: t._count.users, createdAt: t.createdAt };
}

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

  async function load(id: string) {
    const team = await prisma.team.findUnique({ where: { id }, include });
    if (!team) throw notFound("Team");
    return team;
  }

  return {
    async list() {
      const teams = await prisma.team.findMany({ include, orderBy: { name: "asc" } });
      return teams.map(serialize);
    },

    async create(name: string, meta: Meta) {
      await assertNameFree(name);
      const team = await prisma.team.create({ data: { name }, include });
      await writeAudit(prisma, {
        ...meta,
        action: "team.created",
        entity: "team",
        entityId: team.id,
        after: { name },
      });
      return serialize(team);
    },

    async rename(id: string, name: string, meta: Meta) {
      const before = await load(id);
      await assertNameFree(name, id);
      const team = await prisma.team.update({ where: { id }, data: { name }, include });
      await writeAudit(prisma, {
        ...meta,
        action: "team.renamed",
        entity: "team",
        entityId: id,
        before: { name: before.name },
        after: { name },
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
