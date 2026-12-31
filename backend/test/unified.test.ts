import type { Prisma } from "@leadbase/db";
import { defaultRolePermissions, istDate, weekStart } from "@leadbase/shared";
import { beforeEach, describe, expect, it } from "vitest";
import type { AuthContext } from "../src/modules/auth/types.js";
import { applyProspectOutcome } from "../src/modules/sourcing/outcomes.js";
import { ApifyError } from "../src/integrations/apify.js";
import {
  CAMPAIGN_SWITCH_KEY,
  createApifyCampaignProvider,
} from "../src/modules/sourcing/unified/campaigns.js";
import { createUnifiedBackfill } from "../src/modules/sourcing/unified/backfill.js";
import { TransitionError } from "../src/modules/sourcing/unified/transitions.js";
import { createServices } from "../src/services.js";
import { prospectQuerySchema } from "../src/modules/sourcing/service.js";
import { resetDatabase, testPrisma } from "./helpers.js";

// Unified lead generation integration tests (docs/LEADBASE-UNIFIED-WORKFLOW.md §10).
// They run on the disposable test database only; every fixture is synthetic.

const prisma = testPrisma();
const services = createServices(prisma);
const TECH = "bl_tech_services";
const STUDY = "bl_study_abroad";

function authFor(
  user: { id: string; name: string; teamId: string | null },
  roleName: keyof typeof defaultRolePermissions,
): AuthContext {
  return {
    user: {
      id: user.id,
      name: user.name,
      email: `${user.id}@example.test`,
      image: null,
      roleId: "role",
      roleName,
      teamId: user.teamId,
      isBreakGlass: false,
      onDuty: true,
    },
    session: {
      id: "session",
      createdAt: new Date(),
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    },
    permissions: { ...defaultRolePermissions[roleName] },
  };
}

async function makeUser(
  name: string,
  roleName: "Admin" | "Manager" | "Lead gen agent" | "Lead gen team lead",
  teamId: string | null,
) {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
  return prisma.user.create({
    data: {
      name,
      email: `${name.toLowerCase().replace(/\s+/g, ".")}.${Math.random().toString(36).slice(2, 8)}@example.test`,
      emailVerified: true,
      roleId: role.id,
      teamId,
      onDuty: true,
      businessLineIds: [TECH, STUDY],
    },
    select: { id: true, name: true, teamId: true },
  });
}

type ProspectData = Omit<Prisma.ProspectUncheckedCreateInput, "businessLineId" | "name"> & {
  businessLineId?: string;
  name?: string;
};

async function makeProspect(data: ProspectData = {}) {
  return prisma.prospect.create({
    data: {
      businessLineId: TECH,
      name: `Business ${Math.random().toString(36).slice(2, 8)}`,
      ...data,
    },
  });
}

let teamId: string;

beforeEach(async () => {
  await resetDatabase();
  // Synthetic distribution runs every day, including Sunday.
  const team = await prisma.team.create({
    data: { name: "Team Alpha", workingDays: [0, 1, 2, 3, 4, 5, 6] },
  });
  teamId = team.id;
});

describe("T01 six-bucket inventory", () => {
  it("reconciles 22 prospects: 20 unassigned, 1 converted, 1 closed", async () => {
    await makeUser("Manager One", "Manager", teamId);
    const pool = await Promise.all(Array.from({ length: 20 }, () => makeProspect()));
    await prisma.prospect.update({ where: { id: pool[0]!.id }, data: { domain: "owned.example" } });
    await makeProspect({ status: "converted", name: "Converted Co" });
    await makeProspect({ status: "closed", name: "Closed Co", closedReason: "not_interested" });
    const admin = await makeUser("Admin One", "Admin", teamId);
    const result = await services.unified.inventory(authFor(admin, "Admin"));
    expect(result.counts.total).toBe(22);
    expect(result.counts.unassigned).toBe(20);
    expect(result.counts.converted).toBe(1);
    expect(result.counts.closed).toBe(1);
    expect(result.counts.awaiting_first_action).toBe(0);
    expect(result.counts.repair).toBe(0);
    expect(result.unassignedPool.total).toBe(20);
    // Tech Labs takes businesses without their own website: one with a domain is blocked.
    expect(result.unassignedPool.eligibleByWebsiteRule).toBe(19);
    expect(result.unassignedPool.blockedByWebsiteRule).toBe(1);
  });

  it("exposes inconsistent ownership as repair instead of double counting", async () => {
    await makeProspect({ status: "pool", ownerId: null, name: "Pool Co" });
    const bad = await makeProspect({ status: "pool", assignedAt: new Date(), name: "Broken Co" });
    const admin = await makeUser("Admin Two", "Admin", teamId);
    const result = await services.unified.inventory(authFor(admin, "Admin"));
    expect(result.counts.repair).toBe(1);
    expect(result.repairIds).toContain(bad.id);
    expect(result.counts.total).toBe(1);
  });
});

describe("T10 idempotent ownership transitions", () => {
  it("returns the original receipt for a duplicate request and conflicts on a changed body", async () => {
    const admin = await makeUser("Admin T10", "Admin", teamId);
    const agent = await makeUser("Agent T10", "Lead gen agent", teamId);
    const p = await makeProspect();
    const request = {
      prospectId: p.id,
      action: "assign" as const,
      actorId: admin.id,
      toOwnerId: agent.id,
      method: "distribution" as const,
      requestKey: "assign-request-0001",
      occurredAt: new Date("2026-12-21T09:05:00+05:30"),
    };
    const first = await services.unified.transitions.transition(request);
    expect(first.status).toBe("changed");
    expect(first.toOwnerId).toBe(agent.id);

    const replay = await services.unified.transitions.transition(request);
    expect(replay).toEqual(first);

    await expect(
      services.unified.transitions.transition({ ...request, toOwnerId: admin.id }),
    ).rejects.toMatchObject({ code: "idempotency_conflict" });

    expect(await prisma.prospectMovement.count({ where: { prospectId: p.id } })).toBe(1);
    expect(await prisma.prospectAssignment.count({ where: { prospectId: p.id } })).toBe(1);
  });

  it("reports same-owner reassignment as unchanged without a new transition", async () => {
    const admin = await makeUser("Admin Same", "Admin", teamId);
    const agent = await makeUser("Agent Same", "Lead gen agent", teamId);
    const p = await makeProspect();
    const base = {
      prospectId: p.id,
      actorId: admin.id,
      toOwnerId: agent.id,
      occurredAt: new Date("2026-12-21T09:05:00+05:30"),
    };
    await services.unified.transitions.transition({ ...base, action: "assign" });
    const again = await services.unified.transitions.transition({
      ...base,
      action: "assign",
      requestKey: "same-owner-0001",
    });
    expect(again.status).toBe("unchanged");
    expect(await prisma.prospectAssignment.count({ where: { prospectId: p.id } })).toBe(1);
    expect(await prisma.prospectMovement.count({ where: { prospectId: p.id } })).toBe(1);
  });

  it("lets only one of two concurrent managers win an unowned prospect", async () => {
    const admin = await makeUser("Admin Race", "Admin", teamId);
    const a = await makeUser("Agent A", "Lead gen agent", teamId);
    const b = await makeUser("Agent B", "Lead gen agent", teamId);
    const p = await makeProspect();
    const results = await Promise.allSettled([
      services.unified.transitions.transition({
        prospectId: p.id,
        action: "assign",
        actorId: admin.id,
        toOwnerId: a.id,
        requestKey: "race-request-a001",
      }),
      services.unified.transitions.transition({
        prospectId: p.id,
        action: "assign",
        actorId: admin.id,
        toOwnerId: b.id,
        requestKey: "race-request-b001",
      }),
    ]);
    const changed = results.filter((r) => r.status === "fulfilled" && r.value.status === "changed");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(changed).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(TransitionError);
    expect(
      await prisma.prospectAssignment.count({ where: { prospectId: p.id, endedAt: null } }),
    ).toBe(1);
  });
});

