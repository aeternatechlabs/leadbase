import { z } from "zod";
import type { PrismaClient } from "@leadbase/db";
import {
  companySearchDraftSchema,
  employeeRangeSchema,
  normalizeCompanySearchDraft,
  type CompanySearchDraft,
} from "@leadbase/shared";
import { block, policy } from "./coverage.js";
import { ownSiteDomain, qualify, rolloutOf, stableStringify, upsertMapsResult } from "./company.js";
import { day, digest, rights, fresh } from "./research.js";
import { quote, issued } from "./pricing.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toE164 } from "../../lib/phone.js";

const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^=+@-]/)
  .refine((x) => !/[\p{Cc}]/u.test(x));
const rowSchema = z
  .strictObject({
    placeId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
    title: label,
    categoryName: label.optional(),
    industry: label.optional(),
    legalId: z
      .string()
      .regex(/^[a-zA-Z0-9]{8,24}$/)
      .optional(),
    scope: z.enum(["local", "hq"]),
    city: label,
    state: label,
    country: z.literal("IN"),
    pin: z
      .string()
      .regex(/^[1-9]\d{5}$/)
      .optional(),
    locality: label.optional(),
    address: label.optional(),
    size: employeeRangeSchema.optional(),
    confirmedSize: z.boolean().optional(),
    sizeReference: label.optional(),
    website: z
      .url({ protocol: /^https?$/ })
      .max(300)
      .nullable()
      .optional(),
    phone: z
      .string()
      .max(24)
      .regex(/^\+?[\d ()-]+$/)
      .refine((x) => !!toE164(x))
      .optional(),
    forwarding: z.boolean().optional(),
    permanentlyClosed: z.boolean().optional(),
    observedAt: z.iso.datetime(),
  })
  .refine((r) => !r.confirmedSize || !!r.sizeReference);
