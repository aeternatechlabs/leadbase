import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { seedDefaultTags } from "../src/modules/views/service.js";
import { createServices, jobHandlers } from "../src/services.js";
import {
  SIGNATURE_HEADER,
  signWebsiteForm,
  TIMESTAMP_HEADER,
} from "../src/webhooks/website-form.js";
import { APP, patch, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import {
  memoryMailer,
  resetDatabase,
  silentLogger,
  TEST_FORM_SECRET,
  testEnv,
  testPrisma,
} from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

const env = testEnv();
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });
const services = createServices(prisma, { queue: () => queue });
const queue = createInlineQueue(() => jobHandlers(services), silentLogger);
const rateLimits = { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 };
const app = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer,
  auth,
  rateLimits,
  queue,
  services,
});
const TENANT = env.MS_TENANT_ID;
let idp: MockIdp;

const ravi = { email: "ravi.m@aeternatechlabs.com", name: "Ravi M", tid: TENANT };

const wording = {
  version: "2026-12-v1",
  notice:
    "Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time.",
  replyLabel: "Phone call",
  updatesLabel: "Also send me occasional updates from Aeterna Tech Labs by email.",
};

function form(over: Record<string, unknown> = {}) {
  return {
    submissionId: randomUUID(),
    submittedAt: new Date().toISOString(),
    name: "Meera Rao",
    email: "meera@example.com",
    phone: "098861 09955",
    services: ["crm-solutions"],
    message: "We need a CRM for our clinic.",
    reply: "phone",
    updates: true,
    wording,
    ...over,
  };
}

