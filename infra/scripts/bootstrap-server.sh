#!/usr/bin/env bash
# One-time setup of the Leadbase production server (MASTER-PLAN §2, §15, §20 Phase 6).
# Ubuntu 24.04 LTS on Lightsail. Safe to run again: every step checks before it changes anything.
#
#   ssh ubuntu@<server> 'sudo bash -s' < infra/scripts/bootstrap-server.sh
#
# It sets: hostname, 2 GB swap, SSH keys only with no root login (Lightsail's browser terminal keeps
# working), unattended security upgrades, Docker Engine from Docker's apt repository with log rotation,
# ufw (22 open, 80/443 only from Cloudflare), the limited `deploy` user and /opt/leadbase.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "Run as root: sudo bash $0" >&2; exit 1; }
. /etc/os-release
[[ $VERSION_ID == "24.04" ]] || { echo "Expected Ubuntu 24.04, found $VERSION_ID" >&2; exit 1; }

HOSTNAME_WANTED=leadbase-backend
SWAP_FILE=/swapfile
export DEBIAN_FRONTEND=noninteractive

step() { printf '\n== %s\n' "$*"; }

step "Hostname"
if [[ $(hostname) != "$HOSTNAME_WANTED" ]]; then
  hostnamectl set-hostname "$HOSTNAME_WANTED"
fi
grep -q "^127.0.1.1 $HOSTNAME_WANTED$" /etc/hosts || echo "127.0.1.1 $HOSTNAME_WANTED" >>/etc/hosts
# cloud-init would reset the hostname on reboot.
echo "preserve_hostname: true" >/etc/cloud/cloud.cfg.d/99-leadbase.cfg

step "Packages"
apt-get update -q
apt-get install -y -q ca-certificates curl ufw jq age unattended-upgrades >/dev/null

step "Swap (2 GB, swappiness 10)"
if ! swapon --show=NAME --noheadings | grep -qx "$SWAP_FILE"; then
  [[ -f $SWAP_FILE ]] || { fallocate -l 2G "$SWAP_FILE"; chmod 600 "$SWAP_FILE"; mkswap "$SWAP_FILE" >/dev/null; }
  swapon "$SWAP_FILE"
fi
grep -q "^$SWAP_FILE " /etc/fstab || echo "$SWAP_FILE none swap sw 0 0" >>/etc/fstab
echo "vm.swappiness=10" >/etc/sysctl.d/90-leadbase.conf
sysctl -q -p /etc/sysctl.d/90-leadbase.conf

step "SSH: keys only, no root login"
# Files in sshd_config.d are read first and the first value wins, so this overrides the defaults.
# TrustedUserCAKeys in sshd_config is left alone: Lightsail's browser terminal depends on it.
cat >/etc/ssh/sshd_config.d/10-leadbase.conf <<'EOF'
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
AuthorizedKeysFile .ssh/authorized_keys
X11Forwarding no
MaxAuthTries 3
EOF
sshd -t
systemctl reload ssh 2>/dev/null || systemctl restart ssh
# Lightsail's default key can be shared with other instances in the region; the admin key and the
# browser terminal (certificate-based) remain. Only removed while the admin key is present.
UBUNTU_KEYS=/home/ubuntu/.ssh/authorized_keys
if grep -q "LightsailDefaultKeyPair" "$UBUNTU_KEYS" && grep -q "^ssh-ed25519 .* claude-admin@leadbase$" "$UBUNTU_KEYS"; then
  sed -i '/LightsailDefaultKeyPair/d' "$UBUNTU_KEYS"
fi

step "Unattended security upgrades (reboot at 04:00 IST when needed)"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
EOF
cat >/etc/apt/apt.conf.d/52leadbase-unattended <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
// Server clock is UTC: 22:30 UTC is 04:00 IST.
Unattended-Upgrade::Automatic-Reboot-Time "22:30";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
EOF
systemctl enable --now unattended-upgrades >/dev/null

step "Docker Engine (Docker's apt repository)"
if ! [[ -f /etc/apt/sources.list.d/docker.sources ]]; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat >/etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: $VERSION_CODENAME
Components: stable
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt-get update -q
fi
apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin >/dev/null
install -d /etc/docker
cat >/etc/docker/daemon.json <<'EOF'
{
  "log-driver": "json-file",
  "log-opts": { "max-size": "10m", "max-file": "5" },
  "live-restore": true
}
EOF
systemctl enable docker >/dev/null
systemctl restart docker

step "Firewall: 22 open, 80/443 only from Cloudflare"
# Caddy runs with host networking, so ufw applies to it. No container publishes a public port
# (Docker's published ports would bypass ufw).
fetch_ranges() {
  local list
  list=$(curl -fsS --max-time 20 "https://www.cloudflare.com/ips-$1/")
  [[ -n $list ]] || { echo "Empty Cloudflare $1 list" >&2; exit 1; }
  while read -r cidr; do
    [[ -z $cidr ]] && continue
    [[ $cidr =~ ^[0-9a-f.:]+/[0-9]{1,3}$ ]] || { echo "Unexpected Cloudflare range: $cidr" >&2; exit 1; }
    echo "$cidr"
  done <<<"$list"
}
CF_V4=$(fetch_ranges v4)
CF_V6=$(fetch_ranges v6)
ufw --force reset >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw allow 22/tcp comment "ssh" >/dev/null
for cidr in $CF_V4 $CF_V6; do
  ufw allow proto tcp from "$cidr" to any port 80,443 comment "cloudflare" >/dev/null
done
ufw --force enable >/dev/null

step "deploy user (no password, no sudo, no shell login except the deploy command)"
if ! id deploy >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" deploy >/dev/null
fi
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
touch /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

step "/opt/leadbase"
install -d -m 755 -o root -g root /opt/leadbase
install -d -m 700 -o root -g root /opt/leadbase/certs

step "Summary"
echo "hostname:        $(hostname)"
echo "os:              $PRETTY_NAME, kernel $(uname -r)"
echo "swap:            $(swapon --show=SIZE --noheadings | xargs), swappiness $(sysctl -n vm.swappiness)"
echo "ssh:             $(sshd -T | grep -E '^(permitrootlogin|passwordauthentication) ' | tr '\n' ' ')"
echo "ssh keys ubuntu: $(awk '{print $NF}' "$UBUNTU_KEYS" | tr '\n' ' ')"
echo "browser ssh CA:  $(sshd -T | grep -c '^trustedusercakeys /etc/ssh/lightsail_instance_ca.pub') (1 = kept)"
echo "upgrades:        $(systemctl is-enabled unattended-upgrades), auto-reboot 04:00 IST"
echo "docker:          $(docker --version), $(docker compose version)"
echo "docker logs:     $(docker info --format '{{.LoggingDriver}}') with rotation 10m x 5"
echo "ufw:             $(ufw status | head -1), $(ufw status | grep -c cloudflare) cloudflare rules, 22: $(ufw status | grep -c '^22/tcp')"
echo "deploy user:     $(id deploy)"
echo "listening:       $(ss -tlnH | awk '{print $4}' | sort -u | tr '\n' ' ')"
echo "host key:        $(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')"
