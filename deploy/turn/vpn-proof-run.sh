#!/usr/bin/env bash
# The VPN proof's run, from this machine (README.md "VPN proof", docs/plans/vpn/14 §14.4): the
# quiet window, the snapshots of steps 0 and 9, the relay probes on both families before, during
# and after, the stop conditions, and removal from both hosts the moment one is met.
#
#   ./vpn-proof-run.sh window [<ISO time> [<minutes>]]
#                                            is it (or that time) inside the quiet window, and still so that
#                                            many minutes later? exit 1 if not
#   ./vpn-proof-run.sh look <dir>            the hosts' direct path, no network of theirs that is the proof's
#                                            too, and both dry runs, kept in <dir> to be read
#   ./vpn-proof-run.sh begin <dir>           steps 0-1: in the window only, after `look`: snapshot both
#                                            hosts, probe, ten minutes of baseline, install the exit then
#                                            the client, probe, watch, then the safety drill
#   ./vpn-proof-run.sh probe                 the relay probes, IPv4 and IPv6, every server
#   ./vpn-proof-run.sh end <dir>             steps 8-9: stop the watch, remove from both hosts, snapshot
#                                            again and compare with step 0, probe; fails loudly on any
#                                            difference
#   ./vpn-proof-run.sh unit <dir> <id> restart|stop|start|kill|kill-helper
#                                            the proof's agent on a host, or the client's helper (chaos; "the
#                                            exit stops answering"); its tunnel may be away for gapSeconds
#   ./vpn-proof-run.sh control <dir> untracked|nat remove|restore
#                                            step 2a's negative controls on the exit: take out the
#                                            tunnel's skip of coturn's notrack, or the proof's port
#                                            range, and put it back
#   ./vpn-proof-run.sh watch <dir>           begun by `begin`: every VPN_PROOF.watchSeconds, the probes,
#                                            both hosts' CPU, the client's routes (the tunnel carries its
#                                            targets only), the probes' times against the baseline's and
#                                            the latest TURN check; on any failure, or as the window closes,
#                                            it removes the proof from both hosts itself
#
# <dir> keeps snapshots that hold addresses: it must be outside this repository. Needed in the
# environment: VPN_PROOF_SECRETS, the directory vpn-proof-secrets.sh copied the relays' TURN secrets
# into (teardown deletes them, however it ends), VPN_PROOF_PASSWORD_<ID> for both
# proof servers, VPN_PROOF_SERVER (the staging workspace) and VPN_PROOF_TARGETS (the client's public
# test endpoints) for setup.sh. Nothing else may set a relay up meanwhile; setup.sh refuses it.
set -euo pipefail
cd "$(dirname "$0")"
CMD="${1:-}"
DIR="${2:-}"
. ./vpn-proof-lib.sh
. ./vpn-proof-drill.sh

# `in_window <ISO time or ""> <minutes>`: and still inside it that many minutes later.
in_window() {
  node --input-type=module -e '
import i from "./inventory.json" with { type: "json" };
import { insideWindow } from "./vpn-proof-inventory.mjs";
const at = process.argv[1] ? new Date(process.argv[1]) : new Date();
if (Number.isNaN(at.getTime())) throw new Error(`not a time: ${process.argv[1]}`);
const w = i.vpn_proof_window;
const more = Number(process.argv[2] || 0);
const inside = insideWindow(i, at) && insideWindow(i, new Date(at.getTime() + more * 60_000));
console.log(`${at.toISOString()}${more ? ` with ${more} minutes to come` : ""} is ${inside ? "inside" : "outside"} the quiet window ${w.from}-${w.to} UTC`);
process.exit(inside ? 0 : 1);' "${1:-}" "${2:-}"
}

snapshot() { on_host "$1" 'sudo -n bash -s' < server/vpn-proof-snapshot.sh > "$DIR/$1-$2.txt"; }

