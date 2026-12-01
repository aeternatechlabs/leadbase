#!/usr/bin/env bash
# Restores an encrypted backup from R2 leadbase-prod-backups (MASTER-PLAN §15, runbooks/restore.md).
# Run as root in an interactive terminal (the Lightsail browser terminal):
#
#   sudo /opt/leadbase/bin/restore.sh list
#   sudo /opt/leadbase/bin/restore.sh test [latest|<key>]   restore into a scratch database, compare
#                                                          it with production, then drop it
#   sudo /opt/leadbase/bin/restore.sh production <key>      incident only: replaces the live database
#                                                          and keeps the old one for rollback
#
# It asks for the owner's age private key: the single line starting AGE-SECRET-KEY-1 from the
# key file made by age-keygen. The key is read without echo, checked against
# BACKUP_AGE_PUBLIC_KEY, passed to age through a file descriptor, and never written to disk.
set -euo pipefail
. "$(dirname "$(readlink -f "$0")")/lib.sh"

[[ $EUID -eq 0 ]] || die "run with sudo"
mode=${1:-}
target=${2:-latest}
SCRATCH=leadbase_restore_test

list_all() { for p in daily/ monthly/ pre-deploy/; do r2_list "$p"; done | sort; }

case $mode in
  list)
    list_all | awk -F'\t' '{ printf "%s  %10d bytes  %s\n", $1, $2, $3 }'
    exit 0
    ;;
  test) ;;
  production) [[ $target != latest ]] || die "production needs an explicit key (see: restore.sh list)" ;;
  *) die "usage: restore.sh list | test [latest|<key>] | production <key>" ;;
esac

if [[ $target == latest ]]; then
  target=$(list_all | tail -n1 | cut -f3)
  [[ -n $target ]] || die "no backups found in R2"
fi
[[ $target =~ ^(daily|monthly|pre-deploy)/leadbase-[0-9]{8}T[0-9]{6}Z(-[A-Za-z0-9._-]+)?\.dump\.age$ ]] ||
  die "not a backup key: $target"
[[ -t 0 ]] || die "run this in an interactive terminal; it asks for the private key"

log "backup: $target"
read -rsp "Paste the private key line (AGE-SECRET-KEY-1...), hidden, then Enter: " secret
echo
secret=${secret//[$'\r\n ']/}
[[ $secret =~ ^AGE-SECRET-KEY-1[0-9A-Z]{58}$ ]] || die "that is not an age private key line"
[[ $(age-keygen -y <(printf '%s\n' "$secret")) == "$(envget BACKUP_AGE_PUBLIC_KEY)" ]] ||
  die "this private key does not match BACKUP_AGE_PUBLIC_KEY on the server"
log "private key matches the server's public key"

umask 077
work=$(mktemp -d /var/tmp/leadbase-restore.XXXXXX)
db=$SCRATCH
[[ $mode == production ]] && db="leadbase_restored_$(date -u +%Y%m%d%H%M%S)"
cleanup() {
  rm -rf "$work"
  unset secret
  [[ $mode == test ]] && psql_q postgres "DROP DATABASE IF EXISTS $SCRATCH WITH (FORCE)" >/dev/null 2>&1 || true
}
trap cleanup EXIT

r2_get "$target" "$work/backup.age"
log "downloaded $(stat -c %s "$work/backup.age") bytes"

psql_q postgres "DROP DATABASE IF EXISTS $db WITH (FORCE)" >/dev/null
psql_q postgres "CREATE DATABASE $db" >/dev/null
age -d -i <(printf '%s\n' "$secret") "$work/backup.age" |
  docker exec -i leadbase-postgres pg_restore -U leadbase -d "$db" --no-owner --exit-on-error
unset secret
log "decrypted and restored into $db"

# Compare the restored copy with the live database.
tables_sql="SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
migr_sql="SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL"
rows_sql="SELECT 'users', count(*) FROM users UNION ALL SELECT 'roles', count(*) FROM roles
  UNION ALL SELECT 'contacts', count(*) FROM contacts UNION ALL SELECT 'leads', count(*) FROM leads
  UNION ALL SELECT 'consents', count(*) FROM consents UNION ALL SELECT 'calls', count(*) FROM calls
  UNION ALL SELECT 'messages', count(*) FROM messages UNION ALL SELECT 'audit_log', count(*) FROM audit_log"
r_tables=$(psql_q "$db" "$tables_sql")
l_tables=$(psql_q leadbase "$tables_sql")
r_migr=$(psql_q "$db" "$migr_sql")
l_migr=$(psql_q leadbase "$migr_sql")
printf '\n%-12s %10s %10s\n' "" restored live
printf '%-12s %10s %10s\n' tables "$r_tables" "$l_tables" migrations "$r_migr" "$l_migr"
join -t'|' <(psql_q "$db" "$rows_sql" | sort) <(psql_q leadbase "$rows_sql" | sort) |
  awk -F'|' '{ printf "%-12s %10s %10s\n", $1, $2, $3 }'
echo
if [[ $r_tables != "$l_tables" || $r_migr != "$l_migr" ]]; then
  die "RESTORE CHECK FAILED: tables or migrations differ (a deploy since the backup also causes this)"
fi
log "RESTORE CHECK PASSED: $target"

[[ $mode == production ]] || exit 0

# --- production: swap the restored database in, keep the old one ------------------------------
old="leadbase_before_restore_$(date -u +%Y%m%d%H%M%S)"
echo "This replaces the LIVE database with $target. The current one is kept as $old."
read -rp "Type RESTORE PRODUCTION to continue: " answer
[[ $answer == "RESTORE PRODUCTION" ]] || die "cancelled; $db is left for inspection"
dc stop leadbase-api leadbase-worker
psql_q postgres "ALTER DATABASE leadbase RENAME TO $old" >/dev/null
psql_q postgres "ALTER DATABASE $db RENAME TO leadbase" >/dev/null
dc start leadbase-api leadbase-worker
for _ in $(seq 1 30); do curl -fsS http://127.0.0.1:4000/ready >/dev/null 2>&1 && break; sleep 2; done
curl -fsS http://127.0.0.1:4000/ready >/dev/null || die "API not ready after restore; old database is $old"
log "production restored from $target; previous database kept as $old (drop it once confirmed)"
