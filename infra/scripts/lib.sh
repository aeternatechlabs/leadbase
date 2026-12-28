# Shared helpers for the Leadbase server scripts in /opt/leadbase/bin. Sourced, never run.
# Secrets are read from /opt/leadbase/.env one value at a time (the file is never sourced) and
# reach curl through a config file descriptor, so they never appear in argv, logs or output.

LEADBASE_DIR=/opt/leadbase
ENV_FILE=$LEADBASE_DIR/.env

envget() { sed -n "s/^$1=//p" "$ENV_FILE" | head -n1; }

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }

die() {
  log "ERROR: $*" >&2
  exit 1
}

dc() {
  docker compose -p leadbase -f "$LEADBASE_DIR/docker-compose.yml" \
    --env-file "$LEADBASE_DIR/state/release.env" "$@"
}

psql_q() { # psql_q <database> <sql>
  docker exec -i leadbase-postgres psql -U leadbase -d "$1" -v ON_ERROR_STOP=1 -qtAc "$2"
}

# The previous release requires legacy keys that the Outreach migration removes.
outreach_image() {
  docker image inspect -f '{{index .Config.Labels "com.aeternatechlabs.leadbase.outreach-sourcing"}}' "$1"
}

capture_legacy_sourcing() {
  psql_q leadbase "$(cat <<'SQL'
INSERT INTO public.settings (id, key, value, "createdAt", "updatedAt")
SELECT 'release_legacy_sourcing', 'release.outreach.legacy_sourcing',
       jsonb_build_object('value', (SELECT value FROM public.settings WHERE key = 'sourcing')),
       now(), now()
WHERE NOT EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'lineShares'
)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now();
SQL
)"
}

prepare_outreach_rollback() {
  local target=$1 outreach snapshot
  outreach=$(outreach_image "$target") || return 1
  [[ $outreach == 1 ]] && return 0
  snapshot=$(psql_q leadbase "SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.settings WHERE key = 'release.outreach.legacy_sourcing') THEN 'present'
    WHEN EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'calls' AND column_name = 'purpose') THEN 'missing'
    ELSE 'unneeded' END") || return 1
  [[ $snapshot == unneeded ]] && return 0
  dc stop leadbase-api leadbase-worker </dev/null || return 1
  [[ $snapshot == present ]] || return 1
  psql_q leadbase "$(cat <<'SQL'
DO $outreach_rollback$
DECLARE legacy jsonb;
        compatibility jsonb;
BEGIN
  SELECT value::jsonb -> 'value' INTO STRICT legacy
  FROM public.settings WHERE key = 'release.outreach.legacy_sourcing';
  IF legacy = 'null'::jsonb THEN
    -- There was no saved row on the old release. Its required limits had these defaults.
    legacy := '{"dailyLimit": 20, "getMoreMax": 20}'::jsonb;
  ELSE
    INSERT INTO public.settings (id, key, value, "createdAt", "updatedAt")
    VALUES ('setting_sourcing_rollback', 'sourcing', legacy, now(), now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb) INTO compatibility
  FROM jsonb_each(legacy)
  WHERE key IN ('dailyLimit', 'holdingLimit', 'teamLeadDailyLimit', 'getMoreMax',
                'callerId140', 'plivoCallerId140');
  UPDATE public.settings SET value = compatibility || value::jsonb, "updatedAt" = now()
  WHERE key = 'sourcing';
END;
$outreach_rollback$;
SQL
)" || return 1
  log "Legacy sourcing configuration restored before rollback"
}

