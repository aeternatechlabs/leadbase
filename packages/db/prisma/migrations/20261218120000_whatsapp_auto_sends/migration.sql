-- Website reply flow (§11.1 step 6, owner decision 18 Dec 2026): the automatic first WhatsApp
-- reply and the one follow-up 24 hours later. Additive: one new table, nothing else changes.
CREATE TABLE "whatsapp_auto_sends" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "e164" TEXT NOT NULL,
    "sourceRef" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "messageId" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "whatsapp_auto_sends_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "whatsapp_auto_sends_leadId_kind_key" ON "whatsapp_auto_sends"("leadId", "kind");
CREATE INDEX "whatsapp_auto_sends_e164_kind_sentAt_idx" ON "whatsapp_auto_sends"("e164", "kind", "sentAt");
CREATE INDEX "whatsapp_auto_sends_messageId_idx" ON "whatsapp_auto_sends"("messageId");
CREATE INDEX "whatsapp_auto_sends_sourceRef_idx" ON "whatsapp_auto_sends"("sourceRef");

ALTER TABLE "whatsapp_auto_sends" ADD CONSTRAINT "whatsapp_auto_sends_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;
