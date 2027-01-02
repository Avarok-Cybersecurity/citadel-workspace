#!/usr/bin/env bash
# Sourced by restarted-agent.sh: what it does to an agent, and what must hold afterwards.

# How long the agents stay away. No time ends the kill switch's block, so this is longer than any the
# product knows: after ten minutes without a word the helper puts a VPN without the kill switch back
# (citadel-vpn-helper-client SILENT_TUNNEL_ENDS_AFTER_SECS), and the agent gives a session up.
AWAY=900
# An exit declines an account it still holds a connection to: an agent started again may wait so long.
BACK=360
OFF="The VPN is off. Your traffic leaves without the VPN."
declare -A FROM

has_page() { case "$1" in P | F | C | G) return 0 ;; *) return 1 ;; esac; }
by() { if has_page "$1"; then echo from-the-page; else echo with-a-start-up-file; fi; }
start_it() {
  FROM[$1]=$({ cat "$OUT/agent-$1.log" 2>/dev/null || true; } | wc -l)
  export CITADEL_NOTICE_TOKEN="$NOTICE_TOKEN"
  case "$1" in
    A) start_client A '["all"]' vpn-e2e-exit ;;
    E) start_client E '["all"]' vpn-e2e-exit vpn-e2e-client-2 ;;
    *) start_agent "$1" "$AGENT_UID" ;;
  esac
  unset CITADEL_NOTICE_TOKEN
}
# `page <host> <what page_member.py does>`: its answer; why not goes to page.log.
page() { SERVER="wss://$SERVER_NAME/" WORK="$WORK" NOTICE_TOKEN="$NOTICE_TOKEN" python3 "$WORK/bin/page_member.py" "$@" 2>> "$OUT/page.log"; }

# `said <host> <text>`: how often its agent logged it since it was last started.
said() { tail -n "+$((FROM[$1] + 1))" "$OUT/agent-$1.log" | grep -cF -- "$2" || true; }
has_said() { [ "$(said "$1" "$2")" -gt 0 ]; }
# As whom T sees an ordinary program there.
seen_as() { person_on "$1" ask "$(v4 T)" "$ECHO_PORT" 5 0.2 2>/dev/null | sed -n 's/.*the target saw \(::ffff:\)\{0,1\}//p'; }
carries() { [ "$(seen_as "$1")" = "$(v4 X)" ]; }
is_itself() { [ "$(seen_as "$1")" = "$(v4 "$1")" ]; }
is_off() { ! has_block "$1" && [ -z "$(tunnel_dev "$1")" ]; }
# Beside a stopped agent, whose descriptor keeps the empty device there: traffic leaves as itself.
goes_out() { ! has_block "$1" && is_itself "$1"; }
# `stays_off <host> <seconds>`: no tunnel and no block at any look, and traffic leaves as itself.
stays_off() {
  local until=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$until" ]; do is_off "$1" || return 1; sleep 1; done
  is_itself "$1"
}
looks_up() { person_on "$1" canary "$(v4 D)" 53 --device eth0 >/dev/null 2>&1 || true; }

# `judge_stays <when the block was first missing, or never> <lookups that left> <seconds watched>`
judge_stays() { if [ "$1" = never ] && [ "$2" = 0 ] && [ "$3" -ge "$AWAY" ]; then echo pass; else echo fail; fi; }