/** Posts a form the way the website's server does: raw JSON body, timestamp and HMAC headers. */
function sendForm(body: object, opts: { secret?: string; timestamp?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  return request(app)
    .post("/webhooks/website-form")
    .set("content-type", "application/json")
    .set(TIMESTAMP_HEADER, ts)
    .set(SIGNATURE_HEADER, signWebsiteForm(opts.secret ?? TEST_FORM_SECRET, ts, raw))
    .send(raw);
}

async function roleId(name: string) {
  return (await prisma.role.findUniqueOrThrow({ where: { name } })).id;
}

async function member(admin: Agent, email: string, role: string, opts: { onDuty?: boolean } = {}) {
  const res = await post(admin, "/api/invites", { email, roleId: await roleId(role) });
  expect(res.status).toBe(201);
  const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "";
  const { agent } = await signInWithMicrosoft(
    app,
    idp,
    { email, name: email.split("@")[0] ?? email, tid: TENANT },
    { inviteToken: token },
  );
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  if (opts.onDuty) await prisma.user.update({ where: { id: user.id }, data: { onDuty: true } });
  return { agent, id: user.id };
}

const consentSource = {
  channels: ["call", "email"],
  evidence: "Asked us to call back at the Bengaluru expo on 27 Nov 2026.",
};

beforeAll(async () => {
  idp = await startMockIdp({ port: 4455, clientId: env.MS_CLIENT_ID, tenantId: TENANT });
});
afterAll(async () => {
  await idp.close();
  await prisma.$disconnect();
});

let admin: Agent;
beforeEach(async () => {
  await resetDatabase(prisma);
  await seedDefaultTags(prisma);
  mailer.sent.length = 0;
  await seedAdmins(prisma, [ravi.email], env.ALLOWED_EMAIL_DOMAIN);
  admin = (await signInWithMicrosoft(app, idp, ravi)).agent;
});

describe("website form webhook (MASTER-PLAN §4.3, §11.1)", () => {
  it("keeps same-line repeats together and uses the explicitly supplied line and its stage", async () => {
    const otherLine = "bl_study_abroad";
    const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: otherLine } });
    const stages = line.stages as { key: string; label: string; kind: string }[];
    await prisma.businessLine.update({
      where: { id: otherLine },
      data: { stages: [{ key: "intake", label: "Intake", kind: "open" }, ...stages] },
    });
    for (const businessLineId of [undefined, otherLine, otherLine]) {
      expect((await sendForm(form({ businessLineId, reply: "email" }))).status).toBe(200);
      await queue.drain();
    }
    expect(await prisma.contact.count()).toBe(1);
    expect(await prisma.lead.count()).toBe(2);
    const otherLead = await prisma.lead.findFirstOrThrow({ where: { businessLineId: otherLine } });
    expect(otherLead).toMatchObject({ stage: "intake", ownerId: null });
    expect(await prisma.task.count({ where: { leadId: otherLead.id, status: "open" } })).toBe(1);
    expect(await prisma.note.count({ where: { leadId: otherLead.id } })).toBe(1);
  });

  it("allows a requested phone callback after an email-only unsubscribe", async () => {
    await prisma.suppression.create({
      data: { emailKey: "meera@example.com", channels: ["email"], reason: "Email unsubscribe" },
    });
    expect((await sendForm(form())).status).toBe(200);
    await queue.drain();
    expect(await prisma.task.findFirst()).toMatchObject({ title: "Call back", priority: "high" });
  });

  it("rejects a wrong signature, a stale timestamp and a missing header, storing nothing", async () => {
    expect((await sendForm(form(), { secret: "wrong-secret-wrong-secret-wrong" })).status).toBe(
      401,
    );
    const stale = Math.floor(Date.now() / 1000) - 6 * 60;
    expect((await sendForm(form(), { timestamp: stale })).status).toBe(401);
    const bare = await request(app)
      .post("/webhooks/website-form")
      .set("content-type", "application/json")
      .send(JSON.stringify(form()));
    expect(bare.status).toBe(401);
    expect(bare.body.error.code).toBe("unauthenticated");
    expect(await prisma.webhookEvent.count()).toBe(0);
  });

  it("rejects a tampered body even with a valid signature for the original", async () => {
    const original = JSON.stringify(form());
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await request(app)
      .post("/webhooks/website-form")
      .set("content-type", "application/json")
      .set(TIMESTAMP_HEADER, ts)
      .set(SIGNATURE_HEADER, signWebsiteForm(TEST_FORM_SECRET, ts, original))
      .send(original.replace("Meera Rao", "Someone Else"));
    expect(res.status).toBe(401);
  });

  it("creates the contact, lead and consents with evidence, and notifies the on-duty assignee", async () => {
    const agent = await member(admin, "a.gent@aeternatechlabs.com", "Manager", {
      onDuty: true,
    });
    await prisma.salesRoutingRule.update({
      where: { businessLineId: "bl_tech_services" },
      data: { mode: "round_robin", userIds: [agent.id] },
    });
    const body = form();
    const res = await sendForm(body);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("accepted");
    await queue.drain();

    const contact = await prisma.contact.findFirstOrThrow({ include: { phones: true } });
    expect(contact.phones[0]?.e164).toBe("+919886109955");
    expect(contact.ownerId).toBe(agent.id);
    const lead = await prisma.lead.findFirstOrThrow();
    expect(lead).toMatchObject({ source: "website", ownerId: agent.id, preferredChannel: "phone" });
    expect(lead.serviceInterest).toEqual(["crm-solutions"]);

    const consents = await prisma.consent.findMany({ orderBy: { channel: "asc" } });
    expect(consents.map((c) => `${c.channel}:${c.purpose}`)).toEqual([
      "ai_call:enquiry",
      "call:enquiry",
      "email:promotional",
    ]);
    const call = consents.find((c) => c.channel === "call");
    expect(call).toMatchObject({
      basis: "enquiry",
      source: "website-form",
      sourceRef: body.submissionId,
      wordingVersion: wording.version,
    });
    expect(call?.wordingText).toContain(wording.notice);
    expect(call?.expiresAt?.getTime()).toBe(new Date(body.submittedAt).getTime() + 7 * 86_400_000);

    const note = await prisma.notification.findFirstOrThrow({ where: { userId: agent.id } });
    expect(note.kind).toBe("lead_assigned");
    expect(note.link).toBe(`/leads/detail/?id=${lead.id}`);
  });

  it("processes a retried submission once (§4.1)", async () => {
    const body = form();
    expect((await sendForm(body)).body.status).toBe("accepted");
    expect((await sendForm(body)).body.status).toBe("duplicate");
    await queue.drain();
    expect(await prisma.lead.count()).toBe(1);
    expect(await prisma.webhookEvent.count()).toBe(1);
  });

  it("requires a phone number when the reply choice is a call or WhatsApp", async () => {
    const res = await sendForm(form({ reply: "whatsapp", phone: null }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.phone).toBeDefined();
  });

  it("a repeat enquiry matches the contact, adds the new channel and renews the old one", async () => {
    await sendForm(form({ reply: "whatsapp", updates: false }));
    await queue.drain();
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await sendForm(
      form({ reply: "email", updates: false, submittedAt: later, phone: "+91 98861 09955" }),
    );
    await queue.drain();
    expect(await prisma.contact.count()).toBe(1);
    expect(await prisma.lead.count()).toBe(1);
    const merged = await prisma.lead.findFirstOrThrow();
    expect(merged.preferredChannel).toBe("email");
    expect(
      await prisma.note.count({
        where: { leadId: merged.id, body: { startsWith: "Repeat enquiry" } },
      }),
    ).toBe(1);
    const wa = await prisma.consent.findFirstOrThrow({ where: { channel: "whatsapp" } });
    expect(wa.renewedAt?.toISOString()).toBe(later);
    expect(wa.expiresAt?.getTime()).toBe(new Date(later).getTime() + 7 * 86_400_000);
    expect(await prisma.consent.count({ where: { channel: "email" } })).toBe(1);
    expect(await prisma.consent.count({ where: { channel: "call" } })).toBe(0);
  });
});

