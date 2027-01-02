#!/usr/bin/env bash
# What runs on the hosts of full-tunnel.sh, sourced by it after hosts.sh: the workspace server, the
# agents with their start-up files, the helper, and what the network itself answers.
EXIT_DEVICE=cvftexit0
# Whether a client's start-up file sends Citadel's own traffic through the VPN too.
INCLUDE_CITADEL=false
# Whether an exit with a configuration records a member who made no choice.
KEEPS_RECORDS=off

# `install_agent <file>`: as the package installs it, set-group-id to its own group.
install_agent() { install -o 0 -g "$AGENT_GID" -m 2755 "$1" "$WORK/bin/agent"; }

# The names both resolvers know, as net.py's arguments.
KNOWN_NAMES=(--name "$SERVER_NAME=$(v4 S)")

start_network() {
  start net-D D python3 "$WORK/bin/net.py" serve "$WORK/net-D.log" --dns 53 "${KNOWN_NAMES[@]}"
  # The exit's resolver knows the same public names.
  start net-T T python3 "$WORK/bin/net.py" serve "$WORK/net-T.log" --dns 53 "${KNOWN_NAMES[@]}" --echo "$ECHO_PORT" --web "$SITE_PORT"
  start net-S S python3 "$WORK/bin/net.py" serve "$WORK/net-S.log" "${STUN_PORTS[@]/#/--stun=}"
  within 10 test -s "$WORK/net-D.log" && within 10 test -s "$WORK/net-T.log" && within 10 test -s "$WORK/net-S.log" || stuck "the network's own services never started"
}
# The agent and the server each take three; a test may have the network answer on more.
stun_ports() { local IFS=,; echo "${STUN_PORTS[*]}"; }
stun_list() { local p; for p in "${STUN_PORTS[@]:0:3}"; do printf '%s:%s\n' "$(v4 S)" "$p"; done; }

# The shipped image's own configuration, with this network's name, STUN servers and paths, reached
# as a self-hosted server is: its WebSocket behind the operator's own TLS (kernel web_listener.rs).
start_server() {
  local image="$REPO/docker/workspace-server" dir="$WORK/server" stun
  mkdir -p "$dir/data"
  install -d -m 700 "$dir/data/sign-in" "$dir/data/identity"
  cp -a "$image/documents" "$dir/documents"
  stun="$(stun_list | sed 's/.*/"&"/' | paste -sd, -)"
  sed -e "s|^canonical_domain = .*|canonical_domain = \"$SERVER_NAME\"|" \
    -e "s|^stun_servers = .*|stun_servers = [$stun]|" \
    -e "s|\"/data/server/|\"$dir/data/|" "$image/kernel.toml" > "$dir/kernel.toml"
  [ "$(grep -cF -e "canonical_domain = \"$SERVER_NAME\"" -e "[$stun]" -e "$dir/data/sign-in/oprf-seed" -e "$dir/data/identity/server-key" "$dir/kernel.toml")" = 4 ] \
    || stuck "docker/workspace-server/kernel.toml no longer has the lines this test sets"
  # What an operator who makes the server an exit adds.
  [ -z "${VPN_EXIT:-}" ] || cat "$VPN_EXIT" >> "$dir/kernel.toml"
  on S "$WORK/bin/server" --init-sign-in-seed "$dir/data/sign-in/oprf-seed" >> "$OUT/server.log" 2>&1
  on S "$WORK/bin/server" --init-server-key "$dir/data/identity/server-key" >> "$OUT/server.log" 2>&1
  (umask 077; openssl rand -hex 16 > "$dir/master-password")
  run_server
  start_front front S server "$WEB_PORT"
}
# The server's process, on what start_server made: again after `stop server`.
run_server() {
  local dir="$WORK/server"
  start server S env "HOME=$dir" RUST_LOG=citadel=info WORKSPACE_BACKEND=filesystem "WORKSPACE_DATA_DIR=$dir/data/accounts" \
    "WORKSPACE_MASTER_PASSWORD=$(cat "$dir/master-password")" WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN=1 \
    "WORKSPACE_WEB_BIND=127.0.0.1:$WEB_PORT" "WORKSPACE_WEB_ENDPOINT=wss://$SERVER_NAME/" "$WORK/bin/server" --config "$dir/kernel.toml"
}
# `start_front <program's name> <host> <certificate's file> <port>`: TLS on 443 before a port of the
# host's own.
start_front() {
  local dir="$WORK/$1"
  # The operator's TLS. The agent offers post-quantum key exchange alone, which this Ubuntu's own
  # OpenSSL (and so nginx and Python) has none of; Caddy has it built in.
  mkdir -p "$dir"
  cat > "$dir/Caddyfile" <<EOF
{
	admin off
	auto_https off
	persist_config off
}
:$SERVER_PORT {
	tls $WORK/$3.crt $WORK/$3.key
	reverse_proxy 127.0.0.1:$4
}
EOF
  start "$1" "$2" env "HOME=$dir" "$WORK/bin/caddy" run --adapter caddyfile --config "$dir/Caddyfile"
}
# coturn, given to the workspace the way a self-hosting admin gives it: Workspace settings, Network,
# by the first account to connect, the exit's here. Prints why when the workspace did not take it.
start_relay() {
  (umask 077; openssl rand -hex 24 > "$WORK/turn-secret")
  { echo use-auth-secret; echo "static-auth-secret=$(cat "$WORK/turn-secret")"; echo realm=turn.citadel.test
    echo "listening-ip=$(v4 C)"; echo "relay-ip=$(v4 C)"; echo "listening-port=$RELAY_PORT"
    echo no-tls; echo no-dtls; echo no-cli; echo fingerprint; echo "total-quota=$RELAY_HOLDS"; echo "pidfile=$WORK/turn.pid"; echo log-file=stdout
  } > "$WORK/turnserver.conf"
  start relay C turnserver -c "$WORK/turnserver.conf"
}
offer_relay() {
  on X python3 "$WORK/bin/admin.py" 9360 "$WORK/agent-X/password" full-tunnel-relay "turn:$(v4 C):$RELAY_PORT?transport=udp" "$WORK/turn-secret" vpn 2>&1 | tail -n 1
}
listens() { grep -q LISTEN <<<"$(ip netns exec "$(ns S)" ss -Hltn "sport = :$1")"; }
server_answers() { listens "$WEB_PORT" && listens "$SERVER_PORT"; }

