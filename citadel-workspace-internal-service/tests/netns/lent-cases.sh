#!/usr/bin/env bash
# Sourced by lent-line.sh: what must hold while X lends its line to A, and once it does not.

# `people <what lender.py does>`: its answer; why not goes to people.log.
people() { env "SERVER=wss://$SERVER_NAME/" "WORK=$WORK" python3 "$WORK/bin/lender.py" "$@" 2>> "$OUT/people.log"; }
# `told <field>`: of lender.py state.
told() { people state | python3 -c 'import json,sys; v = json.load(sys.stdin)[sys.argv[1]]; print(v if isinstance(v, str) else json.dumps(v))' "$1" 2>/dev/null || echo unknown; }
is_told() { [ "$(told "$1")" = "$2" ]; }
# As whom T sees an ordinary program there; nothing when nobody answers it.
seen_as() { person_on "$1" ask "$(v4 T)" "$ECHO_PORT" 5 0.2 2>/dev/null | sed -n 's/.*the target saw \(::ffff:\)\{0,1\}//p' | grep -vx nobody || true; }
carries() { [ "$(seen_as A)" = "$(v4 X)" ]; }
# `flows <counter...>`: does each go up by three packets in ten seconds?
flows() {
  local c; declare -A was
  for c in "$@"; do was[$c]=$(wire "$c"); done
  sleep 10
  for c in "$@"; do [ $(($(wire "$c") - was[$c])) -ge 3 ] || return 1; done
}
leaks() { echo $(($(wire leak_x) + $(wire leak_s) + $(wire leak_other))); }
# What lending changes on a computer, in full.
network_of() {
  local host="$1"
  ip -n "$(ns "$host")" -o link show | sed 's/^[0-9]*: //'
  ip -n "$(ns "$host")" rule show
  ip -n "$(ns "$host")" route show table all
  ip netns exec "$(ns "$host")" nft list ruleset
  ip netns exec "$(ns "$host")" sysctl -a 2>/dev/null | grep -E '^net\.ipv[46]\.(ip_forward|conf\.(all|eth0|default)\.(forwarding|rp_filter))' || true
}
lends_nothing() { [ "$(network_of X)" = "$BEFORE" ]; }
# coturn, offered by the workspace's first account, which is the lender's here, and VPN let through it.
offer_relay_as() { on X python3 "$WORK/bin/admin.py" 9360 "$1" full-tunnel-relay "turn:$(v4 C):$RELAY_PORT?transport=udp" "$WORK/turn-secret" vpn 2>&1 | tail -n 1; }

uses_it() {
  local seen direct carrier own mark left
  mark=$(leaks)
  seen="$(seen_as A)"
  if [ "$seen" = "$(v4 X)" ]; then ok=pass; else ok=fail; fi
  result between-two-homes-traffic-leaves-from-the-lender "$ok" "the target saw ${seen:-nobody}; the lender's home is $(v4 X)"
  direct=$(yes_if within 60 flows a_x x_a) carrier="$(told carrier)"
  result the-two-homes-talk-directly-and-the-page-says-so "$(all_yes "$direct" "$(yes_if [ "$carrier" = Direct ])")" "packets both ways between the homes: $direct; the page says: $carrier"
  own="$(seen_as X)"
  result the-lenders-own-traffic-goes-on "$(all_yes "$(yes_if [ "$own" = "$(v4 X)" ])" "$(yes_if is_told used_by_a true)")" "the target saw the lender as ${own:-nobody}; its page names the borrower: $(told used_by_a)"
  person canary "$(v4 T)" "$CANARY_PORT" --device eth0 >/dev/null
  person canary "$(v4 X)" "$CANARY_PORT" --device eth0 >/dev/null
  left=$(($(leaks) - mark))
  if [ "$left" != 0 ]; then ok=fail; elif carries; then ok=pass; else ok=unproven; fi
  result nothing-of-the-borrower-goes-round-the-lent-line "$ok" "$left packets left the borrower's home outside it"
}

# Each answers in the lender's home, and none of them to the borrower: the other device there, the
# router from inside and by its public address, and the lender's computer by each of its addresses.
stays_out_of_the_home() {
  local dev to reached="" known=yes gateway
  dev="$(tunnel_dev X)"
  gateway="$(ip -n "$(ns X)" -4 -o addr show dev "$dev" | sed -n 's/.*inet \([0-9.]*\).*/\1/p')"
  for to in "$PRINTER" "${HOME_NET[X]}.1" "$(v4 X)" "$(home_v4 X)" "$gateway"; do
    person_on X ask "$to" "$ECHO_PORT" 2 0.1 >/dev/null 2>&1 || known="no, not $to"
    if person ask "$to" "$ECHO_PORT" 3 0.1 >/dev/null 2>&1; then reached="$reached $to"; fi
  done
  if [ -n "$reached" ]; then ok=fail; elif [ "$known" = yes ] && carries; then ok=pass; else ok=unproven; fi
  result the-lenders-home-is-closed-to-the-borrower "$ok" "reached:${reached:- nothing}; each answers the lender itself: $known"
}

