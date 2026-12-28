import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { noIntegrations } from "../src/integrations/index.js";
import { SarvamApiError } from "../src/integrations/sarvam.js";
import { jobNames } from "../src/lib/queue.js";
import { createServices, jobHandlers } from "../src/services.js";
import { resetDatabase, silentLogger, testPrisma } from "./helpers.js";

const prisma = testPrisma();
const recipient = "+919000000010";
const otherRecipient = "+919000000011";
const meta = { actorId: null };
const now = new Date("2026-12-27T10:00:00Z");
const scope = "orgs/test-org/workspaces/test-workspace";
const remote = new Map<string, string>();
const dnd = {
  scope,
  list: vi.fn(() => Promise.resolve(new Map(remote))),
  add: vi.fn((phone: string, reason: string) => {
    remote.set(phone, reason);
    return Promise.resolve();
  }),
  remove: vi.fn((phone: string) => {
    remote.delete(phone);
    return Promise.resolve();
  }),
};
const services = createServices(prisma, {
  integrations: { ...noIntegrations(), sarvamDnd: dnd },
  logger: silentLogger,
});

beforeEach(async () => {
  await resetDatabase(prisma);
  remote.clear();
  vi.clearAllMocks();
});
afterAll(async () => prisma.$disconnect());

async function contact(e164: string) {
  return prisma.contact.create({
    data: { name: "DND fixture", source: "manual", phones: { create: { e164 } } },
  });
}

async function restoreConsent(contactId: string, grantedAt: Date) {
  await prisma.consent.create({
    data: {
      contactId,
      channel: "ai_call",
      purpose: "enquiry",
      source: "manual",
      wordingVersion: "test",
      wordingText: "The test contact requests an AI phone call.",
      grantedAt,
    },
  });
}

describe("Sarvam workspace DND reconciliation", () => {
  it("backfills existing phone opt-outs and mirrors new stops once through the worker", async () => {
    const target = await contact(recipient);
    await services.consent.stopAll(target.id, "Customer asked to stop", meta);
    await services.consent.stopAll(target.id, "Duplicate stop", meta);
    await prisma.suppression.createMany({
      data: [
        { channels: ["ai_call"], e164: otherRecipient, reason: "Historic phone opt-out" },
        { channels: ["whatsapp"], e164: "+919000000012", reason: "WhatsApp only" },
      ],
    });
    const sweep = jobHandlers(services)[jobNames.aiCallSweep];
    await Promise.all([sweep({}), sweep({})]);
    await sweep({});
    expect([...remote.keys()].sort()).toEqual([recipient, otherRecipient]);
    expect(dnd.add).toHaveBeenCalledTimes(2);
    expect(await prisma.sarvamDndSync.count()).toBe(2);
  });

  it("retries a failed update with backoff while local suppression remains effective", async () => {
    await prisma.suppression.create({
      data: { channels: ["ai_call"], e164: recipient, reason: "Customer opt-out" },
    });
    dnd.add.mockRejectedValueOnce(new SarvamApiError(429, "Quota"));
    await services.aiCalls.sweepDnd(now);
    await services.aiCalls.sweepDnd(new Date(now.getTime() + 60_000));
    expect(dnd.add).toHaveBeenCalledTimes(1);
    expect(await services.consent.isSuppressed(prisma, { e164: recipient }, "ai_call")).toBe(true);
    await services.aiCalls.sweepDnd(new Date(now.getTime() + 31 * 60_000));
    expect(remote.has(recipient)).toBe(true);
    expect(dnd.add).toHaveBeenCalledTimes(2);
  });

  it("releases a Leadbase entry only after the last block is removed and consent returns", async () => {
    const target = await contact(recipient);
    await services.consent.stopAll(target.id, "Initial suppression", meta);
    await services.consent.stopAll(target.id, "Second suppression", meta);
    await services.aiCalls.sweepDnd(now);
    const rows = await prisma.suppression.findMany({
      where: { e164: recipient },
      orderBy: { id: "asc" },
    });
    for (const row of rows) {
      await services.consent.removeSuppression(row.id, meta);
      await services.aiCalls.sweepDnd(new Date());
      expect(remote.has(recipient)).toBe(true);
    }
    const state = await prisma.sarvamDndSync.findUniqueOrThrow({
      where: { scope_e164: { scope, e164: recipient } },
    });
    expect(state.releaseRequestedAt).toBeInstanceOf(Date);
    const granted = new Date((state.releaseRequestedAt ?? now).getTime() + 2000);
    await restoreConsent(target.id, granted);
    await services.aiCalls.sweepDnd(granted);
    expect(dnd.remove).toHaveBeenCalledExactlyOnceWith(recipient);
    expect(remote.has(recipient)).toBe(false);
  });

  it("preserves a separately managed Sarvam opt-out after a local release", async () => {
    const target = await contact(recipient);
    remote.set(recipient, "Opted out directly with Sarvam");
    await services.consent.stopAll(target.id, "Local suppression", meta);
    await services.aiCalls.sweepDnd(now);
    const row = await prisma.suppression.findFirstOrThrow({ where: { e164: recipient } });
    await services.consent.removeSuppression(row.id, meta);
    const granted = new Date(Date.now() + 2000);
    await restoreConsent(target.id, granted);
    await services.aiCalls.sweepDnd(granted);
    expect(dnd.add).not.toHaveBeenCalled();
    expect(dnd.remove).not.toHaveBeenCalled();
    expect(remote.get(recipient)).toBe("Opted out directly with Sarvam");
  });

  it("protects a previously blocked number even if the provider reason matches our label", async () => {
    const target = await contact(recipient);
    remote.set(recipient, "Leadbase CRM opt-out");
    await services.consent.stopAll(target.id, "Local stop", meta);
    await services.aiCalls.sweepDnd(now);
    const row = await prisma.suppression.findFirstOrThrow({ where: { e164: recipient } });
    await services.consent.removeSuppression(row.id, meta);
    const granted = new Date(Date.now() + 2000);
    await restoreConsent(target.id, granted);
    await services.aiCalls.sweepDnd(granted);
    expect(dnd.remove).not.toHaveBeenCalled();
    expect(remote.has(recipient)).toBe(true);
  });

  it("repairs a missing remote block after a restart and preserves a provider-side edit", async () => {
    const target = await contact(recipient);
    await services.consent.stopAll(target.id, "Stop outbound calls", meta);
    const start = new Date();
    await services.aiCalls.sweepDnd(start);
    remote.clear();
    const restarted = createServices(prisma, {
      integrations: { ...noIntegrations(), sarvamDnd: dnd },
      logger: silentLogger,
    });
    const afterDay = new Date(start.getTime() + 86_400_001);
    await restarted.aiCalls.sweepDnd(afterDay);
    expect(dnd.add).toHaveBeenCalledTimes(2);
    remote.set(recipient, "Direct request recorded by Sarvam");
    const block = await prisma.suppression.findFirstOrThrow({ where: { e164: recipient } });
    await restarted.consent.removeSuppression(block.id, meta);
    await restoreConsent(target.id, new Date(Date.now() + 2000));
    await restarted.aiCalls.sweepDnd(afterDay);
    expect(dnd.remove).not.toHaveBeenCalled();
    expect(remote.get(recipient)).toBe("Direct request recorded by Sarvam");
  });
});
