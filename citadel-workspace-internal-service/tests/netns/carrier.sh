#!/usr/bin/env bash
# Sourced by carrier-line.sh after homes.sh: one carrier between both homes and everybody else, as
# mobile networks and some home providers have it. Both homes have the carrier's one public address,
# each connection from inside goes out from a port of its own, drawn at random, and nothing is let
# in or from one customer to another. So no address found for one home leads the other to it.
#
#   A -- HA --.
#             K -- R (hosts.sh)
#   X -- HX --'
# shellcheck disable=SC2034 # read by carrier-line.sh
SHARED=11.22.1.2
SHARED_LATER=11.22.1.3
declare -A CUSTOMER=([A]=100.64.1 [X]=100.64.2)

# Once both are behind home routers. The carrier has the line A's router had; X's has none of its own.
behind_one_carrier() {
  local host router
  ip netns add "$(ns K)"
  ip -n "$(ns K)" link set lo up
  ip -n "$(ns HX)" link delete wan
  ip -n "$(ns HA)" link set wan netns "$(ns K)" name line
  ip -n "$(ns K)" addr add "$SHARED/24" dev line
  ip -n "$(ns K)" link set line up
  ip -n "$(ns K)" route add default via "11.22.${NET[A]}.1"
  for host in A X; do
    router="H$host"
    ip link add wan netns "$(ns "$router")" type veth peer name "home$host" netns "$(ns K)"
    ip -n "$(ns K)" addr add "${CUSTOMER[$host]}.1/30" dev "home$host"
    ip -n "$(ns K)" link set "home$host" up
    ip -n "$(ns "$router")" addr add "${CUSTOMER[$host]}.2/30" dev wan
    ip -n "$(ns "$router")" link set wan up
    ip -n "$(ns "$router")" route add default via "${CUSTOMER[$host]}.1"
  done
  ip netns exec "$(ns K)" sysctl -qw net.ipv4.ip_forward=1
  ip netns exec "$(ns K)" nft -f - <<EOF
table inet carrier {
  counter a_relay { }
  counter a_server { }
  counter a_lender { }
  counter a_leak { }
  counter x_target { }
  # Where what a_leak counts went, for who reads a red run.
  set left_udp { type ipv4_addr . inet_service; size 1024; flags dynamic; }
  set left_tcp { type ipv4_addr . inet_service; size 1024; flags dynamic; }
  chain in {
    type filter hook input priority 0; policy drop;
    iifname "lo" accept
    ct state established,related accept
  }
  chain through {
    type filter hook forward priority 0; policy drop;
    iifname "line" ct state established,related accept
    oifname != "line" drop
    ip daddr { 10.0.0.0/8, 100.64.0.0/10, 172.16.0.0/12, 192.168.0.0/16 } drop
    iifname "homeX" ip daddr $(v4 T) counter name x_target
    iifname "homeX" accept
    ip daddr $(v4 C) udp dport != $CANARY_PORT counter name a_relay accept
    ip daddr $(v4 S) tcp dport $SERVER_PORT accept
    ip daddr $(v4 S) udp dport != $CANARY_PORT counter name a_server accept
    ip daddr $(v4 D) udp dport 53 accept
    # Where the two agents know each other to be; whose_to_the_lender tells whose these are.
    ip daddr { $SHARED, $SHARED_LATER } meta l4proto { tcp, udp } th dport != $CANARY_PORT counter name a_lender accept
    meta l4proto udp add @left_udp { ip daddr . udp dport }
    meta l4proto tcp add @left_tcp { ip daddr . tcp dport }
    counter name a_leak accept
  }
}
table ip shared {
  chain out {
    type nat hook postrouting priority 100;
    oifname "line" masquerade fully-random
  }
}
EOF
  whose_to_the_lender
  # What take_down deletes.
  NET[K]=0
}
# The agent looks for a way to the lender outside the tunnel. On A's own computer, where the sender
# is known, count every packet to where the lender is that the agent did not send. Last of the
# output chains: what the helper's rules refuse has not left.
whose_to_the_lender() {
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet whose {
  counter not_the_agent { }
  chain out {
    type filter hook output priority 300; policy accept;
    oifname "eth0" ip daddr { $SHARED, $SHARED_LATER } meta skgid $AGENT_GID accept
    oifname "eth0" ip daddr { $SHARED, $SHARED_LATER } counter name not_the_agent
  }
}
EOF
}
# Packets to the lender from A that its agent did not send.
not_the_agents() { ip netns exec "$(ns A)" nft list counter inet whose not_the_agent | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
# Packets the carrier counted under <name>: a_relay from A to the relay, a_leak from A to whom only
# the tunnel may reach, a_lender from A to where the lender is, x_target from X to what A reads through it.
box() { ip netns exec "$(ns K)" nft list counter inet carrier "$1" | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }
# One socket in <host>'s home, as two servers see it: the same address, and another port for each.
looks_shared() {
  local first second
  { read -r first; read -r second; } < <(person_on "$1" mapped "$(v4 S)" "${STUN_PORTS[0]}" "${STUN_PORTS[1]}")
  say "$1's home, seen twice from outside: $first and $second"
  [ "${first%:*}" = "$SHARED" ] && [ "${second%:*}" = "$SHARED" ] && [ "${first##*:}" != "${second##*:}" ]
}
# The carrier gives its customers another address; what was open through the one before is gone.
changes_its_address() {
  ip -n "$(ns K)" addr delete "$SHARED/24" dev line
  ip -n "$(ns K)" addr add "$SHARED_LATER/24" dev line
  ip -n "$(ns K)" route add default via "11.22.${NET[A]}.1"
}
