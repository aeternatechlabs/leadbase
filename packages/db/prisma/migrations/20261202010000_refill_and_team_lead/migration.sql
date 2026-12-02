-- Phase 8A refill (owner decision, 2 Dec 2026): saved searches run when their line's pool is
-- short, each area at most once per cooldown. The schedule columns stay for the previous release.
ALTER TABLE "saved_searches" ADD COLUMN "autoRefill" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "areaSearchedAt" JSONB NOT NULL DEFAULT '{}';
-- The import drops closed places for free, so the paid "skip closed" filter is off by default.
ALTER TABLE "saved_searches" ALTER COLUMN "skipClosed" SET DEFAULT false;

-- The "Lead gen team lead" system role (owner decision, 2 Dec 2026): a player-coach who works
-- prospects and runs lead sourcing for their own team.
INSERT INTO "roles" ("id", "name", "description", "system", "updatedAt")
VALUES ('role_lead_gen_team_lead', 'Lead gen team lead', NULL, true, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "role_permissions" ("id", "roleId", "permission", "scope", "updatedAt")
SELECT 'rp_' || md5(r."id" || p.permission), r."id", p.permission, p.scope::"Scope", CURRENT_TIMESTAMP
FROM "roles" r
JOIN (VALUES
  ('leads.read', 'team'), ('leads.write', 'own'), ('contacts.read', 'team'),
  ('contacts.write', 'own'), ('inbox.read', 'own'), ('inbox.reply', 'own'),
  ('calls.read', 'team'), ('recordings.listen', 'team'), ('reports.read', 'team'),
  ('dialer.use', 'all'), ('recordings.control', 'all'), ('sourcing.work', 'all'),
  ('sourcing.manage', 'team')
) AS p(permission, scope) ON true
WHERE r."name" = 'Lead gen team lead'
ON CONFLICT ("roleId", "permission") DO NOTHING;
