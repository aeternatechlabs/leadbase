import { defaultBusinessLines, defaultRolePermissions, systemRoleNames } from "@leadbase/shared";
import type { PrismaClient } from "./generated/prisma/client.js";

/**
 * Creates the two default business lines (Phase 8A) if they are missing. The migration seeds
 * them too; this covers databases reset by tests. Lines an admin edited are kept.
 */
export async function seedBusinessLines(prisma: PrismaClient): Promise<void> {
  await prisma.businessLine.createMany({
    data: defaultBusinessLines.map((l, i) => ({
      id: l.id,
      name: l.name,
      stages: l.stages.map((s) => ({ ...s })),
      websiteRule: l.websiteRule,
      sortOrder: i,
    })),
    skipDuplicates: true,
  });
  const lines = await prisma.businessLine.findMany({ select: { id: true } });
  await prisma.salesRoutingRule.createMany({
    data: lines.map((line) => ({ businessLineId: line.id, mode: "unassigned", userIds: [] })),
    skipDuplicates: true,
  });
}

/**
 * Creates the five system roles (MASTER-PLAN §8.2) with their default permissions.
 * Idempotent: existing roles keep any permission edits made in Settings.
 */
export async function seedSystemRoles(prisma: PrismaClient): Promise<void> {
  for (const name of systemRoleNames) {
    const existing = await prisma.role.findUnique({ where: { name } });
    if (existing) continue;
    await prisma.role.create({
      data: {
        name,
        system: true,
        permissions: {
          create: Object.entries(defaultRolePermissions[name]).map(([permission, scope]) => ({
            permission,
            scope,
          })),
        },
      },
    });
  }
}