probe() {
  local family
  for family in "" --ipv6; do
    # shellcheck disable=SC2086 # empty means IPv4
    ./vpn-proof-secrets.sh probe "${VPN_PROOF_SECRETS:?the directory vpn-proof-secrets.sh copied into}" relay $family || { echo "the relay probe${family:+ ($family)} failed"; return 1; }
  done
}

# How the relays do, and what they carry, before the proof is on them: nothing is changed yet.
baseline() {
  local until_=$((SECONDS + $(limit load.minSeconds))) every
  every="$(limit watchSeconds)"
  say "step 0: the relays' own load and round trip, for $(($(limit load.minSeconds) / 60)) minutes; nothing is changed yet"
  while :; do
    probe > "$DIR/probe.last" 2>&1 || { tail -1 "$DIR/probe.last"; return 1; }
    loads || return 1
    node vpn-proof-load.mjs round "$DIR/rounds.jsonl" "$DIR/probe.last" "$DIR/load-$EXIT.txt" "$DIR/load-$CLIENT.txt" || return 1
    if [ "$SECONDS" -gt "$until_" ] && [ "$(wc -l < "$DIR/rounds.jsonl")" -ge "$(limit load.minRounds)" ]; then break; fi
    sleep "$every"
  done
  node vpn-proof-load.mjs baseline "$DIR/rounds.jsonl" "$DIR/baseline.json"
}

cpu_ok() {
  local raw="$DIR/cpu-$1.txt"
  on_host "$1" 'cat /proc/stat; sleep 5; echo ===; cat /proc/stat' > "$raw"
  sed -n '1,/^===$/p' "$raw" | sed '$d' > "$raw.a"
  sed -n '/^===$/,$p' "$raw" | sed '1d' > "$raw.b"
  node vpn-proof-snapshot.mjs cpu "$raw.a" "$raw.b" "$(limit cpuStopPercent)"
}

turn_check_ok() {
  local last
  last="$(gh run list --workflow turn-check.yml --limit 1 --json conclusion --jq '.[0].conclusion')"
  [ "$last" != failure ] || { echo "the latest TURN check failed"; return 1; }
}

stop_watch() {
  touch "$DIR/stop"
  if [ -s "$DIR/watch.pid" ] && kill -0 "$(cat "$DIR/watch.pid")" 2>/dev/null; then kill "$(cat "$DIR/watch.pid")"; fi
}

# Both agents register, sign in and connect before the tunnel opens: a bounded wait, with the last
# answer shown. The exit serves the client by its own list of names, so no permission is granted.
await_tunnel() {
  local deadline
  deadline=$((SECONDS + $(limit tunnelWaitSeconds)))
  while [ "$SECONDS" -lt "$deadline" ]; do
    [ ! -e "$DIR/stop" ] || return 1
    if on_host "$CLIENT" "sudo -n bash $(limit lib)/install-vpn-proof.sh scope" > "$DIR/tunnel.last" 2>&1; then touch "$DIR/tunnel-up"; say "the client's tunnel carries the targets"; return 0; fi
    say "waiting for the client's tunnel, $((deadline - SECONDS)) s left: $(tail -1 "$DIR/tunnel.last")"
    sleep "$(limit tunnelPollSeconds)"
  done
  echo "the client's tunnel did not carry the targets within $(limit tunnelWaitSeconds) s"
  return 1
}

# Steps 8 and 9, once, whoever asks first: the watch on a failure, or `end`.
teardown() {
  mkdir "$DIR/teardown.lock" 2>/dev/null || { echo "a teardown is already running ($DIR/teardown.lock)"; return 1; }
  local failed=0 id
  for id in "$CLIENT" "$EXIT"; do
    say "remove from $id"
    ./setup.sh "$id" vpn-proof --remove || { echo "REMOVING FROM $id FAILED"; failed=1; }
  done
  for id in "$EXIT" "$CLIENT"; do
    say "snapshot $id again, and compare with step 0"
    snapshot "$id" after || { echo "no snapshot of $id"; failed=1; continue; }
    node vpn-proof-snapshot.mjs compare "$DIR/$id-before.txt" "$DIR/$id-after.txt" || failed=1
  done
  say "probe both relays, both families"
  probe || failed=1
  ./vpn-proof-secrets.sh delete "$VPN_PROOF_SECRETS" || failed=1
  if [ "$failed" = 1 ]; then
    echo "!!! THE HOSTS ARE NOT AS THEY WERE, OR A CLIENT PROBE FAILS: look now (README.md \"VPN proof\") !!!" >&2
    return 1
  fi
  say "the hosts are as they were before the proof, and both relays answer"
}

