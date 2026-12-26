import type { Prisma } from "@leadbase/db";
import { createHash } from "node:crypto";
import { DISTRICTS, PINCODES } from "./pincode-districts.js";

// The pincode → district map (OUTREACH-BLUEPRINT §3.4), backend only so the frontend stays small.
// Built from data.gov.in's pincode directory by scripts/build-districts.mjs.

let table: Map<string, readonly [string, string]> | null = null;

function lookup() {
  if (!table) {
    table = new Map();
    for (const pair of PINCODES.split(",").filter(Boolean)) {
      const [pin, i] = pair.split(":");
      const entry = DISTRICTS[Number(i)];
      if (pin && entry) table.set(pin, entry);
    }
  }
  return table;
}

/**
 * The prospect's state and district from its pincode. A pincode whose state disagrees with the
 * state already known gives no district, so a wrong pincode never moves a prospect across states.
 */
export function districtOf(
  pincode: string | null | undefined,
  knownState?: string | null,
): { stateCode: string; district: string } | null {
  const hit = pincode ? lookup().get(pincode) : undefined;
  if (!hit) return null;
  const [stateCode, district] = hit;
  if (knownState && knownState !== stateCode) return null;
  return { stateCode, district };
}

/** Changes with table content, so a same-sized monthly update still re-runs the backfill. */
export const districtTableVersion = createHash("sha256")
  .update(PINCODES)
  .update(JSON.stringify(DISTRICTS))
  .digest("hex")
  .slice(0, 16);

const BACKFILL_KEY = "sourcing.districts.version";

/**
 * Fills in `district` (and a missing `stateCode`) on prospects from their stored pincode, once per
 * table version. One statement, so a restart either did it or does it again.
 */
export async function backfillDistricts(db: Prisma.TransactionClient) {
  if (!DISTRICTS.length) return 0;
  const done = await db.setting.findUnique({ where: { key: BACKFILL_KEY } });
  if (done?.value === districtTableVersion) return 0;
  const entries = [...lookup().entries()];
  const pins = entries.map(([pin]) => pin);
  const statesOf = entries.map(([, [state]]) => state);
  const names = entries.map(([, [, district]]) => district);
  const updated = await db.$executeRaw`
    UPDATE "prospects" p
    SET "district" = m.district, "stateCode" = COALESCE(p."stateCode", m.state)
    FROM unnest(${pins}::text[], ${statesOf}::text[], ${names}::text[]) AS m(pin, state, district)
    WHERE p."pincode" = m.pin
      AND p."district" IS NULL
      AND (p."stateCode" IS NULL OR p."stateCode" = m.state)`;
  await db.setting.upsert({
    where: { key: BACKFILL_KEY },
    create: { key: BACKFILL_KEY, value: districtTableVersion },
    update: { value: districtTableVersion },
  });
  return updated;
}
