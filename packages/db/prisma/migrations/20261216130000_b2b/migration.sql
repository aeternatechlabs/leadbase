-- AlterTable
ALTER TABLE "users" ADD COLUMN     "workingLanguages" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "employeeEvidence" JSONB,
ADD COLUMN     "employerKey" TEXT;

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "jobTitle" TEXT,
ADD COLUMN     "languageConfirmedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "saved_searches" ADD COLUMN     "paused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "strict" JSONB,
ADD COLUMN     "strictTeamId" TEXT,
ADD COLUMN     "versionId" TEXT;

-- AlterTable
ALTER TABLE "sourcing_runs" ADD COLUMN     "attemptKey" TEXT,
ADD COLUMN     "batchId" TEXT,
ADD COLUMN     "build" TEXT,
ADD COLUMN     "cursor" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "fingerprint" TEXT,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "requested" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "segmentId" TEXT,
ADD COLUMN     "versionId" TEXT;

-- AlterTable
ALTER TABLE "prospects" ADD COLUMN     "candidateId" TEXT,
ADD COLUMN     "contactName" TEXT,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "jobTitle" TEXT,
ADD COLUMN     "preferredLanguage" TEXT,
ADD COLUMN     "recommendation" TEXT,
ADD COLUMN     "roleKey" TEXT,
ADD COLUMN     "sizeHigh" INTEGER,
ADD COLUMN     "sizeLow" INTEGER,
ADD COLUMN     "strictTeamId" TEXT,
ADD COLUMN     "territoryId" TEXT,
ADD COLUMN     "verified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Territory" (
    "id" TEXT NOT NULL,
    "policy" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Territory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchVersion" (
    "id" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "author" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SearchVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SearchSegment" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "territoryId" TEXT NOT NULL,
    "band" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "lastAttempt" TIMESTAMP(3),
    "lastSuccess" TIMESTAMP(3),
    "due" TIMESTAMP(3),
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,

    CONSTRAINT "SearchSegment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourcingBatch" (
    "id" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "segmentId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourcingBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SourcingCandidate" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "row" INTEGER NOT NULL,
    "employer" TEXT,
    "mobile" TEXT,
    "facts" JSONB NOT NULL,
    "decision" TEXT NOT NULL,
    "reasons" TEXT[],
    "state" TEXT NOT NULL DEFAULT 'reported',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourcingCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateVerification" (
    "id" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "reviewer" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdentityClaim" (
    "lineId" TEXT NOT NULL,
    "identity" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,

    CONSTRAINT "IdentityClaim_pkey" PRIMARY KEY ("lineId","identity")
);

-- CreateIndex
CREATE INDEX "SearchVersion_searchId_createdAt_idx" ON "SearchVersion"("searchId", "createdAt");

-- CreateIndex
CREATE INDEX "SearchSegment_versionId_paused_due_idx" ON "SearchSegment"("versionId", "paused", "due");

-- CreateIndex
CREATE UNIQUE INDEX "SearchSegment_versionId_territoryId_band_industry_key" ON "SearchSegment"("versionId", "territoryId", "band", "industry");

-- CreateIndex
CREATE INDEX "SourcingCandidate_employer_idx" ON "SourcingCandidate"("employer");

-- CreateIndex
CREATE INDEX "SourcingCandidate_mobile_idx" ON "SourcingCandidate"("mobile");

-- CreateIndex
CREATE INDEX "SourcingCandidate_state_expiresAt_idx" ON "SourcingCandidate"("state", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "SourcingCandidate_runId_row_key" ON "SourcingCandidate"("runId", "row");

-- CreateIndex
CREATE INDEX "CandidateVerification_candidateId_createdAt_idx" ON "CandidateVerification"("candidateId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "companies_employerKey_key" ON "companies"("employerKey");

-- CreateIndex
CREATE INDEX "saved_searches_strictTeamId_paused_idx" ON "saved_searches"("strictTeamId", "paused");

-- CreateIndex
CREATE UNIQUE INDEX "sourcing_runs_attemptKey_key" ON "sourcing_runs"("attemptKey");

-- CreateIndex
CREATE INDEX "sourcing_runs_segmentId_createdAt_idx" ON "sourcing_runs"("segmentId", "createdAt");

-- CreateIndex
CREATE INDEX "sourcing_runs_batchId_idx" ON "sourcing_runs"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "prospects_candidateId_key" ON "prospects"("candidateId");

-- CreateIndex
CREATE INDEX "prospects_strictTeamId_status_territoryId_expiresAt_idx" ON "prospects"("strictTeamId", "status", "territoryId", "expiresAt");
