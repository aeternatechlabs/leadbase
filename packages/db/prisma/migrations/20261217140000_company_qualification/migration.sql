-- No flags or provider credentials are installed by this upgrade.
UPDATE saved_searches SET kind='strict_v1' WHERE kind='maps_v1' AND "versionId" IS NOT NULL AND strict IS NOT NULL;
UPDATE sourcing_runs SET kind=CASE WHEN "versionId" IS NULL THEN 'maps_v1' ELSE 'strict_v1' END WHERE kind IS NULL;
ALTER TABLE sourcing_runs ADD COLUMN "rejectionCounts" JSONB NOT NULL DEFAULT '{}',
 ADD COLUMN "selectedIds" TEXT[] NOT NULL DEFAULT '{}', ADD COLUMN "datasetExpiresAt" TIMESTAMP(3);
ALTER TABLE sourcing_company_results ADD COLUMN "legalKey" TEXT, ADD COLUMN "addressKey" TEXT,
 ADD COLUMN "namedRequired" BOOLEAN NOT NULL DEFAULT false, ADD COLUMN "sourceKey" TEXT NOT NULL DEFAULT 'maps',
 ADD COLUMN "lookupRunId" TEXT, ADD COLUMN "retentionUntil" TIMESTAMP(3);
ALTER TABLE sourcing_phones ADD COLUMN network TEXT NOT NULL DEFAULT 'unchecked',
 ADD COLUMN "networkProvider" TEXT, ADD COLUMN "checkedAt" TIMESTAMP(3), ADD COLUMN "validUntil" TIMESTAMP(3),
 ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0, ADD COLUMN "associationAt" TIMESTAMP(3);
CREATE TABLE sourcing_purchases (key TEXT PRIMARY KEY, "runId" TEXT NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL);
CREATE INDEX sourcing_purchases_expiresAt_idx ON sourcing_purchases("expiresAt");
