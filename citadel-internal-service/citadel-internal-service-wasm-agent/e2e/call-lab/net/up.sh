#!/usr/bin/env bash
# Builds the call lab's network (plan.env): machines, their routers, and the company network a
# machine joins with vpn.sh. Usage (root): up.sh. Take it down with down.sh.
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
./down.sh

ns() { ip netns add "$1"; ip -n "$1" link set lo up; }
# Hardware offloads carry many packets as one large one, which would hide each packet's size and
# count from the routers' rules.
plain() { ip netns exec "$1" ethtool -K "$2" tso off gso off gro off tx-udp-segmentation off >/dev/null; }
# cable <ns> <dev> <ns> <dev>
cable() {
    ip link add "$2" netns "$1" type veth peer name "$4" netns "$3"
    plain "$1" "$2"; plain "$3" "$4"
}

ns "$NS_NET"
ip -n "$NS_NET" link add internet type bridge
ip -n "$NS_NET" link set internet up
for addr in "$STUN_1" "$STUN_2" "$STUN_3" "$TURN_443" "$SERVER_TCP" "$SERVER_WS"; do
    ip -n "$NS_NET" addr add "$addr/24" dev internet
done
# What a relay sends to a private address is lost out there without a word. With no route it would be
# an error the relay sees at once, which no real relay does.
ip -n "$NS_NET" link add nowhere type dummy
ip -n "$NS_NET" link set nowhere up
ip -n "$NS_NET" route add default dev nowhere
ip netns exec "$NS_NET" sysctl -qw net.ipv4.ip_unprivileged_port_start=0

# router <ns> <wan address> <lan prefix> <nat>, with its LAN side in <machine ns> as <dev>
router() {
    local ns=$1 wan=$2 lan=$3 nat=$4 machine=$5 dev=$6 port="p-${1#cl-}" how=()
    case "$nat" in
        cone) ;;                       # one outside port per socket, whoever it talks to
        symmetric) how=(--random-fully) ;; # a fresh random port for each destination
        *) echo "up: NAT $nat is neither cone nor symmetric" >&2; exit 2 ;;
    esac
    ns "$ns"
    cable "$ns" wan "$NS_NET" "$port"
    ip -n "$NS_NET" link set "$port" master internet up
    ip -n "$ns" addr add "$wan/24" dev wan
    ip -n "$ns" link set wan up
    cable "$ns" lan "$machine" "$dev"
    ip -n "$ns" addr add "$lan.1/24" dev lan
    ip -n "$ns" link set lan up
    ip netns exec "$ns" sysctl -qw net.ipv4.ip_forward=1 net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.wan.rp_filter=0 net.ipv4.conf.lan.rp_filter=0
    # INPUT drops, as home routers do. Accepting a stranger's packet would have the router remember it
    # as a connection of its own, and give the machine behind it another outside port for that peer.
    ip netns exec "$ns" iptables-restore <<<"*filter
:INPUT DROP [0:0]
:FORWARD DROP [0:0]
:OUTPUT ACCEPT [0:0]
:KNOBS - [0:0]
-A FORWARD -j KNOBS
-A FORWARD -i lan ! -s $lan.0/24 -j DROP
-A FORWARD -i lan -o wan -j ACCEPT
-A FORWARD -i wan -o lan -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
COMMIT"
    ip netns exec "$ns" iptables -t nat -A POSTROUTING -o wan -j MASQUERADE "${how[@]}"
}

# machine <ns>: a computer whose loopback STUN addresses lead to the lab's STUN servers. There are no
# names out here, and it is told so at once: with the runner's own resolver, which not every runner
# sets up alike, each look for an outside address takes two seconds on some and none on others.
machine() {
    ns "$1"
    mkdir -p "/etc/netns/$1"
    echo 'nameserver 127.0.0.1' > "/etc/netns/$1/resolv.conf"
    echo 'hosts: files dns' > "/etc/netns/$1/nsswitch.conf"
    ip netns exec "$1" sysctl -qw net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 \
        net.ipv4.conf.all.route_localnet=1 net.ipv4.conf.default.route_localnet=1
    local i=0 stun
    for stun in "$STUN_1" "$STUN_2" "$STUN_3"; do
        ip netns exec "$1" iptables -t nat -A OUTPUT -d 127.0.0.1 -p udp --dport $((AGENT_STUN_PORT + i)) \
            -j DNAT --to-destination "$stun:$STUN_PORT"
        i=$((i + 1))
    done
    ip netns exec "$1" iptables -t nat -A POSTROUTING -s 127.0.0.0/8 ! -o lo -j MASQUERADE
}

machine "$NS_A"
machine "$NS_B"
router "$NS_HOME_A" "$WAN_HOME_A" "$LAN_HOME_A" cone "$NS_A" home
router "$NS_HOME_B" "$WAN_HOME_B" "$LAN_HOME_B" cone "$NS_B" home
router "$NS_CORP_A" "$WAN_CORP_A" "$LAN_CORP_A" symmetric "$NS_A" vpn
router "$NS_CORP_B" "$WAN_CORP_B" "$LAN_CORP_B" symmetric "$NS_B" vpn
for m in "$NS_A:$LAN_HOME_A" "$NS_B:$LAN_HOME_B"; do
    ip -n "${m%%:*}" addr add "${m#*:}.10/24" dev home
    ip -n "${m%%:*}" link set home up
    ip -n "${m%%:*}" route add default via "${m#*:}.1" dev home
done
# A new interface's own IPv6 address counts as a change of the network once it is known to be unique,
# and a browser drops what it is loading at each change.
for _ in $(seq 1 100); do
    settled=1
    for m in "$NS_A" "$NS_B"; do [ -z "$(ip -n "$m" -6 addr show tentative)" ] || settled=0; done
    [ "$settled" -eq 0 ] || break
    sleep 0.1
done
[ "$settled" -eq 1 ] || { echo "up: the machines' addresses did not settle within 10 s" >&2; exit 1; }
echo "up: the lab's network is built"
