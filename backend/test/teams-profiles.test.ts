import { defaultRolePermissions, istDate } from "@leadbase/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthContext } from "../src/modules/auth/types.js";
import { createUserService } from "../src/modules/users/service.js";
import { createServices } from "../src/services.js";
import { resetDatabase, testPrisma } from "./helpers.js";

// Phase O2 (OUTREACH-BLUEPRINT §3.2–3.5): teams, employee profiles and capacity. Runs on the
// disposable test database only; every fixture is synthetic.

const prisma = testPrisma();
const services = createServices(prisma);
const users = createUserService(prisma, {
  handOver: (tx, userId, toId, actorId) => services.sourcing.handOver(tx, userId, toId, actorId),
});
const TECH = "bl_tech_services";
/** A Monday at noon IST: a working day, inside the default 09:00–17:00 shift. */
const NOW = new Date("2026-12-28T12:00:00+05:30");
const meta = { actorId: null };

type RoleName = "Admin" | "Manager" | "Lead gen agent" | "Lead gen team lead";

async function authFor(
  user: { id: string; name: string; teamId: string | null },
  roleName: RoleName,
): Promise<AuthContext> {
  const managed = await prisma.teamManager.findMany({
    where: { userId: user.id },
    select: { teamId: true },
  });
  return {
    user: {
      id: user.id,
      name: user.name,
      email: `${user.id}@example.test`,
      image: null,
      roleId: "role",
      roleName,
      teamId: user.teamId,
      managedTeamIds: managed.map((m) => m.teamId),
      isBreakGlass: false,
      onDuty: true,
    },
    session: {
      id: "session",
      createdAt: NOW,
      updatedAt: NOW,
      expiresAt: new Date(NOW.getTime() + 3600_000),
    },
    permissions: { ...defaultRolePermissions[roleName] },
  };
}

let seq = 0;
async function makeUser(
  roleName: RoleName,
  teamId: string | null,
  data: {
    dailyLimitOverride?: number;
    holdingCapacityOverride?: number;
    leaveDays?: string[];
  } = {},
) {
  seq++;
  const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
  return prisma.user.create({
    data: {
      name: `${roleName} ${String(seq)}`,
      email: `user${String(seq)}@example.test`,
      emailVerified: true,
      roleId: role.id,
      teamId,
      onDuty: true,
      businessLineIds: [TECH],
      ...data,
    },
    select: { id: true, name: true, teamId: true },
  });
}

async function pool(n: number) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    seq++;
    rows.push(
      await prisma.prospect.create({
        data: {
          businessLineId: TECH,
          name: `Business ${String(seq)}`,
          e164: `+919800${String(seq).padStart(6, "0")}`,
        },
      }),
    );
  }
  return rows.map((p) => p.id);
}

const owned = (ownerId: string) => prisma.prospect.count({ where: { ownerId } });

let alpha: string;
let admin: AuthContext;

