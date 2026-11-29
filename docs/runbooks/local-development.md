# Local development

Windows 11, PowerShell, Node 24, pnpm, PostgreSQL 17 installed natively (no Docker locally).

## First time

1. `pnpm install`
2. `backend/.env` holds every secret (never committed). `backend/.env.example` lists the variables.
3. Databases: role `leadbase` owns `leadbase_dev` (the app) and `leadbase_test` (tests, wiped on every run). The role needs `CREATEDB` for Prisma Migrate's shadow database.
4. Apply migrations to the dev database: `pnpm --filter @leadbase/db migrate:deploy`
5. Seed roles and the starting tags: `pnpm --filter @leadbase/db seed`
6. Seed the first admins: see [Admin accounts](admin-accounts.md).

## Every day

| Command                                      | What it does                                                                                                                                                        |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm dev`                                   | API on http://localhost:4000 and CRM on http://localhost:3000                                                                                                       |
| `pnpm --filter @leadbase/backend dev:worker` | The job worker: website form intake, Meta webhooks (AI replies, media, statuses), "task due" reminders and the handoff escalation sweep. Run it next to `pnpm dev`. |
| `pnpm lint`                                  | ESLint in every package                                                                                                                                             |
| `pnpm typecheck`                             | TypeScript in every package                                                                                                                                         |
| `pnpm test`                                  | Unit tests, plus API integration tests against `leadbase_test`                                                                                                      |
| `pnpm build`                                 | Builds every package; the CRM is a static export in `frontend/out`                                                                                                  |
| `pnpm test:e2e`                              | Playwright and axe against the static CRM build. Run `pnpm build` first.                                                                                            |

The API and the worker read `backend/.env` once, at start. After changing a key, stop both and start them again; check that nothing old still holds port 4000 (`Get-NetTCPConnection -LocalPort 4000 -State Listen`).

`pnpm dev` uses the real Microsoft app registration and the dev database. Tests and `pnpm test:e2e` never do: they use `leadbase_test`, a mock Microsoft identity provider on port 4455, and write email to `.outbox/` instead of sending it.

## Background jobs and live updates

- The API only queues jobs (pg-boss, schema `pgboss` in the same database). The worker runs them: website enquiries, and the "callback due in 15 minutes" sweep, which pg-boss schedules every minute. Without the worker, website enquiries are stored in `webhook_events` but no lead appears until it starts; nothing is lost.
- Live updates (`/api/events`) use PostgreSQL LISTEN/NOTIFY, so the API and the worker can be separate processes.
- `pnpm test` includes `backend/test/worker.test.ts`, which runs both jobs through real pg-boss instances: one that only queues, as the API does, and one that works, as the worker does.
- The other tests and `pnpm test:e2e` run jobs inside the API process, so they need no worker.

## Webhooks from Meta, Sarvam and Vobiz (dev tunnel)

Until production (Phase 6), the Cloudflare named tunnel `leadbase-dev` exposes the local API at `https://dev-api.aeternatechlabs.com` → `http://localhost:4000`. Its config is `%USERPROFILE%\.cloudflared\leadbase-dev.yml` and its credentials are `%USERPROFILE%\.cloudflared\<tunnel-id>.json` (secret, outside the repo). Start it next to `pnpm dev`:

```powershell
& "C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --config "$env:USERPROFILE\.cloudflared\leadbase-dev.yml" run leadbase-dev
```

Meta's webhook is `https://dev-api.aeternatechlabs.com/webhooks/meta`. The tunnel only serves that one hostname; every other request gets a 404.

## WhatsApp (Phase 3)

1. Once per database: `pnpm --filter @leadbase/backend cli seed-whatsapp` loads knowledge v1 (live) and the 20 approved templates (drafts). It never overwrites existing rows.
2. Run the API, the worker and the tunnel together. The worker runs the AI replies, so without it messages are stored but nobody answers.
3. Meta webhook: WhatsApp → Configuration → callback `https://dev-api.aeternatechlabs.com/webhooks/meta`, verify token = `META_VERIFY_TOKEN` from `backend/.env`, subscribe to `messages`, `message_template_status_update` and `template_category_update`.
4. Templates → "Submit 20 to Meta". Meta decides within about 24 hours; status updates by webhook, or press "Check status".
5. Settings → Integrations → Test checks Meta, Gemini and R2 without showing any key.

Offline, `pnpm test` and `pnpm test:e2e` use fake Meta and Gemini clients (`backend/test/fake-integrations.ts`) and never send a real message.

## Testing the website form locally

`WEBSITE_FORM_SECRET` is in `backend/.env`. To send a signed test enquiry to a local API, sign `${timestamp}.${body}` with HMAC-SHA256 and send headers `x-leadbase-timestamp` and `x-leadbase-signature`. `tests/e2e/crm.spec.ts` (`sendWebsiteForm`) shows the exact request. The website side is in [docs/website-form](../website-form/README.md).

## Schema changes

1. Edit `packages/db/prisma/schema.prisma`.
2. `pnpm --filter @leadbase/db migrate:dev --name <change>` creates and applies the migration.
3. Commit the schema and the new folder under `packages/db/prisma/migrations/`.
