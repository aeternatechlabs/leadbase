-- Lead generation ready-to-ship fixes (owner decisions, 11 Dec 2026, docs/fixes/lead-gen-ready.md).
-- Data fixes only; no schema change.

-- D1: places with no phone are not stored as prospects. Delete the no-phone prospects with no
-- history (no event, task or call, never converted). Those with history are kept.
DELETE FROM "prospects" p
  WHERE p."e164" IS NULL
    AND p."convertedLeadId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "prospect_events" e WHERE e."prospectId" = p."id")
    AND NOT EXISTS (SELECT 1 FROM "tasks" t WHERE t."prospectId" = p."id")
    AND NOT EXISTS (SELECT 1 FROM "calls" c WHERE c."prospectId" = p."id");

-- The run review page lists those places as "Skipped: no phone".
UPDATE "sourcing_run_places" SET "decision" = 'no_phone', "updatedAt" = CURRENT_TIMESTAMP
  WHERE "decision" = 'created' AND "e164" IS NULL;

-- A run's "created" no longer includes no-phone places, so older runs count the same way.
UPDATE "sourcing_runs" SET "created" = GREATEST("created" - "noPhone", 0)
  WHERE "noPhone" > 0;

-- D2: a line's website rule decides which places belong to it. A search on a line with rule
-- "with" or "without" takes that rule as its website option.
UPDATE "saved_searches" s SET "website" = l."websiteRule", "updatedAt" = CURRENT_TIMESTAMP
  FROM "business_lines" l
  WHERE s."businessLineId" = l."id"
    AND l."websiteRule" IN ('with', 'without')
    AND s."website" <> l."websiteRule";

-- §3.17: only a run that started can wait for review. A refused run, or a failed or timed-out
-- run that created nothing, has nothing to review.
UPDATE "sourcing_runs" SET "review" = NULL, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "review" IS NOT NULL
    AND ("status" = 'refused' OR ("status" IN ('failed', 'timed_out') AND "created" = 0));