describe("own / team / all scope on routes (§8.2)", () => {
  it("an agent sees and edits only their own leads", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const b = await member(admin, "b.two@aeternatechlabs.com", "Lead gen agent");
    const mine = await post(a.agent, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      consent: consentSource,
    });
    expect(mine.status).toBe(201);
    const theirs = await post(b.agent, "/api/leads", {
      name: "Bala",
      phone: "9876543211",
      consent: consentSource,
    });
    expect(theirs.status).toBe(201);

    const list = await a.agent.get("/api/leads");
    expect((list.body.leads as { contact: { name: string } }[]).map((l) => l.contact.name)).toEqual(
      ["Asha"],
    );
    expect((await a.agent.get(`/api/leads/${theirs.body.id as string}`)).status).toBe(403);
    expect(
      (await patch(a.agent, `/api/leads/${theirs.body.id as string}`, { stage: "contacted" }))
        .status,
    ).toBe(403);
    expect((await admin.get("/api/leads")).body.total).toBe(2);
  });

  it("an agent can't assign, and a lead they enter is theirs", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const created = await post(a.agent, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      consent: consentSource,
    });
    expect(
      (await prisma.lead.findUniqueOrThrow({ where: { id: created.body.id as string } })).ownerId,
    ).toBe(a.id);
    const res = await patch(a.agent, `/api/leads/${created.body.id as string}`, { ownerId: null });
    expect(res.status).toBe(403);
  });

  it("a viewer can read every lead but write none", async () => {
    await post(admin, "/api/leads", { name: "Asha", phone: "9876543210", consent: consentSource });
    const v = await member(admin, "v.iewer@aeternatechlabs.com", "Viewer");
    expect((await v.agent.get("/api/leads")).body.total).toBe(1);
    expect(
      (
        await post(v.agent, "/api/leads", {
          name: "X",
          phone: "9876543299",
          consent: consentSource,
        })
      ).status,
    ).toBe(403);
  });

  it("refuses state-changing CRM requests without a CSRF token", async () => {
    const res = await admin.post("/api/leads").set("origin", APP).send({ name: "No token" });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("csrf_failed");
  });
});

