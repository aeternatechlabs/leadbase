import { z } from "zod";
import type { PrismaClient } from "@leadbase/db";
import type { ApifyLimits } from "../../integrations/apify.js";
import {
  allowedSource,
  canCheck,
  conflictOf,
  day,
  digest,
  rights,
  sharedNumber,
  statuses,
  type NetworkAdapter,
} from "./research.js";
import { block, policy } from "./coverage.js";
import { allowance, issued, quote } from "./pricing.js";
import { rolloutOf } from "./company.js";
import { istDay } from "../whatsapp/rules.js";

const input = z.object({
  phoneId: z.string().min(1),
  revision: z.number().int().positive(),
  quoteFingerprint: z.string().min(16).optional(),
});
export async function checkPhone(
  db: PrismaClient,
  api: NetworkAdapter | undefined,
  body: unknown,
  batchId: string,
  user: string,
  real: ApifyLimits | null,
  monthly: number,
  spent: (tx: Parameters<typeof policy>[0]) => Promise<number>,
  scheduled = false,
) {
  if (!api) block("Mobile verification is disabled.");
  const request = input.parse(body);
  const now = new Date();
  const plan = await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
    const a = await rights(tx);
    if (!a?.network || !(await policy(tx)).enabled || !(await rolloutOf(tx)).discovery)
      block("Network checks require approval.");
    const phone = await tx.sourcingPhone.findUnique({
      where: { id: request.phoneId },
      include: { result: { include: { phones: true } } },
    });
    if (!phone?.e164 || !canCheck(phone, api, now)) block("Not a supported mobile or recheck.");
    const r = phone.result;
    if (
      r.batchId !== batchId ||
      r.revision !== request.revision ||
      r.matchState !== "match" ||
      r.expiresAt <= now ||
      !(await allowedSource(tx, r, phone)) ||
      (await conflictOf(tx, r)) ||
      (await sharedNumber(tx, r, phone.e164, now))
    )
      block("Number held. Reload the company.");
    const key = digest("network:" + phone.e164 + ":" + String(phone.attempts));
    if (await tx.sourcingPurchase.findFirst({ where: { key, expiresAt: { gt: now } } }))
      block("Already checked or pending.");
    const hold = a.networkMicro;
    if (api.unitMicro !== undefined && api.unitMicro !== hold)
      block("Review the mobile verification rate.");
    const funds = await allowance(tx, now, real, await spent(tx), monthly, hold, true);
    if (funds.blockers.length) block(funds.blockers[0] ?? "Unavailable");
    const fingerprint = quote(issued(now, request.quoteFingerprint), {
      key,
      hold,
      user,
      provider: api.provider,
      id: phone.id,
      revision: r.revision,
      card: funds.card,
    });
    const preview = {
      quoteFingerprint: fingerprint,
      maximumMicroUsd: hold,
      maximumInr: funds.maximumInr,
      provider: api.provider,
    };
    if (!request.quoteFingerprint) return { preview };
    if (fingerprint !== request.quoteFingerprint) block("Check price or selection changed.");
    const batch = await tx.sourcingBatch.findUniqueOrThrow({ where: { id: batchId } });
    if (batch.state === "archived") block("Search archived.");
    if (scheduled) {
      const terms = batch.quote as {
        verification?: { limit: number; provider: string; unit: number };
        card?: string;
      };
      if (
        batch.state !== "checking" ||
        !terms.verification ||
        terms.verification.provider !== api.provider ||
        terms.verification.unit !== hold ||
        terms.card !== funds.card ||
        phone.attempts !== 0 ||
        (await tx.sourcingRun.count({ where: { batchId, stage: "verification" } })) >=
          terms.verification.limit
      )
        block("Verification plan changed.");
    }
    const version = await tx.searchVersion.findUniqueOrThrow({ where: { id: batch.versionId } });
    const search = await tx.savedSearch.findUniqueOrThrow({
      where: { id: version.searchId },
      include: { businessLine: true },
    });
    if (
      search.paused ||
      !search.businessLine.active ||
      search.businessLine.websiteRule !== (version.snapshot as { websiteRule: string }).websiteRule
    )
      block("Line rules changed.");
    const run = await tx.sourcingRun.create({
      data: {
        batchId,
        versionId: version.id,
        rootRunId: batch.rootRunId,
        kind: "company_v2",
        stage: "verification",
        provider: api.provider,
        selectedIds: [r.id],
        trigger: "mobile_check",
        area: "Mobile status",
        requested: 1,
        searchId: search.id,
        status: "uncertain",
        startedById: user,
        estimateMicroUsd: hold,
        ledgerMicroUsd: hold,
        capMicroUsd: hold,
      },
    });
    const data = { runId: run.id, expiresAt: new Date(Math.min(+r.expiresAt, +now + 7 * day)) };
    await tx.sourcingPurchase.upsert({ where: { key }, create: { key, ...data }, update: data });
    const bucket = { provider: "sourcing_network", day: istDay(now) };
    await tx.budgetLedger.upsert({
      where: { provider_day: bucket },
      create: { ...bucket, amount: hold },
      update: { amount: { increment: hold } },
    });
    return { preview, run, number: phone.e164, bucket, key };
  });
  if (!plan.run) return plan.preview;
  const { run, number, bucket, key } = plan;
  let state = "timeout",
    actual = run.capMicroUsd,
    known = false;
  try {
    const response = await api.check(number, key);
    if (
      Number.isSafeInteger(response.chargedMicro) &&
      response.chargedMicro >= 0 &&
      response.chargedMicro <= run.capMicroUsd
    ) {
      state = z.enum(statuses).catch("unknown").parse(response.status);
      actual = response.chargedMicro;
      known = true;
    }
  } catch {
    /* Never retry an ambiguous purchase. */
  }
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
    await tx.sourcingRun.update({
      where: { id: run.id, status: "uncertain" },
      data: {
        status: known ? "succeeded" : "uncertain",
        outcome: state,
        finishedAt: known ? now : null,
        chargedMicroUsd: known ? actual : null,
        ledgerMicroUsd: actual,
        chargeCheckedAt: known ? now : null,
      },
    });
    await tx.budgetLedger.update({
      where: { provider_day: bucket },
      data: { amount: { increment: actual - run.capMicroUsd } },
    });
    await tx.sourcingPhone.updateMany({
      where: { id: request.phoneId, e164: number, expiresAt: { gt: now } },
      data: {
        network: state,
        networkProvider: api.provider,
        checkedAt: now,
        validUntil: new Date(+now + 7 * day),
        attempts: { increment: 1 },
      },
    });
    await tx.sourcingCompanyResult.updateMany({
      where: { id: { in: run.selectedIds } },
      data: { revision: { increment: 1 } },
    });
  });
  return { ...plan.preview, status: state };
}
