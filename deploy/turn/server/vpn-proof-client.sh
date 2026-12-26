# The VPN proof's client (README.md "VPN proof"): sourced by install-vpn-proof.sh, with its env,
# put.sh's `act`/`put` and its `fail`/`say` already defined. The client's tunnel carries host
# routes to vpn-proof-targets.txt and nothing else: never a default route, never the host's DNS.
# Everything the relay host does for itself (coturn, the edge, SSH, its DNS) stays on $UPLINK,
# checked before the install and again once the tunnel is up.
# shellcheck shell=bash

TARGETS=vpn-proof-targets.txt
KEEP=vpn-proof-keep.txt

# The host's own resolvers and the peers of its SSH sessions: none may be a target.
host_own_addresses() {
  sed -n 's/^nameserver[[:space:]]*\([0-9a-fA-F.:]*\).*/\1/p' "$RESOLV_CONF" 2>/dev/null || true
  { resolvectl dns 2>/dev/null || true; } | tr ' ' '\n' | sed -n '/^[0-9a-fA-F]*[.:][0-9a-fA-F.:]*$/p'
  { ss -Htn state established '( sport = :22 )' 2>/dev/null || true; } \
    | sed -n 's/.*[[:space:]]\[\{0,1\}\([0-9a-fA-F.:]*[0-9a-fA-F]\)\]\{0,1\}:[0-9]*[[:space:]]*$/\1/p'
}

client_precheck() {
  [ -s "$TARGETS" ] && [ -s "$KEEP" ] || fail "no $TARGETS or $KEEP beside this script: setup.sh renders them"
  local own target
  own="$(host_own_addresses)"
  while read -r target; do
    case $'\n'"$own"$'\n' in
      *$'\n'"$target"$'\n'*) fail "$target is one of this host's own resolvers or SSH peers: the tunnel would carry the host's own traffic" ;;
    esac
  done < "$TARGETS"
  echo "no target is a resolver or an SSH peer of this host"
}

# The device the helper opened carries every target; the uplink still carries every relay address
# and every SSH peer. `ip route get` asks the kernel the question a packet would.
dev_for() { ip route get "$1" 2>/dev/null | sed -n '1s/.* dev \([^ ]*\).*/\1/p'; }
# The host's own traffic (the relays, its resolvers, its SSH peers) leaves by the uplink: true
# before the tunnel opens, and it must stay true after.
client_keep_ok() {
  local a dev
  while read -r a; do
    dev="$(dev_for "$a")"
    case "$dev" in "" | "$UPLINK" | lo) ;; *) echo "$a leaves by '$dev', not $UPLINK"; return 1 ;; esac
  done < <(cat "$KEEP"; host_own_addresses)
  echo "the relay addresses, resolvers and SSH peers stay on $UPLINK"
}

client_scope_ok() {
  local a dev
  while read -r a; do
    dev="$(dev_for "$a")"
    if [ -z "$dev" ] || [ "$dev" = "$UPLINK" ]; then echo "target $a is not routed into the tunnel (dev '$dev')"; return 1; fi
  done < "$TARGETS"
  client_keep_ok >/dev/null || { client_keep_ok; return 1; }
  echo "the tunnel carries the targets only; the relay addresses, resolvers and SSH peers stay on $UPLINK"
}

client_install_binary() {
  local sha got
  sha="$(pin helper_sha256)"
  [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || fail "vpn-proof-release.json pins no helper_sha256 ($sha): release it first"
  if [ -e citadel-vpn-proof-helper ]; then
    got="$(openssl dgst -sha256 -r citadel-vpn-proof-helper | cut -d' ' -f1)"
    [ "$got" = "$sha" ] || fail "citadel-vpn-proof-helper is $got, not the pinned $sha"
    if put citadel-vpn-proof-helper "$HOME_OF/citadel-vpn-proof-helper" 755 root; then RESTART=yes; fi
  elif [ "$DRY" = yes ]; then
    [ -x "$HOME_OF/citadel-vpn-proof-helper" ] || echo "would install the helper ($sha), brought by setup.sh"
  else
    fail "no citadel-vpn-proof-helper beside this script: setup.sh brings it"
  fi
  if [ "$(readlink "$HELPER_BINARY" || true)" != "$HOME_OF/citadel-vpn-proof-helper" ]; then
    act ln -sfn "$HOME_OF/citadel-vpn-proof-helper" "$HELPER_BINARY"; RESTART=yes
  fi
}

# The helper admits the proof's user running the proof's agent, by the path /proc/<pid>/exe shows:
# the installed file, not the symlink, and in the group its unit gives it, which is that user's own
# and nobody else's (citadel-vpn-helper core/callers.rs).
client_install_files() {
  if put "$HELPER_UNIT.service" "/etc/systemd/system/$HELPER_UNIT.service" 644 root; then RESTART=yes; fi
  for file in vpn-proof-client.sh "$TARGETS" "$KEEP"; do put "$file" "$LIB/$file" 644 root || true; done
  put vpn-proof-udp.py "$LIB/vpn-proof-udp.py" 755 root || true
  if getent passwd "$USER_NAME" >/dev/null 2>&1; then
    printf '# Written by install-vpn-proof.sh\nlinux_user=%s\nlinux_agent_path=%s\nlinux_agent_group=%s\n' \
      "$(id -u "$USER_NAME")" "$HOME_OF/citadel-vpn-proof-agent" "$USER_NAME" > callers
    if put callers "$HELPER_CALLERS" 644 root; then RESTART=yes; fi
  else
    echo "would write $HELPER_CALLERS for $USER_NAME running $HOME_OF/citadel-vpn-proof-agent"
  fi
}

client_start() {
  if [ "$RESTART" = yes ]; then act systemctl restart "$HELPER_UNIT"; else act systemctl start "$HELPER_UNIT"; fi
}

# After the agent is up: the host's own traffic is where it was, or the proof comes out again.
# The tunnel opens once both agents have signed in and connected, which vpn-proof-run.sh waits for.
client_verify() {
  [ "$DRY" = yes ] && { echo "would check that the host's own traffic stays on $UPLINK"; return 0; }
  client_keep_ok && return 0
  revert_network
  fail "the host's own traffic left by another device: the proof was taken out again"
}

client_revert() {
  if systemctl cat "$HELPER_UNIT" >/dev/null 2>&1; then act systemctl stop "$HELPER_UNIT" || return 1; fi
  drop_table "$HELPER_TABLE" || return 1
  [ "$DRY" = yes ] || client_gone_ok
}

# Both gone, the helper's device is closed and every target is the uplink's again. Its journal may
# still say it holds: nothing on the host is left for it to undo, and the removal deletes it.
client_gone_ok() {
  local a dev
  while read -r a; do
    dev="$(dev_for "$a")"
    case "$dev" in "" | "$UPLINK") ;; *) echo "$a still leaves by '$dev' with the agent and its helper stopped" >&2; return 1 ;; esac
  done < "$TARGETS"
  echo "every target leaves by $UPLINK again"
}

client_paths() { printf '%s\n' "/etc/systemd/system/$HELPER_UNIT.service" "$HELPER_BINARY" "$HELPER_JOURNAL"; }
