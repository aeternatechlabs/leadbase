import type { Prisma } from "@leadbase/db";
import { nextAssignee } from "./round-robin.js";

const LAST_KEY = "assignment.last";

/**
 * Picks the next on-duty agent who can work leads (MASTER-PLAN §10). Runs inside the caller's
 * transaction and takes an advisory lock, so two enquiries arriving together don't both go to
 * the same person. Returns null when nobody is on duty; the lead then stays unassigned and
 * managers see it in the "Unassigned" view.
 */
export async function pickAssignee(tx: Prisma.TransactionClient): Promise<string | null> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('leadbase.assignment'))`;
  const candidates = await tx.user.findMany({
    where: {
      status: "active",
      onDuty: true,
      isBreakGlass: false,
      roleRef: { permissions: { some: { permission: "leads.write" } } },
    },
    select: { id: true },
  });
  const last = await tx.setting.findUnique({ where: { key: LAST_KEY } });
  const lastId = typeof last?.value === "string" ? last.value : null;
  const next = nextAssignee(
    candidates.map((c) => c.id),
    lastId,
  );
  if (next) {
    await tx.setting.upsert({
      where: { key: LAST_KEY },
      create: { key: LAST_KEY, value: next },
      update: { value: next },
    });
  }
  return next;
}
