#!/usr/bin/env bash
# Key-only SSH on a relay server. Run as root by setup.sh, which holds a session open meanwhile:
#
#   lock-ssh.sh apply     write the settings, prove sshd will use them, reload, and put the old
#                         ones back by itself 5 minutes after it began unless ...
#   lock-ssh.sh keep      ... this runs: setup.sh calls it once a NEW key login has worked
#   lock-ssh.sh restore   what the 5 minutes end in
#
# Everyone's password stays usable on the provider's console, which is the way back in.
set -euo pipefail
OURS=/etc/ssh/sshd_config.d/00-citadel.conf
CLOUD=/etc/cloud/cloud.cfg.d/99-citadel-ssh.cfg
LOGIN="${SUDO_USER:?run this with sudo, as the user who will log in}"
fail() { echo "lock-ssh: $*" >&2; exit 1; }

restore() {
  rm -f "$OURS" "$CLOUD"
  systemctl reload ssh
}

# What sshd would do for `user`, Match blocks and every included file counted.
effective() { sshd -T -C "user=$1,host=anywhere.invalid,addr=198.51.100.7"; }
must_say() {
  local user="$1" line said; shift
  said="$(effective "$user")" || fail "sshd could not say what it would do for $user"
  for line in "$@"; do
    grep -qix -- "$line" <<<"$said" || fail "for $user sshd would not say '$line'"
  done
}

case "${1:-}" in
  apply)
    home="$(getent passwd "$LOGIN" | cut -d: -f6)"
    ssh-keygen -lf "$home/.ssh/authorized_keys" >/dev/null 2>&1 || fail "$LOGIN has no usable authorized_keys: passwords stay on"
    grep -Eqi '^[[:space:]]*Include[[:space:]]+/etc/ssh/sshd_config\.d/\*\.conf' /etc/ssh/sshd_config || fail "sshd_config does not include sshd_config.d"
    echo "keys that will open $LOGIN, and nothing else will:"
    ssh-keygen -lf "$home/.ssh/authorized_keys"
    # Armed before anything changes, so whatever goes wrong below is undone.
    install -m 755 "$0" /usr/local/sbin/citadel-lock-ssh
    systemctl stop citadel-ssh-restore.timer 2>/dev/null || true
    systemd-run --quiet --collect --unit=citadel-ssh-restore --on-active=5min --setenv=SUDO_USER="$LOGIN" /usr/local/sbin/citadel-lock-ssh restore
    trap 'rm -f "$OURS" "$CLOUD"' ERR EXIT
    # sshd keeps the FIRST value it reads, and reads these files in name order: 00- comes before
    # cloud-init's 50-, which turns passwords back on.
    umask 022
    cat > "$OURS" <<CONF
# Written by deploy/turn/server/lock-ssh.sh.
PubkeyAuthentication yes
AuthenticationMethods publickey
AuthorizedKeysFile .ssh/authorized_keys
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitEmptyPasswords no
PermitRootLogin no
AllowUsers $LOGIN
MaxAuthTries 4
LoginGraceTime 20
X11Forwarding no
AllowAgentForwarding no
CONF
    # cloud-init writes its own file again on a new instance id; it should agree with ours.
    if [ -d /etc/cloud/cloud.cfg.d ]; then echo 'ssh_pwauth: false' > "$CLOUD"; fi
    sshd -t || fail "sshd refuses the configuration; nothing was changed"
    for user in "$LOGIN" root; do
      must_say "$user" "passwordauthentication no" "kbdinteractiveauthentication no" "permitrootlogin no" "pubkeyauthentication yes" "authenticationmethods publickey"
    done
    systemctl reload ssh
    trap - ERR EXIT
    echo "key-only SSH is on for 5 minutes, until a new login confirms it"
    ;;
  keep)
    systemctl stop citadel-ssh-restore.timer
    [ -f "$OURS" ] || fail "the old settings were already put back"
    echo "key-only SSH is kept"
    ;;
  restore) restore ;;
  *) fail "usage: lock-ssh.sh apply|keep|restore" ;;
esac
