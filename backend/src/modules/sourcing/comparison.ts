import type { PrismaClient, Prisma } from "@leadbase/db";
import { parseBand } from "@leadbase/shared";
import { evaluate, norm, type Snapshot, type Facts } from "./strict.js";
import { policy, roster } from "./coverage.js";
import type { SourcingSettings } from "../settings/schema.js";

export async function comparison(
  db: PrismaClient,
  scope: Prisma.SavedSearchWhereInput,
  settings: SourcingSettings,
  now: Date,
) {
  const runs = await db.sourcingRun.findMany({
    where: { kind: "strict_v1", versionId: { not: null }, search: scope },
    orderBy: { createdAt: "desc" },
  });
  const segments = new Map(
    (
      await db.searchSegment.findMany({ where: { id: { in: runs.map((r) => r.segmentId ?? "") } } })
    ).map((s) => [s.id, s]),
  );
  const versions = new Map(
    (
      await db.searchVersion.findMany({ where: { id: { in: runs.map((r) => r.versionId ?? "") } } })
    ).map((s) => [s.id, s.snapshot as unknown as Snapshot]),
  );
  const rules = await policy(db);
  const results = [];
  for (const [versionId, v] of versions) {
    const c = v.config;
    for (const t of v.areas) {
      const subset = runs.filter(
        (r) => r.versionId === versionId && segments.get(r.segmentId ?? "")?.territoryId === t.id,
      );
      if (!subset.length) continue;
      const leads = subset.filter((r) => r.provider !== "maps");
      const rows = await db.sourcingCandidate.findMany({
        where: { runId: { in: leads.map((x) => x.id) } },
      });
      const verifications = await db.candidateVerification.findMany({
        where: { candidateId: { in: rows.map((x) => x.id) } },
        orderBy: { createdAt: "desc" },
      });
      const cost = subset.every((r) => r.chargedMicroUsd !== null)
        ? subset.reduce((a, r) => a + (r.chargedMicroUsd ?? 0), 0) / 1e6
        : null;
      const requested = leads.reduce((a, r) => a + r.requested, 0);
      const employers = new Set<string>(),
        confirmed = new Set<string>(),
        routable = new Set<string>();
      let named = 0,
        role = 0,
        geo = 0,
        size = 0,
        mobile = 0,
        duplicates = 0,
        suppressed = 0,
        wrong = 0,
        checked = 0;
      const primary: Record<string, number> = {};
      const active = rules.territories.find((a) => a.active && a.id === t.id);
      const seen = new Set<string>();
      for (const row of rows) {
        const f = row.facts as unknown as Facts;
        const reason = row.state === "expired" ? "EXPIRED" : (row.reasons[0] ?? row.decision);
        primary[reason] = (primary[reason] ?? 0) + 1;
        if (!f.company) continue;
        const run = leads.find((x) => x.id === row.runId);
        const seg = segments.get(run?.segmentId ?? "");
        const band = parseBand(seg?.band);
        if (!seg || !band) continue;
        const report = evaluate(f, v, t, band, seg.industry);
        const ok = (prefix: string) => !report.reasons.some((x) => x.startsWith(prefix));
        if (ok("NAME")) named++;
        if (ok("ROLE")) role++;
        if (ok("COMPANY_GEO")) geo++;
        if (ok("SIZE")) size++;
        if (f.mobile && !f.shared) mobile++;
        const employer = f.domain || norm(f.company);
        if (seen.has(employer) || row.reasons.includes("DUPLICATE")) duplicates++;
        seen.add(employer);
        if (row.state === "suppressed") suppressed++;
        if (
          row.reasons.some((x) => ["SHARED_PHONE", "IDENTITY_CONFLICT", "wrong_number"].includes(x))
        )
          wrong++;
        if (report.decision !== "FAIL") checked++;
        if (row.decision !== "PASS" || row.expiresAt <= now || run?.status !== "succeeded")
          continue;
        employers.add(employer);
        const proof = verifications.find((x) => x.candidateId === row.id);
        if (!proof || !row.reasons.includes("CONFIRMED")) continue;
        confirmed.add(employer);
        if (
          active &&
          (
            await roster(
              db,
              c,
              active,
              v.line,
              settings,
              now,
              (proof.evidence as { language: string | null }).language,
            )
          ).length
        )
          routable.add(employer);
      }
      results.push({
        versionId,
        provider: c.provider,
        combined: c.combined,
        city: t.city,
        requested,
        returned: rows.length,
        remaining: Math.max(0, requested - employers.size),
        eligible: employers.size,
        confirmed: confirmed.size,
        routable: routable.size,
        checked,
        named,
        role,
        geo,
        size,
        mobile,
        duplicates,
        suppressed,
        wrong,
        primary,
        cost,
        perQualified: cost !== null && employers.size ? cost / employers.size : null,
        perUsable: cost !== null && routable.size ? cost / routable.size : null,
        final: subset.every((x) => x.chargeCheckedAt !== null),
        held: subset.reduce((a, r) => a + r.ledgerMicroUsd, 0) / 1e6,
      });
    }
  }
  return results;
}