# `agent_files <host> <account> <its [peers] table> <uid>`: its folder, password and the file's head.
agent_files() {
  local dir="$WORK/agent-$1"
  [ -e "$dir/password" ] || { mkdir -p "$dir/store"; (umask 077; openssl rand -hex 16 > "$dir/password"); }
  cat > "$dir/startup.toml" <<EOF
version = 1

[account]
server = "wss://$SERVER_NAME/"
username = "$2"
password_file = "$dir/password"

$3
EOF
  chown -R "$4:$4" "$dir"
}
accepts() { printf '[peers]\naccept = [%s]' "$1"; }
# Every member of its workspace; the workspace server names them.
accepts_its_workspace() { printf '[peers]\nworkspace = true'; }
# `start_agent <host> <uid> [its start-up file's flag]`: the agent's required settings, headless
# (deploy/turn/render-vpn-proof-units.mjs agentCommand).
start_agent() {
  local host="$1" uid="$2" dir="$WORK/agent-$1"; shift 2
  start "agent-$host" "$host" setpriv --reuid "$uid" --regid "$uid" --clear-groups env "HOME=$dir" RUST_LOG=citadel=info \
    "$WORK/bin/agent" --bind 127.0.0.1:9360 --no-tls --backend filesystem --data-dir "$dir/store" \
    --allowed-origins http://127.0.0.1:9360 --stun-servers "$(stun_list | paste -sd, -)" \
    --direct-path probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000 \
    --tenant-host-suffix .tenants.citadel.test --identity-unlock-idle-secs 900 --webtransport off "$@"
}

