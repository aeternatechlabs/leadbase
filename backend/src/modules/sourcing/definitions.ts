import type { Prisma } from "@leadbase/db";
import { unansweredCallStatuses } from "@leadbase/shared";

/** Attempt evidence survives recycling and changes to the current outcome. */
export const previouslyWorkedWhere = {
  OR: [
    { lastOutcome: { not: null } },
    { unansweredAttempts: { gt: 0 } },
    { firstCallAt: { not: null } },
    { events: { some: { kind: "outcome" } } },
    {
      events: {
        some: {
          kind: { in: ["line_changed", "recycled", "unassigned"] },
          data: { path: ["previouslyWorked"], equals: true },
        },
      },
    },
    {
      calls: {
        some: {
          OR: [
            { outcome: { not: null } },
            { answeredAt: { not: null } },
            { status: { in: [...unansweredCallStatuses] } },
          ],
        },
      },
    },
  ],
} satisfies Prisma.ProspectWhereInput;

export const freshPoolWhere = {
  status: "pool",
  ownerId: null,
  NOT: previouslyWorkedWhere,
  tasks: { none: { status: "open" } },
} satisfies Prisma.ProspectWhereInput;

export function visibleHumanProspect(now: Date): Prisma.ProspectWhereInput {
  return {
    operation: "human",
    OR: [
      { candidateId: null },
      { search: null },
      { search: { kind: { not: "company_v2" } } },
      { expiresAt: { gt: now } },
    ],
  };
}

/** Current work available to an employee in their configured business lines. */
export function employeeWorkLines(lineIds: string[]): Prisma.ProspectWhereInput {
  return {
    businessLine: { active: true },
    ...(lineIds.length ? { businessLineId: { in: lineIds } } : {}),
  };
}

// One set of definitions (OUTREACH-BLUEPRINT §9.4). Every count in the CRM uses these, so Team
// performance, Home, the prospect tabs and the capacity calculation always agree.

/** Statuses a prospect has while someone owns it and works it. */
export const ownedStatuses = ["assigned", "retry", "follow_up"] as const;

/** Untouched: assigned, with no call attempt by anyone, ever (§3.5 rule 6). */
export const untouchedWhere = {
  status: "assigned",
  ownerId: { not: null },
  lastOutcome: null,
  unansweredAttempts: 0,
  firstCallAt: null,
  tasks: { none: { status: "open" } },
} satisfies Prisma.ProspectWhereInput;

export function isUntouched(p: {
  status: string;
  lastOutcome: string | null;
  unansweredAttempts: number;
  firstCallAt: Date | null;
  openTasks: number;
}) {
  return (
    p.status === "assigned" &&
    p.lastOutcome === null &&
    p.unansweredAttempts === 0 &&
    p.firstCallAt === null &&
    !p.openTasks
  );
}

/** Previously attempted: has an attempt and is back in the pool or assigned again. */
export const previouslyAttemptedWhere = {
  status: { in: ["pool", ...ownedStatuses] },
  OR: [
    { lastOutcome: { not: null } },
    { unansweredAttempts: { gt: 0 } },
    { firstCallAt: { not: null } },
  ],
  previousOwnerIds: { isEmpty: false },
} satisfies Prisma.ProspectWhereInput;

/**
 * Retry: unanswered, waiting for its next attempt. An assigned prospect that already has an
 * attempt (older records) counts here, never as untouched, so every owned prospect is in exactly
 * one of untouched, retry and follow-up.
 */
export const retryWhere = {
  status: { in: ["assigned", "retry"] },
  tasks: { none: { status: "open" } },
  OR: [
    { status: "retry" },
    { lastOutcome: { not: null } },
    { unansweredAttempts: { gt: 0 } },
    { firstCallAt: { not: null } },
  ],
} satisfies Prisma.ProspectWhereInput;

/** Follow-up: has an open next-step task. */
export const followUpWhere = {
  status: { in: [...ownedStatuses] },
  tasks: { some: { status: "open" } },
} satisfies Prisma.ProspectWhereInput;

/** Completed: closed or converted. */
export const completedWhere = {
  status: { in: ["closed", "converted"] },
} satisfies Prisma.ProspectWhereInput;

/** Interested: human Interested/Booked, AI booked/callback/transferred, or a qualified email reply. */
export const interestedOutcomes = ["interested", "booked"] as const;
export const aiInterestedOutcomes = ["booked", "callback", "transferred"] as const;
export const interestedWhere = {
  OR: [{ qualifiedAt: { not: null } }, { lastOutcome: { in: [...interestedOutcomes] } }],
} satisfies Prisma.ProspectWhereInput;

/** Converted: became a lead. */
export const convertedWhere = { status: "converted" } satisfies Prisma.ProspectWhereInput;