describe("T11 transfer, open commitments and return", () => {
  it("blocks simple return with an open task and moves the task and obligation on transfer", async () => {
    const admin = await makeUser("Admin Transfer", "Admin", teamId);
    const from = await makeUser("Agent From", "Lead gen agent", teamId);
    const to = await makeUser("Agent To", "Lead gen agent", teamId);
    const p = await makeProspect();
    await services.unified.transitions.transition({
      prospectId: p.id,
      action: "assign",
      actorId: admin.id,
      toOwnerId: from.id,
      method: "distribution",
      occurredAt: new Date("2026-12-21T09:05:00+05:30"),
    });
    const due = new Date("2026-12-21T15:00:00+05:30");
    const task = await prisma.task.create({
      data: {
        type: "callback",
        title: "Call back",
        dueAt: due,
        assigneeId: from.id,
        prospectId: p.id,
      },
    });
    await prisma.workObligation.create({
      data: { prospectId: p.id, taskId: task.id, originalDueAt: due, accountableOwnerId: from.id },
    });
    await prisma.prospect.update({ where: { id: p.id }, data: { status: "follow_up" } });

    await expect(
      services.unified.transitions.transition({
        prospectId: p.id,
        action: "remove",
        actorId: from.id,
        reason: "too busy",
      }),
    ).rejects.toMatchObject({ code: "open_commitments" });

    const moved = await services.unified.transitions.transition({
      prospectId: p.id,
      action: "transfer",
      actorId: admin.id,
      toOwnerId: to.id,
      reason: "handover",
      requestKey: "transfer-request-0001",
      occurredAt: new Date("2026-12-21T10:00:00+05:30"),
    });
    expect(moved.status).toBe("changed");
    expect(moved.fromOwnerId).toBe(from.id);
    const after = await prisma.prospect.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.ownerId).toBe(to.id);
    expect(after.previousOwnerIds).toContain(from.id);
    expect(after.status).toBe("follow_up");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).assigneeId).toBe(
      to.id,
    );
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).dueAt).toEqual(due);
    expect(
      (await prisma.workObligation.findUniqueOrThrow({ where: { taskId: task.id } }))
        .accountableOwnerId,
    ).toBe(to.id);
    const periods = await prisma.prospectAssignment.findMany({
      where: { prospectId: p.id },
      orderBy: { startedAt: "asc" },
    });
    expect(periods).toHaveLength(2);
    expect(periods[0]?.endedAt?.toISOString()).toBe(
      new Date("2026-12-21T10:00:00+05:30").toISOString(),
    );
    expect(periods[0]?.endReason).toBe("transferred");
    expect(periods[1]?.endedAt).toBeNull();
    const movements = await prisma.prospectMovement.findMany({
      where: { prospectId: p.id, action: { in: ["transfer_in", "transfer_out"] } },
    });
    expect(movements).toHaveLength(2);
    expect(new Set(movements.map((m) => m.transitionId)).size).toBe(1);
    // No new lead credit on transfer.
    const assignedEvents = await prisma.prospectEvent.count({
      where: { prospectId: p.id, kind: "assigned", detail: "transfer" },
    });
    expect(assignedEvents).toBe(1);
  });

  it("treats cancellation as cancellation, not completion, and clears ownership", async () => {
    const admin = await makeUser("Admin Cancel", "Admin", teamId);
    const agent = await makeUser("Agent Cancel", "Lead gen agent", teamId);
    const p = await makeProspect({
      ownerId: agent.id,
      assignedAt: new Date(),
      status: "follow_up",
    });
    const task = await prisma.task.create({
      data: {
        type: "callback",
        title: "Call back",
        dueAt: new Date(),
        assigneeId: agent.id,
        prospectId: p.id,
      },
    });
    await prisma.workObligation.create({
      data: {
        prospectId: p.id,
        taskId: task.id,
        originalDueAt: new Date(),
        accountableOwnerId: agent.id,
      },
    });
    const res = await services.unified.transitions.transition({
      prospectId: p.id,
      action: "remove",
      actorId: admin.id,
      reason: "returned to pool",
      cancelOpenTasksReason: "customer asked to stop",
      requestKey: "remove-request-0001",
    });
    expect(res.status).toBe("changed");
    const after = await prisma.prospect.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.ownerId).toBeNull();
    expect(after.assignedAt).toBeNull();
    expect(after.status).toBe("pool");
    expect(after.previousOwnerIds).toContain(agent.id);
    expect(
      (await prisma.workObligation.findUniqueOrThrow({ where: { taskId: task.id } })).state,
    ).toBe("cancelled");
  });
});

describe("T02 activity credit survives loss of access", () => {
  it("keeps 14 assigned / 4 worked / 9 recycled after all records leave the employee", async () => {
    const admin = await makeUser("Admin T02", "Admin", teamId);
    const agent = await makeUser("Agent T02", "Lead gen agent", teamId);
    const at = (h: number) => new Date(`2026-12-05T${String(h).padStart(2, "0")}:00:00+05:30`);
    for (let i = 0; i < 14; i++) {
      const p = await makeProspect({ ownerId: agent.id, assignedAt: at(10), status: "assigned" });
      await prisma.prospectEvent.create({
        data: {
          prospectId: p.id,
          userId: agent.id,
          kind: "assigned",
          detail: "distribution",
          createdAt: at(10),
        },
      });
      if (i < 4) {
        await prisma.prospectEvent.create({
          data: {
            prospectId: p.id,
            userId: agent.id,
            actorId: agent.id,
            kind: "outcome",
            detail: "not_interested",
            result: "closed",
            createdAt: at(11),
          },
        });
        await prisma.prospect.update({
          where: { id: p.id },
          data: { status: "closed", ownerId: null, assignedAt: null },
        });
      } else if (i < 13) {
        await prisma.prospectEvent.create({
          data: { prospectId: p.id, userId: agent.id, kind: "recycled", createdAt: at(12) },
        });
        await prisma.prospect.update({
          where: { id: p.id },
          data: { status: "pool", ownerId: null, assignedAt: null },
        });
      }
    }
    const report = await services.unified.activity(authFor(admin, "Admin"), {
      from: "2026-12-05",
      to: "2026-12-05",
    });
    const row = report.rows.find((r) => r.agent.id === agent.id);
    expect(row?.assigned).toBe(14);
    expect(row?.worked).toBe(4);
    expect(row?.recycled).toBe(9);
    expect(report.totals).toMatchObject({ assigned: 14, worked: 4, recycled: 9 });
    // The agent still sees their own credit, without peer data.
    const own = await services.unified.activity(authFor(agent, "Lead gen agent"), {
      from: "2026-12-05",
      to: "2026-12-05",
    });
    expect(own.filters.scope).toBe("own");
    expect(own.rows).toHaveLength(1);
    expect(own.rows[0]?.worked).toBe(4);
  });
});

describe("T16/T17 weekly recognition", () => {
  it("ranks four peers densely and hides peer rows without opt-in or permission", async () => {
    const admin = await makeUser("Admin Board", "Admin", teamId);
    const peers = await Promise.all(
      ["Asha", "Bilal", "Chitra", "Dev"].map((n) => makeUser(n, "Lead gen agent", teamId)),
    );
    const week = weekStart("2026-12-16");
    // Give each peer a positive day plan so all four are eligible participants.
    for (const p of peers) {
      await prisma.dayPlan.create({
        data: {
          userId: p.id,
          day: "2026-12-16",
          limit: 20,
          reserved: 0,
          fresh: 5,
          planned: 5,
          policyVersion: "test",
        },
      });
    }
    const credits = [3, 3, 2, 1];
    for (let i = 0; i < peers.length; i++) {
      const peer = peers[i]!;
      for (let c = 0; c < credits[i]!; c++) {
        const prospect = await makeProspect({
          ownerId: peer.id,
          assignedAt: new Date("2026-12-16T09:10:00+05:30"),
          status: "assigned",
        });
        await prisma.call.create({
          data: {
            direction: "outbound",
            channel: "human",
            status: "connected",
            outcome: "interested",
            agentId: peer.id,
            prospectId: prospect.id,
            providerCallId: `test-call-${i}-${c}`,
            e164: `+9198000${String(i * 10 + c).padStart(5, "0")}`,
            createdAt: new Date("2026-12-16T10:00:00+05:30"),
          },
        });
        await prisma.prospectEvent.create({
          data: {
            prospectId: prospect.id,
            userId: peer.id,
            actorId: peer.id,
            kind: "outcome",
            detail: "interested",
            result: "follow_up",
            createdAt: new Date("2026-12-16T10:05:00+05:30"),
          },
        });
      }
    }
    // Peer visibility: off by default setting → hidden.
    const hidden = await services.unified.leaderboard(authFor(admin, "Admin"), {
      week,
      category: "prospects_called",
    });
    expect(hidden.peerVisible).toBe(false);
    expect(hidden.rows.every((r) => r.rank === null)).toBe(true);

    // Enable team recognition; admin holds recognition.view by default.
    await services.unified.setRecognitionSettings(authFor(admin, "Admin"), {
      teamRecognitionEnabled: true,
    });
    const board = await services.unified.leaderboard(authFor(admin, "Admin"), {
      week,
      category: "prospects_called",
    });
    expect(board.peerVisible).toBe(true);
    expect(board.cohort).toBe(4);
    expect(board.rows.map((r) => [r.name, r.rank])).toEqual([
      ["Asha", 1],
      ["Bilal", 1],
      ["Chitra", 2],
      ["Dev", 3],
    ]);

    // An agent without recognition.view sees only their own row, unranked.
    const agentAuth = authFor(peers[0]!, "Lead gen agent");
    const personal = await services.unified.leaderboard(agentAuth, {
      week,
      category: "prospects_called",
    });
    expect(personal.rows).toHaveLength(1);
    expect(personal.rows[0]?.userId).toBe(peers[0]!.id);
    expect(personal.rows[0]?.rank).toBeNull();
    expect(personal.own?.credit).toBe(3);
  });

  it("counts follow-ups kept at 80% for 4/5 and 8/10 and excludes below-sample peers", async () => {
    const admin = await makeUser("Admin FU", "Admin", teamId);
    const peers = await Promise.all(
      ["Asha F", "Bilal F", "Chitra F", "Dev F"].map((n) => makeUser(n, "Lead gen agent", teamId)),
    );
    for (const p of peers) {
      await prisma.dayPlan.create({
        data: {
          userId: p.id,
          day: "2026-12-16",
          limit: 20,
          reserved: 0,
          fresh: 5,
          planned: 5,
          policyVersion: "test",
        },
      });
    }
    const plan: [number, number][] = [
      [4, 5],
      [8, 10],
      [3, 3],
      [3, 5],
    ];
    for (let i = 0; i < peers.length; i++) {
      const [kept, due] = plan[i]!;
      for (let t = 0; t < due; t++) {
        const callbackProspect = await makeProspect({
          ownerId: peers[i]!.id,
          assignedAt: new Date("2026-12-16T09:00:00+05:30"),
          status: "follow_up",
        });
        const dueAt = new Date(`2026-12-16T11:${String(t % 60).padStart(2, "0")}:00+05:30`);
        const task = await prisma.task.create({
          data: {
            type: "callback",
            title: "Callback",
            dueAt,
            assigneeId: peers[i]!.id,
            prospectId: callbackProspect.id,
            status: t < kept ? "done" : "open",
            completedAt: t < kept ? new Date(dueAt.getTime() + 5 * 60_000) : null,
          },
        });
        await prisma.workObligation.create({
          data: {
            prospectId: callbackProspect.id,
            taskId: task.id,
            originalDueAt: dueAt,
            accountableOwnerId: peers[i]!.id,
          },
        });
      }
    }
    await services.unified.setRecognitionSettings(authFor(admin, "Admin"), {
      teamRecognitionEnabled: true,
    });
    const board = await services.unified.leaderboard(authFor(admin, "Admin"), {
      week: weekStart("2026-12-16"),
      category: "follow_ups_kept",
    });
    const byName = new Map(board.rows.map((r) => [r.name, r]));
    expect(byName.get("Asha F")?.rate).toBeCloseTo(0.8);
    expect(byName.get("Bilal F")?.rate).toBeCloseTo(0.8);
    expect(byName.get("Dev F")?.rate).toBeCloseTo(0.6);
    expect(byName.get("Chitra F")?.ranked).toBe(false);
    expect(byName.get("Chitra F")?.reason).toBe("below_sample");
    expect(byName.get("Asha F")?.rank).toBe(1);
    expect(byName.get("Bilal F")?.rank).toBe(1);
    expect(byName.get("Dev F")?.rank).toBe(2);
  });
});

