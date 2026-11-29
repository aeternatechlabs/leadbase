-- AlterTable
ALTER TABLE "calls" ADD COLUMN     "mediaAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "mediaStatus" TEXT;

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "endsAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "calls_mediaStatus_idx" ON "calls"("mediaStatus");
