-- AlterEnum
ALTER TYPE "WebhookEventStatus" ADD VALUE 'processing';

-- AlterTable
ALTER TABLE "budget_ledger" ADD COLUMN     "heldAmount" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "whatsappUserId" TEXT;

-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "prospectId" TEXT,
ADD COLUMN     "retryAfter" TIMESTAMP(3),
ADD COLUMN     "whatsappUserId" TEXT;

-- AlterTable
ALTER TABLE "messages" ADD COLUMN     "budgetAmountMicro" INTEGER,
ADD COLUMN     "budgetHeldAt" TIMESTAMP(3),
ADD COLUMN     "budgetHeldDay" TEXT,
ADD COLUMN     "budgetReleasedAt" TIMESTAMP(3),
ADD COLUMN     "budgetSettledAt" TIMESTAMP(3),
ADD COLUMN     "prospectId" TEXT;

-- AlterTable
ALTER TABLE "suppressions" ADD COLUMN     "whatsappUserId" TEXT;

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "escalateAt" TIMESTAMP(3),
ADD COLUMN     "escalationAlertedAt" TIMESTAMP(3),
ADD COLUMN     "escalationHandledAt" TIMESTAMP(3),
ADD COLUMN     "priority" TEXT NOT NULL DEFAULT 'normal',
ADD COLUMN     "reassignedAt" TIMESTAMP(3),
ADD COLUMN     "source" TEXT,
ADD COLUMN     "sourceRef" TEXT;

-- AlterTable
ALTER TABLE "templates" ADD COLUMN     "purpose" TEXT NOT NULL DEFAULT 'service',
ADD COLUMN     "qualityScore" TEXT;