describe("Legacy report fixes reproduced in §2 (T03, T04, T12)", () => {
  it("keeps historical attribution in the line where the event happened after a later line change (T03)", async () => {
    const admin = await makeUser("Admin Lines", "Admin", teamId);
    const agent = await makeUser("Agent Lines", "Lead gen agent", teamId);
    const assignedAt = new Date("2026-12-05T10:00:00+05:30");
    const p = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      assignedAt,
      status: "assigned",
    });
    await prisma.prospectEvent.createMany({
      data: [
        {
          prospectId: p.id,
          userId: agent.id,
          kind: "assigned",
          detail: "distribution",
          createdAt: assignedAt,
        },
        {
          prospectId: p.id,
          userId: agent.id,
          actorId: agent.id,
          kind: "outcome",
          detail: "interested",
          result: "follow_up",
          createdAt: new Date("2026-12-05T11:00:00+05:30"),
        },
        {
          prospectId: p.id,
          userId: agent.id,
          actorId: admin.id,
          kind: "line_changed",
          data: { fromLineId: TECH, toLineId: STUDY },
          createdAt: new Date("2026-12-05T12:00:00+05:30"),
        },
      ],
    });
    await prisma.prospect.update({ where: { id: p.id }, data: { businessLineId: STUDY } });
    const auth = authFor(admin, "Admin");
    const oldLine = await services.performance.report(auth, {
      from: "2026-12-05",
      to: "2026-12-05",
      line: TECH,
    });
    const oldRow = oldLine.rows.find((r) => r.agent.id === agent.id);
    expect(oldRow?.assigned).toBe(1);
    expect(oldRow?.worked).toBe(1);
    const newLine = await services.performance.report(auth, {
      from: "2026-12-05",
      to: "2026-12-05",
      line: STUDY,
    });
    const newRow = newLine.rows.find((r) => r.agent.id === agent.id);
    expect(newRow?.assigned).toBe(0);
    expect(newRow?.worked).toBe(0);
  });

  it("uses the ownership period start for first-call delay, not the mutable assignedAt (T04)", async () => {
    const admin = await makeUser("Admin Delay", "Admin", teamId);
    const agent = await makeUser("Agent Delay", "Lead gen agent", teamId);
    const start = new Date("2026-12-05T09:00:00+05:30");
    const firstCall = new Date("2026-12-05T09:10:00+05:30");
    const p = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      // A later reassignment moved assignedAt after the call.
      assignedAt: new Date("2026-12-05T09:50:00+05:30"),
      firstCallAt: firstCall,
      status: "assigned",
    });
    await prisma.prospectAssignment.create({
      data: {
        prospectId: p.id,
        ownerId: agent.id,
        lineId: TECH,
        method: "distribution",
        startedAt: start,
      },
    });
    await prisma.call.create({
      data: {
        direction: "outbound",
        channel: "human",
        status: "connected",
        agentId: agent.id,
        prospectId: p.id,
        providerCallId: "delay-call-0001",
        e164: "+919800012345",
        createdAt: firstCall,
      },
    });
    const report = await services.performance.report(authFor(admin, "Admin"), {
      from: "2026-12-05",
      to: "2026-12-05",
      line: TECH,
    });
    expect(report.rows.find((r) => r.agent.id === agent.id)?.avgFirstCallMin).toBe(10);
  });

  it("counts Interested -> Callback, writes obligations, and moves tasks to the CRM on conversion (T12)", async () => {
    const admin = await makeUser("Admin Cb", "Admin", teamId);
    const agent = await makeUser("Agent Cb", "Lead gen agent", teamId);
    const p = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      assignedAt: new Date(),
      status: "assigned",
      e164: "+919800099999",
    });
    const callbackAt = new Date(Date.now() + 60 * 60_000);
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: p.id,
        outcome: "interested",
        actorId: agent.id,
        unansweredBeforeClose: 3,
        nextStep: "callback",
        callbackAt,
      }),
    );
    const event = await prisma.prospectEvent.findFirstOrThrow({
      where: { prospectId: p.id, kind: "outcome" },
      orderBy: { createdAt: "desc" },
    });
    expect((event.data as { nextStep?: string }).nextStep).toBe("callback");
    const task = await prisma.task.findFirstOrThrow({
      where: { prospectId: p.id, type: "callback", status: "open" },
    });
    expect(task.dueAt.toISOString()).toBe(callbackAt.toISOString());
    const obligation = await prisma.workObligation.findUniqueOrThrow({
      where: { taskId: task.id },
    });
    expect(obligation.state).toBe("open");
    expect(obligation.accountableOwnerId).toBe(agent.id);

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const report = await services.performance.report(authFor(admin, "Admin"), {
      from: today,
      to: today,
    });
    expect(report.rows.find((r) => r.agent.id === agent.id)?.callbacks).toBe(1);

    // Conversion moves the open commitment into a CRM task with the lead and contact linked.
    await prisma.prospect.update({ where: { id: p.id }, data: { qualifiedAt: new Date() } });
    const converted = await services.sourcing.convert(authFor(agent, "Lead gen agent"), p.id, {
      ip: "127.0.0.1",
      userAgent: "test",
    });
    const crmTask = await prisma.task.findFirstOrThrow({
      where: { leadId: converted.leadId, contactId: converted.contactId, type: "callback" },
    });
    expect(crmTask.assigneeId).toBe(agent.id);
    expect(crmTask.dueAt.toISOString()).toBe(callbackAt.toISOString());
    expect(crmTask.status).toBe("open");
    const moved = await prisma.workObligation.findUniqueOrThrow({ where: { taskId: task.id } });
    expect(moved.state).toBe("transferred");
    expect(moved.movedToCrmTaskId).toBe(crmTask.id);
  });
});

describe("T09 work clock", () => {
  it("enforces 09:00-17:00 IST on working days and the stricter outbound window", async () => {
    const admin = await makeUser("Admin Clock", "Admin", teamId);
    const at = (iso: string) => new Date(iso);
    // Monday 21 Dec 2026. Outbound is 10:00-19:00 by default, so the effective window is 10:00-17:00.
    const early = await services.sourcing.workShift(at("2026-12-21T04:29:00Z")); // 09:59 IST
    expect(early.workingDay).toBe(true);
    expect(early.effectiveStart).toBe("09:00");
    expect(early.effectiveEnd).toBe("17:00");
    expect(early.open).toBe(true);
    expect((await services.sourcing.workShift(at("2026-12-21T04:30:00Z"))).open).toBe(true); // 10:00
    expect((await services.sourcing.workShift(at("2026-12-21T11:29:00Z"))).open).toBe(true); // 16:59
    expect((await services.sourcing.workShift(at("2026-12-21T11:30:00Z"))).open).toBe(false); // 17:00
    expect((await services.sourcing.workShift(at("2026-12-20T06:00:00Z"))).workingDay).toBe(false); // Sunday
    // With the outbound window starting at 09:00, the shift opens at 09:00 exactly.
    await services.settings.setHours(
      {
        support: { days: [0, 1, 2, 3, 4, 5, 6], start: "09:30", end: "22:00" },
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "19:00" },
        holidays: [],
      },
      { actorId: admin.id },
    );
    expect((await services.sourcing.workShift(at("2026-12-21T03:29:00Z"))).open).toBe(false); // 08:59
    expect((await services.sourcing.workShift(at("2026-12-21T03:30:00Z"))).open).toBe(true); // 09:00
    await services.settings.setHours(
      {
        support: { days: [0, 1, 2, 3, 4, 5, 6], start: "09:30", end: "22:00" },
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "19:00" },
        holidays: ["2026-12-21"],
      },
      { actorId: admin.id },
    );
    expect((await services.sourcing.workShift(at("2026-12-21T05:00:00Z"))).open).toBe(false);
  });

  it("blocks a new unified assignment outside the shift and keeps removal allowed", async () => {
    const admin = await makeUser("Admin Clock 2", "Admin", teamId);
    const agent = await makeUser("Agent Clock 2", "Lead gen agent", teamId);
    const p = await makeProspect();
    await expect(
      services.unified.transitions.transition({
        prospectId: p.id,
        action: "assign",
        actorId: admin.id,
        toOwnerId: agent.id,
        enforceShift: { open: false },
      }),
    ).rejects.toMatchObject({ code: "outside_shift" });
    expect(await prisma.prospectAssignment.count({ where: { prospectId: p.id } })).toBe(0);
  });

  it("restricts Get more and allows managers to assign work outside the shift", async () => {
    const admin = await makeUser("Admin Clock 3", "Admin", teamId);
    const agent = await makeUser("Agent Clock 3", "Lead gen agent", teamId);
    const p = await makeProspect({ businessLineId: TECH, e164: "+919800033333" });
    // Monday 21 Dec 2026, 08:30 IST.
    const closed = new Date("2026-12-21T03:00:00Z");
    await expect(
      services.sourcing.getMore(
        authFor(agent, "Lead gen agent") as never,
        { actorId: agent.id },
        closed,
      ),
    ).rejects.toThrow(/Outside your shift/);
    await expect(
      services.sourcing.changeLine(
        authFor(admin, "Admin") as never,
        { mode: "one", ids: [p.id], toLineId: STUDY, ownerId: agent.id },
        { actorId: admin.id },
        closed,
      ),
    ).resolves.toMatchObject({ moved: 1 });
    expect(await prisma.prospectAssignment.count({ where: { prospectId: p.id } })).toBe(1);
  });

  it("reserves future work and keeps today's allowance available", async () => {
    const admin = await makeUser("Admin planning", "Admin", teamId);
    const agent = await makeUser("Agent planning", "Lead gen agent", teamId);
    // The allowance and holding capacity live on the employee's profile (OUTREACH-BLUEPRINT §3.4).
    await prisma.user.update({
      where: { id: agent.id },
      data: { dailyLimitOverride: 1, holdingCapacityOverride: 2 },
    });
    const [first, second] = await Promise.all([
      makeProspect({ e164: "+919800011111" }),
      makeProspect({ e164: "+919800011112" }),
    ]);
    const future = await services.sourcing.assignmentDate("next");
    const auth = authFor(admin, "Admin");
    const result = await services.sourcing.assign(
      auth,
      { ids: [first.id, second.id], ownerId: agent.id, workDay: future },
      { actorId: admin.id },
    );
    expect(result).toMatchObject({ updated: 1, skipped: 1, skippedBy: { capacity: 1 } });
    expect(await prisma.prospect.count({ where: { ownerId: agent.id, workDay: future } })).toBe(1);
    const today = await services.unified.dayPlan(agent.id, istDate(new Date()));
    expect(today).toMatchObject({
      openOwnership: 1,
      holdingLimit: 2,
      plan: { reserved: 0, fresh: 1 },
    });
  });
});

