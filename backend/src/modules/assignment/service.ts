import type { Prisma } from "@leadbase/db";
import type { PermissionKey } from "@leadbase/shared";
import { nextAssignee } from "./round-robin.js";

const LAST_KEY = "assignment.last";

/**
 * Picks the next on-duty agent who can work leads (MASTER-PLAN §10). Runs inside the caller's
 * transaction and takes an advisory lock, so two enquiries arriving together don't both go to
 * the same person. Returns null when nobody is on duty; the lead then stays unassigned and
 * managers see it in the "Unassigned" view. Handoffs use their own rotation (pool "handoff")
 * among people who can reply in the inbox.
 */
export async function pickAssignee(
  tx: Prisma.TransactionClient,
  opts: { permission?: PermissionKey; pool?: string } = {},
): Promise<string | null> {
  const permission = opts.permission ?? "leads.write";
  const key = opts.pool ? `${LAST_KEY}.${opts.pool}` : LAST_KEY;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  const candidates = await tx.user.findMany({
    where: {
      status: "active",
      onDuty: true,
      isBreakGlass: false,
      entraGuestOid: null,
      roleRef: { permissions: { some: { permission } } },
    },
    select: { id: true },
  });
  const last = await tx.setting.findUnique({ where: { key } });
  const lastId = typeof last?.value === "string" ? last.value : null;
  const next = nextAssignee(
    candidates.map((c) => c.id),
    lastId,
  );
  if (next) {
    await tx.setting.upsert({
      where: { key },
      create: { key, value: next },
      update: { value: next },
    });
  }
  return next;
}
