#!/usr/bin/env bash
# The hosts of full-tunnel.sh, sourced by it: seven network namespaces behind one that routes.
#
#   A  the client's machine     X  the exit      S  the workspace server (and STUN)
#   P  a third person's agent   T  what the client reads through the tunnel (and the exit's resolver)
#   D  the resolver A has before the tunnel
#   C  the TURN server the workspace's own admin adds
#
# Each is on a subnet of its own behind the router R, so nothing A talks to is on A's own link: a
# connected route would win over the tunnel's default routes and hide a packet that loops. The
# addresses are public ones no list of private ranges holds; they exist only in here.
# shellcheck disable=SC2034 # read by full-tunnel.sh
declare -A NET=([A]=1 [X]=2 [S]=3 [P]=4 [T]=5 [D]=6 [C]=7)
v4() { echo "11.22.${NET[$1]}.2"; }
v6() { printf '2a0d:7600:760%x::2\n' "${NET[$1]}"; }
# R's own on that host's network.
router_v6() { printf '2a0d:7600:760%x::1\n' "${NET[$1]}"; }
SERVER_NAME=server.citadel.test
SERVER_PORT=443
WEB_PORT=12350
STUN_PORTS=(3478 3479 3480)
RELAY_PORT=3478
# How many allocations the relay holds at once.
RELAY_HOLDS=20
ECHO_PORT=7007
SITE_PORT=80
CANARY_PORT=8081
# An ordinary user: a socket of 65534 (nobody) has an owner outside the system's list of users.
AGENT_UID=64002
# The group the package gives the installed agent: what the helper lets in, and what its rules know
# the agent's own connections by.
AGENT_GROUP=citadel-vpn-agent
AGENT_GID=64001
PERSON_UID=1

ns() { echo "cvft-$1"; }
PIDS=()

# `on <host> <command...>`: in the host's namespace, with its own /etc and no systemd-resolved, as
# citadel-vpn-helper/tests/common does, so the helper's DNS change stays in here. Its own helper's
# socket is where the package puts it, the only place `citadel-agent --turn-vpn-off` looks.
on() {
  local host="$1"; shift
  # shellcheck disable=SC2016,SC2086 # expanded by the inner shell; RUN is empty or `exec`
  ${RUN:-} ip netns exec "$(ns "$host")" unshare --mount --propagation private sh -c \
    'mount --bind "$0" /etc && { mount -t tmpfs tmpfs /run/systemd/resolve 2>/dev/null || true; } &&
     { [ ! -d "$1" ] || { mkdir -p /run/citadel-vpn-helper && mount --bind "$1" /run/citadel-vpn-helper; }; } && shift && exec "$@"' \
    "$WORK/etc-$host" "$WORK/helper-$host" "$@"
}

# `start <name> <host> <command...>`: in the background, its output in $OUT/<name>.log. Its
# process is $(running <name>): every step to it execs, so it is the command itself.
start() {
  local name="$1" host="$2"; shift 2
  (RUN='exec'; on "$host" "$@") >> "$OUT/$name.log" 2>&1 &
  echo $! > "$WORK/$name.pid"
  PIDS+=("$!")
}
running() { cat "$WORK/$1.pid"; }
stop() {
  local pid; pid="$(running "$1")"
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 50); do kill -0 "$pid" 2>/dev/null || return 0; sleep 0.1; done
  kill -KILL "$pid" 2>/dev/null || true
}

take_down() {
  local pid host
  for pid in "${PIDS[@]}"; do kill -KILL "$pid" 2>/dev/null || true; done
  for host in "${!NET[@]}" R; do ip netns delete "$(ns "$host")" 2>/dev/null || true; done
  rm -rf "$WORK"
}

