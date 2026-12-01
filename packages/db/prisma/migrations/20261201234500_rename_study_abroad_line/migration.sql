-- Owner decision, 1 Dec 2026: the study-abroad line is "Aeterna Overseas", not named after one
-- website. Only the seeded name is changed, so a name an admin set in Settings is kept.
UPDATE "business_lines" SET "name" = 'Aeterna Overseas', "updatedAt" = CURRENT_TIMESTAMP
WHERE "id" = 'bl_study_abroad' AND "name" = 'Study abroad (UniCompass)';
