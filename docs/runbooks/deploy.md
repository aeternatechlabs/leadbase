# Deploy

Every merge to `main` deploys automatically, and nothing else does (MASTER-PLAN §15). Pushing a phase branch never changes the live site.

## Where things run

| Piece               | Where                                                                                                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRM                 | Cloudflare Worker `leadbase-frontend` at `https://leadbase.aeternatechlabs.com` (static assets, `frontend/wrangler.jsonc`)                                                        |
| API and webhooks    | `https://leadbase-api.aeternatechlabs.com` → Cloudflare (Full (strict), Origin CA certificate) → `leadbase-caddy` → `leadbase-api`                                                |
| Server              | Lightsail `aeterna-prod-server`, hostname `leadbase-backend`, `13.234.2.38`, Mumbai                                                                                               |
| Containers          | `leadbase-caddy` (host network), `leadbase-api` (512m, `127.0.0.1:4000`), `leadbase-worker` (384m), `leadbase-postgres` (512m, no host port)                                      |
| Files on the server | `/opt/leadbase/`: `.env` and `postgres.env` (root, 600), `docker-compose.yml`, `Caddyfile`, `certs/`, `bin/` (scripts), `state/release.env` (live image) and `state/previous.env` |
| Images              | `ghcr.io/aeternatechlabs/leadbase-backend:<git sha>` (private). The server keeps the live and the previous image.                                                                 |

## What a merge does (`.github/workflows/deploy.yml`)

1. **Gate.** The push must be the merge commit of a PR into `main`, the PR's CI check "Lint, typecheck, test, build" must have passed, and the merged code must be identical to what CI tested. Otherwise nothing deploys and the admins get an email.
2. **Path filters.** `backend/**`, `packages/**`, the lockfile, `infra/Dockerfile` or `.dockerignore` → backend. `frontend/**`, `packages/**` or the lockfile → frontend. Docs-only changes deploy nothing. The files are compared with the last merge that deployed successfully, not the previous commit, so a merge whose deploy failed or never ran (for example during a GitHub outage) goes out with the next merged PR.
3. **Deploy backend (Lightsail).** Build the image in CI and push it to GHCR. Then SSH as `deploy`, whose key can only run `deploy <sha> <actor>` (`/opt/leadbase/bin/deploy-entry.sh`), and run `deploy.sh`:
   - pull the image with the run's short-lived token (never stored)
   - encrypted backup to `leadbase-prod-backups/pre-deploy/` (no backup, no deploy)
   - `prisma migrate deploy`, then `prisma db seed` (idempotent)
   - restart `leadbase-api` and `leadbase-worker`
   - wait for the healthcheck and `/ready`, and check the worker stays up
   - **on any failure, switch back to the previous image** and check `/ready` again
4. **Deploy frontend (Cloudflare).** For a combined release, wait for the backend job and its public readiness check. For a frontend-only release, the backend job is skipped. Build the static CRM with `NEXT_PUBLIC_API_URL=https://leadbase-api.aeternatechlabs.com`, then `wrangler deploy`.
5. Both jobs check the live site. One deploy runs at a time (`concurrency: deploy-production`).
6. **Failure email.** If any job fails, the server emails `ALERT_EMAILS` from `no-reply@` with a link to the run.

On the server, the deploy step itself takes about 40 seconds (measured 1 Dec 2026); the image build in CI takes most of the rest.

## Before merging

- CI must pass on the PR. If `main` moved after CI ran (another PR merged), click **Update branch** on the PR and wait for CI again, or the gate refuses the deploy.
- **Migrations must be backward compatible with the previous release.** Rollback restores only the image, not the database. Add columns and tables freely; rename or drop in a later PR, after the code that stopped using them is live. If a migration cannot be undone safely, plan it as in [Rollback](rollback.md) ("Undoing a migration").
- **For the first O1–O6 rollout**, use the [Outreach release checklist](../OUTREACH-AUDIT.md#authorized-production-sequence). Install the candidate's ops scripts before merging. The first Outreach image stops the old API and worker after the backup, captures the legacy sourcing settings, and then migrates. Allow for this interruption in the release window.
- **Before the first Entra guest rollout**, install the updated server scripts so an older image cannot reuse guest sessions. Verify that the production app registration matches the API's Microsoft callback URL, that the configured app has Graph `User.Invite.All` application consent and delegated `User.Read`, and that Microsoft Graph mail is working. Run one authorized pilot invitation through the production email, Entra redemption, MFA under the tenant policy, and scoped Leadbase sign-in before sending the remaining invitations.

## Watching a deploy

GitHub → Actions → Deploy. On the server (browser terminal):

```bash
cat /opt/leadbase/state/release.env           # live image
sudo docker ps                                # all four containers Up, api healthy
curl -s http://127.0.0.1:4000/ready           # {"status":"ok",...}
sudo docker logs --tail 50 leadbase-worker    # "leadbase worker running", then job lines
```

## GitHub secrets

| Secret                  | What                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DEPLOY_SSH_KEY`        | Private half of the `github-deploy@leadbase` key. The server allows it only the deploy command.                                                     |
| `CLOUDFLARE_API_TOKEN`  | Custom token `leadbase-github-deploy`: Account · Workers Scripts · Edit, Zone · Workers Routes · Edit, Zone · Zone · Read, on `aeternatechlabs.com` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID                                                                                                                               |

The server's IP, the `deploy` user and the server's SSH host key are not secret; they are in `deploy.yml`.

## Changing `infra/` (Caddyfile, compose file, scripts, sudoers, timer)

These are installed by hand, rarely, from an admin SSH session:

```bash
git archive HEAD infra | ssh ubuntu@13.234.2.38 \
  'rm -rf /tmp/lb-infra && mkdir /tmp/lb-infra && tar -x -C /tmp/lb-infra &&
   sudo bash /tmp/lb-infra/infra/scripts/install-ops.sh /tmp/lb-infra/infra; rm -rf /tmp/lb-infra'
```

`install-ops.sh` checks the sudoers file before installing it and restarts Caddy only when the Caddyfile changed. A compose change takes effect on the next deploy, or now with `sudo docker compose -p leadbase -f /opt/leadbase/docker-compose.yml --env-file /opt/leadbase/state/release.env up -d`.

## Changing the server `.env`

Edit it with the hidden-prompt one-liner in [Rotate secrets](rotate-secrets.md), then recreate the two app containers (a restart does not reread `env_file`):

```bash
sudo docker compose -p leadbase -f /opt/leadbase/docker-compose.yml --env-file /opt/leadbase/state/release.env up -d --force-recreate leadbase-api leadbase-worker
```

## Operating notes

- Run exactly one worker. Only it schedules jobs (website enquiries, AI replies, call results, recording downloads, the 02:30 IST recording retention). If it is down, work waits in the database and catches up when it starts.
- `/api/events` is a long-lived SSE stream; Caddy has `flush_interval -1` and the API sends a ping every 25 seconds.
- Caddy answers `/internal/*` with 404. The Leadbase worker runs the schedules through pg-boss. Outreach Blueprint §0 cancels n8n.
- On a fresh database, run once after the first migration: `seed-admins` and `seed-whatsapp` ([Admin accounts](admin-accounts.md)). `prisma db seed` runs in every deploy.
- Cloudflare's IP ranges are in two places: ufw (set by `bootstrap-server.sh` from cloudflare.com/ips) and the Caddyfile's `trusted_proxies`. If Cloudflare changes them, rerun the bootstrap script and update the Caddyfile.
