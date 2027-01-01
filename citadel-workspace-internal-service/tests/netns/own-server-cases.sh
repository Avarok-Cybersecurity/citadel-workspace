#!/usr/bin/env bash
# Sourced by own-server.sh: what must hold of a tunnel through the workspace's own server.
PRIVATE=10.99.0.7
METADATA=169.254.169.254

own_exit_up() { ip -n "$(ns S)" link show dev "$EXIT_DEVICE" >/dev/null 2>&1; }
# `page <host> <what page_member.py does>`: its answer; why not goes to page.log.
page() { env "SERVER=wss://$SERVER_NAME/" "WORK=$WORK" python3 "$WORK/bin/page_member.py" "$@" 2>> "$OUT/page.log"; }
# As whom T sees an ordinary program of A's.
seen_as() { { person ask "$1" "$ECHO_PORT" 5 0.2 2>/dev/null || true; } | sed -n 's/.*the target saw \(::ffff:\)\{0,1\}//p'; }
leaves_as_itself() { [ "$(seen_as "$(v4 T)")" = "$(v4 A)" ]; }
carries() { [ "$(seen_as "$(v4 T)")" = "$(v4 S)" ]; }
# Whether <host> gets anything from the page at <address>.
reads_page() { [ "$(person_on "$1" fetch "$2" "$SITE_PORT" 1 2>/dev/null)" != 0 ]; }
# What left A round the tunnel: every packet that is no connection of the agent's to its server.
went_round() { echo $(($(wire leak_x) + $(wire leak_s) + $(wire leak_other))); }

# On A itself: packets to the server that the routes put into the tunnel, those of the agent alone.
# An ordinary program's may go there, for the server's address is an address like any other; so may
# the agent's questions to the STUN servers beside it, which carry no tunnel.
watch_the_way() {
  [ -n "$1" ] || return 0
  local stun; stun="$(IFS=,; echo "${STUN_PORTS[*]}")"
  ip netns exec "$(ns A)" nft -f - <<EOF
table inet own
delete table inet own
table inet own {
  counter swallowed { }
  chain out {
    type filter hook output priority -10; policy accept;
    oifname "$1" meta skgid $AGENT_GID ip daddr $(v4 S) meta l4proto { tcp, udp } th dport != { $stun } counter name swallowed
    oifname "$1" meta skgid $AGENT_GID ip6 daddr $(v6 S) meta l4proto { tcp, udp } th dport != { $stun } counter name swallowed
  }
}
EOF
}
# What carries the tunnel, both ways: the session's own connection, or its datagrams beside it.
way_out() { echo $(($(wire a_s) + $(wire a_su))); }
way_back() { echo $(($(wire s_a) + $(wire s_au))); }

traffic_leaves_from_the_server() {
  local four six ok=fail
  four=$(seen_as "$(v4 T)") six=$(seen_as "$(v6 T)")
  if [ "$four" = "$(v4 S)" ] && [ "$six" = "$(v6 S)" ]; then ok=pass; fi
  result traffic-leaves-from-the-workspaces-own-server "$ok" "the target saw ${four:-nobody} and ${six:-nobody}; the page: $(page A state || true)"
}

# A minute of it, while traffic flows.
the_way_stays_outside() {
  local out back ok
  out=$(way_out) back=$(way_back)
  for _ in $(seq 12); do carries || true; sleep 4; done
  out=$(($(way_out) - out)) back=$(($(way_back) - back))
  if [ "$(own)" != 0 ]; then ok=fail; elif [ "$out" -ge 20 ] && [ "$back" -ge 20 ] && carries; then ok=pass; else ok=unproven; fi
  result the-way-to-the-server-stays-outside-its-own-tunnel "$ok" "$(own) of the agent's packets to the server went into the tunnel; outside it $out went and $back came ($(wire a_su) and $(wire s_au) of them datagrams so far)"
}

