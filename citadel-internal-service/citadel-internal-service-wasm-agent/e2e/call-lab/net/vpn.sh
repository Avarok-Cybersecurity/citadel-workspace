#!/usr/bin/env bash
# Machine a joins or leaves the company network, as a full-tunnel VPN client does it: a new
# interface with its own address takes the default route. The home interface keeps its address, and
# what an old socket still sends from there is dropped by the company router (up.sh), which passes
# only its own addresses. Usage (root): vpn.sh on <mtu> | vpn.sh off
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
case "${1:?on or off}" in
    on)
        ip -n "$NS_A" link set vpn mtu "${2:?the tunnel MTU}" up
        ip -n "$NS_A" addr add "$LAN_CORP.10/24" dev vpn
        ip -n "$NS_A" route replace default via "$LAN_CORP.1" dev vpn
        ;;
    off)
        ip -n "$NS_A" route replace default via "$LAN_HOME_A.1" dev home
        ip -n "$NS_A" addr flush dev vpn
        ip -n "$NS_A" link set vpn down
        ;;
    *) echo "vpn: $1 is neither on nor off" >&2; exit 2 ;;
esac