# A's, P's and C's agents are killed, E's and F's stopped (SIGSTOP, as one that hangs), under their tunnels.
stays_blocked() {
  local host began
  declare -A gone first
  for host in A P C E F; do gone[$host]=never first[$host]=$(dns_left others "$host"); done
  # Connected before its agent stops: whoever comes later may miss what is said first.
  page F hears $((AWAY * 2)) > "$WORK/heard-F" &
  LISTENER=$!
  sleep 5
  began=$SECONDS
  for host in A P C; do kills "$host"; done
  for host in E F; do kill -STOP "$(running "agent-$host")"; done
  say "three agents killed and two stopped at $(date -u +%H:%M:%S)"
  while [ $((SECONDS - began)) -lt "$AWAY" ]; do
    for host in A P C E F; do
      looks_up "$host"
      [ "${gone[$host]}" != never ] || has_block "$host" || gone[$host]="after $((SECONDS - began)) s"
    done
    sleep 1
  done
  local watched=$((SECONDS - began))
  for host in A P; do result "a-killed-agents-block-stays-$(by "$host")" "$(judge_stays "${gone[$host]}" $(($(dns_left others "$host") - first[$host])) "$watched")" "watched for $watched s; missing: ${gone[$host]}; $(($(dns_left others "$host") - first[$host])) packets to a resolver left"; done
  for host in E F; do result "a-stopped-agents-block-stays-$(by "$host")" "$(judge_stays "${gone[$host]}" $(($(dns_left others "$host") - first[$host])) "$watched")" "watched for $watched s; missing: ${gone[$host]}; $(($(dns_left others "$host") - first[$host])) packets to a resolver left"; done
  # Nothing of its agent is there, and nothing but this ended it.
  local held printed off
  held=$(yes_if has_block C)
  printed="$(command_line C --turn-vpn-off || true)"
  off=$(yes_if within 5 is_off C)
  result a-block-whose-agent-is-long-gone-ends-with-the-command "$(all_yes "$held" "$(yes_if [ "$printed" = "$OFF" ])" "$off" "$(yes_if is_itself C)")" \
    "blocked until then: $held; it printed: $printed; off within 5 s: $off"
}

# Started again: the desktop app connects five seconds later and listens for 20 s, before anybody
# signs in. Nothing ended, so there is nothing to tell.
starts_under_the_block() {
  local host="$1" heard held back says before
  before=$(dns_left others "$host")
  start_it "$host"
  sleep 5
  heard="$(page "$host" hears 20 || echo "it could not listen")"
  held=$(yes_if has_block "$host")
  if has_page "$host"; then page "$host" signs-in || true; fi
  back=$(yes_if comes_back_blocked "$host" "$BACK")
  says=$(said "$host" "in force ended")
  result "an-agent-started-under-its-block-brings-the-vpn-back-$(by "$host")" "$(all_yes "$(yes_if [ -z "$heard" ])" "$held" "$back" "$(yes_if [ "$says" = 0 ])" "$(yes_if [ "$(dns_left others "$host")" = "$before" ])")" \
    "blocked before it signed in: $held; told: ${heard:-nothing}; the tunnel carries again and the block was there until then: $back; logged as ended $says times; $(($(dns_left others "$host") - before)) packets to a resolver left"
}
# G's VPN blocks nothing once its agent is gone, and is made again like any other.
comes_back_without_the_kill_switch() {
  local before open back began
  before=$(yes_if carries G)
  kills G
  open=$(yes_if within 15 goes_out G)
  start_it G
  page G signs-in || true
  began=$SECONDS
  back=$(yes_if within "$BACK" carries G)
  result without-the-kill-switch-a-killed-agents-vpn-comes-back-too "$(all_yes "$before" "$open" "$back")" \
    "a tunnel before it: $before; then no block, and traffic left as itself: $open; the tunnel carries again: $back, $((SECONDS - began)) s after it signed in"
}
goes_on() {
  local host="$1" held heard="" back
  held=$(yes_if has_block "$host")
  kill -CONT "$(running "agent-$host")"
  if has_page "$host"; then page "$host" signs-in || true; fi
  back=$(yes_if comes_back_blocked "$host" "$BACK")
  if has_page "$host"; then
    kill "$LISTENER" 2>/dev/null || true
    heard="$(cat "$WORK/heard-$host")"
  fi
  result "an-agent-that-goes-on-under-its-block-brings-the-vpn-back-$(by "$host")" "$(all_yes "$held" "$back" "$(yes_if [ -z "$heard" ])")" \
    "blocked before it went on: $held; the tunnel carries again and the block was there until then: $back; told: ${heard:-nothing}"
}

