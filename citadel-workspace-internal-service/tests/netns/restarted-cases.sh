#!/usr/bin/env bash
# Sourced by restarted-agent.sh: what it does to an agent, and what must hold afterwards.

# The kill switch's limit (citadel-vpn-helper-client KILL_SWITCH_HOLD_SECS). It counts from when the
# agent's connection closed, or from its last word, said every five seconds.
LIMIT=600 WORD_EVERY=5 LATE=60
# An exit declines an account it still holds a connection to: an agent started again may wait so long.
BACK=360
OFF="The VPN is off. Your traffic leaves without the VPN."
TOLD="Citadel did not respond for 10 minutes. Blocking has ended: traffic leaves without the VPN."
REASON="Citadel did not respond for 10 minutes"
# `must_be_told <vpn|block|nothing: what is back as the app connects>`: the one notice that is true then.
must_be_told() {
  local again
  case "$1" in vpn) again="The VPN is on again." ;; block) again="Blocking is on again." ;; *) echo "$TOLD"; return 0 ;; esac
  echo "Blocking ended for a while because $REASON. Traffic could leave without the VPN. $again"
}
what_is_back() { if carries "$1"; then echo vpn; elif has_block "$1"; then echo block; else echo nothing; fi; }
declare -A FROM

has_page() { case "$1" in P | F | C) return 0 ;; *) return 1 ;; esac; }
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
# `kills <host>`: as a crash or a power cut ends it. A stopped agent dies of it too.
kills() { kill -KILL "$(running "agent-$1")" 2>/dev/null || true; }
command_line() { on "$1" setpriv --reuid "$AGENT_UID" --regid "$AGENT_UID" --clear-groups env "HOME=$WORK/agent-$1" "$WORK/bin/agent" "$2" 2>&1 | tail -n 1; }

# `said <host> <text>`: how often its agent logged it since it was last started.
said() { tail -n "+$((FROM[$1] + 1))" "$OUT/agent-$1.log" | grep -cF -- "$2" || true; }
has_said() { [ "$(said "$1" "$2")" -gt 0 ]; }
# As whom T sees an ordinary program there.
seen_as() { person_on "$1" ask "$(v4 T)" "$ECHO_PORT" 5 0.2 2>/dev/null | sed -n 's/.*the target saw \(::ffff:\)\{0,1\}//p'; }
carries() { [ "$(seen_as "$1")" = "$(v4 X)" ]; }
is_itself() { [ "$(seen_as "$1")" = "$(v4 "$1")" ]; }
is_off() { ! has_block "$1" && [ -z "$(tunnel_dev "$1")" ]; }
# `stays_off <host> <seconds>`: no tunnel and no block at any look, and traffic leaves as itself.
stays_off() {
  local until=$((SECONDS + $2))
  while [ "$SECONDS" -lt "$until" ]; do is_off "$1" || return 1; sleep 1; done
  is_itself "$1"
}
yes_if() { if "$@"; then echo yes; else echo no; fi; }
all_yes() { local one; for one in "$@"; do [ "$one" = yes ] || { echo fail; return 0; }; done; echo pass; }
looks_up() { person_on "$1" canary "$(v4 D)" 53 --device eth0 >/dev/null 2>&1 || true; }

# `judge_limit <seconds the block was there, or never> <lookups that left while it was>`
judge_limit() { if [ "$1" != never ] && [ "$1" -ge $((LIMIT - WORD_EVERY - 2)) ] && [ "$1" -le $((LIMIT + LATE)) ] && [ "$2" = 0 ]; then echo pass; else echo fail; fi; }

