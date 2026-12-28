CREATE TABLE "sarvam_dnd_sync" (
    "scope" TEXT NOT NULL,
    "e164" TEXT NOT NULL,
    "checkAfter" TIMESTAMP(3) NOT NULL,
    "releaseRequestedAt" TIMESTAMP(3),

    CONSTRAINT "sarvam_dnd_sync_pkey" PRIMARY KEY ("scope", "e164")
);

CREATE INDEX "sarvam_dnd_sync_scope_checkAfter_idx" ON "sarvam_dnd_sync"("scope", "checkAfter");
