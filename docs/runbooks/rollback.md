# Rollback

## Automatic (backend)

A failed backend deploy rolls itself back. If the migration, the seed, the container start or `/ready` fails, `deploy.sh` switches `state/release.env` back to the previous image, restarts the API and the worker, and checks `/ready`. The run fails and the admins get an email. Tested on 1 Dec 2026: a deploy whose migration step failed was back on the previous image, with `/ready` green, 6 seconds later.

## Manual: go back one backend release

Use this when a release deployed fine but misbehaves. In the browser terminal:

```bash
sudo bash -euo pipefail <<'BASH'
cd /opt/leadbase
source bin/lib.sh
exec 9>state/deploy.lock
flock -n 9 || die "another deploy is running"
target=$(sed -n 's/^LEADBASE_IMAGE=//p' state/previous.env)
prepare_guest_rollback "$target" || die "Guest rollback check failed. Do not start the previous image."
prepare_outreach_rollback "$target" || die "Outreach rollback check failed. Keep the previous image stopped and follow the restore procedure."
cp state/previous.env state/release.env
dc up -d --no-deps leadbase-api leadbase-worker
BASH
curl -s http://127.0.0.1:4000/ready
```

Then revert the bad change with a PR to `main`, so the next deploy doesn't bring it back. To go back further than one release, revert on `main` and let the deploy build it.

Before enabling Entra guest onboarding, install the updated server scripts from `infra/`. A rollback to an image without guest controls stops the API and worker, suspends guest accounts and revokes guest sessions and pending invitations. After a guest-aware release is restored, review and reactivate guests and resend pending invitations from Settings. Employee accounts and sessions are unaffected.

Before the first Outreach rollout, install the candidate's `deploy.sh` and `lib.sh` with the ops installer. Rolling back to a pre-Outreach image restores the legacy sourcing keys required by its settings parser. It preserves current shared settings and the migrated schema. If the snapshot is missing after the schema changed, the rollback stops the API and worker and requires an incident decision on restoring the encrypted pre-deploy backup or rolling forward. Keep prospect calling and new outreach paused until the previous CRM and its settings are verified.

## Frontend

Cloudflare keeps every Worker version. Cloudflare dashboard → Workers & Pages → `leadbase-frontend` → Deployments → choose the previous version → Rollback. Then revert the change on `main`.

## Undoing a migration

Image rollback keeps the current schema, so the previous release must work with it (see [Deploy](deploy.md), "Before merging"). If a migration damaged data, or the previous release cannot run on it:

1. Stop writes: `sudo docker compose -p leadbase -f /opt/leadbase/docker-compose.yml --env-file /opt/leadbase/state/release.env stop leadbase-api leadbase-worker`.
2. Find the backup taken just before that deploy: `sudo /opt/leadbase/bin/restore.sh list` (key `pre-deploy/leadbase-<time>-<sha12>.dump.age`).
3. Put the previous image back in `state/release.env` (as above, without starting the containers).
4. Restore the backup with `restore.sh production <key>` ([Restore](restore.md)). It keeps the current database under a new name.
5. Anything written between that backup and step 1 is not in the restored copy; recover it from the kept database if needed.
