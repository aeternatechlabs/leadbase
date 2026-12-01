-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "callerId" TEXT,
ADD COLUMN     "hangupCause" TEXT,
ADD COLUMN     "prospectId" TEXT;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "businessLineId" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "prospectId" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "businessLineIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dailyLimitOverride" INTEGER,
ADD COLUMN     "sourcingPaused" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "business_lines" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stages" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "business_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_searches" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "actor" TEXT NOT NULL DEFAULT 'compass/crawler-google-places',
    "searchTerms" TEXT[],
    "categories" TEXT[],
    "areas" TEXT[],
    "website" TEXT NOT NULL DEFAULT 'all',
    "maxPlaces" INTEGER NOT NULL,
    "skipClosed" BOOLEAN NOT NULL DEFAULT true,
    "minRating" DOUBLE PRECISION,
    "enrichmentRecords" INTEGER NOT NULL DEFAULT 0,
    "schedule" TEXT NOT NULL DEFAULT 'off',
    "scheduleDay" INTEGER NOT NULL DEFAULT 1,
    "lastScheduledDay" TEXT,
    "nextAreaIndex" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_searches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sourcing_runs" (
    "id" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "area" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'starting',
    "providerRunId" TEXT,
    "datasetId" TEXT,
    "estimateMicroUsd" INTEGER NOT NULL,
    "capMicroUsd" INTEGER NOT NULL,
    "chargedMicroUsd" INTEGER,
    "ledgerMicroUsd" INTEGER NOT NULL DEFAULT 0,
    "placesFound" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "existingContact" INTEGER NOT NULL DEFAULT 0,
    "closedDropped" INTEGER NOT NULL DEFAULT 0,
    "suppressed" INTEGER NOT NULL DEFAULT 0,
    "noPhone" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedById" TEXT,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sourcing_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospects" (
    "id" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "searchId" TEXT,
    "runId" TEXT,
    "placeId" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "categories" TEXT[],
    "phoneRaw" TEXT,
    "e164" TEXT,
    "website" TEXT,
    "domain" TEXT,
    "address" TEXT,
    "area" TEXT,
    "pincode" TEXT,
    "rating" DOUBLE PRECISION,
    "reviewCount" INTEGER,
    "mapsUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pool',
    "lastOutcome" TEXT,
    "closedReason" TEXT,
    "ownerId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "assignedBy" TEXT,
    "previousOwnerIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "recycled" BOOLEAN NOT NULL DEFAULT false,
    "unansweredAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastActivityAt" TIMESTAMP(3),
    "firstCallAt" TIMESTAMP(3),
    "qualifiedAt" TIMESTAMP(3),
    "convertedContactId" TEXT,
    "convertedLeadId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prospects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prospect_events" (
    "id" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "userId" TEXT,
    "actorId" TEXT,
    "kind" TEXT NOT NULL,
    "detail" TEXT,
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prospect_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "business_lines_name_key" ON "business_lines"("name");

-- CreateIndex
CREATE UNIQUE INDEX "sourcing_runs_providerRunId_key" ON "sourcing_runs"("providerRunId");

-- CreateIndex
CREATE INDEX "sourcing_runs_searchId_createdAt_idx" ON "sourcing_runs"("searchId", "createdAt");

-- CreateIndex
CREATE INDEX "sourcing_runs_status_idx" ON "sourcing_runs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "prospects_placeId_key" ON "prospects"("placeId");

-- CreateIndex
CREATE INDEX "prospects_status_businessLineId_idx" ON "prospects"("status", "businessLineId");

-- CreateIndex
CREATE INDEX "prospects_ownerId_status_idx" ON "prospects"("ownerId", "status");

-- CreateIndex
CREATE INDEX "prospects_e164_idx" ON "prospects"("e164");

-- CreateIndex
CREATE INDEX "prospects_domain_idx" ON "prospects"("domain");

-- CreateIndex
CREATE INDEX "prospects_createdAt_idx" ON "prospects"("createdAt");

-- CreateIndex
CREATE INDEX "prospect_events_userId_kind_createdAt_idx" ON "prospect_events"("userId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "prospect_events_prospectId_idx" ON "prospect_events"("prospectId");

-- CreateIndex
CREATE INDEX "calls_prospectId_idx" ON "calls"("prospectId");

-- CreateIndex
CREATE INDEX "leads_businessLineId_idx" ON "leads"("businessLineId");

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_businessLineId_fkey" FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_searches" ADD CONSTRAINT "saved_searches_businessLineId_fkey" FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sourcing_runs" ADD CONSTRAINT "sourcing_runs_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "saved_searches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_businessLineId_fkey" FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_searchId_fkey" FOREIGN KEY ("searchId") REFERENCES "saved_searches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_runId_fkey" FOREIGN KEY ("runId") REFERENCES "sourcing_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospects" ADD CONSTRAINT "prospects_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prospect_events" ADD CONSTRAINT "prospect_events_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Phase 8A seed (owner decision, 1 Dec 2026): the two default business lines with their stages,
-- and the new sourcing permissions on the existing system roles. Roles seeded before this
-- migration keep their edits; only missing rows are added.
INSERT INTO "business_lines" ("id", "name", "stages", "sortOrder", "updatedAt") VALUES
  ('bl_tech_services', 'Tech Labs services', '[{"key":"new","label":"New","kind":"open"},{"key":"contacted","label":"Contacted","kind":"open"},{"key":"qualified","label":"Qualified","kind":"open"},{"key":"discovery_booked","label":"Discovery booked","kind":"open"},{"key":"proposal_sent","label":"Proposal sent","kind":"open"},{"key":"won","label":"Won","kind":"won"},{"key":"lost","label":"Lost","kind":"lost"},{"key":"nurture","label":"Nurture","kind":"open"},{"key":"do_not_contact","label":"Do not contact","kind":"lost"}]', 0, CURRENT_TIMESTAMP),
  ('bl_study_abroad', 'Study abroad (UniCompass)', '[{"key":"new","label":"New","kind":"open"},{"key":"contacted","label":"Contacted","kind":"open"},{"key":"counselling_booked","label":"Counselling booked","kind":"open"},{"key":"application","label":"Application","kind":"open"},{"key":"offer","label":"Offer","kind":"open"},{"key":"visa","label":"Visa","kind":"open"},{"key":"enrolled","label":"Enrolled","kind":"won"},{"key":"lost","label":"Lost","kind":"lost"}]', 1, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

UPDATE "leads" SET "businessLineId" = 'bl_tech_services' WHERE "businessLineId" IS NULL;

INSERT INTO "role_permissions" ("id", "roleId", "permission", "scope", "updatedAt")
SELECT 'rp_' || md5(r."id" || p.permission), r."id", p.permission, 'all'::"Scope", CURRENT_TIMESTAMP
FROM "roles" r
JOIN (VALUES
  ('Admin', 'sourcing.manage'), ('Admin', 'sourcing.work'), ('Admin', 'sourcing.settings'),
  ('Manager', 'sourcing.manage'), ('Manager', 'sourcing.work'),
  ('Lead gen agent', 'sourcing.work')
) AS p(role, permission) ON p.role = r."name"
WHERE r."system" = true
ON CONFLICT ("roleId", "permission") DO NOTHING;
