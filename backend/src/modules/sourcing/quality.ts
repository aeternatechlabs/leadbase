import type { Prisma, SourcingRun } from "@leadbase/db";
import type { CompanyResultRow, CompanySearchCounts } from "@leadbase/shared";
import { policy } from "./coverage.js";
import { rights } from "./research.js";
import { istDay } from "../whatsapp/rules.js";

const ratio = (n: number, d: number) => (d ? n / d : null);
export async function quality(
  db: Prisma.TransactionClient,
  runs: SourcingRun[],
  rows: CompanyResultRow[],
  counts: CompanySearchCounts,
  reviewMinutes: number,
) {
  const root = runs.find((r) => r.id === r.rootRunId);
  const prospects = await db.prospect.findMany({
    where: { runId: root?.id ?? "" },
    include: { events: true },
  });
  const firms = (...details: string[]) =>
    prospects.filter((x) => x.events.some((e) => e.detail && details.includes(e.detail))).length;
  const connections = firms(
    "interested",
    "not_interested",
    "booked",
    "callback",
    "send_info",
    "correct_business",
    "decision_maker",
    "wrong_number",
    "do_not_contact",
  );
  const correctBusiness = firms("correct_business", "decision_maker");
  const confirmed = counts.eligible + counts.released;
  const histogram = (key: "type" | "network") => {
    const bins: Record<string, number> = {};
    for (const row of rows)
      for (const val of new Set(row.phones.map((p) => p[key] ?? "unknown")))
        bins[val] = (bins[val] ?? 0) + 1;
    return bins;
  };
  const territories = new Set(runs.filter((r) => r.stage === "discovery").map((r) => r.area));
  const territoryFor = (run: SourcingRun) => {
    if (run.stage === "discovery") return run.area;
    const selected = new Set(run.selectedIds);
    const origins = new Set(
      rows
        .filter((row) => selected.has(row.id))
        .flatMap((row) => row.evidence.map((fact) => fact.runId)),
    );
    const areas = new Set(
      runs.filter((r) => r.stage === "discovery" && origins.has(r.id)).map((r) => r.area),
    );
    return [...(areas.size ? areas : territories)].join(", ");
  };
  const attribution = runs.map((r) => ({
    source: r.provider,
    stage: r.stage,
    territory: territoryFor(r),
    physical: r.cursor,
    diagnostics: r.diagnosticRows,
    reasons: r.rejectionCounts,
    chargedMicro: r.chargedMicroUsd,
    heldMicro: r.chargedMicroUsd === null ? r.ledgerMicroUsd : 0,
  }));
  const a = await rights(db),
    p = await policy(db);
  const month = istDay(root?.createdAt ?? new Date()).slice(0, 7);
  const calendar = await db.sourcingRun.findMany({
    where: { createdAt: { gte: new Date(month + "-01T00:00:00+05:30") } },
    select: { createdAt: true, trigger: true, stage: true, ledgerMicroUsd: true },
  });
  const monthly = calendar.filter((x) => istDay(x.createdAt).startsWith(month));
  const directoryJobs = monthly.filter((r) => r.trigger === "directory_import").length;
  const billed = monthly
    .filter((r) => r.trigger !== "directory_import" && r.stage !== "verification")
    .reduce((n, r) => n + r.ledgerMicroUsd, 0);
  const actor = runs
    .filter((r) => r.stage !== "verification")
    .reduce((n, r) => n + r.ledgerMicroUsd, 0);
  const network = runs
    .filter((r) => r.stage === "verification")
    .reduce((n, r) => n + r.ledgerMicroUsd, 0);
  const allocated =
    (p.subscription + Math.max(0, billed / 1e6 - p.credits)) * (ratio(actor, billed) ?? 0);
  const recurring =
    root?.trigger === "directory_import"
      ? (a?.directoryMonthlyInr ?? 0) / Math.max(1, directoryJobs)
      : 0;
  const reviewInr = (reviewMinutes * (a?.reviewHourlyInr ?? 0)) / 60;
  const totalInr =
    Math.ceil(
      ((allocated + network / 1e6) * p.fx * (1 + p.tax / 100) * (1 + p.buffer / 100) +
        recurring +
        reviewInr) *
        100,
    ) / 100;
  return {
    attribution,
    phoneTypes: histogram("type"),
    network: histogram("network"),
    association: rows.filter((r) => r.phones.some((p) => p.verification === "confirmed")).length,
    confirmed,
    qualifiedYield: ratio(confirmed, counts.physical - counts.diagnostics),
    connections,
    correctBusiness,
    decisionMaker: firms("decision_maker"),
    wrongNumber: firms("wrong_number"),
    interested: firms("interested"),
    appointments: firms("booked"),
    conversions: prospects.filter((p) => p.convertedLeadId).length,
    assigned: prospects.filter((p) => p.events.some((e) => e.kind === "assigned")).length,
    reviewMinutes,
    reviewInr,
    totalInr,
    provisional: runs.some((r) => !r.chargeCheckedAt),
    perConfirmed: ratio(totalInr, confirmed),
    perCorrectBusiness: ratio(totalInr, correctBusiness),
  };
}
