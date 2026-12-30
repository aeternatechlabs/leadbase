import { afterAll, beforeEach, describe, it, expect } from "vitest";
import { defaultRolePermissions } from "@leadbase/shared";
import { createServices } from "../src/services.js";
import { createColdEmailService } from "../src/modules/cold-email/service.js";
import { parseReply, type Transport, type Letter } from "../src/modules/cold-email/transport.js";
import { memoryMailer, nullQueue, resetDatabase, silentLogger, testPrisma } from "./helpers.js";

const db = testPrisma();
let line: string;
const at = new Date("2026-12-28T05:30:00.000Z");
const later = (minutes: number) => new Date(+at + minutes * 60000);
const target = "info@example.in";
const sent: Letter[] = [];
const inbox: Buffer[] = [];
const services = createServices(db, {
  mailer: memoryMailer(),
  logger: silentLogger,
  queue: () => nullQueue,
});
const offline: Transport = {
  send(_box, letter) {
    sent.push(letter);
    return Promise.resolve("sent" as const);
  },
  async read(_box, receive) {
    for (const [i, raw] of inbox.entries()) await receive("1", i + 1, await parseReply(raw));
  },
};
const cold = createColdEmailService(db, services, offline);
let userId: string;
beforeEach(async () => {
  await resetDatabase(db);
  line = (await db.businessLine.findFirstOrThrow()).id;
  sent.length = 0;
  inbox.length = 0;
  const role = await db.role.findUniqueOrThrow({ where: { name: "Admin" } });
  const user = await db.user.create({
    data: {
      roleId: role.id,
      name: "Reply owner",
      email: "agent@example.invalid",
      status: "active",
      onDuty: true,
    },
  });
  userId = user.id;
  await db.salesRoutingRule.update({
    where: { businessLineId: line },
    data: { mode: "one_person", userIds: [user.id] },
  });
  await db.coldEmailSettings.create({ data: { postalAddress: "12 Test Road, Bengaluru" } });
  await db.coldMailbox.create({
    data: {
      address: "sender@example.test",
      senderName: "Sample Sender",
      smtpHost: "smtp.example.test",
      smtpPort: 465,
      imapHost: "imap.example.test",
      imapPort: 993,
      startedAt: at,
    },
  });
  await db.coldCampaign.create({
    data: {
      name: "Catalogue",
      businessLineId: line,
      targets: [],
      subject: "Hi {{business_name}}",
      steps: [
        { day: 0, body: "Hello {{city}}" },
        { day: 3, body: "Following up" },
      ],
      status: "active",
    },
  });
  await db.prospect.create({
    data: {
      businessLineId: line,
      operation: "email",
      name: "Example",
      domain: "example.in",
      emailKey: target,
      area: "Pune",
      businessCity: "Mumbai",
      district: "Bengaluru Urban",
    },
  });
});
afterAll(async () => db.$disconnect());
function replyOwner() {
  return {
    user: {
      id: userId,
      name: "Admin",
      email: "agent@example.invalid",
      image: null,
      roleId: "",
      roleName: "Admin",
      teamId: null,
      isBreakGlass: false,
      onDuty: true,
    },
    session: { id: "s", createdAt: at, updatedAt: at, expiresAt: later(90) },
    permissions: defaultRolePermissions.Admin,
  };
}
function inbound(text: string, from = target, extra = "") {
  inbox.push(
    Buffer.from(
      [
        "From: " + from,
        "To: sender@example.test",
        "Message-ID: <test-" + String(inbox.length) + "@example.in>",
        "Subject: Re: Hi Example",
        "In-Reply-To: " + (sent.at(0)?.id ?? "<missing>"),
        extra,
        "",
        text,
      ]
        .filter((line, i) => i !== 5 || line)
        .join("\r\n"),
    ),
  );
}
describe("O5 worker, offline", () => {
  it("reports sent and bounced emails independently of closed prospects", async () => {
    await db.prospect.updateMany({ where: { operation: "email" }, data: { createdAt: at } });
    await db.prospect.createMany({
      data: ["one", "two", "three", "four"].map((name) => ({
        businessLineId: line,
        operation: "email",
        name,
        domain: name + ".example.in",
        emailKey: "info@" + name + ".example.in",
        createdAt: at,
      })),
    });
    const sender = createColdEmailService(db, services, {
      ...offline,
      send: (box, letter) =>
        sent.length === 4 ? Promise.resolve("bounce" as const) : offline.send(box, letter),
    });
    for (const minute of [0, 15, 30, 45, 60]) await sender.send(later(minute));

    const day = "2026-12-28";
    const report = await services.unified.outreach(replyOwner(), { from: day, to: day });
    expect(
      report.rows.find((row) => row.operation === "email" && row.lineId === line),
    ).toMatchObject({
      attempts: 5,
      emailSent: 4,
      emailBounced: 1,
      completed: 1,
    });
  });

  it("renders the company sender and company postal address once in the footer", async () => {
    await db.coldMailbox.updateMany({ data: { senderName: "Aeterna Tech Labs" } });
    await db.coldEmailSettings.updateMany({
      data: { postalAddress: "Aeterna Tech Labs, 12 Test Road, Bengaluru" },
    });
    await cold.send(at);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text.split("\n").slice(-3)).toEqual([
      "Aeterna Tech Labs",
      "12 Test Road, Bengaluru",
      "Reply 'unsubscribe' and we won't email you again.",
    ]);
  });
  it("reserves once per slot across workers and only one sequence per address, ever", async () => {
    await Promise.all([cold.send(at), cold.send(at)]);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.text).toContain("Hello Pune");
    await db.prospect.create({
      data: {
        businessLineId: line,
        operation: "email",
        name: "Duplicate",
        domain: "example.in",
        emailKey: target,
      },
    });
    await cold.send(later(20));
    expect(sent).toHaveLength(1);
    expect(await db.coldSequence.count()).toBe(1);
  });
  it("routes a real reply once and records reply evidence on the converted lead", async () => {
    const businessLine = await db.businessLine.findUniqueOrThrow({ where: { id: line } });
    await db.businessLine.update({
      where: { id: line },
      data: {
        stages: [
          { key: "intake", label: "Intake", kind: "open" },
          ...(businessLine.stages as { key: string; label: string; kind: string }[]),
        ],
      },
    });
    await db.salesRoutingRule.update({
      where: { businessLineId: line },
      data: { mode: "unassigned", userIds: [] },
    });
    await cold.send(at);
    inbound("Yes please email me");
    await cold.read(later(2));
    await cold.read(later(4));
    const [task] = await db.task.findMany({ where: { source: "cold_email" } });
    expect(task).toMatchObject({ assigneeId: userId, title: "Reply to Example" });
    expect(await db.coldSequence.findFirst()).toMatchObject({ status: "replied" });
    const reply = await db.coldReply.findFirstOrThrow();
    expect(reply.text).toContain("Yes please email me");
    const auth = replyOwner();
    await cold.act(auth, reply.id, "interested", [], { actorId: userId });
    const meta = { actorId: userId };
    await expect(
      cold.act(auth, reply.id, "consent", ["email"], meta, later(2 + 7 * 1440)),
    ).rejects.toThrow("The seven-day enquiry consent window has expired.");
    await cold.act(auth, reply.id, "consent", ["email"], meta, later(2 + 6 * 1440));
    expect(await db.lead.findFirst()).toMatchObject({
      ownerId: null,
      source: "cold_email",
      stage: "intake",
    });
    expect(await db.consent.findFirst()).toMatchObject({
      channel: "email",
      wordingText: reply.text,
      expiresAt: later(2 + 7 * 1440),
    });
  });
  it("keeps threaded replies routable and requires address evidence for consent", async () => {
    await cold.send(at);
    inbound("Please email me", "colleague@example.in");
    await cold.read(later(2));
    const reply = await db.coldReply.findFirstOrThrow();
    expect(reply.senderMatchesAddress).toBe(false);
    expect(await db.task.count({ where: { source: "cold_email", sourceRef: reply.id } })).toBe(1);
    await expect(
      cold.act(replyOwner(), reply.id, "consent", ["email"], { actorId: userId }, later(3)),
    ).rejects.toThrow("Consent requires a reply from the original recipient address.");
    expect(await db.consent.count()).toBe(0);
  });
  it("suppresses email only after unsubscribe", async () => {
    await cold.send(at);
    inbound("Unsubscribe");
    await cold.read(later(2));
    expect(await db.suppression.findFirst()).toMatchObject({
      emailKey: target,
      channels: ["email"],
    });
    expect(await db.task.count()).toBe(0);
  });
  it("matches a permanent DSN by message reference and suppresses the address", async () => {
    await cold.send(at);
    inbound("Final-Recipient: rfc822; " + target + "\r\nStatus: 5.1.1", "mailer-daemon@example.in");
    await cold.read(later(2));
    expect(await db.suppression.findFirst()).toMatchObject({
      emailKey: target,
      channels: ["email"],
    });
    expect(await db.coldMessage.findFirst()).toMatchObject({ status: "bounce" });
  });
  it("rechecks suppression immediately before the follow-up", async () => {
    await cold.send(at);
    await db.suppression.create({
      data: { emailKey: target, reason: "Opt out", channels: ["email"] },
    });
    await cold.send(later(3 * 1440));
    expect(sent).toHaveLength(1);
    expect(await db.coldSequence.findFirst()).toMatchObject({ status: "stopped" });
  });
  it("applies a later global stop after an email-only block stopped the sequence", async () => {
    await cold.send(at);
    await db.suppression.create({
      data: { emailKey: target, reason: "Opt out", channels: ["email"] },
    });
    await cold.send(later(3 * 1440));
    inbound("Stop contacting us");
    inbound("Stop contacting us");
    await cold.read(later(3 * 1440 + 2));
    expect(await db.coldSequence.findFirst()).toMatchObject({ status: "do_not_contact" });
    expect(await db.prospect.findFirst()).toMatchObject({ closedReason: "do_not_contact" });
    expect(
      await db.suppression.count({ where: { emailKey: target, channels: { has: "ai_call" } } }),
    ).toBe(1);
  });
  it("honours IST window, holidays, mailbox gap and first-week allowance", async () => {
    await db.coldCampaign.updateMany({ data: { steps: [{ day: 0, body: "Hello" }] } });
    for (let i = 0; i < 8; i++)
      await db.prospect.create({
        data: {
          businessLineId: line,
          operation: "email",
          name: "New",
          domain: "example.in",
          emailKey: "info" + String(i) + "@example.in",
        },
      });
    await cold.send(later(-61));
    await cold.send(later(420));
    await db.coldEmailSettings.updateMany({ data: { weekdays: [2] } });
    await cold.send(at);
    expect(sent).toHaveLength(0);
    await db.coldEmailSettings.updateMany({ data: { weekdays: [1] } });
    const hours = await services.settings.hours();
    await db.setting.upsert({
      where: { key: "hours" },
      create: { key: "hours", value: { ...hours, holidays: ["2026-12-28"] } },
      update: { value: { ...hours, holidays: ["2026-12-28"] } },
    });
    await cold.send(later(1));
    expect(sent).toHaveLength(0);
    await db.setting.update({ where: { key: "hours" }, data: { value: hours } });
    await cold.send(later(2));
    await cold.send(later(3));
    expect(sent).toHaveLength(1);
    for (let n = 1; n <= 7; n++) await cold.send(later(2 + 15 * n));
    expect(sent).toHaveLength(5);
  });

  it("ignores out-of-office messages without interrupting the thread", async () => {
    await cold.send(at);
    inbound("Out of office", target, "Auto-Submitted: auto-replied");
    await cold.read(later(2));
    expect(await db.coldReply.count()).toBe(0);
    await cold.send(later(3 * 1440));
    expect(sent).toHaveLength(2);
    expect(sent[1]?.references).toEqual([sent[0]?.id]);
    expect(sent[1]?.subject).toBe("Re: " + (sent[0]?.subject ?? ""));
  });
  it("suppresses every channel and closes matching prospects after a global stop", async () => {
    await cold.send(at);
    inbound("Stop contacting us");
    await cold.read(later(2));
    const suppression = await db.suppression.findFirstOrThrow({ where: { emailKey: target } });
    expect(suppression.channels.sort()).toEqual(["ai_call", "call", "email", "whatsapp"]);
    expect(await db.prospect.findFirst()).toMatchObject({ status: "closed" });
    expect(await db.task.count()).toBe(0);
  });
  it("keeps an ambiguous SMTP result from being retried automatically", async () => {
    const uncertain = createColdEmailService(db, services, {
      ...offline,
      send: (_b, m) => {
        sent.push(m);
        return Promise.resolve("unknown" as const);
      },
    });
    await uncertain.send(at);
    await cold.send(later(15));
    expect(sent).toHaveLength(1);
    expect(await db.coldSequence.findFirst()).toMatchObject({ status: "uncertain" });
  });
  it("reconciles a committed send reservation after the sending worker stops", async () => {
    await cold.send(at);
    await db.coldMessage.updateMany({ data: { status: "sending" } });
    await db.coldSequence.updateMany({ data: { status: "sending", nextStep: 0 } });

    await cold.send(later(15));
    expect(sent).toHaveLength(1);
    expect(await db.coldSequence.findFirst()).toMatchObject({ status: "uncertain" });
    expect(await db.coldMessage.findFirst()).toMatchObject({ status: "unknown" });
    expect(
      await db.systemAlert.count({ where: { incidentKey: { startsWith: "cold-uncertain:" } } }),
    ).toBe(1);
  });
});
