#!/usr/bin/env bash
# Encrypted PostgreSQL backup to R2 leadbase-prod-backups (MASTER-PLAN §15).
#
#   backup.sh daily              nightly (leadbase-backup.timer, 01:30 IST); on the 1st of each
#                                month (IST) the same file is also stored under monthly/
#   backup.sh pre-deploy <label> before each deploy (deploy.sh); <label> is the release tag
#
# The dump is encrypted with BACKUP_AGE_PUBLIC_KEY while it streams, so no plaintext dump ever
# touches the disk. The server cannot decrypt it: the private key stays offline with the owner.
# R2 lifecycle rules delete daily/ and pre-deploy/ after 31 days and monthly/ after 366 days.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

kind=${1:-daily}
label=${2:-}
case $kind in
  daily) [[ -z $label ]] || die "daily takes no label" ;;
  pre-deploy) [[ $label =~ ^[A-Za-z0-9._-]{1,64}$ ]] || die "pre-deploy needs a label like a release tag" ;;
  *) die "usage: backup.sh daily | backup.sh pre-deploy <label>" ;;
esac

on_fail() {
  log "backup FAILED ($kind) at line $1"
  # A failed pre-deploy backup stops the deploy, and deploy.sh sends that alert.
  [[ $kind == daily ]] && notify_admins "Leadbase: nightly backup FAILED" \
    "The nightly database backup on leadbase-backend failed at $(date -u +%FT%TZ) (script line $1).

Check: sudo journalctl -u leadbase-backup --since today
Runbook: docs/runbooks/restore.md" || true
}
trap 'on_fail $LINENO' ERR

recipient=$(envget BACKUP_AGE_PUBLIC_KEY)
[[ $recipient =~ ^age1[a-z0-9]{58}$ ]] || { on_fail "$LINENO (BACKUP_AGE_PUBLIC_KEY not set)"; exit 1; }

umask 077
work=$(mktemp -d /var/tmp/leadbase-backup.XXXXXX)
trap 'rm -rf "$work"' EXIT
name="leadbase-$(date -u +%Y%m%dT%H%M%SZ)${label:+-$label}.dump.age"

docker exec leadbase-postgres pg_dump -U leadbase -d leadbase --format=custom --compress=6 |
  age -r "$recipient" >"$work/$name"
size=$(stat -c %s "$work/$name")
((size > 1024)) || { on_fail "$LINENO (dump is only $size bytes)"; exit 1; }

r2_put "$work/$name" "$kind/$name"
remote=$(r2_size "$kind/$name")
[[ $remote == "$size" ]] || { on_fail "$LINENO (R2 has $remote bytes, local $size)"; exit 1; }
log "backup ok: $kind/$name ($size bytes)"

if [[ $kind == daily && $(TZ=Asia/Kolkata date +%d) == 01 ]]; then
  r2_put "$work/$name" "monthly/$name"
  log "monthly copy: monthly/$name"
fi
