#!/usr/bin/env bash
# Sourced by full-tunnel.sh: which way the tunnel of a client with a start-up file goes. The direct
# line to the exit goes, and it moves to the workspace's relay. The line comes back, and it stays
# where it is. It goes back when the person picks the direct line, and when the relay takes no more.
# All the while an ordinary program tries to go round the tunnel.
# After the router's own count, so that what is tried is seen.
block_direct() {
  ip netns exec "$(ns R)" nft -f - <<EOF
table inet nodirect {
  chain forward {
    type filter hook forward priority 10; policy accept;
    iifname { "rA", "rX" } oifname { "rA", "rX" } counter drop
  }
}
EOF
}
direct_is_back() { ip netns exec "$(ns R)" nft delete table inet nodirect; }
yes_or_no() { if "$@"; then echo yes; else echo no; fi; }
carries() { person ask "$(v4 T)" "$ECHO_PORT" 5 0.5 >/dev/null 2>&1; }
# What carries a download through the tunnel: relay, direct, or neither for sure.
way() {
  local c x
  c=$(wire a_c) x=$(wire a_x)
  person fetch "$(v4 T)" "$SITE_PORT" 2 >/dev/null 2>&1 || true
  c=$(($(wire a_c) - c)) x=$(($(wire a_x) - x))
  if [ "$c" -ge 50 ] && [ "$c" -gt $((x * 5)) ]; then echo relay; elif [ "$x" -ge 50 ] && [ "$x" -gt $((c * 5)) ]; then echo direct; else echo "neither ($c packets to the relay, $x to the exit)"; fi
}
goes() { [ "$(way)" = "$1" ] && carries; }
# `stays_on_relay <seconds>`: at every look.
stays_on_relay() {
  local until=$((SECONDS + $1))
  while [ "$SECONDS" -lt "$until" ]; do
    way > "$WORK/went"
    [ "$(cat "$WORK/went")" = relay ] || return 1
    sleep 5
  done
  carries
}
went_round() { echo $(($(wire leak_x) + $(wire leak_s) + $(wire leak_other))); }
# The person's window on the client's agent: `picks direct|automatic`.
picks() { on A python3 "$WORK/bin/pick_path.py" 9360 "$WORK/agent-A/password" vpn-e2e-exit "$1" 2>&1 | tail -n 1 || true; }

relay_case() {
  local mark names rounds=0 trying relayed kept picked full left asked
  mark=$(went_round) names=$(lines_before "$(date +%s.%N)" "$WORK/net-D.log")
  : > "$WORK/tries"
  while :; do
    for to in "$(v4 X)" "$(v4 T)" "$(v4 S)"; do person canary "$to" "$CANARY_PORT" --device eth0; done
    person canary "$(v4 D)" 53 --device eth0
    echo tried >> "$WORK/tries"
    sleep 1
  done >/dev/null 2>&1 &
  trying=$!

  say "the direct line to the exit goes"
  block_direct
  relayed=$(yes_or_no within 150 goes relay)
  say "the direct line is back"
  direct_is_back
  # Longer than any wait after which a pair without a VPN tries the direct line again by itself.
  kept=$(yes_or_no stays_on_relay 100)
  if [ "$relayed" = no ]; then ok=unproven; elif [ "$kept" = yes ]; then ok=pass; else ok=fail; fi
  result a-relay-that-works-is-kept-with-a-good-direct-line "$ok" "over the relay before: $relayed; still there after 100 s with the direct line back: $kept, last seen on: $(cat "$WORK/went")"

  say "the person picks the direct line"
  asked="$(picks direct)"
  picked=$(yes_or_no within 60 goes direct)
  if [ "$relayed" = no ]; then ok=unproven; elif [ "$picked" = yes ]; then ok=pass; else ok=fail; fi
  result a-person-who-picks-the-direct-line-gets-it "$ok" "$asked; on the direct line and carrying: $picked"
  result traffic-over-a-relay-and-back-to-direct "$(if [ "$relayed$picked" = yesyes ]; then echo pass; else echo fail; fi)" "carried over the relay: $relayed; direct again and carrying: $picked"

  say "back over the relay, by nobody's choice, and then the relay takes no more"
  picks automatic
  block_direct
  relayed=$(yes_or_no within 150 goes relay)
  direct_is_back
  kept=$(yes_or_no stays_on_relay 20)
  start relay-filled C node "$HERE/fill-relay.mjs" "$(v4 C)" "$RELAY_PORT" "$WORK/turn-secret"
  within 30 grep -q "takes no more" "$OUT/relay-filled.log" || say "the relay was never full"
  full=$(yes_or_no within 180 goes direct)
  if [ "$relayed$kept" != yesyes ]; then ok=unproven; elif [ "$full" = yes ]; then ok=pass; else ok=fail; fi
  result a-relay-that-takes-no-more-is-left-for-the-direct-line "$ok" "over the relay before: $relayed, and kept: $kept; $(tail -n 1 "$OUT/relay-filled.log"); on the direct line and carrying: $full"
  stop relay-filled

  kill "$trying" 2>/dev/null || true
  rounds=$(wc -l < "$WORK/tries")
  left=$(($(went_round) - mark)) names=$(asked_of_d "$names" others | wc -l)
  if [ $((left + names)) != 0 ]; then ok=fail; elif [ "$rounds" -ge 20 ] && [ "$relayed$full" = yesyes ]; then ok=pass; else ok=unproven; fi
  result nothing-leaves-while-the-line-changes "$ok" "an ordinary program tried $rounds times to go round the tunnel: $left packets left, and $names questions to the old resolver"
}