-- AlterTable
ALTER TABLE "webhook_events" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "lastQueuedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "integration_states" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "detail" TEXT,
    "checkedAt" TIMESTAMP(3),
    "failedAt" TIMESTAMP(3),
    "alertedAt" TIMESTAMP(3),
    "qualityRating" TEXT,
    "messagingLimit" TEXT,
    "automaticPaused" BOOLEAN NOT NULL DEFAULT false,
    "pauseReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "integration_incidents" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "detail" TEXT,
    "episodeKey" TEXT,
    "incidentSequence" INTEGER NOT NULL DEFAULT 0,
    "openedAt" TIMESTAMP(3),
    "recoveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_job_runs" (
    "id" TEXT NOT NULL,
    "slotKey" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_mail_deliveries" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "recipient" TEXT,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "subjectIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "attemptedAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_mail_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_alerts" (
    "id" TEXT NOT NULL,
    "incidentKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "inAppDeliveredAt" TIMESTAMP(3),
    "emailDeliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_work_items" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "providerKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "pendingAction" JSONB NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'pending',
    "processingStartedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "terminalAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "webhook_work_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_enquiry_flows" (
    "id" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_enquiry_flows_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "whatsapp_enquiry_attempts" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "messageId" TEXT,
    "budgetAmountMicro" INTEGER,
    "retryAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_enquiry_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_routing_rules" (
    "id" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'unassigned',
    "userIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "firstResponseHours" INTEGER NOT NULL DEFAULT 2,
    "lastAssigneeId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_routing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_routing_receipts" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "businessLineId" TEXT NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_routing_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intake_identity_conflicts" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "emailContactId" TEXT NOT NULL,
    "phoneContactId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'open',
    "reviewTaskId" TEXT,
    "notificationId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "intake_identity_conflicts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "integration_states_provider_key" ON "integration_states"("provider");

-- CreateIndex
CREATE INDEX "integration_incidents_provider_recoveredAt_idx" ON "integration_incidents"("provider", "recoveredAt");

-- CreateIndex
CREATE UNIQUE INDEX "integration_incidents_provider_subject_key" ON "integration_incidents"("provider", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "scheduled_job_runs_slotKey_key" ON "scheduled_job_runs"("slotKey");

-- CreateIndex
CREATE INDEX "scheduled_job_runs_job_slot_idx" ON "scheduled_job_runs"("job", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "system_mail_deliveries_key_key" ON "system_mail_deliveries"("key");

-- CreateIndex
CREATE INDEX "system_mail_deliveries_kind_slot_status_idx" ON "system_mail_deliveries"("kind", "slot", "status");

-- CreateIndex
CREATE UNIQUE INDEX "system_alerts_incidentKey_key" ON "system_alerts"("incidentKey");

-- CreateIndex
CREATE INDEX "webhook_work_items_state_processingStartedAt_idx" ON "webhook_work_items"("state", "processingStartedAt");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_work_items_eventId_providerKey_key" ON "webhook_work_items"("eventId", "providerKey");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_enquiry_flows_sourceRef_key" ON "whatsapp_enquiry_flows"("sourceRef");

-- CreateIndex
CREATE INDEX "whatsapp_enquiry_flows_leadId_idx" ON "whatsapp_enquiry_flows"("leadId");

-- CreateIndex
CREATE INDEX "whatsapp_enquiry_flows_contactId_idx" ON "whatsapp_enquiry_flows"("contactId");

-- CreateIndex
CREATE INDEX "whatsapp_enquiry_attempts_status_retryAt_idx" ON "whatsapp_enquiry_attempts"("status", "retryAt");

-- CreateIndex
CREATE INDEX "whatsapp_enquiry_attempts_messageId_idx" ON "whatsapp_enquiry_attempts"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX "whatsapp_enquiry_attempts_flowId_kind_key" ON "whatsapp_enquiry_attempts"("flowId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "sales_routing_rules_businessLineId_key" ON "sales_routing_rules"("businessLineId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_routing_receipts_key_key" ON "sales_routing_receipts"("key");

-- CreateIndex
CREATE INDEX "sales_routing_receipts_businessLineId_idx" ON "sales_routing_receipts"("businessLineId");

-- CreateIndex
CREATE INDEX "intake_identity_conflicts_state_createdAt_idx" ON "intake_identity_conflicts"("state", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "intake_identity_conflicts_provider_sourceRef_key" ON "intake_identity_conflicts"("provider", "sourceRef");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_whatsappUserId_key" ON "contacts"("whatsappUserId");

-- CreateIndex
CREATE UNIQUE INDEX "conversations_whatsappUserId_key" ON "conversations"("whatsappUserId");

-- CreateIndex
CREATE INDEX "conversations_prospectId_idx" ON "conversations"("prospectId");

-- CreateIndex
CREATE INDEX "messages_prospectId_idx" ON "messages"("prospectId");

-- CreateIndex
CREATE INDEX "suppressions_whatsappUserId_idx" ON "suppressions"("whatsappUserId");

-- CreateIndex
CREATE INDEX "tasks_status_source_priority_dueAt_idx" ON "tasks"("status", "source", "priority", "dueAt");

-- CreateIndex
CREATE INDEX "tasks_status_source_escalateAt_idx" ON "tasks"("status", "source", "escalateAt");

-- Data migration: seed one routing rule per existing business line. Admins may route leads but
-- non-Admin roles that work sourced prospects are excluded from this separate sales pool.
INSERT INTO "sales_routing_rules" (
    "id", "businessLineId", "mode", "userIds", "firstResponseHours", "lastAssigneeId", "createdAt", "updatedAt"
)
SELECT
    'srr_' || md5(bl."id"), bl."id", 'round_robin', eligible."userIds", 2,
    CASE WHEN last_setting."lastId" = ANY(eligible."userIds") THEN last_setting."lastId" ELSE NULL END,
    CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "business_lines" bl
CROSS JOIN LATERAL (
    SELECT COALESCE(array_agg(u."id" ORDER BY u."id"), ARRAY[]::TEXT[]) AS "userIds"
    FROM "users" u
    JOIN "roles" r ON r."id" = u."roleId"
    WHERE u."status" = 'active'::"UserStatus"
      AND u."onDuty" = true
      AND u."isBreakGlass" = false
      AND EXISTS (SELECT 1 FROM "role_permissions" rp WHERE rp."roleId" = r."id" AND rp."permission" = 'leads.write')
      AND (r."name" = 'Admin' OR NOT EXISTS (
          SELECT 1 FROM "role_permissions" srp WHERE srp."roleId" = r."id" AND srp."permission" = 'sourcing.work'
      ))
) eligible
LEFT JOIN LATERAL (
    SELECT s."value" #>> '{}' AS "lastId" FROM "settings" s WHERE s."key" = 'assignment.last' LIMIT 1
) last_setting ON true
ON CONFLICT ("businessLineId") DO NOTHING;

-- Existing templates default to service. The known enquiry templates get the stricter purpose.
UPDATE "templates" SET "purpose" = 'enquiry'
WHERE "name" IN ('enquiry_whatsapp_reply', 'enquiry_follow_up');
UPDATE "templates" SET "purpose" = 'service'
WHERE "name" IN ('discovery_call_confirmed', 'discovery_call_reminder');

-- Preserve legacy auto-send rows and their unique lead/kind contract. Rows with reliable shared
-- submission evidence share one flow; ambiguous rows stay isolated by legacy row id.
WITH grouped AS (
    SELECT
        CASE WHEN a."sourceRef" IS NOT NULL AND btrim(a."sourceRef") <> ''
            THEN a."leadId" || ':source:' || a."sourceRef"
            ELSE a."leadId" || ':row:' || a."id" END AS group_key,
        min(a."id") AS first_id, min(a."leadId") AS "leadId", min(a."contactId") AS "contactId",
        min(a."e164") AS address, min(a."createdAt") AS "createdAt", max(a."updatedAt") AS "updatedAt"
    FROM "whatsapp_auto_sends" a
    GROUP BY 1
)
INSERT INTO "whatsapp_enquiry_flows" (
    "id", "sourceRef", "leadId", "contactId", "address", "createdAt", "updatedAt"
)
SELECT 'wef_' || md5(group_key), 'legacy:' || first_id, "leadId", "contactId", address, "createdAt", "updatedAt"
FROM grouped
ON CONFLICT ("sourceRef") DO NOTHING;

INSERT INTO "whatsapp_enquiry_attempts" (
    "id", "flowId", "kind", "status", "reason", "messageId", "budgetAmountMicro", "sentAt", "createdAt", "updatedAt"
)
SELECT
    'wea_' || md5(a."id"),
    'wef_' || md5(CASE WHEN a."sourceRef" IS NOT NULL AND btrim(a."sourceRef") <> ''
        THEN a."leadId" || ':source:' || a."sourceRef" ELSE a."leadId" || ':row:' || a."id" END),
    a."kind", a."status", a."reason", a."messageId", a."budgetAmountMicro", a."sentAt", a."createdAt", a."updatedAt"
FROM "whatsapp_auto_sends" a
ON CONFLICT ("flowId", "kind") DO NOTHING;

-- AddForeignKey
ALTER TABLE "webhook_work_items" ADD CONSTRAINT "webhook_work_items_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "webhook_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "messages" ADD CONSTRAINT "messages_prospectId_fkey" FOREIGN KEY ("prospectId") REFERENCES "prospects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_enquiry_flows" ADD CONSTRAINT "whatsapp_enquiry_flows_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "whatsapp_enquiry_attempts" ADD CONSTRAINT "whatsapp_enquiry_attempts_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "whatsapp_enquiry_flows"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_routing_rules" ADD CONSTRAINT "sales_routing_rules_businessLineId_fkey" FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_routing_receipts" ADD CONSTRAINT "sales_routing_receipts_businessLineId_fkey" FOREIGN KEY ("businessLineId") REFERENCES "business_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;
