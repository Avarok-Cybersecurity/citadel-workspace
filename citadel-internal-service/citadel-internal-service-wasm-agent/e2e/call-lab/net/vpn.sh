#!/usr/bin/env bash
# Machine a or b joins or leaves its company network, as a full-tunnel VPN client does it: a new
# interface with its own address takes the default route. The home interface keeps its address, and
# what an old socket still sends from there is dropped by the company router (up.sh), which passes
# only its own addresses. Usage (root): vpn.sh a|b on <mtu> | vpn.sh a|b off
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
case "${1:?a or b}" in
    a) ns=$NS_A home=$LAN_HOME_A corp=$LAN_CORP_A ;;
    b) ns=$NS_B home=$LAN_HOME_B corp=$LAN_CORP_B ;;
    *) echo "vpn: $1 is neither a nor b" >&2; exit 2 ;;
esac
case "${2:?on or off}" in
    on)
        ip -n "$ns" link set vpn mtu "${3:?the tunnel MTU}" up
        ip -n "$ns" addr add "$corp.10/24" dev vpn
        ip -n "$ns" route replace default via "$corp.1" dev vpn
        ;;
    off)
        ip -n "$ns" route replace default via "$home.1" dev home
        ip -n "$ns" addr flush dev vpn
        ip -n "$ns" link set vpn down
        ;;
    *) echo "vpn: $2 is neither on nor off" >&2; exit 2 ;;
esac
