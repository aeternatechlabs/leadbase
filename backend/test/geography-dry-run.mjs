// Read-only. Never infer a region from a search request or a phone number.
import pg from "pg";
import { stateCode } from "@leadbase/shared";
const url = new URL(process.env.DATABASE_URL);
if (url.hostname !== "localhost" || url.port !== "5432" || url.pathname !== "/leadbase_dev")
  throw Error("Unexpected target");
const c = new pg.Client({ connectionString: url.href });
await c.connect();
try {
  await c.query("BEGIN READ ONLY");
  const {
    rows: [target],
  } = await c.query(
    "SELECT current_database() db,current_schema() schema_name,host(inet_server_addr()) addr",
  );
  if (
    target.db !== "leadbase_dev" ||
    target.schema_name !== "public" ||
    !["127.0.0.1", "::1"].includes(target.addr)
  )
    throw Error("Unexpected database");
  let cursor = "",
    deterministic = 0,
    unknown = 0;
  for (;;) {
    const { rows } = await c.query(
      `SELECT id,address FROM prospects WHERE id>$1 AND (to_jsonb(prospects)->>'stateCode') IS NULL ORDER BY id LIMIT 250`,
      [cursor],
    );
    if (!rows.length) break;
    for (const row of rows) {
      cursor = row.id;
      if (stateCode(null, row.address)) deterministic++;
      else unknown++;
    }
  }
  process.stdout.write(JSON.stringify({ deterministic, unknown }) + "\n");
} finally {
  await c.query("ROLLBACK");
  await c.end();
}
