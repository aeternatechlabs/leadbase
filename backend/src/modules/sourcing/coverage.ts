import {
  allowedSource,
  conflictOf,
  sharedNumber,
  internallyAssignable,
  permitted,
} from "./research.js";
import { filteredNoWebsite, rolloutOf } from "./company.js";
import type { Prisma, Prospect } from "@leadbase/db";
import {
  defaults,
  istDate,
  policySchema,
  strictSchema,
  websiteRuleSchema,
  type StrictSearch,
  type TerritoryPolicy,
} from "@leadbase/shared";
import { isDeepStrictEqual } from "node:util";
import type { Snapshot } from "./strict.js";
import { AppError } from "../../lib/errors.js";
import type { SourcingSettings } from "../settings/schema.js";
import { matchesLanguage } from "./strict.js";
import { matchesWebsiteRule, istTime } from "./rules.js";
import { workloadFor } from "./unified/workload.js";
export type Tx = Prisma.TransactionClient;
export const key = "sourcing.b2b";
export async function policy(db: Tx) {
  const row = await db.setting.findUnique({ where: { key } });
  return row ? policySchema.parse(row.value) : defaults;
}
export function block(message: string): never {
  throw new AppError("conflict", message);
}
async function agentSlot(
  db: Tx,
  agent: { id: string; dailyLimitOverride: number | null; roleRef: { name: string } },
  settings: SourcingSettings,
  now: Date,
  day: string,
) {
  const [work, last] = await Promise.all([
    workloadFor(db, agent, settings, day, istDate(now)),
    db.prospectAssignment.findFirst({
      where: { ownerId: agent.id },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true },
    }),
  ]);
  return { id: agent.id, room: work.room, last: last?.startedAt.getTime() ?? 0 };
}