# `is_turned_off_after_a_restart <host> <how often its log says so>`: OFF_AFTER says what held, and OFF_ALL whether all of it did.
is_turned_off_after_a_restart() {
  local host="$1" times="$2" again stays says line="VPN stays off: it was turned off with"
  start_it "$host"
  if has_page "$host"; then
    line="VPN was turned off outside this agent, and stays off"
    page "$host" signs-in || true
  fi
  stays=$(yes_if stays_off "$host" 60)
  says=$(said "$host" "$line")
  OFF_AFTER="no tunnel and no block for 60 s: $stays; '$line' logged $says times" OFF_ALL=$(all_yes "$stays" "$(yes_if [ "$says" = "$times" ])")
  if has_page "$host"; then
    # Saved as the person's own choice, so the next start has nothing to say.
    kills "$host"; start_it "$host"
    page "$host" signs-in || true
    again="$(page "$host" state || true)"
    [ "$again" = '"Off" off' ] && [ "$(said "$host" "$line")" = 0 ] && stays_off "$host" 20 || OFF_ALL=fail
    OFF_AFTER+="; after one more start the page is told: $again, and it is logged $(said "$host" "$line") times"
  else
    has_said "$host" "no tunnel is made: VPN was turned off" || OFF_ALL=fail
  fi
}
turned_off_after_a_kill() {
  local host="$1" held printed off
  has_page "$host" && { page "$host" signs-in || true; }
  within "$BACK" carries "$host" || true
  kills "$host"
  held=$(yes_if has_block "$host")
  printed="$(command_line "$host" --turn-vpn-off || true)"
  off=$(yes_if within 5 is_off "$host")
  is_turned_off_after_a_restart "$host" 1
  result "turned-off-with-the-command-after-a-kill-it-stays-off-$(by "$host")" "$(all_yes "$held" "$(yes_if [ "$printed" = "$OFF" ])" "$off" "${OFF_ALL/pass/yes}")" \
    "blocked before it: $held; it printed: $printed; off within 5 s: $off; $OFF_AFTER"
}
allows_on() { command_line "$1" --turn-vpn-on || true; kills "$1"; start_it "$1"; }
turned_on_again() {
  local host="$1" printed back lines
  allows_on "$host" > "$WORK/printed"
  printed="$(cat "$WORK/printed")"
  back=$(yes_if within "$BACK" carries "$host")
  lines=$(($(said "$host" "VPN stays off") + $(said "$host" "no tunnel is made")))
  result turned-on-with-the-command-the-next-start-has-its-vpn "$(all_yes "$back" "$(yes_if [ "$lines" = 0 ])")" "it printed: $printed; the tunnel carries again: $back; said to be off $lines times"
}
# `turned_off_beside_a_stopped <host> <goes-on|killed>`: what becomes of the agent after the command.
turned_off_beside_a_stopped() {
  local host="$1" then="$2" began took printed off state went_on=yes times=1 name
  name=turned-off-with-the-command-beside-a-stopped-agent-it-stays-off
  if [ "$then" = killed ]; then name=turned-off-with-the-command-beside-an-agent-killed-while-stopped-it-stays-off; fi
  has_page "$host" && { page "$host" turns-on-again || true; }
  within "$BACK" carries "$host" || true
  local held; held=$(yes_if has_block "$host")
  kill -STOP "$(running "agent-$host")"
  began=$SECONDS
  printed="$(command_line "$host" --turn-vpn-off || true)"
  took=$((SECONDS - began))
  off=$(yes_if within 5 goes_out "$host")
  if [ "$then" = goes-on ]; then
    kill -CONT "$(running "agent-$host")"
    went_on=$(yes_if stays_off "$host" 20)
  fi
  if [ "$then" = goes-on ] && has_page "$host"; then
    # The agent that went on hears of it and saves it, so its next start has nothing to say.
    times=0
    state="$(page "$host" state || true)"
    [ "$state" = '"Off" off' ] || went_on=no
  fi
  kills "$host"
  is_turned_off_after_a_restart "$host" "$times"
  result "$name-$(by "$host")" \
    "$(all_yes "$held" "$(yes_if [ "$printed" = "$OFF" ])" "$(yes_if [ "$took" -le 10 ])" "$off" "$went_on" "${OFF_ALL/pass/yes}")" \
    "a tunnel before it: $held; it printed, in $took s: $printed; off within 5 s: $off; the agent then: $then, and nothing came back: $went_on${state:+, and the page is told: $state}; $OFF_AFTER"
}
