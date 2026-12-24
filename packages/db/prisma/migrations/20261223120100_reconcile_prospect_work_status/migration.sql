-- Restore the workflow state from open commitments and retained evidence of customer work.
UPDATE "prospects" AS p
SET "status" = 'follow_up'
WHERE p."ownerId" IS NOT NULL
  AND p."status" IN ('assigned', 'retry')
  AND EXISTS (
    SELECT 1 FROM "tasks" t WHERE t."prospectId" = p."id" AND t."status" = 'open'
  );

UPDATE "prospects" AS p
SET "status" = 'retry'
WHERE p."ownerId" IS NOT NULL
  AND p."status" IN ('assigned', 'follow_up')
  AND NOT EXISTS (
    SELECT 1 FROM "tasks" t WHERE t."prospectId" = p."id" AND t."status" = 'open'
  )
  AND (
    p."status" = 'follow_up'
    OR p."lastOutcome" IS NOT NULL
    OR p."unansweredAttempts" > 0
    OR EXISTS (
      SELECT 1 FROM "prospect_events" e
      WHERE e."prospectId" = p."id"
        AND (e."kind" = 'outcome'
          OR (e."kind" = 'line_changed' AND e."data"->'previouslyWorked' = 'true'::jsonb))
    )
    OR EXISTS (
      SELECT 1 FROM "calls" c
      WHERE c."prospectId" = p."id"
        AND (c."outcome" IS NOT NULL OR c."answeredAt" IS NOT NULL
          OR c."status" IN ('no_answer', 'busy', 'declined'))
    )
  );