describe("manual entry and import need a consent source (§10)", () => {
  it("rejects a lead without consent evidence", async () => {
    const res = await post(admin, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      consent: { channels: ["call"], evidence: "ok" },
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.consent).toBeDefined();
  });

  it("previews then imports, storing the evidence with file name and row", async () => {
    const csv =
      "Name,Phone,Email,Services\nAsha,9876543210,,crm-solutions\nBala,12,,\nAsha again,+91 98765 43210,,\nChitra,,chitra@example.com,web development";
    const preview = await post(admin, "/api/import", {
      fileName: "expo.csv",
      csv,
      consent: consentSource,
      dryRun: true,
    });
    expect(preview.status).toBe(200);
    expect(preview.body.summary).toMatchObject({ rows: 4, new: 2, rejected: 2 });
    expect(await prisma.lead.count()).toBe(0);

    const done = await post(admin, "/api/import", {
      fileName: "expo.csv",
      csv,
      consent: consentSource,
      dryRun: false,
    });
    expect(done.body.summary.leadsCreated).toBe(2);
    const consent = await prisma.consent.findFirstOrThrow({
      where: { sourceRef: "expo.csv#row2", channel: "call" },
    });
    expect(consent).toMatchObject({
      source: "import",
      basis: "enquiry",
      wordingText: consentSource.evidence,
    });
    const chitra = await prisma.lead.findFirstOrThrow({ where: { contact: { name: "Chitra" } } });
    expect(chitra.serviceInterest).toEqual(["web-development"]);
    expect(await prisma.auditLog.count({ where: { action: "import.completed" } })).toBe(1);
  });
});

describe("bulk actions and export are permission-checked and audited (§12)", () => {
  it("bulk assign needs leads.assign, skips leads outside scope and audits each change", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const m = await member(admin, "m.anager@aeternatechlabs.com", "Manager");
    const ids: string[] = [];
    for (const [i, name] of ["Asha", "Bala"].entries()) {
      ids.push(
        (
          await post(admin, "/api/leads", {
            name,
            phone: `987654321${i}`,
            ownerId: null,
            consent: consentSource,
          })
        ).body.id as string,
      );
    }
    expect(
      (await post(a.agent, "/api/leads/bulk", { action: "assign", ids, ownerId: a.id })).status,
    ).toBe(403);
    const res = await post(m.agent, "/api/leads/bulk", {
      action: "assign",
      ids: [...ids, "missing-id"],
      ownerId: a.id,
    });
    expect(res.body).toEqual({ updated: 2, skipped: 1 });
    expect(await prisma.lead.count({ where: { ownerId: a.id } })).toBe(2);
    const audits = await prisma.auditLog.findMany({ where: { action: "lead.assigned" } });
    expect(audits).toHaveLength(2);
    expect(audits[0]?.after).toMatchObject({ ownerId: a.id, bulk: true });
    expect(
      await prisma.notification.count({ where: { userId: a.id, kind: "lead_assigned" } }),
    ).toBe(2);
  });

  it("export needs data.export, covers the caller's scope and is audited", async () => {
    await post(admin, "/api/leads", {
      name: '=HYPERLINK("x")',
      phone: "9876543210",
      consent: consentSource,
    });
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    expect((await a.agent.get("/api/leads/export")).status).toBe(403);
    const res = await admin.get("/api/leads/export?stage=new");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    // Spreadsheet formulas are neutralised (CSV injection).
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "lead.exported" } });
    expect(audit.after).toMatchObject({ rows: 1, filters: { stage: ["new"] } });
  });
});

describe("stage rules (§3.1, §10)", () => {
  it("Lost needs a reason; Won makes the contact an existing client and starts a relationship basis", async () => {
    const created = await post(admin, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      consent: consentSource,
    });
    const id = created.body.id as string;
    const lost = await patch(admin, `/api/leads/${id}`, { stage: "lost" });
    expect(lost.status).toBe(400);
    expect(lost.body.error.details.lostReason).toBeDefined();
    expect((await patch(admin, `/api/leads/${id}`, { stage: "proposal_sent" })).status).toBe(200);
    expect((await prisma.consent.findFirstOrThrow({ where: { channel: "call" } })).basis).toBe(
      "application",
    );
    expect((await patch(admin, `/api/leads/${id}`, { stage: "won" })).status).toBe(200);
    const contact = await prisma.contact.findFirstOrThrow();
    expect(contact.existingClient).toBe(true);
    const call = await prisma.consent.findFirstOrThrow({ where: { channel: "call" } });
    expect(call).toMatchObject({ basis: "relationship", expiresAt: null });
    expect(await prisma.leadStageHistory.count({ where: { leadId: id } })).toBe(3);
  });
});

