import type { PrismaClient } from "@leadbase/db";
import { adminOnlyPermissions, isScoped, type PermissionKey, type Scope } from "@leadbase/shared";
import { writeAudit, type AuditEntry } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import { toPermissionMap } from "../auth/middleware.js";
import type { CreateRoleInput, SetPermissionsInput, UpdateRoleInput } from "./schema.js";

type Meta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;

const ADMIN = "Admin";

const include = { permissions: true, _count: { select: { users: true } } } as const;

type RoleRow = {
  id: string;
  name: string;
  description: string | null;
  system: boolean;
  createdAt: Date;
  permissions: { permission: string; scope: Scope }[];
  _count: { users: number };
};

function serialize(r: RoleRow) {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    system: r.system,
    /** The Admin role always has every permission and cannot be edited. */
    locked: r.name === ADMIN,
    userCount: r._count.users,
    permissions: toPermissionMap(r.permissions),
    createdAt: r.createdAt,
  };
}

function invalid(field: string, message: string): AppError {
  return new AppError("validation_failed", "Some fields are invalid.", { [field]: [message] });
}

/** Checks a permission set against the rules in MASTER-PLAN §8.2. */
export function validatePermissions(
  perms: SetPermissionsInput["permissions"],
): Map<PermissionKey, Scope> {
  const result = new Map<PermissionKey, Scope>();
  for (const { key, scope } of perms) {
    if (result.has(key)) throw invalid("permissions", `${key} is listed twice.`);
    if (adminOnlyPermissions.includes(key)) throw invalid("permissions", `${key} is admin-only.`);
    if (!isScoped(key) && scope !== "all")
      throw invalid("permissions", `${key} is on/off, so its scope must be "all".`);
    result.set(key, scope);
  }
  return result;
}

export function createRoleService(prisma: PrismaClient) {
  async function load(id: string) {
    const role = await prisma.role.findUnique({ where: { id }, include });
    if (!role) throw notFound("Role");
    return role;
  }

  async function assertNameFree(name: string, exceptId?: string) {
    const clash = await prisma.role.findFirst({
      where: {
        name: { equals: name, mode: "insensitive" },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
    });
    if (clash) throw invalid("name", "A role with this name already exists.");
  }

  return {
    async list() {
      const roles = await prisma.role.findMany({
        include,
        orderBy: [{ system: "desc" }, { createdAt: "asc" }],
      });
      return roles.map(serialize);
    },

    async create(input: CreateRoleInput, meta: Meta) {
      await assertNameFree(input.name);
      let permissions: { permission: string; scope: Scope }[] = [];
      if (input.copyFromRoleId) {
        const source = await load(input.copyFromRoleId);
        permissions = source.permissions
          .filter((p) => !adminOnlyPermissions.includes(p.permission as PermissionKey))
          .map((p) => ({ permission: p.permission, scope: p.scope }));
      }
      const role = await prisma.role.create({
        data: {
          name: input.name,
          description: input.description ?? null,
          permissions: { create: permissions },
        },
        include,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "role.created",
        entity: "role",
        entityId: role.id,
        after: { name: role.name, permissions: toPermissionMap(role.permissions) },
      });
      return serialize(role);
    },

    async update(id: string, input: UpdateRoleInput, meta: Meta) {
      const before = await load(id);
      if (input.name !== undefined && input.name !== before.name) {
        if (before.system) throw new AppError("conflict", "Built-in roles cannot be renamed.");
        await assertNameFree(input.name, id);
      }
      const after = await prisma.role.update({ where: { id }, data: input, include });
      await writeAudit(prisma, {
        ...meta,
        action: "role.updated",
        entity: "role",
        entityId: id,
        before: { name: before.name, description: before.description },
        after: { name: after.name, description: after.description },
      });
      return serialize(after);
    },

    async setPermissions(id: string, input: SetPermissionsInput, meta: Meta) {
      const before = await load(id);
      if (before.name === ADMIN)
        throw new AppError("conflict", "The Admin role always has every permission.");
      const next = validatePermissions(input.permissions);
      const after = await prisma.$transaction(async (tx) => {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({
          data: [...next].map(([permission, scope]) => ({ roleId: id, permission, scope })),
        });
        const updated = await tx.role.findUniqueOrThrow({ where: { id }, include });
        await writeAudit(tx, {
          ...meta,
          action: "role.permissions_changed",
          entity: "role",
          entityId: id,
          before: toPermissionMap(before.permissions),
          after: toPermissionMap(updated.permissions),
        });
        return updated;
      });
      return serialize(after);
    },

    async remove(id: string, meta: Meta) {
      const role = await load(id);
      if (role.system) throw new AppError("conflict", "Built-in roles cannot be deleted.");
      if (role._count.users > 0)
        throw new AppError("conflict", "Move this role's users to another role first.");
      const pending = await prisma.invite.count({
        where: { roleId: id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      });
      if (pending > 0) throw new AppError("conflict", "Revoke this role's pending invites first.");
      await prisma.$transaction(async (tx) => {
        await tx.invite.deleteMany({ where: { roleId: id } });
        await tx.role.delete({ where: { id } });
        await writeAudit(tx, {
          ...meta,
          action: "role.deleted",
          entity: "role",
          entityId: id,
          before: { name: role.name, permissions: toPermissionMap(role.permissions) },
        });
      });
    },
  };
}

export type RoleService = ReturnType<typeof createRoleService>;
