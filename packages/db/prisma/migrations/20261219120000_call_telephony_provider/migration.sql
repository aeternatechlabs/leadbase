-- Provider ownership is additive. Manual and AI calls remain null.
ALTER TABLE "calls" ADD COLUMN "telephonyProvider" TEXT;
ALTER TABLE "calls" ADD COLUMN "providerRequestId" TEXT;

-- Only legacy automatic human calls are known to have been created through Vobiz.
UPDATE "calls"
SET "telephonyProvider" = 'vobiz'
WHERE "channel" = 'human'
  AND "manual" = false
  AND "telephonyProvider" IS NULL;

CREATE UNIQUE INDEX "calls_telephonyProvider_providerRequestId_key"
  ON "calls"("telephonyProvider", "providerRequestId");