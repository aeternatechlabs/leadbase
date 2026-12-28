-- A pre-O1 custom Sales outreach row can prevent the original seed from inserting its default.
UPDATE "call_types" SET "purpose" = 'promotional'
WHERE "name" = 'Sales outreach' AND "purpose" <> 'promotional';