describe("Legacy line move records movement and ownership periods (§4.2)", () => {
  it("ends the old period and logs line transfer out and in", async () => {
    const admin = await makeUser("Admin Line", "Admin", teamId);
    const agent = await makeUser("Agent Line", "Lead gen agent", teamId);
    const p = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      assignedAt: new Date(),
      status: "assigned",
      e164: "+919800011111",
      name: "Movable Co",
    });
    await prisma.prospectAssignment.create({
      data: {
        prospectId: p.id,
        ownerId: agent.id,
        lineId: TECH,
        teamId,
        method: "manual",
        startedAt: new Date(Date.now() - 60_000),
      },
    });
    const result = await services.sourcing.changeLine(
      authFor(admin, "Admin"),
      { mode: "one", ids: [p.id], toLineId: STUDY, ownerId: agent.id },
      { actorId: admin.id },
      new Date("2026-12-21T06:00:00Z"),
    );
    expect(result.moved).toBe(1);
    const moves = await prisma.prospectMovement.findMany({
      where: { prospectId: p.id },
      orderBy: { occurredAt: "asc" },
    });
    expect(moves.map((m) => m.action)).toEqual(["line_transfer_out", "line_transfer_in"]);
    expect(moves[0]!.lineId).toBe(TECH);
    expect(moves[1]!.lineId).toBe(STUDY);
    expect(moves[0]!.transitionId).toBe(moves[1]!.transitionId);
    const periods = await prisma.prospectAssignment.findMany({ where: { prospectId: p.id } });
    expect(periods).toHaveLength(2);
    expect(periods.filter((x) => x.endedAt === null)).toHaveLength(1);
    expect(periods.find((x) => x.endedAt === null)?.lineId).toBe(STUDY);
  });
});

describe("Phase 8 backfill (T19)", () => {
  it("dry-run writes nothing, apply is idempotent, and unknown history stays ambiguous", async () => {
    const admin = await makeUser("Admin Backfill", "Admin", teamId);
    const agent = await makeUser("Agent Backfill", "Lead gen agent", teamId);
    // Simulate pre-unified records: events only, no movements or assignment periods.
    const p = await makeProspect({
      businessLineId: TECH,
      status: "assigned",
      ownerId: agent.id,
      assignedAt: new Date("2026-12-10T10:00:00+05:30"),
      assignedBy: "manual",
      previousOwnerIds: [admin.id],
      recycled: true,
    });
    const t1 = new Date("2026-12-01T10:00:00+05:30");
    const t2 = new Date("2026-12-03T10:00:00+05:30");
    const t3 = new Date("2026-12-05T10:00:00+05:30");
    await prisma.prospectEvent.createMany({
      data: [
        { prospectId: p.id, userId: admin.id, kind: "assigned", detail: "manual", createdAt: t1 },
        {
          prospectId: p.id,
          userId: admin.id,
          kind: "line_changed",
          data: { fromLineId: TECH, toLineId: STUDY, tasksClosed: 0 },
          createdAt: t2,
        },
        { prospectId: p.id, userId: agent.id, kind: "assigned", detail: "manual", createdAt: t3 },
        // An assignment event without an employee cannot be attributed.
        {
          prospectId: p.id,
          userId: null,
          kind: "assigned",
          detail: "manual",
          createdAt: new Date("2026-12-06T10:00:00+05:30"),
        },
      ],
    });
    const backfill = createUnifiedBackfill(prisma);
    const dry = await backfill.dryRun();
    expect(dry.dryRun).toBe(true);
    expect(dry.pending.movements).toBeGreaterThanOrEqual(4);
    expect(dry.ambiguous.count).toBe(1);
    expect(await prisma.prospectMovement.count()).toBe(0);
    expect(await prisma.prospectAssignment.count()).toBe(0);

    const first = await backfill.apply();
    expect(first.dryRun).toBe(false);
    expect(first.created.movements).toBeGreaterThanOrEqual(4);
    expect(first.created.periods).toBeGreaterThanOrEqual(2);
    const moves = await prisma.prospectMovement.findMany({
      where: { prospectId: p.id },
      orderBy: { occurredAt: "asc" },
    });
    // This fixture has a previous owner and was recycled, so the first event is a reissue.
    expect(moves.some((m) => m.action === "reissue")).toBe(true);
    expect(moves.some((m) => m.action === "first_issuance")).toBe(false);
    expect(moves.some((m) => m.action === "line_transfer_out" && m.lineId === TECH)).toBe(true);
    expect(moves.some((m) => m.action === "line_transfer_in" && m.lineId === STUDY)).toBe(true);
    const periods = await prisma.prospectAssignment.findMany({ where: { prospectId: p.id } });
    expect(periods.filter((x) => x.endedAt === null)).toHaveLength(1);
    expect(periods.find((x) => x.endedAt === null)?.ownerId).toBe(agent.id);

    // A second run creates nothing new (resumable and idempotent).
    const second = await backfill.apply();
    expect(second.created.movements).toBe(0);
    expect(second.created.periods).toBe(0);
    expect(second.created.closedPeriods).toBe(0);
    expect(second.created.obligations).toBe(0);
    expect(second.ambiguous.count).toBe(1);
    const countAfter = await prisma.prospectMovement.count({ where: { prospectId: p.id } });
    expect(countAfter).toBe(moves.length);
  });

  it("creates obligations for orphan open tasks and reports incompatible schedules", async () => {
    const agent = await makeUser("Agent Backfill 2", "Lead gen agent", teamId);
    const p = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      assignedAt: new Date(),
      status: "assigned",
    });
    const task = await prisma.task.create({
      data: {
        prospectId: p.id,
        assigneeId: agent.id,
        title: "Call back",
        type: "callback",
        dueAt: new Date(Date.now() + 3600_000),
      },
    });
    const search = await prisma.savedSearch.create({
      data: {
        name: "Legacy refill",
        businessLineId: TECH,
        searchTerms: ["cafe"],
        categories: [],
        areas: ["Bengaluru, India"],
        maxPlaces: 20,
        autoRefill: true,
        paused: false,
        kind: "company_v2",
      },
    });
    const backfill = createUnifiedBackfill(prisma);
    const dry = await backfill.dryRun();
    expect(dry.orphans.openTasksWithoutObligation.count).toBe(1);
    expect(dry.incompatibleSchedules.count).toBe(1);
    expect(dry.incompatibleSchedules.ids).toContain(search.id);
    await backfill.apply();
    const ob = await prisma.workObligation.findUnique({ where: { taskId: task.id } });
    expect(ob?.state).toBe("open");
    expect(ob?.accountableOwnerId).toBe(agent.id);
  });
});

describe("Home daily progress (§5.3, §7.1)", () => {
  it("counts distinct worked prospects per IST day for seven days", async () => {
    const agent = await makeUser("Agent Daily", "Lead gen agent", teamId);
    const p1 = await makeProspect();
    const p2 = await makeProspect();
    const day1 = new Date("2026-12-18T10:00:00+05:30");
    const day2 = new Date("2026-12-19T18:00:00+05:30");
    await prisma.prospectEvent.createMany({
      data: [
        {
          prospectId: p1.id,
          userId: agent.id,
          kind: "outcome",
          detail: "interested",
          createdAt: day1,
        },
        // A repeated save for the same prospect on the same day counts once.
        {
          prospectId: p1.id,
          userId: agent.id,
          kind: "outcome",
          detail: "callback",
          createdAt: new Date("2026-12-18T11:00:00+05:30"),
        },
        {
          prospectId: p2.id,
          userId: agent.id,
          kind: "outcome",
          detail: "not_interested",
          createdAt: day1,
        },
        {
          prospectId: p2.id,
          userId: agent.id,
          kind: "outcome",
          detail: "interested",
          createdAt: day2,
        },
      ],
    });
    const result = await services.unified.daily(authFor(agent, "Lead gen agent"), {
      to: "2026-12-20",
      days: 7,
    });
    expect(result.rows).toHaveLength(7);
    expect(result.from).toBe("2026-12-14");
    expect(result.to).toBe("2026-12-20");
    const byDay = Object.fromEntries(result.rows.map((r) => [r.day, r.worked]));
    expect(byDay["2026-12-18"]).toBe(2);
    expect(byDay["2026-12-19"]).toBe(1);
    expect(byDay["2026-12-20"]).toBe(0);
  });
});

