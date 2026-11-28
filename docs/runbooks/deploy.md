# Deploy

Completed in Phase 3 (MASTER-PLAN §15, §20).

Planned flow: merging to `main` runs CI, then "Deploy backend (Lightsail)" takes a backup, applies migrations, restarts the containers and checks `/ready`, rolling back on failure. "Deploy frontend (Cloudflare)" publishes `frontend/out` to the `leadbase-frontend` Worker.

Known from Phase 2, for the Phase 3 setup:

- The backend runs as two containers from one image: `leadbase-api` (`node dist/server.js`) and `leadbase-worker` (`node dist/worker.js`). The API only queues jobs in pg-boss. The worker runs them: website enquiries (`website-form.process`) and the "callback due in 15 minutes" sweep (`tasks.notify-due`), which pg-boss schedules every minute in IST. Run exactly one worker; only it has scheduling on. If it is down, enquiries wait in `webhook_events` and reminders pause; both catch up when it starts.
- To check the worker on the server: its log shows `"msg":"job done"` lines for both jobs, and `/audit` shows new website leads.
- After migrations, run `pnpm --filter @leadbase/db seed`. It is idempotent: it adds missing system roles and starting tags and keeps every edit.
- `WEBSITE_FORM_SECRET` must be set in `/opt/leadbase/.env`, or the API refuses to start. The website host needs the same value ([Rotate secrets](rotate-secrets.md)).
- `/api/events` is a long-lived SSE stream; Caddy and Cloudflare must not buffer it. The API sends a ping every 25 seconds and the header `x-accel-buffering: no`.
