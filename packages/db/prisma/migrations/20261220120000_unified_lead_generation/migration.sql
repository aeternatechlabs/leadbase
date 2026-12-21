-- Unified lead generation (docs/LEADBASE-UNIFIED-WORKFLOW.md §9 phase 2).
-- Forward-only additive migration: no existing table, row, ID, snapshot or setting is changed.

-- Append-only ownership and work movement log. One row per affected scope per transition.
CREATE TABLE "prospect_movements" (
    "id" TEXT NOT NULL,
    "transitionId" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "actorId" TEXT,
    "responsibleId" TEXT,
    "fromOwnerId" TEXT,
    "toOwnerId" TEXT,
    "lineId" TEXT,
    "teamId" TEXT,
    "action" TEXT NOT NULL,
    "reason" TEXT,
    "assignmentId" TEXT,
    "runId" TEXT,
    "taskId" TEXT,
    "callId" TEXT,
    "leadId" TEXT,
    "idempotencyKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "policyVersion" TEXT NOT NULL,
    "data" JSONB,
    CONSTRAINT "prospect_movements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "prospect_movements_transitionId_prospectId_action_key"
    ON "prospect_movements"("transitionId", "prospectId", "action");
CREATE INDEX "prospect_movements_prospectId_occurredAt_idx"
    ON "prospect_movements"("prospectId", "occurredAt");
CREATE INDEX "prospect_movements_responsibleId_occurredAt_idx"
    ON "prospect_movements"("responsibleId", "occurredAt");
CREATE INDEX "prospect_movements_actorId_occurredAt_idx"
    ON "prospect_movements"("actorId", "occurredAt");
CREATE INDEX "prospect_movements_lineId_occurredAt_idx"
    ON "prospect_movements"("lineId", "occurredAt");
CREATE INDEX "prospect_movements_teamId_occurredAt_idx"
    ON "prospect_movements"("teamId", "occurredAt");
CREATE UNIQUE INDEX "prospect_movements_idempotencyKey_key"
    ON "prospect_movements"("idempotencyKey");

ALTER TABLE "prospect_movements"
    ADD CONSTRAINT "prospect_movements_prospectId_fkey"
    FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Ownership periods. At most one open period (endedAt IS NULL) per prospect, enforced in the DB.
CREATE TABLE "prospect_assignments" (
    "id" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "teamId" TEXT,
    "method" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "transitionInId" TEXT,
    "transitionOutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_assignments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "prospect_assignments_prospectId_startedAt_idx"
    ON "prospect_assignments"("prospectId", "startedAt");
CREATE INDEX "prospect_assignments_ownerId_endedAt_idx"
    ON "prospect_assignments"("ownerId", "endedAt");
CREATE UNIQUE INDEX "prospect_assignments_open_per_prospect_key"
    ON "prospect_assignments"("prospectId") WHERE "endedAt" IS NULL;

ALTER TABLE "prospect_assignments"
    ADD CONSTRAINT "prospect_assignments_prospectId_fkey"
    FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Frozen daily plan per employee and IST date.
CREATE TABLE "day_plans" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "limit" INTEGER NOT NULL,
    "reserved" INTEGER NOT NULL DEFAULT 0,
    "fresh" INTEGER NOT NULL DEFAULT 0,
    "planned" INTEGER NOT NULL DEFAULT 0,
    "overflow" INTEGER NOT NULL DEFAULT 0,
    "policyVersion" TEXT NOT NULL,
    "frozenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "day_plans_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "day_plans_userId_day_key" ON "day_plans"("userId", "day");
CREATE INDEX "day_plans_day_idx" ON "day_plans"("day");

-- One item per employee, date and prospect. Reused on same-day second tasks; never doubled.
CREATE TABLE "day_plan_items" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'planned',
    "completedAt" TIMESTAMP(3),
    "removedReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "day_plan_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "day_plan_items_userId_day_prospectId_key"
    ON "day_plan_items"("userId", "day", "prospectId");
CREATE INDEX "day_plan_items_planId_idx" ON "day_plan_items"("planId");
CREATE INDEX "day_plan_items_prospectId_idx" ON "day_plan_items"("prospectId");

ALTER TABLE "day_plan_items"
    ADD CONSTRAINT "day_plan_items_planId_fkey"
    FOREIGN KEY ("planId") REFERENCES "day_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A promise (task) tracked across transfers, separate from completion history.
CREATE TABLE "work_obligations" (
    "id" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "originalDueAt" TIMESTAMP(3) NOT NULL,
    "accountableOwnerId" TEXT,
    "state" TEXT NOT NULL DEFAULT 'open',
    "completedAt" TIMESTAMP(3),
    "movedToCrmTaskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "work_obligations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "work_obligations_taskId_key" ON "work_obligations"("taskId");
CREATE INDEX "work_obligations_prospectId_state_idx" ON "work_obligations"("prospectId", "state");

ALTER TABLE "work_obligations"
    ADD CONSTRAINT "work_obligations_prospectId_fkey"
    FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Effective-dated per-line workload targets (one row per line and effective day).
CREATE TABLE "line_workload_targets" (
    "id" TEXT NOT NULL,
    "lineId" TEXT NOT NULL,
    "effectiveFrom" TEXT NOT NULL,
    "target" INTEGER,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "eligibleTeamId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "line_workload_targets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "line_workload_targets_lineId_effectiveFrom_key"
    ON "line_workload_targets"("lineId", "effectiveFrom");

-- Versioned corrections and recognition adjustments, with audit.
CREATE TABLE "recognition_adjustments" (
    "id" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "recognition_adjustments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "recognition_adjustments_weekStart_category_idx"
    ON "recognition_adjustments"("weekStart", "category");
