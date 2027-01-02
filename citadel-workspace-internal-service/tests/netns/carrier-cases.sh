#!/usr/bin/env bash
# Sourced by carrier-line.sh after lent-cases.sh: what must hold of a line lent from behind a
# carrier's shared address to somebody behind the same one. Every program outside sees both homes
# under one address, so whose packets they are is told by the carrier's own counters.

# A's questions are answered, X's computer asked them, and none went there from A's own home.
# `carries [the address the carrier has]`
carries() {
  local leak target seen
  leak=$(box a_leak) target=$(box x_target) seen="$(seen_as A)"
  [ "$seen" = "${1:-$SHARED}" ] && [ "$(box a_leak)" = "$leak" ] && [ $(($(box x_target) - target)) -ge 4 ]
}
# The page names a reason, and does not go on trying to connect without one.
says_why() {
  case "$1" in
    *RelayRuleClosed*|*RelayMayNotCarry*|*NoDatagramPath*) ;;
    *) return 1;;
  esac
}
# `is_refused <case>`: the VPN is turned on with no way that may carry it.
is_refused() {
  local case="$1" state used
  within 90 borrower_is_told_why || true
  state="$(told borrower)" used="$(told used_by_a)"
  result "$case" "$(all_yes "$(yes_if says_why "$state")" "$(yes_if [ "$used" = false ])")" "the borrower's page: $state; the lender's page names the borrower: $used"
}
# The workspace's first account, its admin, is the lender's here.
as_admin() { on X python3 "$WORK/bin/admin.py" 9360 "$WORK/vpn-e2e-lender.password" "$@" 2>&1 | tail -n 1; }
offer_relay_without_vpn() { as_admin full-tunnel-relay "turn:$(v4 C):$RELAY_PORT?transport=udp" "$WORK/turn-secret"; }
let_vpn_through() { [ "$(as_admin vpn)" = "VPN goes through the workspace's relays" ]; }
borrower_is_told_why() { says_why "$(told borrower)"; }

nothing_may_carry_it() {
  people uses && say "the borrower's VPN came on with no relay there is"
  is_refused with-no-relay-the-borrower-behind-the-carrier-is-told-why
  start_relay
  [ "$(offer_relay_without_vpn)" = "the workspace offers full-tunnel-relay" ] || stuck "the workspace has no relay"
  people meets_again && say "the borrower's VPN came on over a relay closed to it"
  is_refused with-relays-closed-to-vpn-the-borrower-behind-the-carrier-is-told-why
}

a_relay_carries_it() {
  local on carried relayed says used
  relayed=$(box a_relay)
  on=$(yes_if people meets_again)
  carried=$(yes_if within 60 carries) says="$(told carrier)" used="$(told used_by_a)"
  relayed=$(($(box a_relay) - relayed))
  result a-relay-carries-the-line-lent-behind-the-same-carrier "$(all_yes "$on" "$carried" "$(yes_if [ "$relayed" -ge 20 ])" "$(yes_if [ "$used" = true ])")" "turned on: $on; carried: $carried, $relayed packets to the relay; the lender's page names the borrower: $used"
  result the-page-says-the-line-behind-the-carrier-is-relayed "$(all_yes "$(yes_if [ "$says" = Relay ])")" "the page says: $says"
}

nothing_goes_round_it() {
  local leak left to
  leak=$(box a_leak)
  for to in "$(v4 T)" "$(v4 C)" "$(v4 S)"; do person canary "$to" "$CANARY_PORT" --device eth0 >/dev/null; done
  left=$(($(box a_leak) - leak))
  if [ "$left" != 0 ]; then ok=fail; elif carries; then ok=pass; else ok=unproven; fi
  result nothing-goes-round-the-line-lent-behind-the-carrier "$ok" "$left packets left the borrower's home outside it"
}

its_address_changes() {
  local leak left block back state before to others seeks
  leak=$(box a_leak) others=$(not_the_agents) seeks=$(box a_lender) before=$(yes_if carries)
  for to in left_udp left_tcp; do ip netns exec "$(ns K)" nft flush set inet carrier "$to"; done
  CHANGED="$(moment)"
  changes_its_address
  block=$(yes_if has_block A)
  # An ordinary program asks all the while: `carries` counts what it sends, and who sends it on.
  back=$(yes_if within 240 carries "$SHARED_LATER")
  left=$(($(box a_leak) - leak + $(not_the_agents) - others)) seeks=$(($(box a_lender) - seeks)) state="$(told borrower)"
  result a-carrier-that-changes-its-address-is-survived-with-nobody-signing-in "$(all_yes "$before" "$back" "$(yes_if [ "$state" = Connected ])")" "carried before: $before; carried again under the new address: $back; the page: $state"
  for to in left_udp left_tcp; do ip netns exec "$(ns K)" nft list set inet carrier "$to"; done > "$OUT/left-while-the-address-changed.txt"
  if [ "$left$block" = 0yes ]; then ok=pass; else ok=fail; fi
  result nothing-leaves-while-the-carriers-address-changes "$ok" "blocked at once: $block; $left packets left the borrower's home outside the line; $seeks of the agent's own to where the lender was"
}

# The lender keeps a record of what the borrower connects to. The line goes on under the new address, so
# its files name what was done before and since once it lends no more.
records_go_on() {
  local folder member says since carried before after ok
  member="$(told borrower_account)" says="$(told kept)"
  folder="$WORK/agent-X/store/vpn-connection-records/$(told lender_account)"
  sleep 2
  since="$(moment)" carried=$(yes_if within 60 carries "$SHARED_LATER")
  people stops || say "the lender could not stop"
  after=$(yes_if within 30 is_kept "$folder" "$member" "$since")
  before=$(yes_if is_kept "$folder" "$member" "" "$CHANGED")
  if [ "$carried" = no ]; then ok=unproven; else ok="$(all_yes "$before" "$after" "$(yes_if [ "$says" = '{"Connections": {"days": 30}}' ])")"; fi
  result records-go-on-under-the-carriers-new-address "$ok" "the page says: $says; written of before the change: $before; carried since: $carried, and written: $after"
}