nothing_goes_round() {
  local before left ok
  before=$(went_round)
  for to in "$(v4 X)" "$(v4 S)" "$(v4 T)" "$(v6 T)"; do
    person canary "$to" "$CANARY_PORT" >/dev/null
    person canary "$to" "$CANARY_PORT" --device eth0 >/dev/null
  done
  left=$(($(went_round) - before))
  if [ "$left" != 0 ]; then ok=fail; elif carries; then ok=pass; else ok=unproven; fi
  result nothing-goes-round-a-tunnel-through-the-own-server "$ok" "$left packets of an ordinary program left outside the tunnel"
}

# The same person's other accounts on that server: one that was signed in before the VPN was on, one
# that joins while it is, and the first again after its connection was cut.
another_account_reaches_its_server() {
  local before joins again ok
  before=$(yes_if within 60 page A another-asks vpn-e2e-page-a-2)
  joins=$(yes_if page A another-signs-up vpn-e2e-page-a-3)
  on A ss -tK dst "$(v4 S)" dport = "$SERVER_PORT" >> "$OUT/cut.log" 2>&1 || true
  again=$(yes_if within 90 page A another-asks vpn-e2e-page-a-2)
  if ! within 60 carries; then ok=unproven; elif [ "$before$joins$again" = yesyesyes ] && [ "$(own)" = 0 ]; then ok=pass; else ok=fail; fi
  result another-account-of-the-same-person-still-reaches-its-server "$ok" "one signed in before the VPN is answered: $before; one joins while it is on: $joins; the first is answered after a cut: $again; $(own) of the agent's packets to the server went into the tunnel"
}

# The operator opened private destinations. The cloud's metadata address is none of them.
closed_addresses_stay_closed() {
  local open closed there ok
  there=$(yes_if reads_page S "$METADATA")
  open=$(yes_if reads_page A "$PRIVATE") closed=$(yes_if reads_page A "$METADATA")
  if [ "$closed" = yes ]; then ok=fail; elif [ "$open$there" = yesyes ]; then ok=pass; else ok=unproven; fi
  result the-metadata-address-stays-closed-with-private-ones-open "$ok" "the member reads the metadata address: $closed, a private one: $open; the server itself reads the metadata address: $there"
}

again_after_turning_off() {
  local ok=pass
  for _ in 1 2 3; do
    page A turns-off || ok=fail
    within 30 leaves_as_itself || ok=fail
    page A turns-on-saved || ok=fail
    within 60 carries || ok=fail
  done
  watch_the_way "$(tunnel_dev)"
  result a-member-that-comes-back-is-served-again "$ok" "turned off and on three times; the page: $(page A state || true)"
}

not_allowed_any_more() {
  local ended after round ok
  is_ended() { grep -qF '"Stopped": "NotForYou"' <<<"$(page A state)"; }
  after=$SECONDS round=$(went_round)
  page P sets-role vpn-e2e-page-a guest || stuck "the admin could not change the member's role"
  ended=$(yes_if within 15 is_ended)
  after=$((SECONDS - after))
  person canary "$(v4 T)" "$CANARY_PORT" >/dev/null
  if [ "$ended" = yes ] && ! carries && [ "$(went_round)" = "$round" ]; then ok=pass; else ok=fail; fi
  result a-member-who-may-not-use-it-any-more-is-ended-at-once "$ok" "ended: $ended, after $after s; $(($(went_round) - round)) packets left outside the tunnel since; the page: $(page A state || true)"

  page P sets-role vpn-e2e-page-a member || stuck "the admin could not give the member its role back"
  page A turns-off && page A turns-on-saved || true
  if within 60 carries; then ok=pass; else ok=fail; fi
  watch_the_way "$(tunnel_dev)"
  result a-member-who-may-use-it-again-is-served-again "$ok" "the page: $(page A state || true)"
}

