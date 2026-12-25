import type { Prisma } from "@leadbase/db";
import type { LineShare, WebsiteRule } from "@leadbase/shared";
import { matchesWebsiteRule, websiteRuleWhere } from "./rules.js";

// Allocation across business lines (OUTREACH-BLUEPRINT §3.5). Pure functions, unit-tested; the
// sourcing service gathers the facts (room from workloadFor, stock per line) and applies them.

export type Share = { lineId: string; share: number };

/**
 * Splits `room` by share with the largest-remainder method, so the parts always total the room.
 * Ties go to the earlier line, which has the higher priority. 150 × 65/35 gives 98 + 52.
 */
export function splitByShare(room: number, lines: Share[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!lines.length) return out;
  const n = Math.max(0, Math.floor(room));
  const weights = lines.map((l) => Math.max(0, Math.floor(l.share)));
  const total = weights.reduce((sum, w) => sum + w, 0);
  // Shares of zero everywhere: split evenly rather than lose the room.
  const w = total ? weights : lines.map(() => 1);
  const sum = total || lines.length;
  let given = 0;
  const remainders = lines.map((l, i) => {
    const whole = Math.floor((n * (w[i] ?? 0)) / sum);
    out.set(l.lineId, whole);
    given += whole;
    return { lineId: l.lineId, i, rem: (n * (w[i] ?? 0)) % sum };
  });
  remainders.sort((a, b) => b.rem - a.rem || a.i - b.i);
  for (let k = 0; given < n; k++, given++) {
    const r = remainders[k % remainders.length];
    if (r) out.set(r.lineId, (out.get(r.lineId) ?? 0) + 1);
  }
  return out;
}

/** Equal shares that total 100, extra points to the first lines (used before a manager sets shares). */
export function equalShares(lineIds: string[]): Share[] {
  const parts = splitByShare(
    100,
    lineIds.map((lineId) => ({ lineId, share: 1 })),
  );
  return lineIds.map((lineId) => ({ lineId, share: parts.get(lineId) ?? 0 }));
}

/** Room = min(allowance − slots used that day, holding capacity − untouched held), never below 0. */
export function roomFor(allowance: number, used: number, holding: number, untouched: number) {
  return Math.max(0, Math.min(allowance - used, holding - untouched));
}

/**
 * Each line's quota for the room left (§3.5 rules 1–2). The allowance is split by share; slots
 * already used that day count against their own line first; the room, which may be smaller
 * because of holding capacity, is then split over what each line still has open.
 */
export function lineQuotas(
  allowance: number,
  room: number,
  shares: Share[],
  usedByLine: Map<string, number>,
): Map<string, number> {
  const target = splitByShare(allowance, shares);
  const open = shares.map((s) => ({
    lineId: s.lineId,
    share: Math.max(0, (target.get(s.lineId) ?? 0) - (usedByLine.get(s.lineId) ?? 0)),
  }));
  const openTotal = open.reduce((sum, l) => sum + l.share, 0);
  if (!openTotal) return new Map(shares.map((s) => [s.lineId, 0]));
  return splitByShare(Math.min(room, openTotal), open);
}

/**
 * A line short of stock passes its slots to the other lines in priority order (§3.5 rule 3).
 * `available` counts only prospects that match the employee's targeting, so targeting is never
 * relaxed. What still cannot be filled is the shortage.
 */
export function fillLines(
  order: { lineId: string; quota: number }[],
  available: Map<string, number>,
): { take: Map<string, number>; shortage: number } {
  const take = new Map<string, number>();
  let carry = 0;
  for (const l of order) {
    const t = Math.min(l.quota, available.get(l.lineId) ?? 0);
    take.set(l.lineId, t);
    carry += l.quota - t;
  }
  for (const l of order) {
    if (!carry) break;
    const extra = Math.min(carry, (available.get(l.lineId) ?? 0) - (take.get(l.lineId) ?? 0));
    if (extra > 0) {
      take.set(l.lineId, (take.get(l.lineId) ?? 0) + extra);
      carry -= extra;
    }
  }
  return { take, shortage: carry };
}

/** Picks ids line by line after `fillLines`, keeping the employee's priority order. */
export function pickByQuota(
  order: { lineId: string; quota: number; ids: string[] }[],
): { ids: string[]; shortage: number } {
  const { take, shortage } = fillLines(
    order,
    new Map(order.map((l) => [l.lineId, l.ids.length])),
  );
  return { ids: order.flatMap((l) => l.ids.slice(0, take.get(l.lineId) ?? 0)), shortage };
}

export type TargetedProspect = {
  stateCode: string | null;
  district: string | null;
  industryId: string | null;
  domain: string | null;
};

/**
 * Whether a prospect is inside one line's targeting (§3.4, §3.6). No states means any location
 * and no industries means all industries. A prospect with no known district matches only
 * whole-state targeting; one with no industry (imported before the catalogue) matches any.
 */
export function matchesTargeting(
  p: TargetedProspect,
  t: Pick<LineShare, "states" | "industryIds" | "website">,
  lineRule: WebsiteRule,
): boolean {
  if (t.states.length) {
    const state = t.states.find((s) => s.code === p.stateCode);
    if (!state) return false;
    if (state.districts.length && !(p.district && state.districts.includes(p.district)))
      return false;
  }
  if (t.industryIds.length && p.industryId && !t.industryIds.includes(p.industryId)) return false;
  return matchesWebsiteRule(p.domain, t.website ?? lineRule);
}

/** The same targeting as a database filter, for Get more and the pool counts. */
export function targetingWhere(
  t: Pick<LineShare, "states" | "industryIds" | "website">,
  lineRule: WebsiteRule,
): Prisma.ProspectWhereInput {
  const and: Prisma.ProspectWhereInput[] = [websiteRuleWhere(t.website ?? lineRule)];
  if (t.states.length)
    and.push({
      OR: t.states.map((s) =>
        s.districts.length
          ? { stateCode: s.code, district: { in: s.districts } }
          : { stateCode: s.code },
      ),
    });
  if (t.industryIds.length)
    and.push({ OR: [{ industryId: null }, { industryId: { in: t.industryIds } }] });
  return { AND: and };
}