describe("stop on every channel (§3.2)", () => {
  it("withdraws every consent, suppresses the phone and email and audits it", async () => {
    await sendForm(form());
    await queue.drain();
    const contact = await prisma.contact.findFirstOrThrow();
    const res = await post(admin, `/api/contacts/${contact.id}/stop`, {
      reason: "Asked on the phone",
    });
    expect(res.status).toBe(200);
    expect(await prisma.consent.count({ where: { withdrawnAt: null } })).toBe(0);
    expect(await services.consent.isSuppressed(prisma, { e164: "+919886109955" }, "ai_call")).toBe(
      true,
    );
    expect(
      await services.consent.isSuppressed(prisma, { emailKey: "meera@example.com" }, "email"),
    ).toBe(true);
    expect((await prisma.lead.findFirstOrThrow()).stage).toBe("do_not_contact");
    const detail = await admin.get(`/api/contacts/${contact.id}`);
    expect(detail.body.contact.suppressed).toBe(true);
    expect(detail.body.contact.consent.call).toBe("withdrawn");
  });
});

describe("duplicates and merge (§10)", () => {
  it("suggests the duplicate and merges it without losing leads or consents", async () => {
    const first = await post(admin, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      consent: consentSource,
    });
    // Same person, different record: created directly, as an older import might have done.
    const dup = await prisma.contact.create({
      data: {
        name: "Asha K",
        source: "import",
        emailKey: null,
        phones: { create: { e164: "+919876543210", primary: true } },
      },
    });
    await prisma.lead.create({ data: { contactId: dup.id, source: "import" } });
    const keepId = first.body.contactId as string;
    const dups = await admin.get(`/api/contacts/${keepId}/duplicates`);
    expect((dups.body.duplicates as { id: string }[]).map((d) => d.id)).toEqual([dup.id]);
    expect(
      (await post(admin, `/api/contacts/${keepId}/merge`, { duplicateId: dup.id })).status,
    ).toBe(200);
    expect(await prisma.lead.count({ where: { contactId: keepId } })).toBe(2);
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: dup.id } })).mergedIntoId).toBe(
      keepId,
    );
    expect((await admin.get(`/api/contacts/${dup.id}`)).status).toBe(404);
  });
});

describe("saved views (§12)", () => {
  it("are personal, and only admins can share one", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    expect(
      (await post(a.agent, "/api/views", { module: "leads", name: "Mine", query: "owner=me" }))
        .status,
    ).toBe(201);
    expect(
      (await post(a.agent, "/api/views", { module: "leads", name: "All", query: "", shared: true }))
        .status,
    ).toBe(403);
    expect(
      (
        await post(admin, "/api/views", {
          module: "leads",
          name: "Website",
          query: "source=website",
          shared: true,
        })
      ).status,
    ).toBe(201);
    const views = (await a.agent.get("/api/views?module=leads")).body.views as {
      name: string;
      mine: boolean;
    }[];
    expect(views.map((v) => v.name).sort()).toEqual(["Mine", "Website"]);
    expect(
      ((await admin.get("/api/views?module=leads")).body.views as { name: string }[]).map(
        (v) => v.name,
      ),
    ).toEqual(["Website"]);
  });
});

