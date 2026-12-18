#!/usr/bin/env bash
# Turns an Ubuntu server into one of our TURN relays, or brings one up to date; running it again
# changes nothing. Run as root by setup.sh, from a directory holding this directory's files and the
# ones render.mjs wrote. SSH is lock-ssh.sh's. Prints what it did, and no secret.
#
#   install.sh [--dry-run]   --dry-run: every file it would change, with the difference, and every
#                            command it would run; it changes nothing (put.sh).
set -euo pipefail
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
DRY=no
if [ "${1:-}" = --dry-run ]; then DRY=yes; fi
# shellcheck source=put.sh
. ./put.sh

say() { printf '== %s\n' "$*"; }
RESTART=no

say "packages"
# The server's own daily update may be running: wait for it.
WAIT=(-o DPkg::Lock::Timeout=600)
act apt-get "${WAIT[@]}" update -qq
act apt-get "${WAIT[@]}" install -y -qq nftables certbot unattended-upgrades chrony curl openssl \
  build-essential pkg-config libssl-dev libevent-dev libsystemd-dev >/dev/null

say "the user the relay runs as"
getent passwd turnserver >/dev/null || act useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin turnserver
act install -d -m 750 -o root -g turnserver /etc/turn

COTURN_VERSION="$(./build-coturn.sh version)"
say "coturn $COTURN_VERSION"
HOME_OF=/opt/coturn/$COTURN_VERSION
if [ ! -x "$HOME_OF/bin/turnserver" ] && [ "$DRY" = yes ]; then
  echo "would build coturn $COTURN_VERSION into $HOME_OF"
elif [ ! -x "$HOME_OF/bin/turnserver" ]; then
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' EXIT
  chown nobody:nogroup "$work"
  chmod 755 "$work"
  install -m 755 build-coturn.sh "$work/build-coturn.sh"
  (cd "$work" && setpriv --reuid=nobody --regid=nogroup --clear-groups env -i PATH="$PATH" HOME="$work" TMPDIR="$work" ./build-coturn.sh "$work/built")
  install -D -o root -g root -m 755 -t "$HOME_OF/bin" "$work/built/bin/"*
fi
if [ "$(readlink /opt/coturn/current || true)" != "$HOME_OF" ]; then
  act ln -sfn "$HOME_OF" /opt/coturn/current
  RESTART=yes
fi

say "the shared secret (made here once, shown to nobody)"
if [ ! -s /etc/turn/secret ]; then act sh -c 'umask 077; openssl rand -hex 32 > /etc/turn/secret'; fi
act chmod 600 /etc/turn/secret

say "kernel settings, time, logs"
act timedatectl set-timezone UTC
put sysctl.conf /etc/sysctl.d/60-citadel-turn.conf 644 root || true
act sysctl --quiet --system
act systemctl enable --quiet --now chrony
put journald.conf /etc/systemd/journald.conf.d/citadel.conf 644 root && act systemctl restart systemd-journald

say "security updates at this server's own hour"
put 52citadel-upgrades /etc/apt/apt.conf.d/52citadel-upgrades 644 root || true
if put upgrade-timer.conf /etc/systemd/system/apt-daily-upgrade.timer.d/citadel.conf 644 root; then
  act systemctl daemon-reload
  act systemctl restart apt-daily-upgrade.timer
fi

say "firewall"
if systemctl is-active --quiet ufw; then act ufw disable >/dev/null; fi
nft --check --file nftables.conf
# Dropped again in 5 minutes unless setup.sh gets a new login through it and stops the timer.
act systemctl stop citadel-firewall-drop.timer 2>/dev/null || true
LINK="$(ip -o -4 route show default | sed -n '1s/.* dev \([^ ]*\).*/\1/p')"
[ -e "/run/systemd/network/10-netplan-$LINK.network" ] || { echo "netplan's network file for '$LINK' is not where it was expected" >&2; exit 1; }
ROUTES="/etc/systemd/network/10-netplan-$LINK.network.d/citadel.conf"
# The relay goes with it: it never runs without the rules that keep it off our own services.
act systemd-run --quiet --collect --unit=citadel-firewall-drop --on-active=5min /bin/sh -c "systemctl stop coturn; nft flush ruleset; rm -f '$ROUTES'; networkctl reload"
put nftables.conf /etc/nftables.conf 755 root || true
act nft --file /etc/nftables.conf

say "IPv6 to our neighbours"
if put ipv6-routes.conf "$ROUTES" 644 root; then act networkctl reload; fi

say "the relay"
put host /etc/turn/host 644 root || true
put certificate.sh /usr/local/sbin/turn-certificate 755 root || true
act turn-certificate placeholder
configured="$(mktemp)"
# secret.previous exists only while a secret is being replaced (README.md): both work meanwhile.
{
  cat turnserver.conf
  for held in /etc/turn/secret /etc/turn/secret.previous; do
    if [ -s "$held" ]; then printf 'static-auth-secret=%s\n' "$(cat "$held")"; fi
  done
} > "$configured"
if put "$configured" /etc/turn/turnserver.conf 640 turnserver; then RESTART=yes; fi
rm -f "$configured"
if put coturn.service /etc/systemd/system/coturn.service 644 root; then RESTART=yes; fi
put turn-watchdog.sh /usr/local/sbin/turn-watchdog 755 root || true
put turn-watchdog.service /etc/systemd/system/turn-watchdog.service 644 root || true
put turn-watchdog.timer /etc/systemd/system/turn-watchdog.timer 644 root || true
put usage.env /etc/turn/usage.env 644 root || true
put turn-usage.py /usr/local/lib/citadel/turn-usage.py 755 root || true
put turn-usage.service /etc/systemd/system/turn-usage.service 644 root || true
put turn-usage.timer /etc/systemd/system/turn-usage.timer 644 root || true
act systemctl daemon-reload
act systemctl enable --quiet coturn turn-watchdog.timer turn-usage.timer
if [ "$RESTART" = yes ]; then act systemctl restart coturn; else act systemctl start coturn; fi
act systemctl start turn-watchdog.timer turn-usage.timer
act systemctl is-active coturn
act turn-watchdog
[ "$DRY" = yes ] || echo "the relay answers"

# The WebTransport edge, on a server whose inventory entry turns it on (render-wt.mjs).
if [ -e wt-edge.env ]; then
  say "the WebTransport edge"
  if [ "$DRY" = yes ]; then bash install-wt.sh --dry-run; else bash install-wt.sh; fi
fi
