-- Phase O3 (OUTREACH-BLUEPRINT §3.6–3.9, §6.1, §6.2): daily planner, search cells,
-- operation-scoped prospects and planner run history. Existing prospects remain human.

ALTER TABLE "prospects" ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'human';
CREATE INDEX "prospects_operation_status_businessLineId_idx" ON "prospects"("operation", "status", "businessLineId");

ALTER TABLE "saved_searches" ADD COLUMN "plannerCellKey" TEXT;
CREATE UNIQUE INDEX "saved_searches_plannerCellKey_key" ON "saved_searches"("plannerCellKey");

ALTER TABLE "sourcing_runs"
  ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'human',
  ADD COLUMN "planCellId" TEXT,
  ADD COLUMN "retryOfId" TEXT,
  ADD COLUMN "retryCount" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "workedByAnotherOperation" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "sourcing_daily_plans" (
  "id" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "operation" TEXT NOT NULL DEFAULT 'human',
  "status" TEXT NOT NULL DEFAULT 'planning',
  "bufferPercent" INTEGER NOT NULL DEFAULT 15,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sourcing_daily_plans_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_daily_plans_day_operation_key" ON "sourcing_daily_plans"("day", "operation");
CREATE INDEX "sourcing_daily_plans_day_idx" ON "sourcing_daily_plans"("day");

CREATE TABLE "sourcing_plan_employees" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "teamId" TEXT,
  "employeeName" TEXT NOT NULL,
  "teamName" TEXT,
  "allowance" INTEGER NOT NULL,
  "carryover" INTEGER NOT NULL DEFAULT 0,
  "preAssigned" INTEGER NOT NULL DEFAULT 0,
  "filledFromPool" INTEGER NOT NULL DEFAULT 0,
  "bought" INTEGER NOT NULL DEFAULT 0,
  "shortage" INTEGER NOT NULL DEFAULT 0,
  "shortageReason" TEXT,
  "lineShortages" JSONB NOT NULL DEFAULT '{}',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sourcing_plan_employees_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_plan_employees_planId_userId_key" ON "sourcing_plan_employees"("planId", "userId");
CREATE INDEX "sourcing_plan_employees_teamId_planId_idx" ON "sourcing_plan_employees"("teamId", "planId");
ALTER TABLE "sourcing_plan_employees" ADD CONSTRAINT "sourcing_plan_employees_planId_fkey" FOREIGN KEY ("planId") REFERENCES "sourcing_daily_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sourcing_plan_cells" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "cellKey" TEXT NOT NULL,
  "operation" TEXT NOT NULL DEFAULT 'human',
  "businessLineId" TEXT NOT NULL,
  "industryId" TEXT NOT NULL,
  "industryName" TEXT NOT NULL,
  "keywords" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "stateCode" TEXT NOT NULL,
  "district" TEXT NOT NULL,
  "employeeIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "employeeTargets" JSONB NOT NULL DEFAULT '{}',
  "targetPlaces" INTEGER NOT NULL,
  "requestedPlaces" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sourcing_plan_cells_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_plan_cells_planId_cellKey_key" ON "sourcing_plan_cells"("planId", "cellKey");
CREATE INDEX "sourcing_plan_cells_planId_status_idx" ON "sourcing_plan_cells"("planId", "status");
ALTER TABLE "sourcing_plan_cells" ADD CONSTRAINT "sourcing_plan_cells_planId_fkey" FOREIGN KEY ("planId") REFERENCES "sourcing_daily_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "sourcing_cell_history" (
  "id" TEXT NOT NULL,
  "cellKey" TEXT NOT NULL,
  "operation" TEXT NOT NULL DEFAULT 'human',
  "businessLineId" TEXT NOT NULL,
  "industryId" TEXT NOT NULL,
  "stateCode" TEXT NOT NULL,
  "district" TEXT NOT NULL,
  "lastSearchedAt" TIMESTAMP(3),
  "restUntil" TIMESTAMP(3),
  "placesFound" INTEGER NOT NULL DEFAULT 0,
  "uniquePlaces" INTEGER NOT NULL DEFAULT 0,
  "usablePlaces" INTEGER NOT NULL DEFAULT 0,
  "interested" INTEGER NOT NULL DEFAULT 0,
  "converted" INTEGER NOT NULL DEFAULT 0,
  "calls" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "sourcing_cell_history_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "sourcing_cell_history_operation_cellKey_key" ON "sourcing_cell_history"("operation", "cellKey");
CREATE INDEX "sourcing_cell_history_operation_restUntil_idx" ON "sourcing_cell_history"("operation", "restUntil");

CREATE INDEX "sourcing_runs_planCellId_createdAt_idx" ON "sourcing_runs"("planCellId", "createdAt");
ALTER TABLE "sourcing_runs" ADD CONSTRAINT "sourcing_runs_planCellId_fkey" FOREIGN KEY ("planCellId") REFERENCES "sourcing_plan_cells"("id") ON DELETE SET NULL ON UPDATE CASCADE;