# Images built before guest scoping can read existing sessions as ordinary employees.
prepare_guest_rollback() {
  local target=$1 guest_scope
  guest_scope=$(docker image inspect -f '{{index .Config.Labels "com.aeternatechlabs.leadbase.entra-guest-scope"}}' "$target") || return 1
  [[ $guest_scope == 1 ]] && return 0
  # Quiesce writers before revoking access. The caller must keep the old image stopped on failure.
  dc stop leadbase-api leadbase-worker </dev/null || return 1
  psql_q leadbase "$(cat <<'SQL'
DO $guest_rollback$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'entraGuestOid'
  ) THEN
    DELETE FROM public.session
      WHERE "userId" IN (SELECT id FROM public.users WHERE "entraGuestOid" IS NOT NULL);
    UPDATE public.users
      SET status = 'deactivated', "deactivatedAt" = now(), "onDuty" = false, "updatedAt" = now()
      WHERE "entraGuestOid" IS NOT NULL AND status = 'active';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'invites' AND column_name = 'entraGuestOid'
  ) THEN
    UPDATE public.invites SET "revokedAt" = now(), "updatedAt" = now()
      WHERE "entraGuestOid" IS NOT NULL AND "acceptedAt" IS NULL AND "revokedAt" IS NULL;
  END IF;
END;
$guest_rollback$;
SQL
)" || return 1
  log "Guest access suspended before rollback to an image without guest controls"
}

# --- R2 (backups bucket, with its own token) ---------------------------------------------------
_r2_auth() {
  printf 'user = "%s:%s"\n' "$(envget R2_BACKUPS_ACCESS_KEY_ID)" "$(envget R2_BACKUPS_SECRET_ACCESS_KEY)"
}
r2_url() { printf 'https://%s.r2.cloudflarestorage.com/%s' "$(envget R2_ACCOUNT_ID)" "$(envget R2_BUCKET_BACKUPS)"; }
_r2() {
  curl -fsS --retry 3 --aws-sigv4 "aws:amz:auto:s3" -H "x-amz-content-sha256: UNSIGNED-PAYLOAD" \
    -K <(_r2_auth) "$@"
}
r2_put() { _r2 -T "$1" "$(r2_url)/$2" >/dev/null; }      # r2_put <file> <key>
r2_get() { _r2 -o "$2" "$(r2_url)/$1"; }                  # r2_get <key> <file>
r2_size() { _r2 -I "$(r2_url)/$1" | awk 'tolower($1)=="content-length:" {print $2+0}'; }
# Prints "LastModified<TAB>Size<TAB>Key" for every object under a prefix (fewer than 1000 expected).
r2_list() {
  _r2 "$(r2_url)?list-type=2&prefix=$1" | python3 -c '
import sys, xml.etree.ElementTree as ET
for c in ET.fromstring(sys.stdin.read()).iter():
    if c.tag.endswith("Contents"):
        f = {e.tag.split("}")[-1]: e.text for e in c}
        print(f["LastModified"], f["Size"], f["Key"], sep="\t")'
}

# --- Alert email to ALERT_EMAILS from MAIL_SENDER through Microsoft Graph -----------------------
notify_admins() { # notify_admins <subject> <text>
  local to token
  to=$(envget ALERT_EMAILS)
  [[ -n $to ]] || { log "ALERT_EMAILS is empty; no alert email sent"; return 0; }
  token=$(curl -fsS \
    -K <(printf 'data-urlencode = "client_secret=%s"\n' "$(envget MS_CLIENT_SECRET | sed 's/[\\"]/\\&/g')") \
    --data-urlencode "client_id=$(envget MS_CLIENT_ID)" \
    --data-urlencode "scope=https://graph.microsoft.com/.default" \
    --data-urlencode "grant_type=client_credentials" \
    "https://login.microsoftonline.com/$(envget MS_TENANT_ID)/oauth2/v2.0/token" | jq -r .access_token) ||
    { log "alert email: Microsoft token request failed"; return 1; }
  jq -n --arg s "$1" --arg t "$2" --arg to "$to" '{
      message: {
        subject: $s,
        body: { contentType: "Text", content: $t },
        toRecipients: ($to | split(",") | map(gsub("^\\s+|\\s+$"; "")) | map({ emailAddress: { address: . } }))
      },
      saveToSentItems: false
    }' |
    curl -fsS -o /dev/null -K <(printf 'header = "Authorization: Bearer %s"\n' "$token") \
      -H "content-type: application/json" --data-binary @- \
      "https://graph.microsoft.com/v1.0/users/$(envget MAIL_SENDER)/sendMail" ||
    { log "alert email: Graph sendMail failed"; return 1; }
  log "alert email sent to $to"
}