the_server_restarts() {
  local round blocked again before ok
  before=$(yes_if carries) round=$(went_round)
  stop server
  blocked=yes
  for _ in $(seq 6); do
    [ "$(seen_as "$(v4 T)")" = nobody ] || blocked=no
    person canary "$(v4 T)" "$CANARY_PORT" >/dev/null
  done
  run_server
  within 60 server_answers || stuck "the server did not listen again"
  again=$(yes_if within 240 carries)
  round=$(($(went_round) - round))
  if [ "$before" = no ]; then ok=unproven; elif [ "$blocked$again" = yesyes ] && [ "$round" = 0 ] && [ "$(own)" = 0 ]; then ok=pass; else ok=fail; fi
  result a-server-that-restarts-blocks-its-member-and-comes-back "$ok" "carried until then: $before; nothing answered meanwhile: $blocked; back by itself: $again; $round packets left outside the tunnel, $(own) of the agent's to the server went into it"
}

# Its agent is killed and started again, and its page signs in, as it does by itself.
the_members_agent_starts_again() {
  local round before held back began ok
  before=$(yes_if carries) round=$(went_round)
  kills A
  person canary "$(v4 T)" "$CANARY_PORT" >/dev/null 2>&1 || true
  start_agent A "$AGENT_UID"
  sleep 2
  held=$(yes_if has_block A)
  person canary "$(v4 T)" "$CANARY_PORT" >/dev/null 2>&1 || true
  page A signs-in || true
  began=$SECONDS
  back=$(yes_if comes_back_blocked A 240)
  round=$(($(went_round) - round))
  if [ "$before" = no ]; then ok=unproven; elif [ "$held$back" = yesyes ] && [ "$round" = 0 ] && [ "$(own)" = 0 ]; then ok=pass; else ok=fail; fi
  result a-member-whose-agent-starts-again-has-its-vpn-back "$ok" "carried until then: $before; blocked before it signed in: $held; the tunnel carries again and the block was there until then: $back, after $((SECONDS - began)) s; $round packets left outside the tunnel, $(own) of the agent's to the server went into it"
}

# The control: the same programs, on a machine where no socket can be bound to a link. That is all
# that keeps the tunnel's own packets off the tunnel's route, so now they go into the tunnel, and
# round, and nothing comes through it.
the_way_put_into_the_tunnel() {
  local ok
  page A turns-off || stuck "the member's page did not turn its VPN off"
  stop agent-A
  cat > "$WORK/unbound.c" <<'C'
#define _GNU_SOURCE
#include <dlfcn.h>
#include <string.h>
#include <sys/socket.h>
int setsockopt(int fd, int level, int name, const void *value, socklen_t size) {
  static int (*next)(int, int, int, const void *, socklen_t);
  if (!next) next = dlsym(RTLD_NEXT, "setsockopt");
  if (level == SOL_SOCKET && name == SO_BINDTODEVICE && size >= 4 && !memcmp(value, "eth0", 4)) return 0;
  return next(fd, level, name, value, size);
}
C
  cc -shared -fPIC -o "$WORK/bin/unbound.so" "$WORK/unbound.c" -ldl
  # Not LD_PRELOAD, which a set-group-id program does not read.
  echo "$WORK/bin/unbound.so" > "$WORK/etc-A/ld.so.preload"
  start_agent A "$AGENT_UID"
  page A signs-in || stuck "the member did not sign in again"
  page A turns-on-saved || true
  device_there() { [ -n "$(tunnel_dev)" ]; }
  within 60 device_there || stuck "the control's tunnel never came up"
  watch_the_way "$(tunnel_dev)"
  if within 60 went_in && ! carries; then ok=pass; else ok=fail; fi
  result with-its-sockets-unbound-the-way-goes-into-the-tunnel "$ok" "$(own) of the agent's packets to the server went into the tunnel; the tunnel carries: $(yes_if carries)"
}
went_in() { [ "$(own)" -gt 0 ]; }
