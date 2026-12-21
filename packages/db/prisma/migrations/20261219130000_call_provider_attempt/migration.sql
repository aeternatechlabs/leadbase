ALTER TABLE "calls" ADD COLUMN "providerAttemptId" TEXT;

CREATE UNIQUE INDEX "calls_telephonyProvider_providerAttemptId_key"
ON "calls"("telephonyProvider", "providerAttemptId");
