import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Integration tests run against a real PostgreSQL database (MASTER-PLAN §5): DATABASE_URL_TEST.
 * Applies migrations once before the run. Locally the URL comes from backend/.env; in CI from env.
 */
export default function setup() {
  const envFile = fileURLToPath(new URL("../.env", import.meta.url));
  if (!process.env.DATABASE_URL_TEST && existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST is not set");
  if (url === process.env.DATABASE_URL)
    throw new Error("DATABASE_URL_TEST must differ from DATABASE_URL");

  const dbDir = fileURLToPath(new URL("../../packages/db", import.meta.url));
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: dbDir,
    env: { ...process.env, DATABASE_URL: url },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}
