# What the relay host does for itself is as it was (README.md "VPN proof"): sourced by
# install-vpn-proof.sh, over a login made just now, so SSH is proved by its running at all. The
# caller probes the relays from outside at the same moment. Reads only.
# shellcheck shell=bash

untouched_ok() {
  local family route
  for family in -4 -6; do
    route="$(ip -o "$family" route show default | sed -n '1s/.* dev \([^ ]*\).*/\1/p')"
    [ "$route" = "$UPLINK" ] || { [ "$family" = -6 ] && [ -z "$route" ]; } || { echo "the default route ($family) leaves by '$route', not $UPLINK"; return 1; }
  done
  if [ "$ROLE" = client ]; then
    # A plan of named networks gives the helper no firewall rule at all (citadel_vpn plan_build).
    if nft list table inet "$HELPER_TABLE" >/dev/null 2>&1; then echo "the helper made its table $HELPER_TABLE: this proof's plan has no firewall rule"; return 1; fi
    client_keep_ok || return 1
  fi
  systemctl is-active --quiet coturn || { echo "coturn is not running"; return 1; }
  if systemctl cat wt-edge.service >/dev/null 2>&1; then systemctl is-active --quiet wt-edge || { echo "the edge is not running"; return 1; }; fi
  lookup || { echo "the host's own lookup fails"; return 1; }
  echo "SSH, coturn, the edge, the host's lookups and both default routes are as they were"
}

lookup() {
  if command -v resolvectl >/dev/null 2>&1; then timeout 10 resolvectl query --cache=no example.com >/dev/null 2>&1; else timeout 10 getent ahosts example.com >/dev/null; fi
}
