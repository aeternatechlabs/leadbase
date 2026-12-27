CREATE TABLE "ai_programmes" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "targets" JSONB NOT NULL DEFAULT '[]',
    "industryIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "website" TEXT,
    "startingLanguage" TEXT NOT NULL DEFAULT 'en',
    "allowedLanguages" TEXT[] DEFAULT ARRAY['en']::TEXT[],
    "appId" TEXT,
    "appVersion" INTEGER,
    "dailyNew" INTEGER NOT NULL DEFAULT 50,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ai_programmes_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "campaigns"
    ADD COLUMN "programmeId" TEXT,
    ADD COLUMN "programmeDay" TEXT,
    ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'service',
    ADD COLUMN "callerId" TEXT,
    ADD COLUMN "numberSeries" TEXT;

ALTER TABLE "campaign_members"
    ADD COLUMN "prospectId" TEXT,
    ADD COLUMN "providerRejection" TEXT,
    ADD COLUMN "warning" TEXT,
    ADD COLUMN "budgetHeldDay" TEXT,
    ADD COLUMN "providerCohortId" TEXT,
    ADD COLUMN "cohortCheckedAt" TIMESTAMP(3);

ALTER TABLE "calls" ADD COLUMN "mediaNextAt" TIMESTAMP(3);

CREATE INDEX "ai_programmes_active_businessLineId_idx" ON "ai_programmes"("active", "businessLineId");
CREATE UNIQUE INDEX "campaigns_programmeId_programmeDay_key" ON "campaigns"("programmeId", "programmeDay");
CREATE INDEX "campaign_members_prospectId_createdAt_idx" ON "campaign_members"("prospectId", "createdAt");
CREATE INDEX "campaign_members_providerCohortId_cohortCheckedAt_idx" ON "campaign_members"("providerCohortId", "cohortCheckedAt");
CREATE INDEX "calls_e164_createdAt_idx" ON "calls"("e164", "createdAt");

ALTER TABLE "ai_programmes" ADD CONSTRAINT "ai_programmes_businessLineId_fkey"
    FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_programmeId_fkey"
    FOREIGN KEY ("programmeId") REFERENCES "ai_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "campaign_members" ADD CONSTRAINT "campaign_members_prospectId_fkey"
    FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

UPDATE "settings"
SET "value" = jsonb_set("value", '{hoursBetweenAttempts}', '72')
WHERE "key" = 'ai_calls' AND jsonb_typeof("value"->'hoursBetweenAttempts') = 'number'
    AND ("value"->>'hoursBetweenAttempts')::numeric > 72;
