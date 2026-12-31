import type { Prisma, PrismaClient } from "@leadbase/db";
import { can, type Scope } from "@leadbase/shared";
import type { AuthContext } from "../auth/types.js";
import { contactOwnerWhere, requireScope, scopeTeamIds } from "../access/scope.js";
import { visibleHumanProspect } from "./definitions.js";

export const closedReasons = [
  "not_interested",
  "wrong_number",
  "do_not_contact",
  "unreachable",
] as const;
export type ClosedReason = (typeof closedReasons)[number];

type Event = {
  kind: string;
  detail: string | null;
  result: string | null;
  data?: Prisma.JsonValue;
};

export function isClosed(event: Event): event is Event & { result: ClosedReason } {
  return event.kind === "outcome" && closedReasons.some((reason) => reason === event.result);
}

export const activityPredicates = {
  assigned: (e: Event) =>
    e.kind === "assigned" &&
    e.detail !== "transfer" &&
    e.detail !== "line_transfer" &&
    e.result !== "retry" &&
    e.result !== "follow_up",
  worked: (e: Event) => e.kind === "outcome",
  interested: (e: Event) =>
    e.kind === "outcome" && (e.detail === "interested" || e.detail === "booked"),
  callback: (e: Event) =>
    e.kind === "outcome" &&
    (e.detail === "callback" ||
      (!isClosed(e) &&
        e.result !== "closed" &&
        e.data !== null &&
        typeof e.data === "object" &&
        !Array.isArray(e.data) &&
        e.data.nextStep === "callback")),
  closed: isClosed,
  unreachable: (e: Event) => e.kind === "outcome" && e.result === "unreachable",
  converted: (e: Event) => e.kind === "converted",
  recycled: (e: Event) => e.kind === "recycled",
};

export type ProspectMetric = keyof typeof activityPredicates;

export function activityProspects(
  auth: Omit<AuthContext, "session">,
  now: Date,
): Prisma.ProspectWhereInput {
  return {
    ...visibleHumanProspect(now),
    status: { notIn: ["review", "discarded"] },
    ...(auth.user.isGuest
      ? {
          ownerId: auth.user.id,
          businessLineId: { in: auth.user.businessLineIds ?? [] },
          businessLine: { active: true },
        }
      : {}),
  };
}

export function reportScope(auth: Omit<AuthContext, "session">): Scope {
  if (auth.user.isGuest) return "own";
  if (
    auth.user.roleName === "Admin" ||
    can(auth.permissions, "sourcing.settings") ||
    auth.permissions["sourcing.manage"] === "all"
  )
    return "all";
  return auth.permissions["sourcing.manage"] === "team" && scopeTeamIds(auth).length
    ? "team"
    : "own";
}

export const prospectWorkerRole = {
  name: { not: "Admin" },
  permissions: { some: { permission: "sourcing.work" } },
} satisfies Prisma.RoleWhereInput;

export function isAttempt(call: { status: string; startedAt: Date | null }) {
  return (
    call.status !== "manual_pending" &&
    call.status !== "dnd_blocked" &&
    (call.status !== "cancelled" || call.startedAt !== null)
  );
}

export const reportAttempts = {
  AND: [
    { status: { notIn: ["manual_pending", "dnd_blocked"] } },
    { OR: [{ status: { not: "cancelled" } }, { startedAt: { not: null } }] },
  ],
} satisfies Prisma.CallWhereInput;

export const answeredAttempt = {
  AND: [
    { OR: [{ outcome: null }, { outcome: { not: "voicemail" } }] },
    { OR: [{ answeredAt: { not: null } }, { status: "connected" }] },
  ],
} satisfies Prisma.CallWhereInput;

export function reportCallRange(range: { gte?: Date; lt?: Date }): Prisma.CallWhereInput {
  return { OR: [{ startedAt: range }, { startedAt: null, createdAt: range }] };
}

export function callReadWhere(auth: AuthContext): Prisma.CallWhereInput {
  const scope = requireScope(auth, "calls.read");
  if (scope === "all") return {};
  return {
    OR: [
      { agentId: auth.user.id },
      { contact: contactOwnerWhere(auth, scope) },
      ...(scope === "team" ? [{ agent: { teamId: { in: scopeTeamIds(auth) } } }] : []),
    ],
  };
}

export function reportCallAccess(auth: AuthContext): Prisma.CallWhereInput {
  return can(auth.permissions, "calls.read") ? callReadWhere(auth) : { id: { in: [] } };
}

export function isConnected(call: {
  answeredAt: Date | null;
  status: string;
  outcome: string | null;
}) {
  return call.outcome !== "voicemail" && !!(call.answeredAt || call.status === "connected");
}

/** Reconstruct the line at the time of activity without moving historical credit with the record. */
export async function historicalLine(prisma: PrismaClient, ids: string[]) {
  const [prospects, changes] = await Promise.all([
    prisma.prospect.findMany({
      where: { id: { in: ids } },
      select: { id: true, businessLineId: true },
    }),
    prisma.prospectEvent.findMany({
      where: { prospectId: { in: ids }, kind: "line_changed" },
      select: { prospectId: true, createdAt: true, data: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);
  const current = new Map(prospects.map((p) => [p.id, p.businessLineId]));
  const byProspect = new Map<string, { at: Date; line: string }[]>();
  for (const change of changes) {
    const data = change.data;
    if (
      !data ||
      typeof data !== "object" ||
      Array.isArray(data) ||
      typeof data.fromLineId !== "string"
    )
      continue;
    const history = byProspect.get(change.prospectId) ?? [];
    history.push({ at: change.createdAt, line: data.fromLineId });
    byProspect.set(change.prospectId, history);
  }
  return (id: string, at: Date) =>
    byProspect.get(id)?.find((change) => change.at > at)?.line ?? current.get(id);
}

/** Each closed prospect appears under its last closure reason in the selected period. */
export function latestClosures<
  E extends Event & { prospectId: string; createdAt: Date; id: string },
>(events: E[]) {
  const byProspect = new Map<string, E & { result: ClosedReason }>();
  for (const event of events) {
    if (!isClosed(event)) continue;
    const old = byProspect.get(event.prospectId);
    if (
      !old ||
      old.createdAt < event.createdAt ||
      (old.createdAt.getTime() === event.createdAt.getTime() && old.id < event.id)
    )
      byProspect.set(event.prospectId, event);
  }
  return [...byProspect.values()];
}