describe("contacts: bulk actions and export (§12)", () => {
  async function contactOf(leadId: string) {
    return (await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).contactId;
  }

  it("bulk assign needs contacts.assign, skips contacts outside scope and audits each change", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const m = await member(admin, "m.anager@aeternatechlabs.com", "Manager");
    const ids: string[] = [];
    for (const [i, name] of ["Asha", "Bala"].entries()) {
      const res = await post(admin, "/api/leads", {
        name,
        phone: `987654321${i}`,
        ownerId: null,
        consent: consentSource,
      });
      ids.push(await contactOf(res.body.id as string));
    }
    expect(
      (await post(a.agent, "/api/contacts/bulk", { action: "assign", ids, ownerId: a.id })).status,
    ).toBe(403);
    const res = await post(m.agent, "/api/contacts/bulk", {
      action: "assign",
      ids: [...ids, "missing-id"],
      ownerId: a.id,
    });
    expect(res.body).toEqual({ updated: 2, skipped: 1 });
    expect(await prisma.contact.count({ where: { ownerId: a.id } })).toBe(2);
    const audits = await prisma.auditLog.findMany({ where: { action: "contact.assigned" } });
    expect(audits).toHaveLength(2);
    expect(audits[0]?.after).toMatchObject({ ownerId: a.id, bulk: true });
  });

  it("bulk tag and bulk stop change only contacts in the caller's own scope", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const mine = await post(a.agent, "/api/leads", {
      name: "Mine",
      phone: "9876543210",
      consent: consentSource,
    });
    const theirs = await post(admin, "/api/leads", {
      name: "Theirs",
      phone: "9876543211",
      ownerId: null,
      consent: consentSource,
    });
    const ids = [
      await contactOf(mine.body.id as string),
      await contactOf(theirs.body.id as string),
    ];
    const tag = await prisma.tag.findFirstOrThrow({ where: { name: "priority" } });

    const tagged = await post(a.agent, "/api/contacts/bulk", { action: "tag", ids, tagId: tag.id });
    expect(tagged.body).toEqual({ updated: 1, skipped: 1 });
    expect(await prisma.contactTag.count({ where: { tagId: tag.id } })).toBe(1);

    const stopped = await post(a.agent, "/api/contacts/bulk", {
      action: "stop",
      ids,
      reason: "Asked by email to stop",
    });
    expect(stopped.body).toEqual({ updated: 1, skipped: 1 });
    expect(await services.consent.isSuppressed(prisma, { e164: "+919876543210" }, "call")).toBe(
      true,
    );
    expect(await services.consent.isSuppressed(prisma, { e164: "+919876543211" }, "call")).toBe(
      false,
    );
    expect(await prisma.auditLog.count({ where: { action: "contact.suppressed" } })).toBe(1);
  });

  it("export needs data.export, covers the caller's scope, escapes formulas and is audited", async () => {
    await post(admin, "/api/leads", {
      name: '=HYPERLINK("x")',
      phone: "9876543210",
      consent: consentSource,
    });
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    expect((await a.agent.get("/api/contacts/export")).status).toBe(403);
    const res = await admin.get("/api/contacts/export?client=no");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/csv");
    expect(res.headers["content-disposition"]).toMatch(/leadbase-contacts-.*\.csv/);
    expect(res.text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(res.text).toContain("+919876543210");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "contact.exported" } });
    expect(audit.after).toMatchObject({ rows: 1, filters: { client: "no" } });
  });
});

