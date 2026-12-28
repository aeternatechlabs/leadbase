-- Phase O2 (OUTREACH-BLUEPRINT §3.1–3.5): teams with managers and defaults, employee profiles,
-- line catalogues and prospect districts. Today's behaviour is kept where it can be.

-- Teams: active, office location, managers and member defaults (§3.2).
ALTER TABLE "teams" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "officeLocation" TEXT,
ADD COLUMN "dailyAllowance" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN "holdingCapacity" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN "shiftStart" TEXT NOT NULL DEFAULT '09:00',
ADD COLUMN "shiftEnd" TEXT NOT NULL DEFAULT '17:00',
ADD COLUMN "workingDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[];

CREATE TABLE "team_managers" (
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "team_managers_pkey" PRIMARY KEY ("teamId","userId")
);
CREATE INDEX "team_managers_userId_idx" ON "team_managers"("userId");
ALTER TABLE "team_managers" ADD CONSTRAINT "team_managers_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "team_managers" ADD CONSTRAINT "team_managers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Employee profiles (§3.4).
ALTER TABLE "users" ADD COLUMN "holdingCapacityOverride" INTEGER,
ADD COLUMN "shiftStart" TEXT,
ADD COLUMN "shiftEnd" TEXT,
ADD COLUMN "workingDays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN "leaveDays" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "lineShares" JSONB NOT NULL DEFAULT '[]';

-- Line catalogues (§3.3) and prospect districts and industries (§3.4, §3.6).
ALTER TABLE "business_lines" ADD COLUMN "industries" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "products" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "prospects" ADD COLUMN "district" TEXT,
ADD COLUMN "industryId" TEXT;
CREATE INDEX "prospects_stateCode_district_idx" ON "prospects"("stateCode", "district");

-- Team defaults from today's company-wide values: the daily limit always, the holding capacity
-- only when that limit was on (otherwise the new default of 200 stays).
UPDATE "teams" SET
  "dailyAllowance" = COALESCE(
    (SELECT ("value"::jsonb ->> 'dailyLimit')::int FROM "settings" WHERE "key" = 'sourcing'),
    "dailyAllowance"),
  "holdingCapacity" = COALESCE(
    (SELECT ("value"::jsonb ->> 'holdingLimit')::int FROM "settings" WHERE "key" = 'sourcing'),
    "holdingCapacity");

-- Team leads stop being a special case: today's team-lead limit becomes their own allowance.
UPDATE "users" u SET "dailyLimitOverride" = COALESCE(
    (SELECT ("value"::jsonb ->> 'teamLeadDailyLimit')::int FROM "settings" WHERE "key" = 'sourcing'),
    10)
FROM "roles" r
WHERE r."id" = u."roleId" AND r."name" = 'Lead gen team lead' AND u."dailyLimitOverride" IS NULL;

-- Today a team lead runs sourcing for their own team, so they become its manager.
INSERT INTO "team_managers" ("teamId", "userId")
SELECT u."teamId", u."id" FROM "users" u JOIN "roles" r ON r."id" = u."roleId"
WHERE r."name" = 'Lead gen team lead' AND u."teamId" IS NOT NULL AND u."status" = 'active'
ON CONFLICT DO NOTHING;

-- Each user's lines become an ordered list with equal shares that total 100 (largest remainder,
-- the extra points going to the first lines) and empty targeting (any location, all industries).
UPDATE "users" u SET "lineShares" = s.shares
FROM (
  SELECT x."id", jsonb_agg(
      jsonb_build_object(
        'lineId', x.line,
        'share', (100 / x.n) + CASE WHEN x.pos <= 100 % x.n THEN 1 ELSE 0 END,
        'states', '[]'::jsonb,
        'industryIds', '[]'::jsonb,
        'keywords', '[]'::jsonb,
        'website', NULL
      ) ORDER BY x.pos) AS shares
  FROM (
    SELECT "id", t.line, t.pos::int AS pos, cardinality("businessLineIds") AS n
    FROM "users", unnest("businessLineIds") WITH ORDINALITY AS t(line, pos)
  ) x
  GROUP BY x."id"
) s
WHERE s."id" = u."id";

-- Catalogue seed: one industry per distinct search term already used in the line's saved searches.
UPDATE "business_lines" b SET "industries" = c.industries
FROM (
  SELECT d."businessLineId", jsonb_agg(
      jsonb_build_object(
        'id', 'ind_' || substr(md5(d."businessLineId" || ':' || d.key), 1, 16),
        'name', d.term,
        'keywords', jsonb_build_array(d.term),
        'categories', '[]'::jsonb
      ) ORDER BY d.term) AS industries
  FROM (
    SELECT DISTINCT ON (s."businessLineId", lower(btrim(t.term)))
      s."businessLineId", lower(btrim(t.term)) AS key, btrim(t.term) AS term
    FROM "saved_searches" s, unnest(s."searchTerms") AS t(term)
    WHERE btrim(t.term) <> ''
    ORDER BY s."businessLineId", lower(btrim(t.term)), s."createdAt"
  ) d
  GROUP BY d."businessLineId"
) c
WHERE c."businessLineId" = b."id" AND b."industries" = '[]'::jsonb;

-- The company-wide limits leave Settings → Lead sourcing; distribution moves from 09:30 to 09:00.
UPDATE "settings"
SET "value" = ("value"::jsonb - 'dailyLimit' - 'holdingLimit' - 'teamLeadDailyLimit')
  || CASE WHEN "value"::jsonb ->> 'distributionTime' = '09:30'
       THEN '{"distributionTime": "09:00"}'::jsonb ELSE '{}'::jsonb END
WHERE "key" = 'sourcing';
