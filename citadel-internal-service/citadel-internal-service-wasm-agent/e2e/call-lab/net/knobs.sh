#!/usr/bin/env bash
# Sets every condition of one router at once, replacing what was there: what a network between a
# person and the internet does to their packets. Used at the start of a run and again in the middle
# of one, which is how a firewall appears during a call.
#
# Usage (root): knobs.sh <router namespace> LOSS_PCT=n RATE_KBIT=n DELAY_MS=n JITTER_MS=n MTU=n \
#                        UDP=on|off ONLY_TCP_443=0|1
#   Every knob is required. LOSS_PCT, RATE_KBIT, DELAY_MS and JITTER_MS act on each direction;
#   RATE_KBIT=0 is no limit. MTU drops every larger packet and answers nothing, and no router here
#   fragments. UDP=off and ONLY_TCP_443=1 drop silently, as company firewalls do; ONLY_TCP_443
#   also drops what an open connection still sends.
set -euo pipefail
ns=$1; shift
for pair in "$@"; do
    case "${pair%%=*}" in
        LOSS_PCT|RATE_KBIT|DELAY_MS|JITTER_MS|MTU|UDP|ONLY_TCP_443) declare "$pair" ;;
        *) echo "knobs: unknown knob $pair" >&2; exit 2 ;;
    esac
done
: "${LOSS_PCT:?}" "${RATE_KBIT:?}" "${DELAY_MS:?}" "${JITTER_MS:?}" "${MTU:?}" "${UDP:?}" "${ONLY_TCP_443:?}"
in_ns() { ip netns exec "$ns" "$@"; }

rules="*filter
:KNOBS - [0:0]
-A KNOBS -m length --length $((MTU + 1)):65535 -j DROP"
case "$ONLY_TCP_443" in
    1) rules+="
-A KNOBS -p tcp --dport 443 -j RETURN
-A KNOBS -p tcp --sport 443 -j RETURN
-A KNOBS -j DROP" ;;
    0) ;;
    *) echo "knobs: ONLY_TCP_443=$ONLY_TCP_443 is neither 0 nor 1" >&2; exit 2 ;;
esac
case "$UDP" in
    off) rules+="
-A KNOBS -p udp -j DROP" ;;
    on) ;;
    *) echo "knobs: UDP=$UDP is neither on nor off" >&2; exit 2 ;;
esac
# One transaction: no packet passes between the old conditions and the new ones.
in_ns iptables-restore --noflush <<<"$rules
COMMIT"
# TCP learns a small MTU from the handshake, as behind a real tunnel; datagrams have to find out.
in_ns iptables-restore <<<"*mangle
:FORWARD ACCEPT [0:0]
-A FORWARD -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --set-mss $((MTU - 40))
COMMIT"
for dev in wan lan; do
    # Anew each time: an earlier rate limit hangs under the old one.
    if [[ "$(in_ns tc qdisc show dev "$dev")" == *netem* ]]; then in_ns tc qdisc del dev "$dev" root; fi
    in_ns tc qdisc add dev "$dev" root handle 1: netem \
        delay "${DELAY_MS}ms" "${JITTER_MS}ms" loss "${LOSS_PCT}%" limit 10000
    if [ "$RATE_KBIT" != 0 ]; then
        # 200 ms of queue, then drops: a home or office uplink, not an endless buffer.
        in_ns tc qdisc add dev "$dev" parent 1:1 handle 10: tbf rate "${RATE_KBIT}kbit" burst 16kb latency 200ms
    fi
done
echo "knobs: $ns $*"