describe("companies (§10, §12)", () => {
  async function companyId(name: string) {
    return (await prisma.company.findFirstOrThrow({ where: { name } })).id;
  }

  it("follow contact scope: an agent sees only companies with their own contacts", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    await post(a.agent, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      companyName: "Acme Clinics",
      consent: consentSource,
    });
    await post(admin, "/api/leads", {
      name: "Bala",
      phone: "9876543211",
      companyName: "Globex Schools",
      ownerId: null,
      consent: consentSource,
    });
    await post(admin, "/api/leads", {
      name: "Chitra",
      phone: "9876543212",
      companyName: "Acme Clinics",
      ownerId: null,
      consent: consentSource,
    });

    const all = await admin.get("/api/companies");
    expect(all.body.total).toBe(2);
    const acme = (all.body.companies as { name: string; contacts: number; leads: number }[]).find(
      (c) => c.name === "Acme Clinics",
    );
    expect(acme).toMatchObject({ contacts: 2, leads: 2 });

    const mine = await a.agent.get("/api/companies");
    expect((mine.body.companies as { name: string }[]).map((c) => c.name)).toEqual([
      "Acme Clinics",
    ]);
    // Counts stay inside the agent's own scope.
    expect(mine.body.companies[0]).toMatchObject({ contacts: 1, leads: 1 });
    expect((await a.agent.get(`/api/companies/${await companyId("Globex Schools")}`)).status).toBe(
      404,
    );
  });

  it("the company page lists its contacts and leads", async () => {
    await post(admin, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      companyName: "Acme Clinics",
      serviceInterest: ["crm-solutions"],
      consent: consentSource,
    });
    const res = await admin.get(`/api/companies/${await companyId("Acme Clinics")}`);
    expect(res.status).toBe(200);
    expect(res.body.company.name).toBe("Acme Clinics");
    expect((res.body.company.contacts as { name: string }[]).map((c) => c.name)).toEqual(["Asha"]);
    expect(res.body.company.leads[0]).toMatchObject({
      stage: "new",
      serviceInterest: ["crm-solutions"],
      contact: { name: "Asha" },
    });
  });

  it("editing needs contacts.write on all and is audited", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    await post(a.agent, "/api/leads", {
      name: "Asha",
      phone: "9876543210",
      companyName: "Acme Clinics",
      consent: consentSource,
    });
    const id = await companyId("Acme Clinics");
    expect((await patch(a.agent, `/api/companies/${id}`, { name: "Acme" })).status).toBe(403);
    const bad = await patch(admin, `/api/companies/${id}`, { website: "acme" });
    expect(bad.status).toBe(400);
    const ok = await patch(admin, `/api/companies/${id}`, {
      name: "Acme Health",
      website: "https://acme.example",
    });
    expect(ok.status).toBe(200);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "company.updated" } });
    expect(audit.before).toMatchObject({ name: "Acme Clinics" });
    expect(audit.after).toMatchObject({ name: "Acme Health", website: "https://acme.example" });
  });

  it("bulk tag acts on the companies' contacts in scope, and export is gated and audited", async () => {
    for (const [i, company] of ["Acme Clinics", "Globex Schools"].entries()) {
      await post(admin, "/api/leads", {
        name: `Person ${i}`,
        phone: `987654321${i}`,
        companyName: company,
        consent: consentSource,
      });
    }
    const tag = await prisma.tag.findFirstOrThrow({ where: { name: "partner" } });
    const res = await post(admin, "/api/companies/bulk", {
      action: "tag",
      ids: [await companyId("Acme Clinics")],
      tagId: tag.id,
    });
    expect(res.body).toEqual({ updated: 1, skipped: 0 });
    expect(await prisma.contactTag.count({ where: { tagId: tag.id } })).toBe(1);

    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    expect((await a.agent.get("/api/companies/export")).status).toBe(403);
    const csv = await admin.get("/api/companies/export?q=acme");
    expect(csv.status).toBe(200);
    expect(csv.headers["content-disposition"]).toMatch(/leadbase-companies-.*\.csv/);
    expect(csv.text).toContain('"Acme Clinics"');
    expect(csv.text).not.toContain("Globex");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "company.exported" } });
    expect(audit.after).toMatchObject({ rows: 1, filters: { q: "acme" } });
  });
});

