-- DropForeignKey
ALTER TABLE "call_recordings" DROP CONSTRAINT "call_recordings_fileId_fkey";

-- AlterTable
ALTER TABLE "call_recordings" ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "deletedReason" TEXT,
ADD COLUMN     "downloadAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "providerDeleted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "providerRecordingId" TEXT,
ADD COLUMN     "providerUrl" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'stored',
ALTER COLUMN "fileId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "bridgedLegId" TEXT,
ADD COLUMN     "callTypeId" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "outcomeAt" TIMESTAMP(3),
ADD COLUMN     "outcomeById" TEXT,
ADD COLUMN     "recordingControl" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recordingOn" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT;

-- CreateTable
CREATE TABLE "webhook_nonces" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_nonces_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_types" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT,
    "recordingRule" TEXT NOT NULL,
    "defaultOn" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "call_types_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "webhook_nonces_key_key" ON "webhook_nonces"("key");

-- CreateIndex
CREATE INDEX "webhook_nonces_createdAt_idx" ON "webhook_nonces"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "call_types_name_key" ON "call_types"("name");

-- CreateIndex
CREATE UNIQUE INDEX "call_types_key_key" ON "call_types"("key");

-- CreateIndex
CREATE UNIQUE INDEX "call_recordings_providerRecordingId_key" ON "call_recordings"("providerRecordingId");

-- CreateIndex
CREATE INDEX "call_recordings_status_idx" ON "call_recordings"("status");

-- CreateIndex
CREATE INDEX "calls_agentId_createdAt_idx" ON "calls"("agentId", "createdAt");

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_callTypeId_fkey" FOREIGN KEY ("callTypeId") REFERENCES "call_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_agentId_fkey" FOREIGN KEY ("agentId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_recordings" ADD CONSTRAINT "call_recordings_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Default call types and recording rules (MASTER-PLAN §11.4), approved by the owner on 29 Nov 2026.
INSERT INTO "call_types" ("id", "name", "key", "recordingRule", "defaultOn", "sortOrder", "updatedAt") VALUES
  ('calltype_lead_call', 'Lead call', NULL, 'always', true, 1, CURRENT_TIMESTAMP),
  ('calltype_follow_up', 'Follow-up', NULL, 'agent', true, 2, CURRENT_TIMESTAMP),
  ('calltype_confirmation', 'Confirmation', NULL, 'never', false, 3, CURRENT_TIMESTAMP),
  ('calltype_client_support', 'Client support', NULL, 'agent', false, 4, CURRENT_TIMESTAMP),
  ('calltype_inbound', 'Inbound', 'inbound', 'always', true, 5, CURRENT_TIMESTAMP);