# `begin` ends here once the watch runs, unless the watch is already removing the proof itself.
give_up() {
  if [ -e "$DIR/stop" ]; then fail "the watch stopped the run and removes the proof itself: read $DIR/watch.log to its end"; fi
  stop_watch
  teardown
  fail "$1: removed from both"
}

case "$CMD" in
  window) in_window "${2:-}" "${3:-}" ;;
  probe) probe ;;
  look)
    need_dir
    ./vpn-proof-path.sh | tee "$DIR/path.txt"
    for id in "$CLIENT" "$EXIT"; do
      on_host "$id" "$(node vpn-proof-overlap.mjs command)" > "$DIR/networks-$id.txt"
      node vpn-proof-overlap.mjs "$id" "${VPN_PROOF_TARGETS:?the public test endpoints of the client}" < "$DIR/networks-$id.txt" | tee "$DIR/overlap-$id.txt"
    done
    for id in "$CLIENT" "$EXIT"; do
      say "dry run on $id"
      ./setup.sh "$id" vpn-proof --dry-run | tee "$DIR/dry-run-$id.txt"
    done
    echo "read both, then: ./vpn-proof-run.sh begin $DIR"
    ;;
  begin)
    need_dir
    in_window "" "$(limit leftMinutes)" || fail "outside the quiet window, or too little of it is left: the run may not start now"
    for id in "$CLIENT" "$EXIT"; do [ -s "$DIR/dry-run-$id.txt" ] || fail "no dry run of $id in $DIR: ./vpn-proof-run.sh look $DIR first"; done
    [ ! -e "$DIR/$EXIT-before.txt" ] || fail "$DIR already holds a run: use a new directory"
    for id in "$EXIT" "$CLIENT"; do say "step 0: snapshot $id"; snapshot "$id" before; ! grep -q 'is still there$' "$DIR/$id-before.txt" || fail "$id still holds an earlier proof, whose store would refuse a newly registered account: ./setup.sh <id> vpn-proof --remove, on both hosts"; done
    baseline || { ./vpn-proof-secrets.sh delete "$VPN_PROOF_SECRETS"; fail "a relay probe or its load could not be read before anything is installed: nothing was changed"; }
    in_window "" "$(limit teardownMinutes)" || { ./vpn-proof-secrets.sh delete "$VPN_PROOF_SECRETS"; fail "the quiet window ended during the baseline: nothing was changed"; }
    for id in "$EXIT" "$CLIENT"; do
      say "step 1: install on $id"
      ./setup.sh "$id" vpn-proof || { teardown; fail "installing on $id failed: removed from both"; }
    done
    probe || { teardown; fail "a relay probe failed after the install: removed from both"; }
    nohup ./vpn-proof-run.sh watch "$DIR" >> "$DIR/watch.log" 2>&1 &
    echo $! > "$DIR/watch.pid"
    await_tunnel || give_up "the client's tunnel never opened"
    drill || give_up "the safety drill failed"
    say "the proof runs; the watch is $(cat "$DIR/watch.pid"), logging to $DIR/watch.log; finish with ./vpn-proof-run.sh end $DIR"
    ;;
  unit)
    need_dir
    [ $# -eq 4 ] && [[ "$4" =~ ^(restart|stop|start|kill|kill-helper)$ ]] || fail "unit <dir> <id> restart|stop|start|kill|kill-helper"
    [ "$3" = "$EXIT" ] || [ "$3" = "$CLIENT" ] || fail "$3 is not a proof host"
    say "$4 the proof's unit on $3"
    open_gap
    case "$4" in
      kill) what="kill -s KILL citadel-vpn-proof" ;;
      kill-helper) [ "$3" = "$CLIENT" ] || fail "only $CLIENT has a helper"; what="kill -s KILL citadel-vpn-proof-helper" ;;
      *) what="$4 citadel-vpn-proof" ;;
    esac
    on_host "$3" "sudo -n systemctl $what; systemctl is-active citadel-vpn-proof || true"
    ;;
  control)
    need_dir
    [ $# -eq 4 ] && [[ "$3" =~ ^(untracked|nat)$ ]] && [[ "$4" =~ ^(remove|restore)$ ]] || fail "control <dir> untracked|nat remove|restore"
    read -r lib table comment <<<"$(node --input-type=module -e 'import { VPN_PROOF as p } from "./limits.mjs"; console.log(p.lib, p.table, p.comment)')"
    case "$3-$4" in
      untracked-remove) what="h=\$(sudo -n nft -a list chain inet turn untracked_in | sed -n 's/.* comment \"$comment\" # handle \([0-9]*\)\$/\1/p'); [ -n \"\$h\" ] && sudo -n nft delete rule inet turn untracked_in handle \"\$h\"" ;;
      untracked-restore) what="grep untracked_in $lib/vpn-proof-turn.nft | sudo -n nft -f -" ;;
      # Without the proof's range, the agent's own masquerade (no range) translates.
      nat-remove) what="sudo -n nft flush chain inet $table postrouting" ;;
      nat-restore) what="sudo -n nft -f $lib/vpn-proof.nft" ;;
    esac
    say "negative control on $EXIT: $3 $4"
    echo "$(date -u +%FT%TZ) control $3 $4" >> "$DIR/controls.log"
    on_host "$EXIT" "$what"
    ;;
  watch)
    need_dir
    every="$(limit watchSeconds)"
    while [ ! -e "$DIR/stop" ]; do
      reason=""
      in_window "" "$(limit teardownMinutes)" > /dev/null || reason="the window closes in under $(limit teardownMinutes) minutes"
      [ -n "$reason" ] || probe > "$DIR/probe.last" 2>&1 || reason="relay probe: $(tail -1 "$DIR/probe.last")"
      [ -n "$reason" ] || slower="$(node vpn-proof-load.mjs degraded "$DIR/baseline.json" "$DIR/probe.last")" || reason="the relays are slower than before the proof: $slower"
      for id in "$EXIT" "$CLIENT"; do [ -n "$reason" ] || cpu_ok "$id" || reason="CPU on $id"; done
      [ -n "$reason" ] || routes_ok || reason="the client's routes: $(tail -1 "$DIR/scope.last")"
      for id in "$EXIT" "$CLIENT"; do [ -n "$reason" ] || in_gap || lib_on "$id" lease > "$DIR/lease.last" 2>&1 || in_gap || reason="$id's own drop timer: $(tail -1 "$DIR/lease.last")"; done
      [ -n "$reason" ] || turn_check_ok || reason="TURN check"
      if [ -n "$reason" ] && [ ! -e "$DIR/stop" ]; then
        say "STOP: $reason; removing the proof from both hosts"
        echo "$reason" > "$DIR/aborted"
        touch "$DIR/stop"
        teardown
        exit 1
      fi
      say "relays answer on both families, as fast as before; CPU under $(limit cpuStopPercent)%; $(tail -1 "$DIR/scope.last")"
      sleep "$every"
    done
    ;;
  end)
    need_dir
    stop_watch
    if [ -e "$DIR/aborted" ]; then echo "the watch stopped the run: $(cat "$DIR/aborted")"; fi
    teardown
    ;;
  *) fail "window, look, begin, probe, unit, control, end or watch, not '$CMD'" ;;
esac