describe("Weekly recognition freeze (§8)", () => {
  it("freezes a completed week, keeps its snapshot, and versions later corrections", async () => {
    const admin = await makeUser("Admin Freeze", "Admin", teamId);
    const agent = await makeUser("Agent Freeze", "Lead gen agent", teamId);
    const p = await makeProspect({ businessLineId: TECH });
    const week = "2026-12-07";
    const inWeek = new Date("2026-12-08T10:00:00+05:30");
    await prisma.call.create({
      data: {
        direction: "outbound",
        channel: "human",
        status: "connected",
        agentId: agent.id,
        prospectId: p.id,
        providerCallId: "freeze-call-1",
        e164: "+919800022222",
        createdAt: inWeek,
      },
    });
    await prisma.prospectEvent.create({
      data: {
        prospectId: p.id,
        userId: agent.id,
        actorId: agent.id,
        kind: "outcome",
        detail: "interested",
        result: "follow_up",
        createdAt: inWeek,
      },
    });
    const first = await services.unified.leaderboard(authFor(agent, "Lead gen agent"), {
      week,
      category: "prospects_called",
    });
    expect(first.period.frozen).toBe(true);
    expect(first.period.provisional).toBe(false);
    expect(first.period.version).toBe(1);
    expect(first.period.frozenAt).toBeTruthy();
    expect(first.own?.credit).toBe(1);

    // A correction after the freeze changes the result and raises the version.
    await services.unified.adjustRecognition(authFor(admin, "Admin"), {
      weekStart: week,
      category: "prospects_called",
      userId: agent.id,
      delta: -1,
      reason: "Verified wrong number",
    });
    const second = await services.unified.leaderboard(authFor(agent, "Lead gen agent"), {
      week,
      category: "prospects_called",
    });
    expect(second.period.frozenAt).toBe(first.period.frozenAt);
    expect(second.period.version).toBe(2);
    expect(second.own?.credit).toBe(0);
  });
});

describe("Overview (§7)", () => {
  it("reconciles per-line six-bucket totals and cohort funnel", async () => {
    const admin = await makeUser("Admin Ov", "Admin", teamId);
    const agent = await makeUser("Agent Ov", "Lead gen agent", teamId);
    const open = await makeProspect({
      businessLineId: TECH,
      ownerId: agent.id,
      assignedAt: new Date(),
      status: "assigned",
    });
    await makeProspect({ businessLineId: TECH, name: "Pooled Ov" });
    await makeProspect({ businessLineId: STUDY, name: "Study Pool Ov" });
    await prisma.prospectEvent.createMany({
      data: [
        { prospectId: open.id, userId: agent.id, kind: "assigned", detail: "distribution" },
        {
          prospectId: open.id,
          userId: agent.id,
          actorId: agent.id,
          kind: "outcome",
          detail: "interested",
          result: "follow_up",
        },
      ],
    });
    const result = await services.unified.overview(authFor(admin, "Admin"), {});
    for (const line of result.lines) {
      const sum =
        line.counts.unassigned +
        line.counts.awaiting_first_action +
        line.counts.retry +
        line.counts.follow_up +
        line.counts.converted +
        line.counts.closed;
      expect(sum).toBe(line.counts.total);
    }
    const tech = result.lines.find((l) => l.lineId === TECH);
    expect(tech?.counts.total).toBe(2);
    expect(tech?.counts.unassigned).toBe(1);
    expect(tech?.counts.awaiting_first_action).toBe(1);
    expect(result.funnel).toMatchObject({
      added: 3,
      everAssigned: 1,
      worked: 1,
      qualified: 1,
      converted: 0,
    });
  });
});

describe("Recognition review flags (§8)", () => {
  it("flags mass outcomes and repeated numbers without exposing phone numbers", async () => {
    const admin = await makeUser("Admin Review", "Admin", teamId);
    const agent = await makeUser("Agent Review", "Lead gen agent", teamId);
    const phone = "+919800077777";
    const prospects = await Promise.all([
      makeProspect({ businessLineId: TECH, e164: phone }),
      makeProspect({ businessLineId: TECH, e164: phone }),
      makeProspect({ businessLineId: TECH, e164: phone }),
    ]);
    const base = new Date("2026-12-08T10:00:00+05:30");
    await prisma.prospectEvent.createMany({
      data: Array.from({ length: 10 }, (_, i) => ({
        prospectId: prospects[i % 3]!.id,
        userId: agent.id,
        actorId: agent.id,
        kind: "outcome",
        detail: "not_interested",
        result: "closed",
        createdAt: new Date(base.getTime() + i * 20_000),
      })),
    });
    const review = await services.unified.recognitionReview(authFor(admin, "Admin"), {
      week: "2026-12-07",
    });
    const mine = review.flags.filter((f) => f.userId === agent.id);
    expect(mine.some((f) => f.code === "mass_manual_outcomes")).toBe(true);
    expect(mine.some((f) => f.code === "repeated_number")).toBe(true);
    expect(JSON.stringify(review)).not.toContain(phone);

    await expect(
      services.unified.recognitionReview(authFor(agent, "Lead gen agent"), {
        week: "2026-12-07",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("T02 own historical activity", () => {
  it("keeps Home worked today and own act links after the prospect leaves the agent", async () => {
    const admin = await makeUser("Admin Own", "Admin", teamId);
    const agent = await makeUser("Agent Own", "Lead gen agent", teamId);
    const p = await makeProspect({
      e164: "+919800022222",
      status: "assigned",
      ownerId: agent.id,
      assignedAt: new Date(),
    });
    await prisma.prospectEvent.create({
      data: {
        prospectId: p.id,
        userId: agent.id,
        actorId: agent.id,
        kind: "outcome",
        detail: "callback",
        result: "follow_up",
      },
    });
    await services.unified.transitions.transition({
      prospectId: p.id,
      action: "remove",
      actorId: admin.id,
      reason: "test",
      cancelOpenTasksReason: "test",
    });
    const agentAuth = authFor(agent, "Lead gen agent");
    const home = await services.sourcing.home(agentAuth);
    expect(home.workedToday).toBe(1);
    const list = await services.sourcing.list(agentAuth, {
      act: "worked",
      actBy: agent.id,
      actFrom: home.today,
      actTo: home.today,
      page: 1,
      pageSize: 25,
    });
    expect(list.prospects.map((x) => x.id)).toContain(p.id);
  });
});

describe("T05/T06 campaign history", () => {
  it("filters one IST day by midnight-to-midnight and counts Added, Ever assigned and Owned now", async () => {
    const admin = await makeUser("Admin History", "Admin", teamId);
    const agent = await makeUser("Agent History", "Lead gen agent", teamId);
    const search = await prisma.savedSearch.create({
      data: {
        name: "History search",
        businessLineId: TECH,
        searchTerms: ["cafe"],
        categories: [],
        areas: ["Bengaluru"],
        maxPlaces: 20,
        kind: "maps_v1",
      },
    });
    const makeRun = (at: string) =>
      prisma.sourcingRun.create({
        data: {
          searchId: search.id,
          area: "Bengaluru",
          trigger: "manual",
          status: "succeeded",
          estimateMicroUsd: 0,
          capMicroUsd: 0,
          createdAt: new Date(at),
          placesFound: 10,
          created: 1,
        },
      });
    const dec1 = await makeRun("2026-12-01T18:29:00.000Z"); // 23:59 IST, 1 Dec
    const dec2 = await makeRun("2026-12-01T18:30:00.000Z"); // 00:00 IST, 2 Dec
    const dec2End = await makeRun("2026-12-02T18:29:00.000Z"); // 23:59 IST, 2 Dec
    const day1 = await services.sourcing.runHistory(authFor(admin, "Admin"), {
      from: "2026-12-01",
      to: "2026-12-01",
    });
    expect(day1.runs.map((r) => r.id)).toEqual([dec1.id]);
    const day2 = await services.sourcing.runHistory(authFor(admin, "Admin"), {
      from: "2026-12-02",
      to: "2026-12-02",
    });
    expect(day2.runs.map((r) => r.id)).toEqual([dec2End.id, dec2.id]);

    // T06: one prospect added, assigned once, then removed.
    const p = await makeProspect({ runId: dec1.id, e164: "+919800044444", status: "pool" });
    await services.unified.transitions.transition({
      prospectId: p.id,
      action: "assign",
      actorId: admin.id,
      toOwnerId: agent.id,
      method: "manual",
      occurredAt: new Date("2026-12-01T10:00:00+05:30"),
    });
    await services.unified.transitions.transition({
      prospectId: p.id,
      action: "remove",
      actorId: admin.id,
      reason: "test",
      cancelOpenTasksReason: "test",
      occurredAt: new Date("2026-12-01T10:05:00+05:30"),
    });
    const after = await services.sourcing.runHistory(authFor(admin, "Admin"), {
      from: "2026-12-01",
      to: "2026-12-01",
    });
    expect(after.runs.find((r) => r.id === dec1.id)).toMatchObject({
      added: 1,
      everAssigned: 1,
      currentlyOwned: 0,
    });
  });
});

describe("T13 phone-level rules", () => {
  it("closes the same phone in every line on Wrong number and suppresses on Do not contact", async () => {
    const agent = await makeUser("Agent Phone", "Lead gen agent", teamId);
    const phone = "+919800066666";
    const tech = await makeProspect({
      businessLineId: TECH,
      e164: phone,
      status: "assigned",
      ownerId: agent.id,
    });
    const study = await makeProspect({
      businessLineId: STUDY,
      e164: phone,
      status: "assigned",
      ownerId: agent.id,
    });
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: tech.id,
        outcome: "wrong_number",
        actorId: agent.id,
        unansweredBeforeClose: 3,
      }),
    );
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: tech.id } })).status).toBe(
      "closed",
    );
    const other = await prisma.prospect.findUniqueOrThrow({ where: { id: study.id } });
    expect(other.status).toBe("closed");
    expect(other.closedReason).toBe("wrong_number");

    const phone2 = "+919800066667";
    const dnc = await makeProspect({
      businessLineId: TECH,
      e164: phone2,
      status: "assigned",
      ownerId: agent.id,
    });
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: dnc.id,
        outcome: "do_not_contact",
        actorId: agent.id,
        unansweredBeforeClose: 3,
      }),
    );
    expect(await prisma.suppression.count({ where: { e164: phone2 } })).toBe(1);
  });
});