export async function roster(
  db: Tx,
  c: StrictSearch,
  t: TerritoryPolicy,
  line: string,
  s: SourcingSettings,
  now: Date,
  preferred?: string | null,
  workDay = istDate(now),
  manual = false,
) {
  const agents = await db.user.findMany({
    where: {
      teamId: c.team,
      ...(t.agentIds ? { id: { in: t.agentIds }, coverage: { some: { territoryId: t.id } } } : {}),
      status: "active",
      ...(!manual ? { onDuty: true } : {}),
      isBreakGlass: false,
      sourcingPaused: false,
      roleRef: { name: { not: "Admin" }, permissions: { some: { permission: "sourcing.work" } } },
    },
    include: { roleRef: { select: { name: true } } },
  });
  const members = agents.filter(
    (a) =>
      (a.businessLineIds.length ? a.businessLineIds : [s.defaultLineId]).includes(line) &&
      matchesLanguage(t, c, a.workingLanguages, preferred),
  );
  const slots = await Promise.all(
    members.map(async (agent) => ({
      ...(await agentSlot(db, agent, s, now, workDay)),
      rank: t.languages.findIndex(
        (x) => c.languages.includes(x) && agent.workingLanguages.includes(x),
      ),
    })),
  );
  return slots.sort((a, b) => a.rank - b.rank || a.last - b.last || a.id.localeCompare(b.id));
}
export async function eligible(
  db: Tx,
  p: Prospect,
  s: SourcingSettings,
  now: Date,
  calling = false,
  workDay = istDate(now),
  manual = false,
  receivingTeamId?: string,
) {
  if (
    !p.candidateId ||
    !p.expiresAt ||
    p.expiresAt <= now ||
    !p.e164 ||
    !p.searchId ||
    !p.runId
  )
    return [];
  const candidate = await db.sourcingCandidate.findUnique({ where: { id: p.candidateId } });
  // Company search v2 release snapshots check their own evidence instead of the strict title
  // and mobile rules (blueprint §7, 17 Dec 2026).
  const internal = candidate?.reasons.includes("INTERNAL_ASSIGNMENT") ?? false;
  if (candidate?.resultId)
    return eligibleV2(
      db,
      p,
      s,
      now,
      calling,
      candidate,
      internal,
      workDay,
      manual,
      receivingTeamId,
    );
  const rules = await policy(db);
  if (internal || !rules.enabled || !rules.release || (calling && !rules.outreach)) return [];
  if (!p.contactName || !p.jobTitle) return [];
  const search = await db.savedSearch.findUnique({
    where: { id: p.searchId },
    include: { businessLine: true },
  });
  const run = await db.sourcingRun.findUnique({ where: { id: p.runId } });
  if (
    !search ||
    search.paused ||
    !search.businessLine.active ||
    search.businessLineId !== p.businessLineId ||
    !run ||
    run.status !== "succeeded" ||
    search.versionId !== run.versionId ||
    candidate?.state !== "released" ||
    candidate.mobile !== p.e164 ||
    candidate.decision !== "PASS" ||
    !matchesWebsiteRule(
      p.website ? "present" : null,
      search.businessLine.websiteRule as "any" | "with" | "without",
    )
  )
    return [];
  const c = strictSchema.parse(search.strict);
  if (receivingTeamId && c.team !== receivingTeamId) return [];
  const version = await db.searchVersion.findUnique({ where: { id: run.versionId ?? "" } });
  const snapshot = version?.snapshot as unknown as Snapshot | undefined;
  if (
    !snapshot ||
    !isDeepStrictEqual(snapshot.aliases, rules.aliases) ||
    !isDeepStrictEqual(
      snapshot.areas.find((t) => t.id === p.territoryId),
      rules.territories.find((t) => t.id === p.territoryId),
    )
  )
    return [];
  const area = rules.territories.find(
    (t) =>
      t.id === p.territoryId &&
      t.active &&
      t.teams.includes(c.team) &&
      t.lines.includes(p.businessLineId),
  );
  if (
    !area ||
    !rules[c.provider].approved ||
    (!calling && !manual && istTime(now) < c.distribution) ||
    (await db.suppression.findFirst({ where: { e164: p.e164 } }))
  )
    return [];
  return (
    await roster(db, c, area, p.businessLineId, s, now, p.preferredLanguage, workDay, manual)
  ).filter((a) => calling || manual || (a.room > 0 && !p.previousOwnerIds.includes(a.id)));
}
/** Team agents who can work a v2 company prospect on its line, with their remaining room. */
async function eligibleV2(
  db: Tx,
  p: Prospect,
  s: SourcingSettings,
  now: Date,
  calling: boolean,
  candidate: {
    state: string;
    mobile: string | null;
    decision: string;
    resultId: string | null;
    phoneId: string | null;
  },
  internal: boolean,
  workDay: string,
  manual: boolean,
  receivingTeamId?: string,
) {
  if (
    candidate.state !== "released" ||
    candidate.decision !== "PASS" ||
    candidate.mobile !== p.e164
  )
    return [];
  if (await db.suppression.findFirst({ where: { e164: p.e164 } })) return [];
  const search = await db.savedSearch.findUnique({
    where: { id: p.searchId ?? "" },
    include: { businessLine: true },
  });
  const run = await db.sourcingRun.findUnique({ where: { id: p.runId ?? "" } });
  const result = await db.sourcingCompanyResult.findUnique({
    where: { id: candidate.resultId ?? "" },
    include: { phones: true },
  });
  const maps = internal && result?.sourceKey === "maps";
  const version = run?.versionId
    ? await db.searchVersion.findUnique({ where: { id: run.versionId } })
    : null;
  const plan = version?.snapshot as {
    draft?: { policyVersion?: number };
    effectiveWebsite?: string;
  } | null;
  const filteredRuns =
    result &&
    plan?.draft?.policyVersion === 3 &&
    plan.effectiveWebsite === "without" &&
    run?.batchId
      ? await db.sourcingRun.findMany({
          where: { batchId: run.batchId, provider: "maps" },
          select: { id: true },
        })
      : [];
  const filteredWebsite =
    !!result && filteredNoWebsite(result, new Set(filteredRuns.map((item) => item.id)));
  if (
    !search ||
    (!maps && search.paused) ||
    !search.businessLine.active ||
    search.businessLineId !== p.businessLineId ||
    !run ||
    run.status !== "succeeded" ||
    (!maps && search.versionId !== run.versionId) ||
    !result ||
    result.batchId !== run.batchId ||
    (result.matchState !== "match" && !filteredWebsite) ||
    result.expiresAt <= now
  )
    return [];
  const rule = websiteRuleSchema.catch("any").parse(search.businessLine.websiteRule);
  if (
    (rule === "without" &&
      !filteredWebsite &&
      !["no_own_site_listed", "confirmed_absent"].includes(result.websiteEvidence)) ||
    (rule === "with" && result.websiteEvidence !== "own_site_listed")
  )
    return [];
  const effectiveTeamId = p.strictTeamId ?? receivingTeamId;
  if (
    !candidate.phoneId ||
    search.kind !== "company_v2" ||
    search.strictTeamId !== p.strictTeamId ||
    (receivingTeamId && effectiveTeamId !== receivingTeamId) ||
    !(await rolloutOf(db))[internal ? "manualAssignment" : "release"] ||
    (await conflictOf(db, result, p.id))
  )
    return [];
  if (candidate.phoneId) {
    const phone = await db.sourcingPhone.findUnique({ where: { id: candidate.phoneId } });
    // Maps listings use their own approved source and the ordinary dialer compliance checks.
    // Named/contact-provider results continue to use strict sourcing approval.
    if (!(maps && phone?.source === "Google Maps")) {
      const rules = await policy(db);
      if (
        (calling && (!rules.enabled || !rules.outreach)) ||
        (!internal && (!rules.enabled || !rules.release))
      ) return [];
    }
    if (
      !phone ||
      phone.resultId !== result.id ||
      !(internal
        ? internallyAssignable(phone, result.namedRequired, now)
        : permitted(phone, result.namedRequired, now, internal)) ||
      phone.e164 !== p.e164 ||
      !p.e164 ||
      (await sharedNumber(db, result, p.e164, now)) ||
      !(await allowedSource(db, result, phone, internal)) ||
      (phone.source === "B2BSearch" && !(await policy(db)).b2bsearch.approved)
    )
      return [];
  }
  if (
    effectiveTeamId &&
    !(await db.team.findUnique({ where: { id: effectiveTeamId }, select: { id: true } }))
  )
    return [];
  const agents = await db.user.findMany({
    where: {
      ...(effectiveTeamId ? { teamId: effectiveTeamId } : {}),
      status: "active",
      ...(!manual ? { onDuty: true } : {}),
      isBreakGlass: false,
      sourcingPaused: false,
      roleRef: { name: { not: "Admin" }, permissions: { some: { permission: "sourcing.work" } } },
    },
    include: { roleRef: { select: { name: true } } },
  });
  const members = agents.filter((a) =>
    (a.businessLineIds.length ? a.businessLineIds : [s.defaultLineId]).includes(p.businessLineId),
  );
  const slots = calling
    ? members.map(({ id }) => ({ id, room: 0, last: 0, rank: 0 }))
    : await Promise.all(
        members.map(async (agent) => ({
          ...(await agentSlot(db, agent, s, now, workDay)),
          rank: 0,
        })),
      );
  return slots
    .filter((a) => calling || manual || (a.room > 0 && !p.previousOwnerIds.includes(a.id)))
    .sort((a, b) => a.last - b.last || a.id.localeCompare(b.id));
}

export async function guard(
  db: Tx,
  id: string,
  user: string,
  s: SourcingSettings,
  now = new Date(),
  calling = false,
  workDay?: string,
  manual = false,
) {
  const p = await db.prospect.findUniqueOrThrow({ where: { id } });
  if (!p.candidateId) {
    if (
      !calling &&
      (await policy(db)).strictTeams.includes(
        (await db.user.findUnique({ where: { id: user } }))?.teamId ?? "",
      )
    )
      block("This team accepts only strict prospects.");
    return;
  }
  if (
    (!calling && !["pool", "assigned", "follow_up", "retry"].includes(p.status)) ||
    (calling &&
      (!p.ownerId ||
        p.ownerId !== user ||
        !["assigned", "follow_up", "retry", "converted"].includes(p.status))) ||
    !(await eligible(db, p, s, now, calling, workDay, manual)).some((a) => a.id === user)
  )
    block(
      "This prospect is unavailable. Check source approval, ownership, agent availability and listing validity.",
    );
}