beforeEach(async () => {
  vi.setSystemTime(NOW);
  await resetDatabase();
  alpha = (await prisma.team.create({ data: { name: "Lead Gen – Bengaluru" } })).id;
  admin = await authFor(await makeUser("Admin", null), "Admin");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("capacity: allowance and holding capacity (§3.5)", () => {
  it("distribution, Get more, manual assignment and pre-assignment stop at the allowance", async () => {
    const a = await makeUser("Lead gen agent", alpha, { dailyLimitOverride: 2 });
    const ids = await pool(6);

    expect(await services.sourcing.distribute(NOW, { force: true })).toEqual({ assigned: 2 });
    expect(await owned(a.id)).toBe(2);

    await expect(
      services.sourcing.getMore(await authFor(a, "Lead gen agent"), meta, NOW),
    ).rejects.toMatchObject({ code: "conflict" });

    const left = (
      await prisma.prospect.findMany({ where: { id: { in: ids }, ownerId: null } })
    ).map((p) => p.id);
    const today = await services.sourcing.assign(
      admin,
      { ids: left.slice(0, 2), ownerId: a.id },
      meta,
    );
    expect(today).toMatchObject({ updated: 0, skippedBy: { capacity: 2 } });

    // Pre-assignment for the next working day has its own allowance of 2.
    const next = await services.sourcing.assignmentDate("next");
    const ahead = await services.sourcing.assign(
      admin,
      { ids: left.slice(0, 3), ownerId: a.id, workDay: next },
      meta,
    );
    expect(ahead).toMatchObject({ updated: 2, skippedBy: { capacity: 1 } });
    expect(await owned(a.id)).toBe(4);
  });

  it("uses each employee's own holding capacity on every path", async () => {
    const b = await makeUser("Lead gen agent", alpha, {
      dailyLimitOverride: 10,
      holdingCapacityOverride: 3,
    });
    const ids = await pool(6);

    expect(await services.sourcing.distribute(NOW, { force: true })).toEqual({ assigned: 3 });
    await expect(
      services.sourcing.getMore(await authFor(b, "Lead gen agent"), meta, NOW),
    ).rejects.toMatchObject({ code: "conflict" });

    const left = (
      await prisma.prospect.findMany({ where: { id: { in: ids }, ownerId: null } })
    ).map((p) => p.id);
    expect(
      await services.sourcing.assign(admin, { ids: left.slice(0, 1), ownerId: b.id }, meta),
    ).toMatchObject({ updated: 0, skippedBy: { capacity: 1 } });
    // Untouched prospects held count on any day, so pre-assignment is full too.
    const next = await services.sourcing.assignmentDate("next");
    expect(
      await services.sourcing.assign(
        admin,
        { ids: left.slice(0, 2), ownerId: b.id, workDay: next },
        meta,
      ),
    ).toMatchObject({ updated: 0, skippedBy: { capacity: 2 } });
    expect(await owned(b.id)).toBe(3);
  });
});

describe("untouched and used slots (§3.5 rules 4 and 6, §9.4)", () => {
  it("a returned prospect never becomes untouched, and its used slot is not refunded", async () => {
    const first = await makeUser("Lead gen agent", alpha, { dailyLimitOverride: 1 });
    const second = await makeUser("Lead gen agent", alpha, { dailyLimitOverride: 5 });
    const [id] = await pool(1);
    if (!id) throw new Error("no prospect");

    await services.sourcing.assign(admin, { ids: [id], ownerId: first.id }, meta);
    // The first owner called once without an answer.
    await prisma.prospect.update({
      where: { id },
      data: { status: "retry", lastOutcome: "no_answer", unansweredAttempts: 1 },
    });
    await services.sourcing.assign(admin, { ids: [id], ownerId: null }, meta);

    const firstNow = await services.sourcing.assignmentCapacity(admin, first.id);
    expect(firstNow).toMatchObject({ used: 1, room: 0 });
    expect(
      await services.sourcing.assign(admin, { ids: [id], ownerId: first.id }, meta),
    ).toMatchObject({ updated: 0, skippedBy: { previous_owner: 1 } });

    await services.sourcing.assign(admin, { ids: [id], ownerId: second.id }, meta);
    const row = await prisma.prospect.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe("retry");
    const secondNow = await services.sourcing.assignmentCapacity(admin, second.id);
    expect(secondNow.untouched).toBe(0);
    // A reissue of worked work does not use a new slot either.
    expect(secondNow.used).toBe(0);
  });

  it("an assigned prospect with a placed call but no outcome is not untouched", async () => {
    const agent = await makeUser("Lead gen agent", alpha);
    seq++;
    await prisma.prospect.create({
      data: {
        businessLineId: TECH,
        name: "Call placed fixture",
        e164: `+919812${String(seq).padStart(6, "0")}`,
        status: "assigned",
        ownerId: agent.id,
        assignedAt: NOW,
        workDay: istDate(NOW),
        firstCallAt: NOW,
      },
    });
    expect((await services.sourcing.assignmentCapacity(admin, agent.id)).untouched).toBe(0);
  });
});

describe("availability (§3.2, §3.4)", () => {
  it("an employee on leave, or in a deactivated team, receives nothing", async () => {
    const off = (await prisma.team.create({ data: { name: "Lead Gen – Old", active: false } })).id;
    const today = istDate(NOW);
    const next = await services.sourcing.assignmentDate("next");
    const onLeave = await makeUser("Lead gen agent", alpha, { leaveDays: [today, next] });
    const inactive = await makeUser("Lead gen agent", off);
    const working = await makeUser("Lead gen agent", alpha, { dailyLimitOverride: 2 });
    const ids = await pool(6);

    expect(await services.sourcing.distribute(NOW, { force: true })).toEqual({ assigned: 2 });
    expect([await owned(working.id), await owned(onLeave.id), await owned(inactive.id)]).toEqual([
      2, 0, 0,
    ]);

    const left = (
      await prisma.prospect.findMany({ where: { id: { in: ids }, ownerId: null } })
    ).map((p) => p.id);
    for (const person of [onLeave, inactive]) {
      expect(
        await services.sourcing.assign(admin, { ids: left.slice(0, 1), ownerId: person.id }, meta),
      ).toMatchObject({ updated: 0, skippedBy: { capacity: 1 } });
      await expect(
        services.sourcing.getMore(await authFor(person, "Lead gen agent"), meta, NOW),
      ).rejects.toMatchObject({ code: "conflict" });
    }
    expect(
      await services.sourcing.assign(
        admin,
        { ids: left.slice(0, 1), ownerId: onLeave.id, workDay: next },
        meta,
      ),
    ).toMatchObject({ updated: 0, skippedBy: { capacity: 1 } });
    expect([await owned(onLeave.id), await owned(inactive.id)]).toEqual([0, 0]);
  });

  it("returned retries still cannot be assigned on leave or into an inactive team", async () => {
    const off = (await prisma.team.create({ data: { name: "Inactive retry team", active: false } }))
      .id;
    const onLeave = await makeUser("Lead gen agent", alpha, { leaveDays: [istDate(NOW)] });
    const inactive = await makeUser("Lead gen agent", off);
    const ids = await pool(2);
    await prisma.prospect.updateMany({
      where: { id: { in: ids } },
      data: { status: "pool", lastOutcome: "no_answer", unansweredAttempts: 1 },
    });

    expect(
      await services.sourcing.assign(admin, { ids: [ids[0]!], ownerId: onLeave.id }, meta),
    ).toMatchObject({ updated: 0, skippedBy: { capacity: 1 } });
    expect(
      await services.sourcing.assign(admin, { ids: [ids[1]!], ownerId: inactive.id }, meta),
    ).toMatchObject({ updated: 0, skippedBy: { capacity: 1 } });
  });

  it("Get more stays closed on a global outbound day off even when the employee works that day", async () => {
    const agent = await makeUser("Lead gen agent", alpha);
    await prisma.user.update({
      where: { id: agent.id },
      data: { workingDays: [0, 1, 2, 3, 4, 5, 6] },
    });
    await pool(1);
    const sunday = new Date("2027-01-03T12:00:00+05:30");
    await expect(
      services.sourcing.getMore(await authFor(agent, "Lead gen agent"), meta, sunday),
    ).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("district backfill (§3.4)", () => {
  it("fills state and district from existing prospect pincodes once per generated table", async () => {
    const bengaluru = await prisma.prospect.create({
      data: { businessLineId: TECH, name: "Bengaluru fixture", pincode: "560001" },
    });
    const hyderabad = await prisma.prospect.create({
      data: { businessLineId: TECH, name: "Hyderabad fixture", pincode: "500001" },
    });

    expect(await services.sourcing.backfillDistricts()).toBeGreaterThanOrEqual(2);
    expect(
      await prisma.prospect.findUniqueOrThrow({
        where: { id: bengaluru.id },
        select: { stateCode: true, district: true },
      }),
    ).toEqual({ stateCode: "KA", district: "Bengaluru Urban" });
    expect(
      await prisma.prospect.findUniqueOrThrow({
        where: { id: hyderabad.id },
        select: { stateCode: true, district: true },
      }),
    ).toEqual({ stateCode: "TS", district: "Hyderabad" });
    expect(await services.sourcing.backfillDistricts()).toBe(0);
  });
});

describe("profile and catalogue validation (§3.3, §3.4)", () => {
  it("rejects districts outside the generated state table", async () => {
    const agent = await makeUser("Lead gen agent", alpha);
    await expect(
      services.sourcing.updateProfile(
        admin,
        agent.id,
        {
          lineShares: [
            {
              lineId: TECH,
              share: 100,
              states: [{ code: "KA", districts: ["Not a Karnataka district"] }],
              industryIds: [],
              keywords: [],
              website: null,
            },
          ],
        },
        meta,
      ),
    ).rejects.toMatchObject({ code: "validation_failed" });
  });

  it("does not remove catalogue industries still targeted by an employee profile", async () => {
    const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: TECH } });
    const industry = { id: "ind_clinic", name: "Clinics", keywords: ["clinic"], categories: [] };
    await services.sourcing.updateCatalogue(TECH, { industries: [industry], products: [] }, meta);
    const agent = await makeUser("Lead gen agent", alpha);
    await services.sourcing.updateProfile(
      admin,
      agent.id,
      {
        lineShares: [
          {
            lineId: TECH,
            share: 100,
            states: [],
            industryIds: [industry.id],
            keywords: [],
            website: null,
          },
        ],
      },
      meta,
    );
    await expect(
      services.sourcing.updateCatalogue(TECH, { industries: [], products: [] }, meta),
    ).rejects.toMatchObject({ code: "conflict" });
    // Keep the fixture independent if this test is expanded later.
    expect(line.id).toBe(TECH);
  });
});

describe("teams and the team scope (§3.2)", () => {
  it("moving an employee to another team keeps their prospects", async () => {
    const beta = (await prisma.team.create({ data: { name: "Lead Gen – Belagavi" } })).id;
    const leadA = await makeUser("Lead gen team lead", null);
    const leadB = await makeUser("Lead gen team lead", null);
    await prisma.teamManager.createMany({
      data: [
        { teamId: alpha, userId: leadA.id },
        { teamId: beta, userId: leadB.id },
      ],
    });
    const agent = await makeUser("Lead gen agent", alpha);
    const ids = await pool(2);
    await services.sourcing.assign(admin, { ids, ownerId: agent.id }, meta);

    await users.update(agent.id, { teamId: beta }, meta);

    const rows = await prisma.prospect.findMany({ where: { id: { in: ids } } });
    expect(rows.map((r) => [r.ownerId, r.status])).toEqual([
      [agent.id, "assigned"],
      [agent.id, "assigned"],
    ]);
    // Only the reporting line changes: the new team's manager now acts on them.
    await expect(
      services.sourcing.assignmentCapacity(await authFor(leadB, "Lead gen team lead"), agent.id),
    ).resolves.toMatchObject({ untouched: 2 });
    await expect(
      services.sourcing.assignmentCapacity(await authFor(leadA, "Lead gen team lead"), agent.id),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("a manager sees and acts only on their own team and the teams they manage", async () => {
    const beta = (await prisma.team.create({ data: { name: "Team Beta" } })).id;
    const gamma = (await prisma.team.create({ data: { name: "Team Gamma" } })).id;
    const lead = await makeUser("Lead gen team lead", alpha);
    await prisma.teamManager.create({ data: { teamId: gamma, userId: lead.id } });
    const mine = await makeUser("Lead gen agent", alpha);
    const managed = await makeUser("Lead gen agent", gamma);
    const other = await makeUser("Lead gen agent", beta);
    const auth = await authFor(lead, "Lead gen team lead");

    const seen = (await services.sourcing.agents(auth)).map((a) => a.id);
    expect(seen).toEqual(expect.arrayContaining([mine.id, managed.id]));
    expect(seen).not.toContain(other.id);
    const report = await services.performance.report(auth, {}, NOW);
    expect(report.rows.map((r) => r.agent.id)).toEqual(
      expect.arrayContaining([lead.id, mine.id, managed.id]),
    );
    expect(report.rows.map((r) => r.agent.id)).not.toContain(other.id);
    const activity = await services.unified.activity(auth, {
      from: istDate(NOW),
      to: istDate(NOW),
    });
    expect(activity.rows.map((r) => r.agent.id)).toEqual(
      expect.arrayContaining([lead.id, mine.id, managed.id]),
    );
    expect(activity.rows.map((r) => r.agent.id)).not.toContain(other.id);
    await expect(services.performance.report(auth, { team: beta }, NOW)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      services.unified.activity(auth, { from: istDate(NOW), to: istDate(NOW), team: beta }),
    ).rejects.toMatchObject({ code: "forbidden" });

    await expect(
      services.sourcing.updateProfile(auth, other.id, { dailyLimitOverride: 30 }, meta),
    ).rejects.toMatchObject({ code: "not_found" });
    await services.sourcing.updateProfile(auth, managed.id, { dailyLimitOverride: 30 }, meta);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: managed.id } })).dailyLimitOverride,
    ).toBe(30);
    // Nobody edits their own profile except an admin.
    await expect(
      services.sourcing.updateProfile(auth, lead.id, { dailyLimitOverride: 500 }, meta),
    ).rejects.toMatchObject({ code: "forbidden" });

    const [p1, p2] = await pool(2);
    if (!p1 || !p2) throw new Error("no prospects");
    await expect(
      services.sourcing.assign(auth, { ids: [p1], ownerId: other.id }, meta),
    ).rejects.toMatchObject({ code: "validation_failed" });
    expect(
      await services.sourcing.assign(auth, { ids: [p1], ownerId: managed.id }, meta),
    ).toMatchObject({ updated: 1 });
    await expect(services.sourcing.assignmentCapacity(auth, other.id)).rejects.toMatchObject({
      code: "not_found",
    });

    // A prospect owned in another team is outside the scope.
    await services.sourcing.assign(admin, { ids: [p2], ownerId: other.id }, meta);
    await expect(services.sourcing.get(auth, p2)).rejects.toMatchObject({ code: "not_found" });
  });
});
