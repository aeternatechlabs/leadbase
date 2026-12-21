CREATE TABLE IF NOT EXISTS "TerritoryNode" (
 "id" TEXT PRIMARY KEY, "parentId" TEXT REFERENCES "TerritoryNode"("id") ON DELETE SET NULL ON UPDATE CASCADE,
 "level" TEXT NOT NULL, "name" TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS "TerritoryNode_parentId_idx" ON "TerritoryNode"("parentId");
ALTER TABLE "Territory" ADD COLUMN IF NOT EXISTS "nodeId" TEXT REFERENCES "TerritoryNode"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE "AgentCoverage" (
 "territoryId" TEXT NOT NULL REFERENCES "Territory"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "agentId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 PRIMARY KEY ("territoryId","agentId")
);
CREATE INDEX "AgentCoverage_agentId_idx" ON "AgentCoverage"("agentId");
ALTER TABLE "SearchSegment" ADD COLUMN "leaseRunId" TEXT, ADD COLUMN "leaseUntil" TIMESTAMP(3);
CREATE UNIQUE INDEX "SearchSegment_leaseRunId_key" ON "SearchSegment"("leaseRunId");
UPDATE "SearchSegment" s SET "leaseRunId" = r.id, "leaseUntil" = CURRENT_TIMESTAMP + INTERVAL '1 hour'
FROM "sourcing_runs" r WHERE r."segmentId"=s.id AND r.status IN ('starting','running','importing','uncertain');
