-- Sourcing and calling flow (owner decisions, 4 Dec 2026). Additive only, so the previous release
-- still runs against this schema if a deploy rolls back (§15): new nullable columns or columns with
-- defaults, one new table, and the place-ID uniqueness narrowed from all prospects to one line.

-- A place may be a prospect once per business line (a shop that said no to Tech Labs can still be
-- a PagarBook prospect). The previous release still finds it by place ID before creating, so it
-- keeps working with the narrower index.
DROP INDEX "prospects_placeId_key";
CREATE INDEX "prospects_placeId_idx" ON "prospects"("placeId");
CREATE UNIQUE INDEX "prospects_businessLineId_placeId_key" ON "prospects"("businessLineId", "placeId");

-- The business lines a person works once they accept their invite.
ALTER TABLE "invites" ADD COLUMN "businessLineIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- The reason picked with "Not interested" and the next step picked with "Interested".
ALTER TABLE "calls" ADD COLUMN "nextStep" TEXT,
ADD COLUMN "outcomeReason" TEXT;

-- Each line's reasons for "Not interested", editable by admins.
ALTER TABLE "business_lines" ADD COLUMN "lostReasons" TEXT[] DEFAULT ARRAY['Not required', 'Company too small', 'Uses another product', 'Price', 'Other']::TEXT[];

-- Places to search for in one run, split across the terms. Null keeps maxPlaces per term.
ALTER TABLE "saved_searches" ADD COLUMN "totalPlaces" INTEGER;

-- Review of "Run now" results, the website check at import, and the settled Apify charge.
ALTER TABLE "sourcing_runs" ADD COLUMN "chargeCheckedAt" TIMESTAMP(3),
ADD COLUMN "review" TEXT,
ADD COLUMN "reviewedAt" TIMESTAMP(3),
ADD COLUMN "reviewedById" TEXT,
ADD COLUMN "websiteDropped" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "prospects" ADD COLUMN "lostReason" TEXT,
ADD COLUMN "phoneType" TEXT;

-- Every place a run returned and what the import did with it.
CREATE TABLE "sourcing_run_places" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "placeId" TEXT,
    "name" TEXT NOT NULL,
    "e164" TEXT,
    "website" TEXT,
    "category" TEXT,
    "decision" TEXT NOT NULL,
    "matchedOn" TEXT,
    "prospectId" TEXT,
    "contactId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sourcing_run_places_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sourcing_run_places_runId_decision_idx" ON "sourcing_run_places"("runId", "decision");
ALTER TABLE "sourcing_run_places" ADD CONSTRAINT "sourcing_run_places_runId_fkey" FOREIGN KEY ("runId") REFERENCES "sourcing_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------- One-time data fixes (safe to run again) ----------

-- A rescheduled callback used to leave the earlier task open: keep only the latest open task of
-- each prospect.
UPDATE "tasks" t
SET "status" = 'done', "completedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
WHERE t."prospectId" IS NOT NULL
  AND t."status" = 'open'
  AND EXISTS (
    SELECT 1 FROM "tasks" n
    WHERE n."prospectId" = t."prospectId"
      AND n."status" = 'open'
      AND (n."createdAt" > t."createdAt" OR (n."createdAt" = t."createdAt" AND n."id" > t."id"))
  );

-- An open follow-up now always has a task, so it is never recycled away from its agent. Interested
-- and Booked prospects saved before this release get a follow-up task due now.
INSERT INTO "tasks" ("id", "type", "title", "dueAt", "assigneeId", "status", "prospectId", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, 'follow_up', LEFT('Follow up ' || p."name", 200), CURRENT_TIMESTAMP,
       p."ownerId", 'open', p."id", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "prospects" p
WHERE p."status" = 'follow_up'
  AND p."ownerId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "tasks" t WHERE t."prospectId" = p."id" AND t."status" = 'open');
