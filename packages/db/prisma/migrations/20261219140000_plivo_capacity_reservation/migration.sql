ALTER TABLE "calls" ADD COLUMN "providerReservedLegs" INTEGER NOT NULL DEFAULT 0;

UPDATE "calls"
SET "providerReservedLegs" = 2
WHERE "telephonyProvider" = 'plivo'
  AND "endedAt" IS NULL;

CREATE INDEX "calls_telephonyProvider_endedAt_idx"
ON "calls"("telephonyProvider", "endedAt");