describe("tasks list (§12)", () => {
  const soon = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  async function taskFor(
    agent: Agent,
    contactId: string,
    title: string,
    dueAt: string,
    type = "follow_up",
  ) {
    const res = await post(agent, "/api/tasks", { contactId, type, title, dueAt });
    expect(res.status).toBe(201);
    return res.body.task.id as string;
  }

  async function contactOf(agent: Agent, name: string, phone: string) {
    const res = await post(agent, "/api/leads", { name, phone, consent: consentSource });
    expect(res.status).toBe(201);
    return res.body.contactId as string;
  }

  it("shows your own tasks by default, and others only within your contact scope", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const b = await member(admin, "b.two@aeternatechlabs.com", "Lead gen agent");
    const aContact = await contactOf(a.agent, "Asha", "9876543210");
    const bContact = await contactOf(b.agent, "Bala", "9876543211");
    await taskFor(a.agent, aContact, "Call Asha", soon(60));
    await taskFor(b.agent, bContact, "Call Bala", soon(60));

    const mine = await a.agent.get("/api/tasks");
    expect((mine.body.tasks as { title: string }[]).map((t) => t.title)).toEqual(["Call Asha"]);
    // "any" widens to every visible task, but an agent with own scope still can't see Bala's.
    const any = await a.agent.get("/api/tasks?assignee=any");
    expect(any.body.total).toBe(1);
    // An admin with "all" scope sees both.
    expect((await admin.get("/api/tasks?assignee=any")).body.total).toBe(2);
  });

  it("filters by type, due, status and search, and sorts", async () => {
    const c = await contactOf(admin, "Chitra", "9876543212");
    await taskFor(admin, c, "Callback Chitra", soon(-30), "callback");
    await taskFor(admin, c, "Meeting Chitra", soon(3 * 24 * 60), "meeting");
    const done = await taskFor(admin, c, "Old follow-up", soon(-60));
    await patch(admin, `/api/tasks/${done}`, { status: "done" });

    const titles = async (qs: string) =>
      ((await admin.get(`/api/tasks?${qs}`)).body.tasks as { title: string }[]).map((t) => t.title);
    expect(await titles("type=callback")).toEqual(["Callback Chitra"]);
    expect(await titles("due=overdue")).toEqual(["Callback Chitra"]);
    expect(await titles("due=upcoming")).toEqual(["Meeting Chitra"]);
    expect(await titles("status=done")).toEqual(["Old follow-up"]);
    expect(await titles("status=all&q=meeting")).toEqual(["Meeting Chitra"]);
    expect(await titles("sort=-dueAt")).toEqual(["Meeting Chitra", "Callback Chitra"]);
    expect((await admin.get("/api/tasks?type=rocket")).status).toBe(400);
  });

  it("bulk complete changes only tasks you may complete, and audits each one", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const b = await member(admin, "b.two@aeternatechlabs.com", "Lead gen agent");
    const aTask = await taskFor(
      a.agent,
      await contactOf(a.agent, "Asha", "9876543210"),
      "Mine",
      soon(60),
    );
    const bTask = await taskFor(
      b.agent,
      await contactOf(b.agent, "Bala", "9876543211"),
      "Theirs",
      soon(60),
    );

    const res = await post(a.agent, "/api/tasks/bulk", { action: "complete", ids: [aTask, bTask] });
    expect(res.body).toEqual({ updated: 1, skipped: 1 });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: aTask } })).status).toBe("done");
    expect((await prisma.task.findUniqueOrThrow({ where: { id: bTask } })).status).toBe("open");
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "task.completed", entityId: aTask },
    });
    expect(audit.after).toMatchObject({ status: "done", bulk: true });
  });

  it("bulk reassign needs contacts.assign, checks the assignee and audits each change", async () => {
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    const m = await member(admin, "m.anager@aeternatechlabs.com", "Manager");
    const task = await taskFor(
      a.agent,
      await contactOf(a.agent, "Asha", "9876543210"),
      "Call Asha",
      soon(10),
    );
    await prisma.task.update({ where: { id: task }, data: { dueNotifiedAt: new Date() } });

    expect(
      (
        await post(a.agent, "/api/tasks/bulk", {
          action: "reassign",
          ids: [task],
          assigneeId: m.id,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await post(m.agent, "/api/tasks/bulk", {
          action: "reassign",
          ids: [task],
          assigneeId: "nobody",
        })
      ).status,
    ).toBe(400);
    const res = await post(m.agent, "/api/tasks/bulk", {
      action: "reassign",
      ids: [task],
      assigneeId: m.id,
    });
    expect(res.body).toEqual({ updated: 1, skipped: 0 });
    const after = await prisma.task.findUniqueOrThrow({ where: { id: task } });
    expect(after.assigneeId).toBe(m.id);
    // The new owner gets their own "due soon" notice.
    expect(after.dueNotifiedAt).toBeNull();
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "task.reassigned" } });
    expect(audit.before).toMatchObject({ assigneeId: a.id });
    expect(audit.after).toMatchObject({ assigneeId: m.id, bulk: true });
  });

  it("export needs data.export, follows the filters and is audited", async () => {
    const c = await contactOf(admin, "Chitra", "9876543212");
    await taskFor(admin, c, "=cmd() callback", soon(60), "callback");
    await taskFor(admin, c, "Meeting Chitra", soon(120), "meeting");
    const a = await member(admin, "a.one@aeternatechlabs.com", "Lead gen agent");
    expect((await a.agent.get("/api/tasks/export")).status).toBe(403);

    const res = await admin.get("/api/tasks/export?type=callback");
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toMatch(/leadbase-tasks-.*\.csv/);
    expect(res.text).toContain(`"'=cmd() callback"`);
    expect(res.text).not.toContain("Meeting Chitra");
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "task.exported" } });
    expect(audit.after).toMatchObject({ rows: 1, filters: { type: ["callback"] } });
  });
});
