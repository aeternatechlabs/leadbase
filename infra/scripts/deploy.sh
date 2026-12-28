#!/usr/bin/env bash
# Deploys one backend release on leadbase-backend (MASTER-PLAN §15, runbooks/deploy.md).
# GitHub Actions calls it as the `deploy` user through deploy-entry.sh and sudo:
#
#   deploy.sh deploy <40-char git sha> <github actor>   a short-lived GHCR token arrives on stdin
#   deploy.sh notify-failure <run id>                   emails the admins about a failed run
#
# Steps: pull the image → encrypted pre-deploy backup → migrate and seed → restart api and worker →
# check /ready → on any failure, go back to the previous image. Rollback restores only the image,
# so every migration must stay backward compatible with the previous release (§15).
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

REPO_IMAGE=ghcr.io/aeternatechlabs/leadbase-backend
RUNS_URL=https://github.com/aeternatechlabs/leadbase/actions/runs
STATE=$LEADBASE_DIR/state

[[ $EUID -eq 0 ]] || die "run as root"
mode=${1:-}

if [[ $mode == notify-failure ]]; then
  run=${2:-}
  [[ $run =~ ^[0-9]{1,20}$ ]] || die "bad run id"
  notify_admins "Leadbase: production deploy FAILED" "A production deploy from main failed.

Run: $RUNS_URL/$run
Live release on the server: $(sed -n 's/^LEADBASE_IMAGE=//p' "$STATE/release.env")

A failed backend deploy rolls back to the previous release on its own; the run log shows what
happened. Runbook: docs/runbooks/deploy.md"
  exit 0
fi

sha=${2:-}
actor=${3:-}
[[ $mode == deploy && $sha =~ ^[0-9a-f]{40}$ && $actor =~ ^[A-Za-z0-9-]{1,39}(\[bot\])?$ ]] ||
  die "usage: deploy.sh deploy <40-char sha> <actor> | deploy.sh notify-failure <run id>"

exec 9>"$STATE/deploy.lock"
flock -n 9 || die "another deploy is running"

image="$REPO_IMAGE:$sha"
current=$(sed -n 's/^LEADBASE_IMAGE=//p' "$STATE/release.env")
[[ -n $current ]] || die "no current release in $STATE/release.env"
log "deploying $image (live: $current)"

# 1. Pull. The token is used once, in a throwaway Docker config, and never stored.
token=$(head -c 4096 || true)
if ! docker image inspect "$image" >/dev/null 2>&1; then
  [[ -n $token ]] || die "no registry token on stdin"
  cfg=$(mktemp -d)
  printf '%s' "$token" | DOCKER_CONFIG=$cfg docker login ghcr.io -u "$actor" --password-stdin >/dev/null
  DOCKER_CONFIG=$cfg docker pull -q "$image" >/dev/null || { rm -rf "$cfg"; die "pull failed: $image"; }
  rm -rf "$cfg"
fi
unset token
revision=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
[[ $revision == "$sha" ]] || die "image revision is '$revision', expected $sha"
log "image ready"

# 2. Backup before anything changes. No backup, no deploy.
"$LEADBASE_DIR/bin/backup.sh" pre-deploy "${sha:0:12}" || die "pre-deploy backup failed; nothing changed"

wait_ready() {
  local _ health
  for _ in $(seq 1 45); do
    health=$(docker inspect -f '{{.State.Health.Status}}' leadbase-api 2>/dev/null || true)
    if [[ $health == healthy ]] && curl -fsS -o /dev/null http://127.0.0.1:4000/ready; then
      # The worker has no health endpoint: it must stay up with no restarts.
      sleep 5
      [[ $(docker inspect -f '{{.State.Running}} {{.RestartCount}}' leadbase-worker) == "true 0" ]] && return 0
      return 1
    fi
    sleep 2
  done
  return 1
}

rollback() {
  log "FAILED: $1. Rolling back to $current"
  prepare_guest_rollback "$current" || die "Guest rollback check failed. Do not start the previous image until the check succeeds."
  prepare_outreach_rollback "$current" || die "Outreach rollback check failed. Keep the previous image stopped and follow the rollback runbook."
  printf 'LEADBASE_IMAGE=%s\n' "$current" >"$STATE/release.env"
  dc up -d --no-deps leadbase-api leadbase-worker </dev/null
  if wait_ready; then
    log "rolled back: $current is serving and /ready is green"
  else
    log "ROLLBACK FAILED: $current is not ready. Follow docs/runbooks/incident.md"
  fi
  exit 1
}

# 3. Switch the release, migrate, seed, restart, check.
current_outreach=$(outreach_image "$current") || die "could not inspect the live image"
next_outreach=$(outreach_image "$image") || die "could not inspect the new image"
if [[ $current_outreach != 1 && $next_outreach == 1 ]]; then
  dc stop leadbase-api leadbase-worker </dev/null || rollback "could not stop the pre-Outreach release"
  capture_legacy_sourcing || rollback "could not capture the pre-Outreach settings"
fi
printf 'LEADBASE_IMAGE=%s\n' "$current" >"$STATE/previous.env"
printf 'LEADBASE_IMAGE=%s\n' "$image" >"$STATE/release.env"
dc run --rm -T --no-deps -w /app/db leadbase-api prisma migrate deploy </dev/null || rollback "prisma migrate deploy"
dc run --rm -T --no-deps -w /app/db leadbase-api prisma db seed </dev/null || rollback "prisma db seed"
dc up -d --no-deps leadbase-api leadbase-worker </dev/null || rollback "container start"
wait_ready || rollback "/ready did not go green"
[[ $(docker inspect -f '{{.Config.Image}}' leadbase-api) == "$image" ]] || rollback "api is not running $image"
log "live: $image"

# 4. Keep only the live and previous images.
docker image ls --format '{{.Repository}}:{{.Tag}}' |
  grep -E "^(ghcr\.io/[a-z0-9-]+/leadbase-backend|leadbase):" | grep -vxF -e "$image" -e "$current" |
  xargs -r docker rmi >/dev/null 2>&1 || true
docker image prune -f >/dev/null
log "deploy finished"
