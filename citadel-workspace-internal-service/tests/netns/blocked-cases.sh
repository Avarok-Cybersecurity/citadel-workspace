#!/usr/bin/env bash
# Sourced by full-tunnel.sh: while the helper's block is on, no question for a name leaves A, the
# agent's own included, in three states: its server out of reach, its exit lost, and the agent
# killed and started again on the same data folder.
BLOCK_TABLE=citadel_vpn_client

# What really leaves A for a resolver, by the user that owns the socket: after the helper's rules,
# which refuse in the output hook.
watch_dns() {
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet dns {
  counter agent { }
  counter others { }
  chain left {
    type filter hook postrouting priority 300; policy accept;
    oifname != "eth0" accept
    meta l4proto { tcp, udp } th dport { 53, 853 } meta skuid $AGENT_UID counter name agent accept
    meta l4proto { tcp, udp } th dport { 53, 853 } counter name others
  }
}
EOF
}
dns_left() { ip netns exec "$(ns A)" nft list counter inet dns "$1" | sed -n 's/.*packets \([0-9]*\).*/\1/p'; }

# `judge_block <block there all along> <the agent's packets> <others'> <both were counted before the block> <the agent was at work>`
judge_block() {
  if [ "$1" != yes ] || [ "$2" != 0 ] || [ "$3" != 0 ]; then echo fail
  elif [ "$4" = yes ] && [ "$5" = yes ]; then echo pass
  else echo unproven; fi
}
# `blocked_state <case> <seconds> <is the agent at work: a command>`, once the state is made.
blocked_state() {
  local began=$SECONDS there=yes worked=no after=never
  while [ "$SECONDS" -lt $((began + $2)) ]; do
    on A nft list table inet "$BLOCK_TABLE" >/dev/null 2>&1 || there=no
    person canary "$(v4 D)" 53 --device eth0 >/dev/null 2>&1 || true
    person canary "$(v4 D)" 53 >/dev/null 2>&1 || true
    if [ "$worked" = no ] && "$3"; then worked=yes after="after $((SECONDS - began)) s"; fi
    sleep 1
  done
  local agent=$(($(dns_left agent) - DNS_AGENT)) others=$(($(dns_left others) - DNS_OTHERS))
  result "$1" "$(judge_block "$there" "$agent" "$others" "$DNS_COUNTED" "$worked")" \
    "$agent packets of the agent to a resolver and $others of others left; the block was there all along: $there; the agent was seen at work: $after, of $2 s; both are counted without a block: $DNS_COUNTED"
}
from_here() { DNS_AGENT=$(dns_left agent) DNS_OTHERS=$(dns_left others) SYNS=$(wire syn); for c in a_s s_a; do FLOW[$c]=$(wire $c); done; }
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

  say "blocking is on, and the exit is gone"
  stop agent-X
  from_here
  blocked_state no-lookup-leaves-while-the-exit-is-gone 45 has_its_server

  say "blocking is on, and the client's agent is killed and starts again"
  from_here
  kill -KILL "$(running agent-A)"
  start_client A '["all"]' vpn-e2e-exit
  # A first dial that fails is tried again up to 30 s later, and takes up to 30 s itself.
  blocked_state no-lookup-leaves-while-the-agent-starts-again 90 has_its_server
}