# A's and P's agents are killed, E's and F's stopped (SIGSTOP, as one that hangs), under their tunnels.
wait_out_the_limit() {
  local host now began=$SECONDS
  declare -A ended first left
  for host in A P C E F; do ended[$host]=never left[$host]=0 first[$host]=$(dns_left others "$host"); done
  # Connected before its agent stops: whoever comes later may miss what is said first.
  page F hears $((LIMIT * 2)) > "$WORK/heard-F" &
  LISTENER=$!
  sleep 5
  for host in A P C; do kills "$host"; done
  for host in E F; do kill -STOP "$(running "agent-$host")"; done
  say "three agents killed and two stopped at $(date -u +%H:%M:%S)"
  while [ $((SECONDS - began)) -le $((LIMIT + LATE)) ] && [[ "${ended[*]}" == *never* ]]; do
    for host in A P C E F; do
      [ "${ended[$host]}" = never ] || continue
      looks_up "$host"
      now=$(dns_left others "$host")
      # Counted while the block is there after the lookup too: what leaves later may.
      if has_block "$host"; then left[$host]=$((now - first[$host])); else ended[$host]=$((SECONDS - began)); say "$host: the block ended at $(date -u +%H:%M:%S)"; fi
    done
    sleep 1
  done
  for host in A P; do result "a-killed-agents-block-holds-ten-minutes-$(by "$host")" "$(judge_limit "${ended[$host]}" "${left[$host]}")" "it ended after ${ended[$host]} s; ${left[$host]} packets to a resolver left while it was there"; done
  for host in E F; do result "a-stopped-agents-block-holds-ten-minutes-$(by "$host")" "$(judge_limit "${ended[$host]}" "${left[$host]}")" "it ended after ${ended[$host]} s; ${left[$host]} packets to a resolver left while it was there"; done
}

# `starts_and_hears <host>`: started, and the desktop app connects five seconds later and listens for
# 20 s, before anybody signs in. What ended while the agent was away must still reach it.
starts_and_hears() {
  start_it "$1"
  sleep 5
  HEARD="$(page "$1" hears 20 || echo "it could not listen")"
}
after_the_limit() {
  local host="$1" itself says back once
  starts_and_hears "$host"
  itself=yes
  if has_page "$host"; then
    [ "$HEARD" = "$(must_be_told nothing)" ] || itself=no
    is_off "$host" && is_itself "$host" || itself=no
    page "$host" signs-in || true
  fi
  within 30 has_said "$host" "in force ended" || true
  says=$(said "$host" "in force ended")
  back=$(yes_if within "$BACK" carries "$host")
  local off; off=$(said "$host" "VPN stays off")
  kills "$host"
  starts_and_hears "$host"
  [ "$(said "$host" "in force ended")" = 0 ] && ! grep -qF "$TOLD" <<<"$HEARD" && once=yes || once=no
  result "a-restart-after-the-block-ended-says-so-once-and-has-its-vpn-$(by "$host")" "$(all_yes "$itself" "$(yes_if [ "$says" = 1 ])" "$back" "$(yes_if [ "$off" = 0 ])" "$once")" \
    "before sign-in no block and one notice (page only): $itself; logged $says times; the tunnel carries again: $back; 'stays off' logged $off times; silent at the next start: $once"
}
# The app comes only once the VPN is back: "traffic leaves without the VPN" would be false by then.
told_once_it_is_back() {
  local host="$1" back state again
  start_it "$host"
  page "$host" signs-in || true
  back=$(yes_if within "$BACK" carries "$host")
  state=$(what_is_back "$host")
  HEARD="$(page "$host" hears 20 || echo "it could not listen")"
  again="$(page "$host" hears 10 || echo "it could not listen")"
  result a-notice-that-comes-late-says-the-vpn-is-on-again "$(all_yes "$back" "$(yes_if [ "$HEARD" = "$(must_be_told "$state")" ])" "$(yes_if [ -z "$again" ])")" \
    "back before the app connected: $state; it was told: ${HEARD:-nothing}; the next one was told: ${again:-nothing}"
}
goes_on() {
  local host="$1" open told state=none stays
  open=$(yes_if is_itself "$host")
  if has_page "$host"; then
    kill -CONT "$(running "agent-$host")"
    stays=$(yes_if stays_off "$host" 30)
    kill "$LISTENER" 2>/dev/null || true
    told=$(yes_if [ "$(cat "$WORK/heard-$host")" = "$TOLD" ])
    state="$(page "$host" state || true)"
    result "an-agent-that-goes-on-after-its-block-ended-blocks-nothing-$(by "$host")" "$(all_yes "$open" "$told" "$(yes_if [ "$state" = '{"Stopped": "AgentSilent"} on' ])" "$stays")" \
      "traffic left while it was stopped: $open; one notice: $told; the page is told: $state; nothing starts by itself for 30 s: $stays"
  else
    kill -CONT "$(running "agent-$host")"
    stays=$(yes_if within "$BACK" carries "$host")
    result "an-agent-that-goes-on-after-its-block-ended-blocks-nothing-$(by "$host")" "$(all_yes "$open" "$stays")" "traffic left while it was stopped: $open; the tunnel is made again by itself: $stays"
  fi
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
  off=$(yes_if within 5 is_off "$host")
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
