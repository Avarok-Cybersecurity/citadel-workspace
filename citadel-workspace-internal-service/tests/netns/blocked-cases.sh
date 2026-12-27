#!/usr/bin/env bash
# Sourced by full-tunnel.sh: while the helper's block is on, no question for a name leaves A, the
# agent's own included, in three states: its server out of reach, the agent killed under a tunnel and
# started again on the same data folder, and its exit lost under a tunnel of a new account.
BLOCK_TABLE=citadel_vpn_client

# What really leaves A for a resolver, by the user that owns the socket: after the helper's rules,
# which refuse in the output hook. `watch_dns [host]`, then `dns_left <counter> [host]`.
watch_dns() {
  ip netns exec "$(ns "${1:-A}")" nft -f - <<EOF
table inet dns {
  counter agent { }
  counter others { }
  counter tried { }
  chain asked {
    type filter hook output priority -300; policy accept;
    meta l4proto { tcp, udp } th dport { 53, 853 } meta skuid $AGENT_UID counter name tried
  }
  chain left {
    type filter hook postrouting priority 300; policy accept;
    oifname != "eth0" accept
    meta l4proto { tcp, udp } th dport { 53, 853 } meta skuid $AGENT_UID counter name agent accept
    meta l4proto { tcp, udp } th dport { 53, 853 } counter name others
  }
}
EOF
}
dns_left() { ip netns exec "$(ns "${2:-A}")" nft list counter inet dns "$1" | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }

# `judge_block <block there all along> <the agent's packets> <others'> <both were counted before the block> <the agent was at work>`
judge_block() {
  if [ "$1" != yes ] || [ "$2" != 0 ] || [ "$3" != 0 ]; then echo fail
  elif [ "$4" = yes ] && [ "$5" = yes ]; then echo pass
  else echo unproven; fi
}
# `judge_found <block there all along> <a connection to its server>`: without the block it proves nothing.
judge_found() { if [ "$1" != yes ]; then echo unproven; elif [ "$2" = yes ]; then echo pass; else echo fail; fi; }
# `blocked_state <case> <seconds> <is the agent at work: a command>`, once the state is made.
blocked_state() {
  local began=$SECONDS there=yes worked=no after=never gone=
  while [ "$SECONDS" -lt $((began + $2)) ]; do
    if ! has_block; then there=no gone="${gone:-, first missing at $(date -u +%H:%M:%S)}"; fi
    person canary "$(v4 D)" 53 --device eth0 >/dev/null 2>&1 || true
    person canary "$(v4 D)" 53 >/dev/null 2>&1 || true
    if [ "$worked" = no ] && "$3"; then worked=yes after="after $((SECONDS - began)) s"; fi
    sleep 1
  done
  THERE=$there WORKED=$worked
  local agent=$(($(dns_left agent) - DNS_AGENT)) others=$(($(dns_left others) - DNS_OTHERS))
  result "$1" "$(judge_block "$there" "$agent" "$others" "$DNS_COUNTED" "$worked")" \
    "$agent packets of the agent to a resolver and $others of others left; the block was there when it began: $BLOCK_AT_FIRST, and all along: $there$gone; the agent was seen at work: $after, of $2 s; both are counted without a block: $DNS_COUNTED"
}
# `has_block [host]`
has_block() { on "${1:-A}" nft list table inet "$BLOCK_TABLE" >/dev/null 2>&1; }
# Called before the state is made: what is counted, and whether the block was there, from then on.
from_here() { if has_block; then BLOCK_AT_FIRST=yes; else BLOCK_AT_FIRST=no; fi; DNS_AGENT=$(dns_left agent) DNS_OTHERS=$(dns_left others) TRIED=$(dns_left tried) SYNS=$(wire syn); for c in a_s s_a; do FLOW[$c]=$(wire $c); done; }
dials() { [ "$(wire syn)" -gt "$SYNS" ]; }
has_its_server() { both_ways a_s s_a; }

blocked_cases() {
  say "blocking is on, and the client's server is out of reach"
  from_here
  # After the router's own count, so that its attempts are seen.
  ip netns exec "$(ns R)" nft -f - <<EOF
table inet noserver {
  chain forward {
    type filter hook forward priority 10; policy accept;
    iifname "rA" oifname "rS" drop
    iifname "rS" oifname "rA" drop
  }
}
EOF
  on A ss -tK dst "$(v4 S)" dport = "$SERVER_PORT" >> "$OUT/cut.log" 2>&1 || true
  blocked_state no-lookup-leaves-while-the-server-is-out-of-reach 45 dials
  ip netns exec "$(ns R)" nft delete table inet noserver
  from_here
  within 60 has_its_server || say "the client did not come back to its server within 60 s"

  say "the client's agent is killed under its tunnel, and starts again"
  within 60 through_tunnel || say "the client has no tunnel to be killed under"
  from_here
  say "killed at $(date -u +%H:%M:%S.%3N)"
  kill -KILL "$(running agent-A)"
  start_client A '["all"]' vpn-e2e-exit
  # A first dial that fails is tried again up to 30 s later, and takes up to 30 s itself.
  blocked_state no-lookup-leaves-while-the-agent-starts-again 90 has_its_server
  result an-agent-started-under-the-block-finds-its-server "$(judge_found "$THERE" "$WORKED")" \
    "the block was there all along: $THERE; a connection to its server: $WORKED, of 90 s; it tried $(($(dns_left tried) - TRIED)) packets to a resolver"

  exit_goes_under vpn-e2e-client-2 no-lookup-leaves-while-the-exit-is-gone
  # The same with a person's traffic in the tunnel, whose next packet meets the change at once.
  start_exit "$EXIT_ACCEPTS"
  within 120 exit_up || say "the exit did not come back"
  person ask "$(v4 T)" "$ECHO_PORT" 100000 0.2 >/dev/null 2>&1 &
  local asking=$!
  exit_goes_under vpn-e2e-client-3 no-lookup-leaves-while-the-exit-is-gone-in-use
  kill "$asking" 2>/dev/null || true
}
# `exit_goes_under <an account the exit has never met> <case>`
exit_goes_under() {
  say "the tunnel of $1 is up, and its exit goes"
  tunnel_of_a_new_account "$1" || say "the tunnel of $1 never came up"
  from_here
  say "the exit is stopped at $(date -u +%H:%M:%S.%3N)"
  stop agent-X
  blocked_state "$2" 45 has_its_server
}
# The administrator's word ends the block the last case left, and holds until the VPN is allowed on again.
tunnel_of_a_new_account() {
  stop agent-A
  on A "$WORK/bin/helper" stop --journal-dir "$WORK/helper-A/journal"
  command_line A --turn-vpn-on
  mv "$OUT/agent-A.log" "$OUT/agent-A.before-$1.log"
  mv "$WORK/agent-A" "$WORK/agent-A.before-$1"
  start_client A '["all"]' vpn-e2e-exit "$1"
  within 240 through_tunnel
}