keeps_to_the_limit() {
  local got free
  free="$(person_on X fetch "$(v4 T)" "$SITE_PORT" 3)"
  got="$(person fetch "$(v4 T)" "$SITE_PORT" 8)"
  if [ "$got" -gt $((EACH * 5 / 4)) ]; then ok=fail; elif [ "$got" -ge $((EACH / 4)) ] && [ "$free" -gt $((EACH * 3)) ]; then ok=pass; else ok=unproven; fi
  result one-person-gets-no-more-than-the-lender-gives "$ok" "$got kbit/s of $EACH; the lender itself gets $free"
}

# A program of the borrower's asks again and again, so what gets round the block while the route changes
# is counted. A route that works is kept: the way between the homes is taken again as they connect.
moves_to_a_relay_and_back() {
  local relayed says state still kept back mark left
  mark=$(leaks)
  ip netns exec "$(ns R)" nft -f - <<EOF
table inet nodirect {
  chain forward {
    type filter hook forward priority -10; policy accept;
    iifname { "rA", "rX" } oifname { "rA", "rX" } counter drop
  }
}
EOF
  relayed=$(yes_if within 120 carries) says="$(told carrier)" state="$(told borrower)"
  # The last window that watched either of them is closed now.
  still=$(yes_if within 15 carries)
  ip netns exec "$(ns R)" nft delete table inet nodirect
  kept=$(yes_if carries) left=$(($(leaks) - mark))
  result with-no-way-between-the-homes-a-relay-carries-it "$(all_yes "$relayed" "$(yes_if [ "$says" = Relay ])" "$(yes_if [ "$state" = Connected ])" "$still" "$(yes_if [ "$left" = 0 ])")" "carried: $relayed, the page says: $says, then with no window open: $state; carried: $still; $left packets left outside it"
  people meets_again || say "the two did not connect again"
  back=$(yes_if within 60 flows a_x x_a)
  result a-relay-that-works-is-kept-and-the-next-connection-is-direct "$(all_yes "$kept" "$back" "$(yes_if within 15 carries)")" "carried on with a way between the homes: $kept; connected again, directly: $back"
}

is_stopped() {
  local lender borrower block mark gone
  mark=$(leaks)
  people stops || say "the lender could not stop"
  lender=$(yes_if is_told lender Off)
  borrower=$(yes_if within 30 is_told borrower '{"Stopped": "NoLongerOffered"}')
  result a-lender-who-stops-is-obeyed-at-once-and-the-borrower-is-told "$(all_yes "$lender" "$borrower")" "the lender's page: $(told lender); the borrower's: $(told borrower)"
  block=$(yes_if has_block A)
  result the-borrower-is-blocked-and-not-let-out-as-itself "$(all_yes "$block" "$(yes_if [ -z "$(seen_as A)" ])" "$(yes_if [ "$(leaks)" = "$mark" ])")" "blocked: $block; $(($(leaks) - mark)) packets left"
  gone=$(yes_if within 15 lends_nothing)
  network_of X | diff <(echo "$BEFORE") - > "$OUT/left-on-X.txt" || true
  result the-lenders-computer-is-as-it-was "$(all_yes "$gone")" "links, rules, routes, firewall and switches as before: $gone"
}

is_lent_again() {
  local again
  people lends "$EACH" && people uses && again=yes || again=no
  result lent-again-it-carries-again "$(all_yes "$again" "$(yes_if within 60 carries)" "$(yes_if within 60 flows a_x x_a)")" "turned on: $again; between the homes: $(told carrier)"
}

its_agent_dies() {
  local before gone block
  before=$(yes_if within 60 carries)
  kill -KILL "$(running agent-X)"
  gone=$(yes_if within 15 lends_nothing) block=$(yes_if has_block A)
  result a-lender-whose-agent-dies-lends-nothing "$(all_yes "$before" "$gone" "$block" "$(yes_if [ -z "$(seen_as A)" ])")" "carried until then: $before; the lender's computer as before: $gone; the borrower is blocked: $block"
}

# Nobody asks for anything: the lender's page signs in, as it does by itself.
its_agent_starts_again() {
  local mark lent back began
  mark=$(leaks)
  start_agent X "$AGENT_UID"
  people returns lender || say "the lender did not sign in again"
  began=$SECONDS
  back=$(yes_if comes_back_blocked A 240)
  began=$((SECONDS - began)) lent="$(told lender)"
  result a-lender-whose-agent-starts-again-lends-again "$(all_yes "$back" "$(yes_if [ "$lent" = On ])" "$(yes_if [ "$(leaks)" = "$mark" ])")" \
    "the lender's page: $lent; the borrower's tunnel carries again and the block was there until then: $back, after $began s; $(($(leaks) - mark)) packets left"
}
the_borrowers_agent_starts_again() {
  local mark before held back began
  mark=$(leaks) before=$(yes_if carries)
  kills A
  start_agent A "$AGENT_UID"
  sleep 2
  held=$(yes_if has_block A)
  people returns borrower || say "the borrower did not sign in again"
  began=$SECONDS
  back=$(yes_if comes_back_blocked A 240)
  result a-borrower-whose-agent-starts-again-has-its-vpn-back "$(all_yes "$before" "$held" "$back" "$(yes_if [ "$(leaks)" = "$mark" ])")" \
    "carried until then: $before; blocked before it signed in: $held; the tunnel carries again and the block was there until then: $back, after $((SECONDS - began)) s; $(($(leaks) - mark)) packets left"
}