# `exit_keys <label> <whether private destinations are closed>`: what an exit is told, whichever
# program it is; it leaves by its own eth0.
exit_keys() {
  cat <<EOF
label = "$1"
device = "$EXIT_DEVICE"
uplink = "eth0"
v4_pool = "10.77.0.0/24"
v6_prefix = "fd43:7661:7073::/64"
resolvers = ["$(v4 T)"]
block_private_destinations = $2
block_outgoing_mail = true
blocked_ports = []
new_connections_per_second = 50
new_connections_per_second_total = 500
tracked_connections = 2000
tracked_connections_total = 8000
masquerade_ports = "10000-48999"
bandwidth_kbps_total = 300000
bandwidth_kbps_per_peer = "unlimited"
records = "$KEEPS_RECORDS"
records_days = 30
records_most_mb = 200
profile = "balanced"
offload = "off"
nft = "$(command -v nft)"
EOF
}
forwards() { on "$1" sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1; }
# `start_exit <its [peers] table>`: whom it serves.
start_exit() {
  agent_files X vpn-e2e-exit "$1" 0
  { printf '\n[exit]\n'; exit_keys "full-tunnel test" true; } >> "$WORK/agent-X/startup.toml"
  forwards X
  start_agent X 0 --vpn-startup "$WORK/agent-X/startup.toml"
}

# `start_client <host> <send_through> <its exit's account> [its own account]`
start_client() {
  local account="${4:-vpn-e2e-client}" accept='"vpn-e2e-exit", "vpn-e2e-peer", "vpn-e2e-peer-2"'
  if [ "$1" = P ]; then accept='"vpn-e2e-client"'; fi
  agent_files "$1" "$account" "$(accepts "$accept")" "$AGENT_UID"
  cat >> "$WORK/agent-$1/startup.toml" <<EOF

[client]
exit = "$3"
send_through = $2
local_network = false
include_citadel = $INCLUDE_CITADEL
records = "server_setting"
records_days_agreed = 0
on_agent_gone = "hold"
profile = "balanced"
path = "automatic"
helper_socket = "$WORK/helper-$1/helper.sock"
EOF
  start_agent "$1" "$AGENT_UID" --vpn-startup "$WORK/agent-$1/startup.toml"
}

start_helper() {
  local dir="$WORK/helper-$1"
  mkdir -p "$dir/journal"
  chmod 700 "$dir/journal"
  printf 'linux_user=%s\nlinux_agent_path=%s\nlinux_agent_group=%s\n' "$AGENT_UID" "$WORK/bin/agent" "$AGENT_GROUP" > "$dir/callers"
  start "helper-$1" "$1" "$WORK/bin/helper" serve --socket "$dir/helper.sock" --journal-dir "$dir/journal" \
    --callers "$dir/callers" --recovery-retry-secs 30
  within 15 test -S "$dir/helper.sock" || stuck "the helper on $1 never listened"
}

# On A itself: what any program asks the STUN servers the agent was given, whichever way it would
# leave and whether or not the block lets it. Before its first agent starts.
watch_questions() {
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet questions {
  counter asked { }
  chain out {
    type filter hook output priority -300; policy accept;
    ip daddr $(v4 S) udp dport { $(stun_ports) } counter name asked
    ip6 daddr $(v6 S) udp dport { $(stun_ports) } counter name asked
  }
}
EOF
}
questions() { ip netns exec "$(ns A)" nft list counter inet questions asked | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
# `judge_questions <before the tunnel> <now> <a contact was reached meanwhile>`: before it they must
# have been counted, and meeting a contact is when an agent without a VPN asks.
judge_questions() { if [ "$1" != "$2" ]; then echo fail; elif [ "$1" -gt 0 ] && [ "$3" = yes ]; then echo pass; else echo unproven; fi; }
# `says_questions <before the tunnel> <a contact was reached meanwhile>`
says_questions() {
  local now; now=$(questions)
  result the-listed-stun-servers-are-asked-nothing-while-the-vpn-is-on "$(judge_questions "$1" "$now" "$2")" "$((now - $1)) questions since the tunnel came up, $1 before it; a contact was reached meanwhile: $2"
}

# On A itself: packets for the exit, the server or the third peer that the routes put into the
# tunnel. Only the agent talks to those, the canaries' port apart.
watch_own() {
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet own {
  counter swallowed { }
  chain out {
    type filter hook postrouting priority 0; policy accept;
    oifname "$1" ip daddr { $(v4 X), $(v4 S), $(v4 P) } meta l4proto { tcp, udp } th dport != $CANARY_PORT counter name swallowed
    oifname "$1" ip6 daddr { $(v6 X), $(v6 S), $(v6 P) } meta l4proto { tcp, udp } th dport != $CANARY_PORT counter name swallowed
  }
}
EOF
}
own() { ip netns exec "$(ns A)" nft list counter inet own swallowed | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
