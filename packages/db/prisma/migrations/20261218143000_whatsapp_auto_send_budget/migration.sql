-- Record automatic template spend idempotently. These fields are populated before and after Meta
-- accepts the message so a retry can recover accounting without sending or charging twice.
ALTER TABLE "whatsapp_auto_sends"
ADD COLUMN "budgetAmountMicro" INTEGER,
ADD COLUMN "budgetRecordedAt" TIMESTAMP(3);
