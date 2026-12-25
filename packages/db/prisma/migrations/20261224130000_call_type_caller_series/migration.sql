ALTER TABLE "call_types"
ADD COLUMN "callerIdSeries" TEXT NOT NULL DEFAULT 'ordinary';

INSERT INTO "call_types" ("id", "name", "key", "callerIdSeries", "recordingRule", "defaultOn", "sortOrder", "updatedAt")
VALUES ('calltype_sales_outreach', 'Sales outreach', NULL, '140', 'agent', true, 6, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;
