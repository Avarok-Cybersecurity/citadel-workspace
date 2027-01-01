#!/usr/bin/env bash
# Removes the call lab's network. Usage (root): down.sh
set -euo pipefail
cd "$(dirname "$0")"
# shellcheck source=plan.env
. ./plan.env
there=" $(ip netns list | awk '{ print $1 }' | tr '\n' ' ') "
for ns in "$NS_A" "$NS_B" "$NS_HOME_A" "$NS_HOME_B" "$NS_CORP_A" "$NS_CORP_B" "$NS_NET"; do
    if [[ "$there" == *" $ns "* ]]; then ip netns del "$ns"; fi
    rm -rf "/etc/netns/${ns:?}"
done
