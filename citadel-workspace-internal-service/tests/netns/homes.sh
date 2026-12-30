#!/usr/bin/env bash
# Sourced by lent-line.sh after hosts.sh: puts A and X each behind a home router of its own. The
# router takes the host's public address, the host a private one behind it, and whoever is outside
# opens nothing inwards. IPv4 only, as most homes behind such a router.
#
#   A -- HA --.
#             R (hosts.sh)      L is another device in X's home, a printer say.
#   X -- HX --'
#   L --'
# shellcheck disable=SC2034 # read by lent-line.sh
declare -A HOME_NET=([A]=192.168.81 [X]=192.168.82)
PRINTER=192.168.82.20
home_v4() { echo "${HOME_NET[$1]}.10"; }

# `behind_a_router <host>`: once put_up has made it.
behind_a_router() {
  local host="$1" router="H$1" lan="${HOME_NET[$1]}" n="${NET[$1]}"
  ip netns add "$(ns "$router")"
  ip -n "$(ns "$router")" link set lo up
  ip -n "$(ns "$host")" link set eth0 netns "$(ns "$router")" name wan
  ip -n "$(ns "$router")" addr add "$(v4 "$host")/24" dev wan
  ip -n "$(ns "$router")" link set wan up
  ip -n "$(ns "$router")" route add default via "11.22.$n.1"
  ip -n "$(ns "$router")" link add home type bridge
  ip -n "$(ns "$router")" addr add "$lan.1/24" dev home
  ip -n "$(ns "$router")" link set home up
  at_home "$host" "$host" "$lan.10"
  ip netns exec "$(ns "$router")" sysctl -qw net.ipv4.ip_forward=1
  ip netns exec "$(ns "$router")" nft -f - <<EOF
table ip router {
  chain in {
    type filter hook input priority 0; policy accept;
    iifname "wan" ct state new drop
  }
  chain through {
    type filter hook forward priority 0; policy accept;
    iifname "wan" ct state new drop
  }
  chain out {
    type nat hook postrouting priority 100;
    oifname "wan" masquerade
  }
}
EOF
  cp -a "$WORK/etc-$host" "$WORK/etc-$router"
  # What take_down deletes.
  NET[$router]=0
}
# `at_home <host> <whose home> <address>`
at_home() {
  local router="H$2"
  ip link add eth0 netns "$(ns "$1")" type veth peer name "to$1" netns "$(ns "$router")"
  ip -n "$(ns "$router")" link set "to$1" master home up
  ip -n "$(ns "$1")" addr add "$3/24" dev eth0
  ip -n "$(ns "$1")" link set eth0 up
  ip -n "$(ns "$1")" route add default via "${HOME_NET[$2]}.1"
}
another_device_in_xs_home() {
  ip netns add "$(ns L)"
  ip -n "$(ns L)" link set lo up
  NET[L]=0
  cp -a "$WORK/etc-X" "$WORK/etc-L"
  at_home L X "$PRINTER"
}
