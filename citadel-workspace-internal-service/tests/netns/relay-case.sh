#!/usr/bin/env bash
# Sourced by full-tunnel.sh: the direct path to the exit goes, the tunnel must move to a relay, and
# back to the direct path when it returns. The relay runs (start_relay) and the workspace offers it
# (its own case). WAITING, and reported so, for one thing: the unattended agent never asks for the
# relays (`turn: None`). When it does, set ASKED=yes and
# delete its line in expected.json.
ASKED=no

block_direct() {
  ip netns exec "$(ns R)" nft -f - <<EOF
table inet nodirect {
  chain forward {
    type filter hook forward priority -10; policy accept;
    iifname { "rA", "rX" } oifname { "rA", "rX" } counter drop
  }
}
EOF
}
relay_case() {
  local name=traffic-over-a-relay-and-back-to-direct relayed back used
  if [ "$ASKED" = no ]; then
    result "$name" waiting "the relay runs; the client sent it $(wire a_c) packets, as an agent that never asks for one"
    return 0
  fi
  block_direct
  used=$(wire a_c)
  within 60 carries && [ "$(wire a_c)" -gt "$used" ] && relayed=yes || relayed=no
  ip netns exec "$(ns R)" nft delete table inet nodirect
  exit_direct() { local a x; a=$(wire a_x) x=$(wire x_a); sleep 10; [ $(($(wire a_x) - a)) -ge 3 ] && [ $(($(wire x_a) - x)) -ge 3 ]; }
  within 90 exit_direct && carries && back=yes || back=no
  if [ "$relayed$back" = yesyes ]; then ok=pass; else ok=fail; fi
  result "$name" "$ok" "carried over the relay: $relayed; direct again and carrying: $back"
}
carries() { person ask "$(v4 T)" "$ECHO_PORT" 5 0.5 >/dev/null 2>&1; }