describe("T14/T15 campaign plans and automatic supply", () => {
  const meta = { actorId: null, ip: null, userAgent: null };

  async function setup() {
    const admin = await makeUser("Admin Campaigns", "Admin", teamId);
    const search = await prisma.savedSearch.create({
      data: {
        name: "Campaign source",
        businessLineId: TECH,
        searchTerms: ["cafe"],
        categories: [],
        areas: ["Bengaluru"],
        maxPlaces: 100,
        kind: "maps_v1",
        schedule: "off",
        autoRefill: false,
      },
    });
    // Five settled batches: 40 new usable firms from 100 delivered rows each (40% yield).
    for (let i = 0; i < 5; i++) {
      await prisma.sourcingRun.create({
        data: {
          searchId: search.id,
          area: "Bengaluru",
          trigger: "manual",
          status: "succeeded",
          estimateMicroUsd: 0,
          capMicroUsd: 0,
          placesFound: 100,
          deliveredRows: 100,
          diagnosticRows: 0,
          created: 40,
          createdAt: new Date(Date.UTC(2026, 11, 10 + i)),
        },
      });
    }
    for (let i = 0; i < 20; i++) await makeProspect({ businessLineId: TECH, status: "pool" });
    const baseInput = {
      name: "Automatic campaign",
      businessLineId: TECH,
      teamId,
      mode: "automatic" as const,
      savedSearchId: search.id,
      maxListingsPerBatch: 100,
      maxPaidBatchesPerDay: 1,
      dailyBudgetMicroUsd: 200_000,
      monthlyBudgetMicroUsd: 1_000_000,
      segments: [{ industry: "Cafe", location: "Bengaluru" }],
      schedule: { dailySlots: 30, reserveDays: 2, rateMicroUsd: 1_000 },
    };
    return { admin, search, baseInput };
  }

  it("forecasts gap 40 and estimate 100, blocks without yield, and activates after checks (T14)", async () => {
    const { admin, baseInput } = await setup();
    const auth = authFor(admin, "Admin");
    const preview = await services.unifiedCampaigns.preview(auth, baseInput);
    expect(preview.forecast.demand).toBe(60);
    expect(preview.forecast.compatibleAvailable).toBe(20);
    expect(preview.forecast.shortage).toBe(40);
    expect(preview.estimate.rawEstimate).toBe(100);
    expect(preview.estimate.usableYield).toBe(0.4);
    expect(preview.blockers.map((b) => b.code)).toContain("automation_off");
    expect(preview.researchOnly).toBe(true);

    // Without settled history the estimate says Insufficient history and no batch is bought.
    const noHistory = await services.unifiedCampaigns.preview(auth, {
      ...baseInput,
      savedSearchId: undefined,
    });
    expect(noHistory.estimate.reason).toBe("Insufficient history");
    expect(noHistory.estimate.rawEstimate).toBeNull();

    await prisma.setting.upsert({
      where: { key: CAMPAIGN_SWITCH_KEY },
      create: { key: CAMPAIGN_SWITCH_KEY, value: { enabled: true } },
      update: { value: { enabled: true } },
    });
    const plan = await services.unifiedCampaigns.save(auth, baseInput, meta);
    // Before activation nothing is bought.
    const beforeActive = await services.unifiedCampaigns.dispatchBatch(plan.id, {
      now: new Date("2026-12-21T07:00:00+05:30"),
    });
    expect(beforeActive.status).toBe("blocked");
    const active = await services.unifiedCampaigns.activate(auth, plan.id, plan.revision, meta);
    expect(active.status).toBe("active");

    // A conflicting campaign above the shared line cap is refused at preview and activation.
    const conflictInput = {
      ...baseInput,
      name: "Second campaign",
      segments: [{ industry: "Hotel", location: "Bengaluru" }],
      monthlyBudgetMicroUsd: 600_000,
      schedule: { ...baseInput.schedule, lineMonthlyBudgetMicroUsd: 1_000_000 },
    };
    const conflict = await services.unifiedCampaigns.save(auth, conflictInput, meta);
    await expect(
      services.unifiedCampaigns.activate(auth, conflict.id, conflict.revision, meta),
    ).rejects.toThrow(/line/i);

    // Zero daily capacity gives no shortage and no purchase.
    const zero = await services.unifiedCampaigns.save(
      auth,
      { ...baseInput, name: "Zero capacity", schedule: { ...baseInput.schedule, dailySlots: 0 } },
      meta,
    );
    await services.unifiedCampaigns.activate(auth, zero.id, zero.revision, meta);
    const zeroResult = await services.unifiedCampaigns.dispatchBatch(zero.id, {
      now: new Date("2026-12-21T07:00:00+05:30"),
    });
    expect(zeroResult.status).toBe("blocked");
    expect(zeroResult.reasons[0]).toMatch(/shortage/i);
  });

  it("handles parallel workers, uncertain start, replay, pause and legacy cutover (T15)", async () => {
    const { admin, baseInput } = await setup();
    const auth = authFor(admin, "Admin");
    await prisma.setting.upsert({
      where: { key: CAMPAIGN_SWITCH_KEY },
      create: { key: CAMPAIGN_SWITCH_KEY, value: { enabled: true } },
      update: { value: { enabled: true } },
    });
    const plan = await services.unifiedCampaigns.save(auth, baseInput, meta);
    await services.unifiedCampaigns.activate(auth, plan.id, plan.revision, meta);
    const at = new Date("2026-12-21T07:00:00+05:30");

    // Two parallel workers: one order key, one provider call.
    let calls = 0;
    const provider = {
      dispatch: async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 20));
        return { status: "dispatched" as const, providerOrderId: "order-1" };
      },
    };
    const [a, b] = await Promise.all([
      services.unifiedCampaigns.dispatchBatch(plan.id, { now: at, provider }),
      services.unifiedCampaigns.dispatchBatch(plan.id, { now: at, provider }),
    ]);
    expect(calls).toBe(1);
    expect([a.status, b.status].sort()).toEqual(["dispatched", "existing"]);
    const leases = await prisma.sourcingCampaignLease.findMany({ where: { planId: plan.id } });
    expect(leases).toHaveLength(1);
    const lease = leases[0];
    if (!lease) throw new Error("Expected one lease");

    // Reconcile once; a replayed webhook does not count twice.
    const settled = await services.unifiedCampaigns.reconcile(
      lease.id,
      {
        state: "settled",
        providerRunId: "run-1",
        deliveredBusinessRows: 10,
        newUsableFirms: 0,
        duplicateBusinessRows: 0,
      },
      auth,
    );
    expect(settled.changed).toBe(true);
    const replay = await services.unifiedCampaigns.reconcile(
      lease.id,
      { state: "settled", providerRunId: "run-1" },
      auth,
    );
    expect(replay.changed).toBe(false);
    // The settled sample had zero usable output on 10 rows: the pair is held.
    const segment = await prisma.sourcingCampaignSegment.findFirstOrThrow({
      where: { planId: plan.id },
    });
    expect(segment.held).toBe(true);
    await services.unifiedCampaigns.resetHold(auth, segment.id, "Reviewed synthetic sample");

    // A stale reserved lease becomes an uncertain hold and is not retried blindly.
    const stale = await prisma.sourcingCampaignLease.create({
      data: {
        planId: plan.id,
        workingDate: "2026-12-22",
        revision: plan.revision,
        slot: 1,
        pairId: segment.id,
        orderKey: `stale-${plan.id}`,
        provider: "apify",
        state: "reserved",
        expiresAt: new Date(at.getTime() - 60_000),
      },
    });
    const ticked = await services.unifiedCampaigns.tick(at);
    expect(ticked.staleHeld).toBeGreaterThanOrEqual(1);
    expect(
      (await prisma.sourcingCampaignLease.findUniqueOrThrow({ where: { id: stale.id } })).state,
    ).toBe("uncertain");

    // Pause stops future purchases; existing prospects and tasks are untouched.
    await services.unifiedCampaigns.pause(auth, plan.id, meta);
    expect((await services.unifiedCampaigns.list(auth)).find((p) => p.id === plan.id)?.status).toBe(
      "paused",
    );
    const pausedBuy = await services.unifiedCampaigns.dispatchBatch(plan.id, {
      now: new Date("2026-12-23T07:00:00+05:30"),
    });
    expect(pausedBuy.status).toBe("blocked");

    // Legacy schedule overlap is refused until an explicit cutover pauses the old search.
    const legacy = await prisma.savedSearch.create({
      data: {
        name: "Legacy daily",
        businessLineId: STUDY,
        searchTerms: ["college"],
        categories: [],
        areas: ["Pune"],
        maxPlaces: 20,
        kind: "maps_v1",
        schedule: "daily",
        autoRefill: true,
      },
    });
    await expect(services.unifiedCampaigns.cutover(auth, STUDY, false, meta)).rejects.toThrow(
      /overlap/i,
    );
    const cut = await services.unifiedCampaigns.cutover(auth, STUDY, true, meta);
    expect(cut.legacyPaused).toContain(legacy.id);
    expect(cut.autoEnabled).toBe(false);
    expect((await prisma.savedSearch.findUniqueOrThrow({ where: { id: legacy.id } })).paused).toBe(
      true,
    );
  });

  it("handles unknown funds, funds shortfall, blocked stock, stale price, partial results and rejected replay (T14/T15)", async () => {
    const admin = await makeUser("Admin Edges", "Admin", teamId);
    const auth = authFor(admin, "Admin");
    const search = await prisma.savedSearch.create({
      data: {
        name: "Edge source",
        businessLineId: TECH,
        searchTerms: ["cafe"],
        categories: [],
        areas: ["Bengaluru"],
        maxPlaces: 100,
        kind: "maps_v1",
        schedule: "off",
        autoRefill: false,
      },
    });
    for (let i = 0; i < 5; i++) {
      await prisma.sourcingRun.create({
        data: {
          searchId: search.id,
          area: "Bengaluru",
          trigger: "manual",
          status: "succeeded",
          estimateMicroUsd: 0,
          capMicroUsd: 0,
          placesFound: 100,
          deliveredRows: 100,
          diagnosticRows: 0,
          created: 40,
          createdAt: new Date(Date.UTC(2026, 11, 10 + i)),
        },
      });
    }
    for (let i = 0; i < 20; i++) await makeProspect({ businessLineId: TECH, status: "pool" });
    // Blocked stock must not count as compatible supply: records that break the line website rule.
    const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: TECH } });
    const blockedDomain = line.websiteRule === "without" ? "blocked.example" : null;
    for (let i = 0; i < 5; i++) {
      await makeProspect({ businessLineId: TECH, status: "pool", domain: blockedDomain });
    }
    await prisma.setting.upsert({
      where: { key: CAMPAIGN_SWITCH_KEY },
      create: { key: CAMPAIGN_SWITCH_KEY, value: { enabled: true } },
      update: { value: { enabled: true } },
    });
    const baseInput = {
      name: "Edge campaign",
      businessLineId: TECH,
      teamId,
      mode: "automatic" as const,
      savedSearchId: search.id,
      maxListingsPerBatch: 100,
      maxPaidBatchesPerDay: 2,
      dailyBudgetMicroUsd: 1_000_000,
      monthlyBudgetMicroUsd: 5_000_000,
      segments: [
        { industry: "Cafe", location: "Bengaluru" },
        { industry: "Bakery", location: "Bengaluru" },
      ],
      schedule: { dailySlots: 30, reserveDays: 2, rateMicroUsd: 1_000 },
    };

    let known = false;
    let remaining: number | null = null;
    const svc = createServices(prisma, {
      campaignFunds: () => Promise.resolve({ known, remainingMicroUsd: remaining }),
    });
    const campaigns = svc.unifiedCampaigns;
    const preview = await campaigns.preview(auth, baseInput);
    expect(preview.forecast.compatibleAvailable).toBe(20);
    expect(preview.blockers.map((b) => b.code)).toContain("funds_unknown");
    const plan = await campaigns.save(auth, baseInput, meta);
    await expect(campaigns.activate(auth, plan.id, plan.revision, meta)).rejects.toThrow(/funds/i);
    // Funds known but below the approved batch charge: still no purchase.
    known = true;
    remaining = 1;
    await expect(campaigns.activate(auth, plan.id, plan.revision, meta)).rejects.toThrow(/funds/i);
    remaining = null;
    await campaigns.activate(auth, plan.id, plan.revision, meta);
    // A price change bumps the revision, returns to draft and needs renewed approval.
    const repriced = await campaigns.save(
      auth,
      { ...baseInput, id: plan.id, schedule: { ...baseInput.schedule, rateMicroUsd: 2_000 } },
      meta,
    );
    expect(repriced.revision).toBe(plan.revision + 1);
    expect(repriced.status).toBe("draft");
    expect(repriced.approvedAt).toBeNull();
    await expect(campaigns.activate(auth, plan.id, plan.revision, meta)).rejects.toThrow(
      /changed/i,
    );
    await campaigns.activate(auth, plan.id, repriced.revision, meta);

    const at = new Date("2026-12-21T07:00:00+05:30");
    // Funds turn unknown after approval: the paid dispatch holds instead of spending.
    known = false;
    const held = await campaigns.dispatchBatch(plan.id, { now: at });
    expect(held.status).toBe("blocked");
    expect(held.reasons[0]).toMatch(/funds/i);
    known = true;
    remaining = 1;
    const short = await campaigns.dispatchBatch(plan.id, { now: at });
    expect(short.status).toBe("blocked");
    remaining = null;

    // Partial results settle once with an explicit state; a replay does not count twice.
    const first = await campaigns.dispatchBatch(plan.id, { now: at });
    expect(first.status).toBe("dispatched");
    const lease1 = first.lease;
    if (!lease1) throw new Error("Expected a lease");
    const partial = await campaigns.reconcile(
      lease1.id,
      {
        state: "partial",
        providerRunId: "run-part",
        deliveredBusinessRows: 10,
        newUsableFirms: 4,
        duplicateBusinessRows: 0,
      },
      auth,
    );
    expect(partial.changed).toBe(true);
    expect(partial.lease.state).toBe("partial");
    const partialReplay = await campaigns.reconcile(
      lease1.id,
      { state: "partial", providerRunId: "run-part" },
      auth,
    );
    expect(partialReplay.changed).toBe(false);
    // Second pair is still available today: rejection releases the hold and replay is a no-op.
    const second = await campaigns.dispatchBatch(plan.id, { now: at });
    expect(second.status).toBe("dispatched");
    const lease2 = second.lease;
    if (!lease2) throw new Error("Expected a second lease");
    const rejected = await campaigns.reconcile(
      lease2.id,
      { state: "rejected", reason: "Provider refused" },
      auth,
    );
    expect(rejected.changed).toBe(true);
    expect(rejected.lease.state).toBe("released");
    const rejectedReplay = await campaigns.reconcile(lease2.id, { state: "rejected" }, auth);
    expect(rejectedReplay.changed).toBe(false);

    // Exhausted locations: a zero-usable sample holds the pair end to end until a reviewed reset.
    const exhausted = await campaigns.save(
      auth,
      {
        ...baseInput,
        name: "Single pair",
        maxPaidBatchesPerDay: 1,
        segments: [{ industry: "Salon", location: "Bengaluru" }],
      },
      meta,
    );
    await campaigns.activate(auth, exhausted.id, exhausted.revision, meta);
    const day1 = new Date("2026-12-22T07:00:00+05:30");
    const only = await campaigns.dispatchBatch(exhausted.id, { now: day1 });
    expect(only.status).toBe("dispatched");
    const onlyLease = only.lease;
    if (!onlyLease) throw new Error("Expected a lease");
    await campaigns.reconcile(
      onlyLease.id,
      {
        state: "settled",
        providerRunId: "run-zero",
        deliveredBusinessRows: 10,
        newUsableFirms: 0,
        duplicateBusinessRows: 0,
      },
      auth,
    );
    const segment = await prisma.sourcingCampaignSegment.findFirstOrThrow({
      where: { planId: exhausted.id },
    });
    expect(segment.held).toBe(true);
    const day2 = new Date("2026-12-23T07:00:00+05:30");
    const blocked = await campaigns.dispatchBatch(exhausted.id, { now: day2 });
    expect(blocked.status).toBe("blocked");
    expect(blocked.reasons[0]).toMatch(/exhausted|held/i);
    await campaigns.resetHold(auth, segment.id, "Reviewed after manual check");
    const afterReset = await campaigns.dispatchBatch(exhausted.id, { now: day2 });
    expect(afterReset.status).toBe("dispatched");
  });

  it("maps provider outcomes and refusals in the real Apify adapter without network", async () => {
    const base = {
      orderKey: "k",
      planId: "p",
      industry: "Cafe",
      location: "Pune",
      maxListings: 10,
      amountMicroUsd: 200_000,
    };
    let seen: { maxTotalChargeUsd: number; webhookUrl: string; actor: string } | null = null;
    const ok = createApifyCampaignProvider({
      client: {
        startRun: (input) => {
          seen = {
            maxTotalChargeUsd: input.maxTotalChargeUsd,
            webhookUrl: input.webhookUrl,
            actor: input.actor,
          };
          return Promise.resolve({
            id: "run-1",
            status: "RUNNING",
            datasetId: null,
            usageTotalUsd: null,
          });
        },
      },
      actor: "maps-actor",
      webhookUrl: "https://example.test/hook",
    });
    expect(await ok.dispatch(base)).toEqual({ status: "dispatched", providerOrderId: "run-1" });
    expect(seen).toEqual({
      maxTotalChargeUsd: 0.2,
      webhookUrl: "https://example.test/hook",
      actor: "maps-actor",
    });

    const refused = createApifyCampaignProvider({
      client: {
        startRun: () =>
          Promise.reject(new ApifyError(400, "invalid-input", "Apify 400: bad input")),
      },
      actor: "maps-actor",
      webhookUrl: "https://example.test/hook",
    });
    expect((await refused.dispatch(base)).status).toBe("rejected");

    const ambiguous = createApifyCampaignProvider({
      client: {
        startRun: () => Promise.reject(new Error("socket hang up")),
      },
      actor: "maps-actor",
      webhookUrl: "https://example.test/hook",
    });
    expect((await ambiguous.dispatch(base)).status).toBe("uncertain");
  });
});

