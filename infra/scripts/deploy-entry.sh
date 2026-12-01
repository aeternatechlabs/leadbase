#!/usr/bin/env bash
# Forced command for the GitHub Actions key in /home/deploy/.ssh/authorized_keys
# (restrict,command="/opt/leadbase/bin/deploy-entry.sh"). Runs as `deploy` and allows only:
#
#   deploy <40-char sha> <actor>   (GHCR token on stdin)
#   notify-failure <run id>
#
# Anything else is refused. deploy.sh checks every argument again.
set -euo pipefail

read -r -a words <<<"${SSH_ORIGINAL_COMMAND:-}"
case "${words[0]:-}:${#words[@]}" in
  deploy:3 | notify-failure:2) exec sudo -n /opt/leadbase/bin/deploy.sh "${words[@]}" ;;
  *)
    echo "refused: only 'deploy <sha> <actor>' and 'notify-failure <run id>' are allowed" >&2
    exit 2
    ;;
esac
