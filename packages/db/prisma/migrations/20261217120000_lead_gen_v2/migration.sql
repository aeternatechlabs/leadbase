-- Lead generation v2: additive only (blueprint 17 Dec 2026).
-- Preserves all existing searches, runs, prospects, billing and audit rows.

-- Explicit search kind on saved searches; backfill versioned rows as strict.
ALTER TABLE "saved_searches" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'maps_v1';
UPDATE "saved_searches" SET "kind" = 'strict_v1' WHERE "versionId" IS NOT NULL;

-- Typed run outcomes and v2 job fields.
ALTER TABLE "sourcing_runs" ADD COLUMN "kind" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "outcome" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "outcomeNote" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "diagnosticRows" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sourcing_runs" ADD COLUMN "deliveredRows" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sourcing_runs" ADD COLUMN "excluded" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sourcing_runs" ADD COLUMN "stage" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "ordinal" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "sourcing_runs" ADD COLUMN "parentRunId" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "jobKey" TEXT;
ALTER TABLE "sourcing_runs" ADD COLUMN "rootRunId" TEXT;
CREATE UNIQUE INDEX "sourcing_runs_jobKey_key" ON "sourcing_runs"("jobKey");
UPDATE "sourcing_runs" SET "kind" = CASE WHEN "versionId" IS NOT NULL THEN 'strict_v1' ELSE 'maps_v1' END WHERE "kind" IS NULL;

-- Batches: one user action; segment is legacy-only.
ALTER TABLE "SourcingBatch" ALTER COLUMN "segmentId" DROP NOT NULL;
ALTER TABLE "SourcingBatch" ADD COLUMN "rootRunId" TEXT;
ALTER TABLE "SourcingBatch" ADD COLUMN "requestKey" TEXT;
ALTER TABLE "SourcingBatch" ADD COLUMN "requestHash" TEXT;
ALTER TABLE "SourcingBatch" ADD COLUMN "quote" JSONB;
ALTER TABLE "SourcingBatch" ADD COLUMN "state" TEXT NOT NULL DEFAULT 'planned';
ALTER TABLE "SourcingBatch" ADD COLUMN "summary" JSONB;
ALTER TABLE "SourcingBatch" ADD COLUMN "createdById" TEXT;
ALTER TABLE "SourcingBatch" ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE UNIQUE INDEX "sourcing_batches_requestKey_key" ON "SourcingBatch"("requestKey");

-- Release snapshot links on candidates.
ALTER TABLE "SourcingCandidate" ADD COLUMN "resultId" TEXT;
ALTER TABLE "SourcingCandidate" ADD COLUMN "phoneId" TEXT;

-- Company results, people, phones, provenance and corrections.
CREATE TABLE "sourcing_company_results" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "companyKey" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "domain" TEXT,
    "website" TEXT,
    "websiteEvidence" TEXT NOT NULL DEFAULT 'unknown',
    "locations" JSONB NOT NULL DEFAULT '[]',
    "listingIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sizeLow" INTEGER,
    "sizeHigh" INTEGER,
    "sizeEvidence" TEXT,
    "matchState" TEXT NOT NULL DEFAULT 'match',
    "reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "sourceRefs" JSONB NOT NULL DEFAULT '[]',
    "existingCompanyId" TEXT,
    "existingProspectIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "revision" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sourcing_company_results_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_company_results_batchId_companyKey_key" ON "sourcing_company_results"("batchId", "companyKey");
CREATE INDEX "sourcing_company_results_batchId_matchState_idx" ON "sourcing_company_results"("batchId", "matchState");
CREATE INDEX "sourcing_company_results_expiresAt_idx" ON "sourcing_company_results"("expiresAt");

CREATE TABLE "sourcing_people" (
    "id" TEXT NOT NULL,
    "resultId" TEXT NOT NULL,
    "name" TEXT,
    "role" TEXT,
    "employerEvidence" TEXT NOT NULL DEFAULT 'reported',
    "sourceIdentity" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sourcing_people_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sourcing_people_resultId_idx" ON "sourcing_people"("resultId");
ALTER TABLE "sourcing_people" ADD CONSTRAINT "sourcing_people_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "sourcing_company_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sourcing_phones" (
    "id" TEXT NOT NULL,
    "resultId" TEXT NOT NULL,
    "personId" TEXT,
    "phoneKey" TEXT NOT NULL,
    "raw" TEXT,
    "e164" TEXT,
    "phoneType" TEXT,
    "attribution" TEXT NOT NULL DEFAULT 'unknown',
    "source" TEXT,
    "observedAt" TIMESTAMP(3),
    "verification" TEXT NOT NULL DEFAULT 'reported',
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sourcing_phones_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_phones_resultId_phoneKey_key" ON "sourcing_phones"("resultId", "phoneKey");
CREATE INDEX "sourcing_phones_e164_idx" ON "sourcing_phones"("e164");
CREATE INDEX "sourcing_phones_resultId_idx" ON "sourcing_phones"("resultId");
ALTER TABLE "sourcing_phones" ADD CONSTRAINT "sourcing_phones_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "sourcing_company_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sourcing_phones" ADD CONSTRAINT "sourcing_phones_personId_fkey" FOREIGN KEY ("personId") REFERENCES "sourcing_people"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "sourcing_observations" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "rowIndex" INTEGER NOT NULL,
    "itemIndex" INTEGER NOT NULL DEFAULT 0,
    "resultId" TEXT,
    "kind" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sourcing_observations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_observations_runId_rowIndex_itemIndex_key" ON "sourcing_observations"("runId", "rowIndex", "itemIndex");
CREATE INDEX "sourcing_observations_resultId_idx" ON "sourcing_observations"("resultId");

-- Organisation contacts for company-only v2 conversions.
ALTER TABLE "contacts" ADD COLUMN "isOrganization" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "sourcing_evidence_corrections" (
    "id" TEXT NOT NULL,
    "resultId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "targetId" TEXT,
    "evidence" TEXT NOT NULL,
    "note" TEXT,
    "effective" TEXT,
    "reviewer" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "sourcing_evidence_corrections_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "sourcing_evidence_corrections_resultId_createdAt_idx" ON "sourcing_evidence_corrections"("resultId", "createdAt");
