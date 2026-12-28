// Run from the repo root. Only the explicitly named, disposable local fixtures are allowed.
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import { createConnection } from "node:net";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
const { Client } = createRequire(new URL("../backend/package.json", import.meta.url))("pg");
const mode = process.argv[2] ?? "check";
const browser = "pnpm exec playwright test tests/e2e/company-search.spec.ts --workers=1";
const commands = new Map([
  ["backend", "node backend/test/rehearse-upgrade.mjs && pnpm --filter @leadbase/backend test"],
  ["all", "pnpm exec playwright test"],
  ["reflow", "pnpm exec playwright test reflow.spec.ts"],
  ["ui", "pnpm exec playwright test workspace.spec.ts layout.spec.ts a11y.spec.ts"],
  ["focus", browser],
  ["check", browser + " --list"],
  ["watch", browser + " --headed --trace on"],
  ["step", browser + ' --debug -g "a v2 company moves"'],
  [
    "rules",
    'pnpm --filter @leadbase/backend exec vitest run test/sourcing.test.ts -t "phone-first|company search v2|strict zero-contact|strict rejected-input" --reporter=verbose',
  ],
]);
if (!commands.has(mode)) throw Error("Choose " + [...commands.keys()].join(", "));
const source =
  process.env.LB_DISPOSABLE_ADMIN ??
  parseEnv(readFileSync("backend/.env", "utf8")).DATABASE_URL_TEST;
if (!source || !URL.canParse(source))
  throw Error("Missing local DATABASE_URL_TEST in backend/.env.");
const url = new URL(source);
if (
  !["postgresql:", "postgres:"].includes(url.protocol) ||
  url.hostname !== "localhost" ||
  (url.port && url.port !== (process.env.LB_DISPOSABLE_ADMIN ? "55439" : "5432")) ||
  url.pathname !== (process.env.LB_DISPOSABLE_ADMIN ? "/postgres" : "/leadbase_test")
)
  throw Error("Unrecognized database setup. Stopping before test startup.");
url.search = "";
url.hash = "";
if (!["backend", "rules"].includes(mode) && !existsSync("frontend/out/login/index.html"))
  throw Error("The local browser build is missing. Stop and check the build.");
if (!["backend", "rules"].includes(mode)) {
  const dir = "frontend/out/_next/static/chunks";
  if (
    !readdirSync(dir, { recursive: true }).some(
      (f) =>
        f.endsWith(".js") && readFileSync(dir + "/" + f, "utf8").includes("http://localhost:4308"),
    )
  )
    throw Error("Build frontend with NEXT_PUBLIC_API_URL=http://localhost:4308 before testing.");
}
for (const port of mode === "check"
  ? [3308, 4308, 4456, 4457]
  : ["rules", "backend"].includes(mode)
    ? [4455, 4457]
    : [3308, 4308, 4456]) {
  for (const host of ["127.0.0.1", "::1"]) {
    const busy = await new Promise((resolve) => {
      const s = createConnection({ port, host });
      s.once("connect", () => {
        s.destroy();
        resolve(true);
      });
      s.once("error", () => resolve(false));
    });
    if (busy)
      throw Error("Port " + port + " is occupied. Close the conflicting local server first.");
  }
}
const targets =
  mode === "check"
    ? ["browser", "fast"]
    : [["rules", "backend"].includes(mode) ? "fast" : "browser"];
const created = [];
try {
  for (const target of targets) {
    const name = "lb_offline_" + target + "_" + Date.now();
    url.pathname = process.env.LB_DISPOSABLE_ADMIN ? "/postgres" : "/leadbase_test";
    const admin = new Client({ connectionString: url.href });
    await admin.connect();
    try {
      const {
        rows: [r],
      } = await admin.query(
        "SELECT current_database() db, current_schema() AS schema, host(inet_server_addr()) AS host",
      );
      if (
        r.db !== url.pathname.slice(1) ||
        r.schema !== "public" ||
        !["::1", "127.0.0.1"].includes(r.host)
      )
        throw Error("Unexpected endpoint");
      await admin.query("CREATE DATABASE " + name + " TEMPLATE template0");
      created.push({ name, endpoint: url.href });
    } finally {
      await admin.end();
    }
    url.pathname = "/" + name;
    const db = new Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
    try {
      await db.connect();
      const {
        rows: [row],
      } = await db.query(
        "SELECT (SELECT datdba=current_user::regrole FROM pg_database WHERE datname=current_database()) AS owned, current_database() AS db, current_schema() AS schema, host(inet_server_addr()) AS host",
      );
      if (
        !row.owned ||
        row.db !== name ||
        row.schema !== "public" ||
        !["127.0.0.1", "::1"].includes(row.host)
      )
        throw Error();
      console.log("Verified disposable local database", name);
    } catch {
      throw Error("Cannot verify " + name + ". Stopped without starting tests.");
    } finally {
      await db.end();
    }
  }
  if (mode !== "check") console.log("Resetting synthetic test data only in", url.pathname.slice(1));
  try {
    execSync(commands.get(mode), {
      stdio: "inherit",
      env: {
        ...process.env,
        LB_DISPOSABLE_ADMIN: undefined,
        LB_ISOLATED: "1",
        DATABASE_URL_TEST: url.href,
        DATABASE_URL: "postgresql://localhost:1/blocked",
        NEXT_TELEMETRY_DISABLED: "1",
        TURBO_TELEMETRY_DISABLED: "1",
        DO_NOT_TRACK: "1",
        CI: "",
        PWDEBUG: "",
      },
    });
  } catch (e) {
    process.exitCode = e.status || 1;
  }
} finally {
  for (const { name, endpoint } of created) {
    const admin = new Client({ connectionString: endpoint });
    try {
      await admin.connect();
      const { rowCount } = await admin.query(
        "SELECT 1 FROM pg_database WHERE datname=$1 AND datdba=current_user::regrole AND host(inet_server_addr()) IN ('::1','127.0.0.1') AND NOT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname=$1)",
        [name],
      );
      if (rowCount !== 1 || !/^lb_offline_(fast|browser)_[0-9]+$/.test(name)) throw Error();
      await admin.query("DROP DATABASE " + name);
    } catch {
      console.warn("Retained disposable database for inspection", name);
    } finally {
      await admin.end();
    }
  }
}
