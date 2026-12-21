-- Campaign plans, segments and leases (docs/LEADBASE-UNIFIED-WORKFLOW.md §6, §9 phase 2/5).
-- Forward-only additive migration: no existing table, row, ID, snapshot or setting is changed.

CREATE TABLE "sourcing_campaign_plans" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "teamId" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'assisted',
    "status" TEXT NOT NULL DEFAULT 'draft',
    "savedSearchId" TEXT,
    "versionId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'apify',
    "maxListingsPerBatch" INTEGER NOT NULL DEFAULT 20,
    "maxPaidBatchesPerDay" INTEGER NOT NULL DEFAULT 1,
    "dailyBudgetMicroUsd" INTEGER,
    "monthlyBudgetMicroUsd" INTEGER,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "schedule" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sourcing_campaign_plans_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sourcing_campaign_plans_businessLineId_status_idx"
    ON "sourcing_campaign_plans"("businessLineId", "status");
CREATE INDEX "sourcing_campaign_plans_status_mode_idx"
    ON "sourcing_campaign_plans"("status", "mode");

CREATE TABLE "sourcing_campaign_segments" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "pairKey" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "pincode" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "held" BOOLEAN NOT NULL DEFAULT false,
    "holdReason" TEXT,
    "lastSearchedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sourcing_campaign_segments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sourcing_campaign_segments_planId_pairKey_key"
    ON "sourcing_campaign_segments"("planId", "pairKey");
CREATE INDEX "sourcing_campaign_segments_planId_enabled_idx"
    ON "sourcing_campaign_segments"("planId", "enabled");

ALTER TABLE "sourcing_campaign_segments"
    ADD CONSTRAINT "sourcing_campaign_segments_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "sourcing_campaign_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sourcing_campaign_leases" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "workingDate" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "slot" INTEGER NOT NULL,
    "pairId" TEXT NOT NULL,
    "orderKey" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'reserved',
    "amountMicroUsd" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "providerRunId" TEXT,
    "providerOrderId" TEXT,
    "quoteFingerprint" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "sourcing_campaign_leases_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "sourcing_campaign_leases_orderKey_key"
    ON "sourcing_campaign_leases"("orderKey");
CREATE INDEX "sourcing_campaign_leases_planId_workingDate_idx"
    ON "sourcing_campaign_leases"("planId", "workingDate");
CREATE INDEX "sourcing_campaign_leases_state_expiresAt_idx"
    ON "sourcing_campaign_leases"("state", "expiresAt");

ALTER TABLE "sourcing_campaign_leases"
    ADD CONSTRAINT "sourcing_campaign_leases_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "sourcing_campaign_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;