describe("Unified ownership exits and line moves", () => {
  const meta = { actorId: null, ip: null, userAgent: null };

  it("records conversion and closure exits and moves lines through the transition service", async () => {
    const admin = await makeUser("Admin Exits", "Admin", teamId);
    const agent = await makeUser("Agent Exits", "Lead gen agent", teamId);
    const adminAuth = authFor(admin, "Admin");
    const agentAuth = authFor(agent, "Lead gen agent");
    const at = new Date("2026-12-21T09:30:00+05:30");

    const conv = await makeProspect({ status: "pool", e164: "+919800071111" });
    await services.unified.transitions.transition({
      prospectId: conv.id,
      action: "assign",
      actorId: admin.id,
      toOwnerId: agent.id,
      occurredAt: at,
    });
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: conv.id,
        outcome: "interested",
        actorId: agent.id,
        unansweredBeforeClose: 3,
        callbackAt: new Date(at.getTime() + 86_400_000),
        now: at,
      }),
    );
    await services.sourcing.convert(agentAuth, conv.id, meta);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: conv.id } })).status).toBe(
      "converted",
    );
    expect(
      await prisma.prospectAssignment.count({ where: { prospectId: conv.id, endedAt: null } }),
    ).toBe(0);
    expect(
      await prisma.prospectMovement.count({ where: { prospectId: conv.id, action: "converted" } }),
    ).toBe(1);

    const closed = await makeProspect({ status: "pool", e164: "+919800072222" });
    await services.unified.transitions.transition({
      prospectId: closed.id,
      action: "assign",
      actorId: admin.id,
      toOwnerId: agent.id,
      occurredAt: at,
    });
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: closed.id,
        outcome: "not_interested",
        actorId: agent.id,
        unansweredBeforeClose: 3,
        reason: "price",
        now: at,
      }),
    );
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: closed.id } })).status).toBe(
      "closed",
    );
    expect(
      await prisma.prospectAssignment.count({ where: { prospectId: closed.id, endedAt: null } }),
    ).toBe(0);
    expect(
      await prisma.prospectMovement.count({ where: { prospectId: closed.id, action: "closed" } }),
    ).toBe(1);

    // A line move keeps history and logs line transfer out and in with one transition ID.
    const moved = await makeProspect({ status: "pool", e164: "+919800073333" });
    await services.unified.transitions.transition({
      prospectId: moved.id,
      action: "assign",
      actorId: admin.id,
      toOwnerId: agent.id,
      occurredAt: at,
    });
    const res = await services.sourcing.changeLine(
      adminAuth,
      { ids: [moved.id], toLineId: STUDY, mode: "pool" },
      meta,
      at,
    );
    expect(res.moved).toBe(1);
    const after = await prisma.prospect.findUniqueOrThrow({ where: { id: moved.id } });
    expect(after.businessLineId).toBe(STUDY);
    expect(after.status).toBe("pool");
    const moves = await prisma.prospectMovement.findMany({
      where: { prospectId: moved.id, action: { in: ["line_transfer_out", "line_transfer_in"] } },
    });
    expect(moves.map((m) => m.action).sort()).toEqual(["line_transfer_in", "line_transfer_out"]);
    expect(new Set(moves.map((m) => m.transitionId)).size).toBe(1);
    expect(
      await prisma.prospectAssignment.count({ where: { prospectId: moved.id, endedAt: null } }),
    ).toBe(0);
  });

  it("shadow comparison: legacy Team Performance and closing balances match unified figures on synthetic data (T19)", async () => {
    const admin = await makeUser("Admin Shadow", "Admin", teamId);
    const agent = await makeUser("Agent Shadow", "Lead gen agent", teamId);
    const adminAuth = authFor(admin, "Admin");
    const now = new Date();
    const day = new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
    const at = new Date(`${day}T09:20:00+05:30`);
    const ps = await Promise.all([
      makeProspect({ businessLineId: TECH, status: "pool" }),
      makeProspect({ businessLineId: TECH, status: "pool" }),
      makeProspect({ businessLineId: TECH, status: "pool" }),
    ]);
    for (const p of ps) {
      await services.unified.transitions.transition({
        prospectId: p.id,
        action: "assign",
        actorId: admin.id,
        toOwnerId: agent.id,
        method: "distribution",
        occurredAt: at,
      });
    }
    // One worked (Interested with a callback), one recycled, one removed without work.
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: ps[0].id,
        outcome: "interested",
        actorId: agent.id,
        unansweredBeforeClose: 3,
        callbackAt: new Date(at.getTime() + 86_400_000),
        now: at,
      }),
    );
    await services.unified.transitions.transition({
      prospectId: ps[1].id,
      action: "recycle",
      actorId: null,
      occurredAt: new Date(at.getTime() + 60_000),
    });
    await services.unified.transitions.transition({
      prospectId: ps[2].id,
      action: "remove",
      actorId: admin.id,
      reason: "shadow check",
      occurredAt: new Date(at.getTime() + 120_000),
    });

    const legacy = await services.performance.report(adminAuth, {}, now);
    const legacyRow = legacy.rows.find((r) => r.agent.id === agent.id);
    const unified = await services.unified.activity(adminAuth, { from: day, to: day });
    const unifiedRow = unified.rows.find((r) => r.agent.id === agent.id);
    expect(legacyRow).toBeDefined();
    expect(unifiedRow).toBeDefined();
    expect({
      assigned: legacyRow!.assigned,
      worked: legacyRow!.worked,
      recycled: legacyRow!.lostToRecycling,
    }).toEqual({
      assigned: unifiedRow!.assigned,
      worked: unifiedRow!.worked,
      recycled: unifiedRow!.recycled,
    });
    expect(unifiedRow!.worked).toBe(1);

    const rec = await services.unified.reconciliation(adminAuth, { day });
    const recRow = rec.rows.find((r) => r.userId === agent.id);
    expect(recRow).toBeDefined();
    expect(recRow!.entries).toBe(3);
    expect(recRow!.exits).toBe(2);
    const inv = await services.unified.inventory(adminAuth);
    expect(recRow!.closingActive).toBe(1);
    expect(inv.counts.activeOwned).toBe(1);
  });
});

