-- AlterTable
ALTER TABLE "prospects" ADD COLUMN     "emailKey" TEXT;

-- CreateTable
CREATE TABLE "cold_email_settings" (
    "id" TEXT NOT NULL DEFAULT 'email',
    "postalAddress" TEXT NOT NULL DEFAULT '',
    "startMinute" INTEGER NOT NULL DEFAULT 600,
    "endMinute" INTEGER NOT NULL DEFAULT 1080,
    "weekdays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "monthlyBudgetUsd" DOUBLE PRECISION NOT NULL DEFAULT 10,
    "namedAllowed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "cold_email_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cold_mailboxes" (
    "id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "smtpHost" TEXT NOT NULL,
    "smtpPort" INTEGER NOT NULL,
    "imapHost" TEXT NOT NULL,
    "imapPort" INTEGER NOT NULL,
    "passwordVariable" TEXT NOT NULL DEFAULT 'COLD_EMAIL_PASSWORD_1',
    "dailyCap" INTEGER NOT NULL DEFAULT 30,
    "monthlyCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 2.5,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "pausedReason" TEXT,
    "nextSendAt" TIMESTAMP(3),
    "uidValidity" TEXT,
    "lastUid" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "cold_mailboxes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cold_campaigns" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "targets" JSONB NOT NULL,
    "industryIds" TEXT[],
    "dailyNew" INTEGER NOT NULL DEFAULT 10,
    "subject" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cold_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cold_sequences" (
    "id" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "prospectId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "mailboxId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "steps" JSONB NOT NULL,
    "nextStep" INTEGER NOT NULL DEFAULT 0,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',

    CONSTRAINT "cold_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cold_messages" (
    "id" TEXT NOT NULL,
    "sequenceId" TEXT NOT NULL,
    "mailboxId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL,
    "bouncedAt" TIMESTAMP(3),

    CONSTRAINT "cold_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cold_replies" (
    "id" TEXT NOT NULL,
    "sequenceId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "assigneeId" TEXT NOT NULL,
    "action" TEXT,
    "channels" TEXT[],

    CONSTRAINT "cold_replies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cold_mailboxes_address_key" ON "cold_mailboxes"("address");

-- CreateIndex
CREATE UNIQUE INDEX "cold_sequences_address_key" ON "cold_sequences"("address");

-- CreateIndex
CREATE UNIQUE INDEX "cold_sequences_prospectId_key" ON "cold_sequences"("prospectId");

-- CreateIndex
CREATE INDEX "cold_sequences_mailboxId_status_dueAt_idx" ON "cold_sequences"("mailboxId", "status", "dueAt");

-- CreateIndex
CREATE INDEX "cold_sequences_campaignId_startedAt_idx" ON "cold_sequences"("campaignId", "startedAt");

-- CreateIndex
CREATE INDEX "cold_messages_mailboxId_sentAt_idx" ON "cold_messages"("mailboxId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "cold_messages_sequenceId_step_key" ON "cold_messages"("sequenceId", "step");

-- CreateIndex
CREATE INDEX "cold_replies_assigneeId_receivedAt_idx" ON "cold_replies"("assigneeId", "receivedAt");

-- CreateIndex
CREATE INDEX "prospects_emailKey_idx" ON "prospects"("emailKey");

-- AddForeignKey
ALTER TABLE "cold_sequences" ADD CONSTRAINT "cold_sequences_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cold_sequences" ADD CONSTRAINT "cold_sequences_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "cold_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cold_sequences" ADD CONSTRAINT "cold_sequences_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "cold_mailboxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cold_messages" ADD CONSTRAINT "cold_messages_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "cold_sequences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cold_messages" ADD CONSTRAINT "cold_messages_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "cold_mailboxes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cold_replies" ADD CONSTRAINT "cold_replies_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "cold_sequences"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

