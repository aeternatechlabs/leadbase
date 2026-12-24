-- Reissued prospects keep their call history. Do not leave a prospect marked Untouched after an
-- unanswered outcome when its assignment is restored.
UPDATE "prospects"
SET "status" = 'retry'
WHERE "status" = 'assigned'
  AND "ownerId" IS NOT NULL
  AND "assignedAt" IS NOT NULL
  AND "lastOutcome" IN ('no_answer', 'busy', 'declined')
  AND "unansweredAttempts" > 0;
