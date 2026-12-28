import pg from "pg";
import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";

const ops = readFileSync(new URL("../../infra/scripts/lib.sh", import.meta.url), "utf8");
function rehearsalSql(functionName) {
  const body = ops.split(`${functionName}() {`)[1];
  const sql = /<<'SQL'\r?\n([\s\S]*?)\r?\nSQL/.exec(body)?.[1];
  assert.ok(sql, `Missing SQL in ${functionName}`);
  return sql
    .replaceAll("public.settings", "rehearsal.settings")
    .replaceAll("'public'", "'rehearsal'");
}

const uri = new URL(process.env.DATABASE_URL_TEST);
assert.ok(uri.hostname === "localhost" && /^\/lb_offline_\w+$/.test(uri.pathname));
const db = new pg.Client({ connectionString: uri.href });
await db.connect();
const {
  rows: [target],
} = await db.query(
  "SELECT current_database() db,current_schema() s,host(inet_server_addr()) h,datdba=current_user::regrole owned FROM pg_database WHERE datname=current_database()",
);
assert.ok(
  target.owned &&
    target.s === "public" &&
    target.db === uri.pathname.slice(1) &&
    ["127.0.0.1", "::1"].includes(target.h),
);
try {
  // The launcher drops this disposable database. Keep the schema selected across migrations
  // that open and commit their own transactions.
  await db.query("CREATE SCHEMA rehearsal; SET search_path TO rehearsal");
  const folder = new URL("../../packages/db/prisma/migrations/", import.meta.url);
  for (const name of readdirSync(folder)
    .filter((n) => /^\d/.test(n))
    .sort()) {
    if (name.endsWith("_lead_gen_v2")) {
      await db.query(`INSERT INTO business_lines(id,name,stages,"updatedAt") VALUES ('test_line','Fixture','[]',now());
 INSERT INTO saved_searches(id,name,"businessLineId","maxPlaces","versionId","updatedAt") VALUES ('legacy','Legacy','test_line',5,null,now()),('strict','Strict','test_line',5,'v1',now());
 INSERT INTO "SearchVersion"(id,"searchId",snapshot,author) VALUES ('v1','strict','{"mapping":1}','test');
 INSERT INTO sourcing_runs(id,"searchId","versionId",area,trigger,"estimateMicroUsd","capMicroUsd","updatedAt") VALUES ('url','strict','v1','Fixture','manual',200,500000,now());
 INSERT INTO prospects(id,name,"businessLineId","runId",status,"assignedAt","updatedAt") VALUES ('assignment','Fixture','test_line','url','assigned',now(),now());
 INSERT INTO budget_ledger(id,provider,day,amount,"updatedAt") VALUES ('bill','apify','2026-12-16',200,now());`);
    }
    if (name.endsWith("_phone_first")) {
      await db.query(`INSERT INTO sourcing_company_results(id,"batchId","companyKey","displayName","matchState",reasons,"expiresAt","updatedAt")
SELECT 'r'||i,'fixture','key'||i,'Synthetic '||i,'review',ARRAY['website'],now()+interval '1 day',now() FROM generate_series(1,7)i`);
    }
    if (name.endsWith("_call_type_caller_series")) {
      await db.query(`INSERT INTO call_types (id, name, "recordingRule", "updatedAt")
        VALUES ('legacy_sales', 'Sales outreach', 'never', now());
        INSERT INTO settings (id, key, value, "updatedAt") VALUES ('legacy_sourcing', 'sourcing',
          '{"dailyLimit":32,"getMoreMax":8,"holdingLimit":65,"monthlyBudgetUsd":21}', now())`);
      await db.query(rehearsalSql("capture_legacy_sourcing"));
    }
    await db.query(readFileSync(new URL(name + "/migration.sql", folder), "utf8"));
  }
  assert.equal(
    (
      await db.query(
        `SELECT id FROM sourcing_company_results WHERE "stateCode" IS NULL AND "websiteEvidence"='unknown' AND "matchState"='review'`,
      )
    ).rowCount,
    7,
  );
  assert.deepEqual((await db.query("SELECT kind FROM saved_searches ORDER BY id")).rows, [
    { kind: "maps_v1" },
    { kind: "strict_v1" },
  ]);
  assert.deepEqual(
    (
      await db.query(
        `SELECT id, purpose, "recordingRule" FROM call_types WHERE name = 'Sales outreach'`,
      )
    ).rows,
    [{ id: "legacy_sales", purpose: "promotional", recordingRule: "never" }],
  );
  const sourcing = async () =>
    (await db.query("SELECT value FROM settings WHERE key = 'sourcing'")).rows[0].value;
  assert.deepEqual(await sourcing(), { monthlyBudgetUsd: 21 });
  await db.query(
    "UPDATE settings SET value = value || '{\"planTime\":\"18:40\"}' WHERE key = 'sourcing'",
  );
  await db.query(rehearsalSql("capture_legacy_sourcing"));
  await db.query(rehearsalSql("prepare_outreach_rollback"));
  await db.query(rehearsalSql("prepare_outreach_rollback"));
  assert.deepEqual(await sourcing(), {
    dailyLimit: 32,
    getMoreMax: 8,
    holdingLimit: 65,
    monthlyBudgetUsd: 21,
    planTime: "18:40",
  });
  assert.equal(
    (
      await db.query(
        `SELECT 1 FROM prospects p JOIN sourcing_runs r ON p."runId"=r.id JOIN "SearchVersion" v ON v.id=r."versionId",budget_ledger l WHERE r.id='url' AND r.kind='strict_v1' AND p.status='assigned' AND v.snapshot->>'mapping'='1' AND l.amount=200`,
      )
    ).rowCount,
    1,
  );
  // The full chain includes the unified ownership and campaign tables.
  const unifiedTables = [
    "prospect_movements",
    "prospect_assignments",
    "day_plans",
    "day_plan_items",
    "work_obligations",
    "line_workload_targets",
    "recognition_adjustments",
    "sourcing_campaign_plans",
    "sourcing_campaign_segments",
    "sourcing_campaign_leases",
  ];
  assert.equal(
    (
      await db.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='rehearsal' AND tablename = ANY($1)",
        [unifiedTables],
      )
    ).rowCount,
    unifiedTables.length,
  );
} finally {
  await db.end();
}
