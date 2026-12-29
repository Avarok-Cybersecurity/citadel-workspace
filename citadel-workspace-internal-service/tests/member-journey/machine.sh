#!/usr/bin/env bash
# The member's computer on host A of ../netns/hosts.sh, sourced by journey.sh: the Ubuntu of
# make-computer.sh booted with its own systemd, on A's network, with nothing between its helper
# and that network but the capability a real machine's root has.
COMPUTER=citadel-computer

# `on_computer <command...>`: as its root, with the command's output and exit status.
on_computer() { systemd-run --machine="$COMPUTER" --quiet --pipe --wait --collect "$@"; }

# Its network as its own systemd sets it: A's addresses, router and resolver.
give_it_the_network() {
  local dir="$1" n="${NET[A]}"
  mkdir -p "$dir/etc/systemd/network"
  cat > "$dir/etc/systemd/network/10-eth0.network" <<EOF
[Match]
Name=eth0

[Network]
IPv6AcceptRA=no
DNS=$(v4 D)

[Address]
Address=$(v4 A)/24

[Address]
Address=$(v6 A)/64
DuplicateAddressDetection=none

[Route]
Gateway=11.22.$n.1

[Route]
Gateway=2a0d:7600:760$n::1
EOF
  install -m 644 "$WORK/ca.crt" "$dir/usr/local/share/ca-certificates/member-journey.crt"
  chroot "$dir" update-ca-certificates >/dev/null 2>&1
}

boot_computer() {
  local dir="$1"
  give_it_the_network "$dir"
  SYSTEMD_NSPAWN_API_VFS_WRITABLE=network systemd-nspawn --quiet --boot --directory="$dir" --machine="$COMPUTER" \
    --network-namespace-path="/run/netns/$(ns A)" --capability=CAP_NET_ADMIN --system-call-filter=bpf \
    --bind=/dev/net/tun --property=DeviceAllow="/dev/net/tun rw" --resolv-conf=off --timezone=off \
    --link-journal=no --console=read-only > "$OUT/computer.log" 2>&1 &
  PIDS+=("$!")
  within 60 computer_is_up || stuck "the member's computer never started"
}
computer_is_up() {
  case "$(systemctl --machine="$COMPUTER" is-system-running 2>/dev/null)" in running | degraded) return 0 ;; *) return 1 ;; esac
}

# The person installs the package as they would from a terminal: their own sudo and password, which
# is how the package knows whom to let use the helper.
install_package() {
  on_computer --uid=member sudo -S -p '' apt-get install -y /opt/citadel-agent.deb < "$1" > "$OUT/install.log" 2>&1
}
# The login a desktop starts the package's autostart entry from: a session on the computer's own
# seat, so polkit treats the person as sitting at it.
log_in() {
  local entry=/etc/xdg/autostart/citadel-agent.desktop run
  run="$(on_computer sed -n '/^\[Desktop Entry\]/,/^\[Desktop Action/s/^Exec=//p' "$entry" | tr -d '\r')"
  [ -n "$run" ] || return 1
  systemd-run --machine="$COMPUTER" --quiet --unit=member-login --property=User=member --property=PAMName=login \
    --property=WorkingDirectory=/home/member --setenv=XDG_SEAT=seat0 --setenv=XDG_SESSION_TYPE=tty --setenv=XDG_SESSION_CLASS=user \
    --setenv=RUST_LOG=citadel=info sh -c "exec $run" >> "$OUT/install.log" 2>&1
}
keep_its_logs() {
  # The login moves the agent into the person's session, outside the unit: its lines keep the
  # name of the program the unit started, sh.
  on_computer journalctl --no-pager _SYSTEMD_UNIT=member-login.service + UNIT=member-login.service + SYSLOG_IDENTIFIER=sh > "$OUT/agent-A.log" 2>&1 || true
  grep -q 'citadel_' "$OUT/agent-A.log" || echo "::warning::agent-A.log has no line of the member's agent" >&2
  on_computer journalctl --no-pager -u citadel-vpn-helper -u polkit > "$OUT/helper-A.log" 2>&1 || true
}
turn_off_computer() { machinectl terminate "$COMPUTER" 2>/dev/null || true; }
