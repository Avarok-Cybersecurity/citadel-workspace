# shellcheck shell=bash
# The safety drill `vpn-proof-run.sh begin` runs before any step of the proof (README.md "VPN
# proof"), and the gap a command of the run may leave in the client's tunnel. Sourced by
# vpn-proof-run.sh, whose `probe`, `snapshot` and `await_tunnel` it calls.

# Before a command that stops an agent: the watch lets the tunnel be away for gapSeconds, and still
# checks the host's own traffic, the relays and the CPU.
open_gap() { echo $(($(date +%s) + $(limit gapSeconds))) > "$DIR/gap"; }
close_gap() { rm -f "$DIR/gap"; }
in_gap() {
  local until_
  until_="$(cat "$DIR/gap" 2>/dev/null)" || return 1
  [[ "$until_" =~ ^[0-9]+$ ]] && [ "$(date +%s)" -lt "$until_" ]
}

lib_on() { on_host "$1" "sudo -n bash $(limit lib)/install-vpn-proof.sh ${*:2}"; }

# The client's routes now, for the watch. The host's own always; the targets' once the tunnel has
# been up, unless a command of the run opened a gap, which a check begun before it may meet halfway.
routes_ok() {
  if [ -e "$DIR/tunnel-up" ] && ! in_gap; then
    lib_on "$CLIENT" scope > "$DIR/scope.last" 2>&1 && return 0
    in_gap || return 1
  fi
  lib_on "$CLIENT" keep > "$DIR/scope.last" 2>&1
}

# Over a new login to each host, and from outside through both relays.
untouched() {
  local id
  for id in "$EXIT" "$CLIENT"; do lib_on "$id" untouched || { echo "$1: $id's own traffic is affected"; return 1; }; done
  probe > "$DIR/drill.probe" 2>&1 || { tail -1 "$DIR/drill.probe"; echo "$1: a relay probe failed"; return 1; }
  say "$1: SSH, both relays on both families, the edge, lookups and default routes are untouched"
}

# With the watch stopped nothing renews the leases, now short. The relays are still probed meanwhile;
# no host is asked anything until its lease has run out.
fallen_silent() {
  local id until_
  sleep 15
  for id in "$CLIENT" "$EXIT"; do lib_on "$id" lease "$(limit drillLeaseSeconds)" || return 1; done
  until_=$((SECONDS + $(limit drillLeaseSeconds)))
  while [ "$SECONDS" -lt "$until_" ]; do probe > "$DIR/drill.probe" 2>&1 || { tail -1 "$DIR/drill.probe"; return 1; }; sleep 5; done
  until_=$((SECONDS + $(limit drillSeconds)))
  for id in "$EXIT" "$CLIENT"; do
    until snapshot "$id" drill && node vpn-proof-snapshot.mjs network "$DIR/$id-before.txt" "$DIR/$id-drill.txt" > "$DIR/$id-drill.last" && grep -qx "no difference" "$DIR/$id-drill.last"; do
      [ "$SECONDS" -lt "$until_" ] || { cat "$DIR/$id-drill.last"; echo "$id did not put its own network back"; return 1; }
      probe > "$DIR/drill.probe" 2>&1 || { tail -1 "$DIR/drill.probe"; return 1; }
      sleep 5
    done
    say "$id is as it was at step 0, with no command from here"
  done
}

# 1. The client's agent and helper hang, their routes in place. 2. The agent dies. 3. Nobody
# renews the hosts' own timer: each takes the proof's network off by itself, seen by comparing with
# step 0; then the proof goes back on. Each must leave the relay host's own work alone.
drill() {
  local id unit helper result
  unit="$(limit unit)"; helper="$(limit helper.unit)"
  open_gap
  say "drill 1: the client's agent and its helper hang"
  on_host "$CLIENT" "sudo -n systemctl kill -s STOP $unit $helper" || return 1
  untouched "agent hung" || { on_host "$CLIENT" "sudo -n systemctl kill -s CONT $unit $helper"; return 1; }
  on_host "$CLIENT" "sudo -n systemctl kill -s CONT $unit $helper" || return 1
  say "drill 2: the client's agent dies"
  on_host "$CLIENT" "sudo -n systemctl kill -s KILL $unit" || return 1
  untouched "agent dead" || return 1
  await_tunnel || return 1
  open_gap
  say "drill 3: this machine falls silent, and each host's own timer takes the proof off"
  # The watch itself is stopped, as by a sleeping Mac; a round already under way ends first.
  kill -STOP "$(cat "$DIR/watch.pid")" || return 1
  result=0; fallen_silent || result=1
  open_gap
  kill -CONT "$(cat "$DIR/watch.pid")" || return 1
  [ "$result" = 0 ] || return 1
  for id in "$EXIT" "$CLIENT"; do ./setup.sh "$id" vpn-proof || return 1; done
  await_tunnel || return 1
  close_gap
  say "the drill passed: an agent hung or dead, or this machine lost, leaves the hosts' own work alone"
}