# The shipped agent checks a server's certificate against the machine's roots, so these machines
# hold one more root: this run's own, whose key goes with $WORK.
make_certificate() {
  (umask 077
    openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=full-tunnel test root" -addext basicConstraints=critical,CA:TRUE \
      -keyout "$WORK/ca.key" -out "$WORK/ca.crt") 2>/dev/null
  certificate_for "$SERVER_NAME" server
}
# `certificate_for <name> <file>`: signed by this run's root, at $WORK/<file>.crt and .key.
certificate_for() {
  (umask 077
    openssl req -newkey rsa:2048 -nodes -subj "/CN=$1" -keyout "$WORK/$2.key" -out "$WORK/$2.csr"
    printf 'subjectAltName=DNS:%s\nbasicConstraints=CA:FALSE\n' "$1" > "$WORK/$2.ext"
    openssl x509 -req -in "$WORK/$2.csr" -CA "$WORK/ca.crt" -CAkey "$WORK/ca.key" -CAcreateserial -days 2 \
      -extfile "$WORK/$2.ext" -out "$WORK/$2.crt") 2>/dev/null
}

put_up() {
  local host n
  make_certificate
  ip netns add "$(ns R)"
  ip -n "$(ns R)" link set lo up
  ip netns exec "$(ns R)" sysctl -qw net.ipv4.ip_forward=1 net.ipv6.conf.all.forwarding=1
  for host in "${!NET[@]}"; do
    n="${NET[$host]}"
    ip netns add "$(ns "$host")"
    ip -n "$(ns "$host")" link set lo up
    ip link add eth0 netns "$(ns "$host")" type veth peer name "r$host" netns "$(ns R)"
    ip -n "$(ns R)" addr add "11.22.$n.1/24" dev "r$host"
    ip -n "$(ns R)" addr add "$(router_v6 "$host")/64" dev "r$host" nodad
    ip -n "$(ns R)" link set "r$host" up
    ip -n "$(ns "$host")" addr add "$(v4 "$host")/24" dev eth0
    ip -n "$(ns "$host")" addr add "$(v6 "$host")/64" dev eth0 nodad
    ip -n "$(ns "$host")" link set eth0 up
    ip -n "$(ns "$host")" route add default via "11.22.$n.1"
    ip -n "$(ns "$host")" -6 route add default via "$(router_v6 "$host")"
    cp -a /etc "$WORK/etc-$host"
    echo "$AGENT_GROUP:x:$AGENT_GID:" >> "$WORK/etc-$host/group"
    rm -f "$WORK/etc-$host/resolv.conf"
    echo "nameserver $(v4 D)" > "$WORK/etc-$host/resolv.conf"
    cat "$WORK/ca.crt" >> "$WORK/etc-$host/ssl/certs/ca-certificates.crt"
    echo "hosts: files dns" > "$WORK/etc-$host/nsswitch.conf"
  done
  watch_wire | ip netns exec "$(ns R)" nft -f -
}

# What crosses the router from A, outside every process of A: the agent's own traffic, named one
# destination at a time, and everything else, which is a leak. DNS to D is judged by the names D
# was asked for (names_asked): none, by any program, once a full tunnel's rules are there.
watch_wire() {
  local c
  echo "table inet watch {"
  for c in a_x x_a a_s s_a a_su s_au a_p p_a a_c syn leak_x leak_s leak_other; do echo "  counter $c { }"; done
  cat <<EOF
  chain forward {
    type filter hook forward priority 0; policy accept;
    iifname "rX" oifname "rA" meta l4proto udp counter name x_a accept
    iifname "rS" oifname "rA" tcp sport $SERVER_PORT counter name s_a accept
    iifname "rS" oifname "rA" meta l4proto udp counter name s_au accept
    iifname "rP" oifname "rA" meta l4proto udp counter name p_a accept
    iifname != "rA" accept
    oifname "rX" udp dport != $CANARY_PORT counter name a_x accept
    oifname "rX" counter name leak_x accept
    oifname "rS" tcp dport $SERVER_PORT tcp flags & (syn | ack) == syn counter name syn
    oifname "rS" tcp dport $SERVER_PORT counter name a_s accept
    oifname "rS" udp dport != $CANARY_PORT counter name a_su accept
    oifname "rS" counter name leak_s accept
    oifname "rP" meta l4proto udp udp dport != $CANARY_PORT counter name a_p accept
    oifname "rC" udp dport != $CANARY_PORT counter name a_c accept
    oifname "rD" udp dport 53 accept
    counter name leak_other
  }
}
EOF
}
# Packets counted under <name> on the router so far.
wire() { ip netns exec "$(ns R)" nft list counter inet watch "$1" | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
# Which program on A asks D: the source ports of the agent's own questions, by the user that owns
# the socket. The agent has a user of its own there.
watch_who_asks() {
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet asks {
  set agent { type inet_service; size 65535; flags dynamic; }
  chain out {
    type filter hook output priority -300; policy accept;
    ip daddr $(v4 D) udp dport 53 meta skuid $AGENT_UID add @agent { udp sport }
  }
}
EOF
}
agents_ports() { ip netns exec "$(ns A)" nft list set inet asks agent | sed -n '/elements/,/}/p' | tr -cs '0-9' ' '; }
# `names_asked <n> <agent|others> <D's log> <A's address> <the agent's ports>`: the names A asked D
# for after line <n>, by the agent or by any other program.
names_asked() {
  tail -n "+$(($1 + 1))" "$3" | awk -v from="::ffff:$4" -v ports=" $5 " -v whose="$2" \
    '$2 == "port" && $3 == 53 && $5 == from && (index(ports, " " $6 " ") > 0) == (whose == "agent") { print ($7 == "" ? "(not a question)" : $7) }'
}
# `asked_of_d <n> <agent|others>`: the same, on this run's log.
asked_of_d() { names_asked "$1" "$2" "$WORK/net-D.log" "$(v4 A)" "$(agents_ports)"; }
# `lines_before <seconds since the epoch> <log>`: how many lines the log had by then.
lines_before() { awk -v at="$1" '$2 == "port" && $1 + 0 >= at + 0 { exit } { n++ } END { print n + 0 }' "$2"; }
