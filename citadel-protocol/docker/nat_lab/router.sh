#!/usr/bin/env bash
# A NAT router between one LAN and the lab's public network. NAT=symmetric maps every flow to a
# fresh random port (MASQUERADE --random-fully), so a hole punch between two such LANs cannot
# meet. Traffic to the TURN relay is delayed by TURN_DELAY_MS, so a path through the volunteer
# measures better than TURN, as it would against a distant relay.
set -euo pipefail
: "${NAT:?}" "${WAN_PREFIX:?}" "${LAN_PREFIX:?}" "${TURN_ADDR:?}" "${TURN_DELAY_MS:?}"

iface_of() { awk -v p="$1" 'index($4, p) == 1 && !found { print $2; found = 1 }' <<<"$(ip -o -4 addr show)"; }
wan="$(iface_of "$WAN_PREFIX")"
lan="$(iface_of "$LAN_PREFIX")"
[ -n "$wan" ] && [ -n "$lan" ] || { echo "router: no interface for $WAN_PREFIX or $LAN_PREFIX" >&2; ip -o -4 addr show >&2; exit 1; }
[ "$(cat /proc/sys/net/ipv4/ip_forward)" = 1 ] || { echo "router: forwarding is off" >&2; exit 1; }

iptables -P FORWARD DROP
iptables -A FORWARD -i "$lan" -o "$wan" -j ACCEPT
iptables -A FORWARD -i "$wan" -o "$lan" -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
case "$NAT" in
  symmetric) iptables -t nat -A POSTROUTING -o "$wan" -j MASQUERADE --random-fully ;;
  *) echo "router: NAT=$NAT is not a lab NAT" >&2; exit 1 ;;
esac

tc qdisc add dev "$wan" root handle 1: prio
tc qdisc add dev "$wan" parent 1:3 handle 30: netem delay "${TURN_DELAY_MS}ms"
tc filter add dev "$wan" protocol ip parent 1:0 prio 3 u32 match ip dst "$TURN_ADDR/32" flowid 1:3

echo "router: $lan -> $wan, $NAT, ${TURN_DELAY_MS}ms to $TURN_ADDR"
touch /tmp/router-ready
exec sleep infinity
