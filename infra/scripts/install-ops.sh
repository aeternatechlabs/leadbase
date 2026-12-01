#!/usr/bin/env bash
# Installs or updates the server-side files from infra/ (runbooks/deploy.md, "Changing infra/").
# App releases are deployed by CI; these files change rarely and are installed with:
#
#   git archive HEAD infra | ssh ubuntu@<server> \
#     'rm -rf /tmp/lb-infra && mkdir /tmp/lb-infra && tar -x -C /tmp/lb-infra &&
#      sudo bash /tmp/lb-infra/infra/scripts/install-ops.sh /tmp/lb-infra/infra; rm -rf /tmp/lb-infra'
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run as root" >&2; exit 1; }
src=${1:?usage: install-ops.sh <path to infra/>}
D=/opt/leadbase

install -d -m 755 "$D/bin" "$D/state"
install -m 755 "$src"/scripts/{lib,backup,restore,deploy,deploy-entry}.sh "$D/bin/"
install -m 644 "$src/docker-compose.prod.yml" "$D/docker-compose.yml"

caddy_changed=no
cmp -s "$src/Caddyfile" "$D/Caddyfile" || caddy_changed=yes
install -m 644 "$src/Caddyfile" "$D/Caddyfile"

visudo -cqf "$src/sudoers/leadbase-deploy"
install -m 440 "$src/sudoers/leadbase-deploy" /etc/sudoers.d/leadbase-deploy

install -m 644 "$src"/systemd/leadbase-backup.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now leadbase-backup.timer >/dev/null 2>&1

# Caddy runs with its admin API off, so a changed Caddyfile needs a restart (a second or two).
if [[ $caddy_changed == yes ]] && docker inspect leadbase-caddy >/dev/null 2>&1; then
  docker restart leadbase-caddy >/dev/null
  echo "caddy restarted with the new Caddyfile"
fi
echo "installed: $(ls "$D/bin" | tr '\n' ' ')"
