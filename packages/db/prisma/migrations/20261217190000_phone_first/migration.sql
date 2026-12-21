ALTER TABLE "prospects" ADD COLUMN "stateCode" TEXT, ADD COLUMN "businessCity" TEXT, ADD COLUMN "businessCountry" TEXT, ADD COLUMN "locationEvidence" JSONB;
CREATE INDEX "prospects_stateCode_businessCity_idx" ON "prospects" ("stateCode","businessCity");
ALTER TABLE "sourcing_company_results" ADD COLUMN "stateCode" TEXT, ADD COLUMN "businessCity" TEXT, ADD COLUMN "businessCountry" TEXT, ADD COLUMN "locationEvidence" JSONB;
CREATE INDEX "sourcing_company_results_stateCode_businessCity_idx" ON "sourcing_company_results" ("stateCode","businessCity");
CREATE TABLE "AssignmentReceipt" ("key" TEXT PRIMARY KEY, "hash" TEXT NOT NULL, "outcomes" JSONB NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);
