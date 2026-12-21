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

Meta's webhook is `https://dev-api.aeternatechlabs.com/webhooks/meta`; Sarvam's hooks are `/webhooks/sarvam/<token>/on-start` and `/on-end`; Vobiz calls back `/webhooks/vobiz/{answer,hangup,status,recording,notice}`. The tunnel only serves that one hostname; every other request gets a 404.

## WhatsApp (Phase 3)

1. Once per database: `pnpm --filter @leadbase/backend cli seed-whatsapp` loads knowledge v1 (live) and the 20 approved templates (drafts). Run it again after the templates change: drafts never sent to Meta take the new text, and nothing else is overwritten.
2. Run the API, the worker and the tunnel together. The worker runs the AI replies, so without it messages are stored but nobody answers.
3. Meta webhook: WhatsApp → Configuration → callback `https://dev-api.aeternatechlabs.com/webhooks/meta`, verify token = `META_VERIFY_TOKEN` from `backend/.env`, subscribe to `messages`, `message_template_status_update` and `template_category_update`.
4. Templates → "Submit 20 to Meta". Meta decides within about 24 hours; status updates by webhook, or press "Check status".
5. Settings → Integrations → Test checks Meta, Gemini and R2 without showing any key.

Offline, `pnpm test` and `pnpm test:e2e` use fake Meta and Gemini clients (`backend/test/fake-integrations.ts`) and never send a real message.

## AI calls with Sarvam (Phase 4)

1. Keys are in `backend/.env` (see `.env.example`). `SARVAM_API_KEY` must be a Voice Agents key from apps.sarvam.ai → Settings → API Key; the developer key from indus.sarvam.ai gets HTTP 401 "Invalid API key format".
2. The agent (`SARVAM_APP_ID`, version `SARVAM_APP_VERSION`) has the input variables `member_id`, `lead_id`, `name`, `service_interest`, `language`, `whatsapp_consent`, `transfer_allowed`; the output variables `outcome`, `service_interest`, `timeline`, `preferred_time`, `language`, `summary`; and one API tool `leadbase_on_start` that runs **on_start**: POST `https://dev-api.aeternatechlabs.com/webhooks/sarvam/<SARVAM_WEBHOOK_TOKEN>/on-start` with `{"member_id", "lead_id", "interaction_id"}`, saving `name`, `whatsapp_consent` and `transfer_allowed` from the reply. After every change, commit the agent and update `SARVAM_APP_VERSION`.
3. Call results come from a stored webhook config (`SARVAM_WEBHOOK_ID`) pointing at `…/webhooks/sarvam/<token>/on-end`. Sarvam signs each with `Sarvam-Signature` (HMAC-SHA256 of `<Sarvam-Timestamp>.<raw body>` with `SARVAM_WEBHOOK_SECRET`). The config was created through the API on 29 Nov 2026; the secret is shown only once, so if it is lost, create a new config and replace both lines.
4. Run the API, the **worker** and the tunnel. The worker processes call results, places second attempts 24 hours later and fetches recordings and transcripts to R2 every minute.
5. While "AI calls to real customers" is off (Settings → Compliance), only listed test numbers are called. Test numbers ring at any time; real customers only in the outbound hours.
6. Start campaigns from Leadbase (AI calls page, or select leads → AI call). Never from Sarvam's dashboard, which skips the consent, suppression and hours checks.

Offline, `pnpm test` and `pnpm test:e2e` use a fake Sarvam client and never place a call.

## Team dialer with Vobiz (Phase 5)

1. Keys are in `backend/.env`: `VOBIZ_AUTH_ID`, `VOBIZ_AUTH_TOKEN`, `VOBIZ_CALLER_ID` (the ordinary DID, `+918064264631`), `WEBHOOK_BASE_URL=https://dev-api.aeternatechlabs.com` and `SARVAM_TTS_API_KEY` (a Model API key from indus.sarvam.ai, not the Voice Agents key). `VOBIZ_CALLER_ID_140` stays empty until a 140-series number exists.
2. The auth token also signs every Vobiz callback. Leadbase checks `X-Vobiz-Signature` (V1, over the parameters) and `X-Vobiz-Signature-V3` with its nonce, over `WEBHOOK_BASE_URL` plus the path, and refuses a nonce seen in the last 5 minutes.
3. Run the API, the **worker** and the tunnel. The worker processes hangup and recording callbacks, downloads each recording to R2 (then deletes Vobiz's copy) and runs recording retention nightly at 02:30 IST.
4. Settings → Calls and dialer: set each agent's mobile, the call types and their recording rules, Record all calls, the notice in EN/HI/KN and retention. Saving the notice builds the three audio clips with Sarvam text-to-speech and stores them in R2. If a clip can't be built, the call uses Vobiz's own voice (Kannada falls back to English), so a recorded call always plays a notice.
5. A call: Lead page → Call. The agent's mobile rings first; when they answer, Vobiz dials the customer from the company number and plays the notice when recording is on.
6. Inbound: once the Vobiz account is off trial, press **Connect inbound calls** in Settings → Calls and dialer. It creates the Vobiz application and attaches the number. Trial numbers are outbound only.
7. While "Team calls to real customers" is off (Settings → Compliance), only listed test numbers can be called. Test numbers ring at any hour; real customers only in the outbound hours.

Offline, `pnpm test` and `pnpm test:e2e` use a fake Vobiz client and never place a call.

## Plivo offline implementation

Plivo is an alternate human-call provider behind `TEAM_CALL_PROVIDER`; leave the default at
`vobiz` until local acceptance and the separately authorized pilot. `backend/.env.example`
contains the optional keys; the ignored local `backend/.env` has empty placeholders. The API
and worker both read the same settings and must be restarted after changes. Plivo test mode
allows only configured test endpoints and test call types. Service-mode calling, prospect/
promotional calling and 140 use remain blocked. Never treat the read-only integration test as
permission to dial. See [Plivo operator notes](plivo.md) for callback security, outstanding
release gates and the owner-authorized pilot and rollback steps.

The Plivo webhook routes are `/webhooks/plivo/{answer,notice,status,hangup,recording}` on the
configured public API origin. Recording callbacks persist metadata first; the worker's dialer
sweep retries secure archival to private R2 and provider-copy deletion. Offline Plivo tests use
synthetic credentials, fake provider responses and the disposable `leadbase_test` database.

## Testing the website form locally

`WEBSITE_FORM_SECRET` is in `backend/.env`. To send a signed test enquiry to a local API, sign `${timestamp}.${body}` with HMAC-SHA256 and send headers `x-leadbase-timestamp` and `x-leadbase-signature`. `tests/e2e/crm.spec.ts` (`sendWebsiteForm`) shows the exact request. The website side is in [docs/website-form](../website-form/README.md).

## Schema changes

1. Edit `packages/db/prisma/schema.prisma`.
2. `pnpm --filter @leadbase/db migrate:dev --name <change>` creates and applies the migration.
3. Commit the schema and the new folder under `packages/db/prisma/migrations/`.
