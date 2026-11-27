# Local development

Windows 11, PowerShell, Node 24, pnpm, PostgreSQL 17 installed natively (no Docker locally).

## First time

1. `pnpm install`
2. `backend/.env` holds every secret (never committed). `backend/.env.example` lists the variables.
3. Databases: role `leadbase` owns `leadbase_dev` (the app) and `leadbase_test` (tests, wiped on every run). The role needs `CREATEDB` for Prisma Migrate's shadow database.
4. Apply migrations to the dev database: `pnpm --filter @leadbase/db migrate:deploy`
5. Seed roles: `pnpm --filter @leadbase/db seed`
6. Seed the first admins: see [Admin accounts](admin-accounts.md).

## Every day

| Command          | What it does                                                             |
| ---------------- | ------------------------------------------------------------------------ |
| `pnpm dev`       | API on http://localhost:4000 and CRM on http://localhost:3000            |
| `pnpm lint`      | ESLint in every package                                                  |
| `pnpm typecheck` | TypeScript in every package                                              |
| `pnpm test`      | Unit tests, plus API integration tests against `leadbase_test`           |
| `pnpm build`     | Builds every package; the CRM is a static export in `frontend/out`       |
| `pnpm test:e2e`  | Playwright and axe against the static CRM build. Run `pnpm build` first. |

`pnpm dev` uses the real Microsoft app registration and the dev database. Tests and `pnpm test:e2e` never do: they use `leadbase_test`, a mock Microsoft identity provider on port 4455, and write email to `.outbox/` instead of sending it.

## Schema changes

1. Edit `packages/db/prisma/schema.prisma`.
2. `pnpm --filter @leadbase/db migrate:dev --name <change>` creates and applies the migration.
3. Commit the schema and the new folder under `packages/db/prisma/migrations/`.
