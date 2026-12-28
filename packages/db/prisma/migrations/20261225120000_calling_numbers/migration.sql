-- Phase O1 (OUTREACH-BLUEPRINT §2): call purposes, the Numbers screen and the promotional cap.

-- A call type has a purpose instead of a fixed caller series.
ALTER TABLE "call_types" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'service';
UPDATE "call_types" SET "purpose" = 'promotional' WHERE "callerIdSeries" = '140';
ALTER TABLE "call_types" DROP COLUMN "callerIdSeries";

-- Every call stores its purpose; automatic prospect calls are promotional.
ALTER TABLE "calls" ADD COLUMN "purpose" TEXT;
UPDATE "calls" SET "purpose" = 'promotional'
WHERE "channel" = 'human' AND "direction" = 'outbound' AND "manual" = false AND "prospectId" IS NOT NULL;
CREATE INDEX "calls_callerId_createdAt_idx" ON "calls"("callerId", "createdAt");

-- The 140 numbers move from Settings → Lead sourcing to Settings → Calls → Numbers.
INSERT INTO "settings" ("id", "key", "value", "createdAt", "updatedAt")
SELECT 'setting_numbers', 'numbers',
  jsonb_build_object(
    'vobiz140', COALESCE("value"::jsonb -> 'callerId140', 'null'::jsonb),
    'plivo140', COALESCE("value"::jsonb -> 'plivoCallerId140', 'null'::jsonb)
  ),
  CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "settings" WHERE "key" = 'sourcing'
ON CONFLICT ("key") DO NOTHING;

-- The 140 fields and the unused Get more maximum leave Settings → Lead sourcing.
UPDATE "settings"
SET "value" = "value"::jsonb - 'callerId140' - 'plivoCallerId140' - 'getMoreMax'
WHERE "key" = 'sourcing';