const intake = z.strictObject({
  source: label,
  draft: companySearchDraftSchema,
  rows: z.array(rowSchema).min(1).max(100),
  quoteFingerprint: z.string().min(16).optional(),
});
type Scope = {
  line: { id: string; name: string };
  rule: "any" | "with" | "without";
  teamId: string | null;
};
// Offline file adapter. Structured headcount and industry require separate sample and rights approval.
export async function directory(
  db: PrismaClient,
  user: string,
  body: unknown,
  context: (d: CompanySearchDraft) => Promise<Scope>,
  meta: AuditMeta,
) {
  const now = new Date();
  const a = await rights(db);
  if (
    !a?.directory ||
    !fresh(a.rateDate, now) ||
    !(await rolloutOf(db)).discovery ||
    z.object({ source: z.string() }).parse(body).source !== a.directory
  )
    block("Directory import is not authorized.");
  const { rows, draft: raw, source, quoteFingerprint } = intake.parse(body);
  const draft = normalizeCompanySearchDraft(raw);
  const { line, rule, teamId } = await context(draft);
  if (
    !teamId ||
    draft.locations.some((l) => l.country !== "IN") ||
    rows.length > (draft.rawLimit ?? draft.companyLimit)
  )
    block("Select a team and an Indian scope within the row ceiling.");
  if (
    rule !== "any" &&
    draft.filters.website !== "any" &&
    draft.filters.website !== (rule === "with" ? "listed" : "without")
  )
    block("Website rule conflicts with line.");
  if (
    !a.structured &&
    (draft.geography === "hq" ||
      draft.filters.employeeRanges.length ||
      draft.filters.industries.length ||
      rows.some((r) => r.size || r.industry))
  )
    block("Structured directory samples and geographic semantics require approval.");
  const p = await policy(db);
  const retention = Math.min(p.retentionDays, p.expiryDays, a.retentionDays);
  if (
    rows.some(
      (r) => Date.parse(r.observedAt) > +now || +now - Date.parse(r.observedAt) >= retention * day,
    )
  )
    block("Source evidence is expired or future dated.");
  const hash = digest(stableStringify({ source, rows, draft, teamId, line: line.id }));
  const key = "directory:" + hash;
  const ids = rows.map((r) => source + ":" + r.placeId);
  const prior = await db.sourcingCompanyResult.findMany({
    where: { listingIds: { hasSome: ids }, expiresAt: { gt: now } },
    select: { listingIds: true },
  });
  const seen = new Set(prior.flatMap((r) => r.listingIds));
  let duplicates = 0;
  const identities = new Set<string>();
  for (const row of rows) {
    if (qualify(row, draft, rule).excluded) continue;
    const id = source + ":" + row.placeId;
    const keys = [
      row.legalId?.toUpperCase(),
      row.website ? ownSiteDomain(row.website) : null,
      row.address,
    ]
      .filter(Boolean)
      .map((x) => row.title.toLowerCase() + "|" + String(x).toLowerCase());
    if (seen.has(id) || keys.some((k) => identities.has(k))) duplicates++;
    seen.add(id);
    keys.forEach((k) => identities.add(k));
  }
  const fingerprint = quote(issued(now, quoteFingerprint), { hash, rule, a, retention, user });
  const preview = {
    columns: [...new Set(rows.flatMap((r) => Object.keys(r)))],
    source,
    permission: a.approval,
    retention,
    sourceIds: ids,
    duplicates,
    excluded: rows.filter((r) => qualify(r, draft, rule).excluded).length,
    quoteFingerprint: fingerprint,
    subscriptionInr: a.directoryMonthlyInr,
    maximumMicroUsd: 0,
  };
  if (!quoteFingerprint) return preview;
  if (fingerprint !== quoteFingerprint) block("Preview the directory again.");
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
      if (
        stableStringify(await rights(tx)) !== stableStringify(a) ||
        !(await rolloutOf(tx)).discovery
      )
        block("Source rights changed.");
      const existing = await tx.sourcingBatch.findUnique({ where: { requestKey: key } });
      if (existing) return { rootRunId: existing.rootRunId, duplicate: true };
      const search = await tx.savedSearch.create({
        data: {
          kind: "company_v2",
          actor: source,
          strictTeamId: teamId,
          businessLineId: line.id,
          name: draft.terms.join(", ").slice(0, 120),
          areas: draft.locations.map((l) => l.city || l.state),
          categories: [],
          searchTerms: draft.terms,
          maxPlaces: rows.length,
          autoRefill: false,
          createdById: user,
        },
      });
      const version = await tx.searchVersion.create({
        data: {
          searchId: search.id,
          author: user,
          snapshot: {
            kind: "company_v2",
            draft,
            teamId,
            lineId: line.id,
            websiteRule: rule,
            effectiveWebsite:
              rule === "any" ? draft.filters.website : rule === "with" ? "listed" : "without",
            effectiveLimit: rows.length,
            requestedLimit: draft.companyLimit,
          },
        },
      });
      await tx.savedSearch.update({ where: { id: search.id }, data: { versionId: version.id } });
      const batch = await tx.sourcingBatch.create({
        data: {
          versionId: version.id,
          state: "completed",
          createdById: user,
          requestKey: key,
          requestHash: hash,
        },
      });
      const run = await tx.sourcingRun.create({
        data: {
          searchId: search.id,
          batchId: batch.id,
          versionId: version.id,
          kind: "company_v2",
          stage: "discovery",
          provider: source,
          trigger: "directory_import",
          area: search.areas.join(", "),
          status: "succeeded",
          requested: rows.length,
          cursor: rows.length,
          deliveredRows: rows.length,
          placesFound: rows.length,
          estimateMicroUsd: 0,
          capMicroUsd: 0,
          chargedMicroUsd: 0,
          finishedAt: now,
          chargeCheckedAt: now,
        },
      });
      const recovery = p.enabled && p.b2bsearch.approved && (await rolloutOf(tx)).enrichment;
      let repeated = 0,
        excluded = 0;
      const reasons: Record<string, number> = {};
      for (const [i, place] of rows.entries()) {
        const old = await tx.sourcingCompanyResult.findFirst({
          where: {
            batchId: { not: batch.id },
            listingIds: { has: source + ":" + place.placeId },
            expiresAt: { gt: now },
          },
        });
        if (old) {
          repeated++;
          continue;
        }
        const observedAt = new Date(place.observedAt);
        const result = await upsertMapsResult(tx, {
          batchId: batch.id,
          runId: run.id,
          row: i,
          place,
          draft,
          lineWebsite: rule,
          source,
          sourceKey: source,
          observedAt,
          expiresAt: new Date(+observedAt + retention * day),
          recovery,
        });
        if (result.duplicate) repeated++;
        if (result.reason) {
          excluded++;
          reasons[result.reason] = (reasons[result.reason] ?? 0) + 1;
        }
        if (result.resultId)
          await tx.sourcingObservation.create({
            data: {
              runId: run.id,
              rowIndex: i,
              itemIndex: 0,
              resultId: result.resultId,
              kind: result.decision,
            },
          });
      }
      await tx.sourcingRun.update({
        where: { id: run.id },
        data: {
          rootRunId: run.id,
          duplicates: repeated,
          excluded,
          rejectionCounts: reasons,
          outcome: "completed",
        },
      });
      await tx.sourcingBatch.update({ where: { id: batch.id }, data: { rootRunId: run.id } });
      await writeAudit(tx, {
        ...meta,
        action: "sourcing.directory_import",
        entity: "sourcing_batch",
        entityId: batch.id,
        after: { source, excluded, repeated },
      });
      return { rootRunId: run.id, duplicate: false };
    },
    { timeout: 30000 },
  );
}