describe("Reporting parity", () => {
  it("reconciles saved work across employee, team and admin views after a close and a line change", async () => {
    const admin = authFor(await makeUser("Reporting Admin", "Admin", teamId), "Admin");
    const lead = authFor(
      await makeUser("Reporting Lead", "Lead gen team lead", teamId),
      "Lead gen team lead",
    );
    const agent = authFor(
      await makeUser("Reporting Agent", "Lead gen agent", teamId),
      "Lead gen agent",
    );
    const outsider = authFor(
      await makeUser("Other Agent", "Lead gen agent", null),
      "Lead gen agent",
    );
    const worked = await makeProspect({
      status: "closed",
      ownerId: agent.user.id,
      businessLineId: STUDY,
    });
    const now = new Date();
    const day = istDate(now);
    const morning = new Date(`${day}T00:00:00+05:30`);
    const at = new Date(morning.getTime() + 1000);
    await prisma.prospectEvent.createMany({
      data: [
        {
          prospectId: worked.id,
          userId: agent.user.id,
          kind: "assigned",
          detail: "distribution",
          createdAt: at,
        },
        {
          prospectId: worked.id,
          userId: agent.user.id,
          kind: "outcome",
          detail: "interested",
          result: "follow_up",
          data: { nextStep: "callback" },
          createdAt: at,
        },
        {
          prospectId: worked.id,
          userId: agent.user.id,
          kind: "outcome",
          detail: "wrong_number",
          result: "wrong_number",
          createdAt: at,
        },
        {
          prospectId: worked.id,
          userId: agent.user.id,
          kind: "outcome",
          detail: "wrong_number",
          result: "wrong_number",
          createdAt: at,
        },
        {
          prospectId: worked.id,
          userId: agent.user.id,
          kind: "line_changed",
          data: { fromLineId: TECH, toLineId: STUDY },
          createdAt: new Date(at.getTime() + 1000),
        },
      ],
    });
    const filters = { member: agent.user.id, line: TECH, from: day, to: day };
    const query = (act: "worked" | "callback" | "closed") =>
      prospectQuerySchema.parse({
        act,
        actBy: agent.user.id,
        actFrom: day,
        actTo: day,
        line: TECH,
      });
    const results = await Promise.all(
      [agent, lead, admin].map(async (viewer) => {
        const report = await services.performance.report(viewer, filters);
        const daily = await services.unified.daily(viewer, { ...filters, metric: "worked" });
        const results = await Promise.all(
          ["worked", "callback", "closed"].map((metric) =>
            services.sourcing.list(viewer, query(metric as "worked" | "callback" | "closed")),
          ),
        );
        expect(report.totals).toMatchObject({
          assigned: 1,
          worked: 1,
          callbacks: 1,
          closed: 1,
          interested: 1,
        });
        expect(daily.total).toBe(1);
        expect(results.map((r) => r.total)).toEqual([1, 1, 1]);
        return report.totals;
      }),
    );
    expect(results[0]).toEqual(results[2]);
    expect((await services.sourcing.home(agent)).workedToday).toBe(1);
    await expect(services.sourcing.list(outsider, query("worked"))).rejects.toMatchObject({
      code: "forbidden",
    });
    const outreach = await services.unified.outreach(admin, { from: day, to: day });
    expect(
      outreach.rows.find((row) => row.operation === "human" && row.lineId === TECH)?.interested,
    ).toBe(1);
  });

  it("counts a prospect once in a period and keeps daily counts independent", async () => {
    const agent = authFor(
      await makeUser("Repeat Agent", "Lead gen agent", teamId),
      "Lead gen agent",
    );
    const p = await makeProspect({ ownerId: agent.user.id, status: "retry" });
    const to = istDate(new Date());
    const today = new Date(`${to}T00:00:00+05:30`);
    const yesterday = new Date(today.getTime() - 86_400_000);
    await prisma.prospectEvent.createMany({
      data: [yesterday, today].map((createdAt) => ({
        prospectId: p.id,
        userId: agent.user.id,
        kind: "outcome",
        detail: "busy",
        createdAt,
      })),
    });
    const report = await services.unified.daily(agent, {
      from: istDate(yesterday),
      to,
      metric: "worked",
    });
    expect(report.rows.map((r) => r.value)).toEqual([1, 1]);
    expect(report.total).toBe(1);
    expect(
      (await services.performance.report(agent, { from: istDate(yesterday), to })).totals.worked,
    ).toBe(1);
  });
});
