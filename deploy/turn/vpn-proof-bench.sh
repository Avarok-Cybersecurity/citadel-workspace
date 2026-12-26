#!/usr/bin/env bash
# The VPN proof's benchmarks (vpn-proof-runbook.md, step 6), while vpn-proof-run.sh's watch runs.
#
#   ./vpn-proof-bench.sh tunnel <dir> <iperf3 server>   the next step through the tunnel, from the
#                                            client: limits.mjs load.steps, lowest rate first
#   ./vpn-proof-bench.sh profile <dir> <id> balanced|max on|off <seconds> <size>
#                                            tun_profile_bench on a proof host (§14.5), one JSON line
#                                            appended to <dir>/bench.jsonl
#
# The relays carry people's calls. Steps go up one at a time, each only after the one before it
# ended with the watch still content; and the highest (an uncapped transfer, the `max` profile) is
# skipped, not run, while any call is on a relay.
set -euo pipefail
cd "$(dirname "$0")"
CMD="${1:-}"
DIR="${2:-}"
. ./vpn-proof-lib.sh

# The watch is what stops the run when the relays feel it: nothing is measured without it.
watched() {
  [ ! -e "$DIR/stop" ] || fail "the run was stopped: nothing more is measured"
  [ -s "$DIR/baseline.json" ] || fail "no baseline in $DIR: begin makes it"
  if ! { [ -s "$DIR/watch.pid" ] && kill -0 "$(cat "$DIR/watch.pid")" 2>/dev/null; }; then fail "the watch is not running"; fi
}

# Exit 0 when the highest rate may run: no call is on either relay. An unread load is a call.
no_calls() {
  loads || { echo "the relays' load could not be read"; return 1; }
  node vpn-proof-load.mjs quiet "$DIR/load-$EXIT.txt" "$DIR/load-$CLIENT.txt"
}

case "$CMD" in
  tunnel)
    [ $# -eq 3 ] && [[ "$3" =~ ^[0-9a-f.:]+$ ]] || fail "tunnel <dir> <iperf3 server's literal address>"
    need_dir
    watched
    step=$(($(cat "$DIR/steps-done" 2>/dev/null || echo 0) + 1))
    read -r name rate streams direction highest <<<"$(node --input-type=module -e '
import { VPN_PROOF } from "./limits.mjs";
const s = VPN_PROOF.load.steps[Number(process.argv[1]) - 1];
if (s) console.log(s.name, s.rate, s.streams, s.reverse ? "-R" : "-", s.rate === "0");' "$step")"
    [ -n "$name" ] || { say "every step has been run"; exit 0; }
    on_host "$CLIENT" "command -v iperf3 >/dev/null" || fail "iperf3 is not on $CLIENT, and nothing is installed for the proof"
    if [ "$highest" = true ] && ! no_calls; then
      say "step $step ($name) SKIPPED: calls are on the relays, or their load is unread"
      echo "{\"step\":\"$name\",\"skipped\":\"calls on the relays, or load unread\"}" >> "$DIR/tunnel.jsonl"
    else
      say "step $step ($name) through the tunnel"
      [ "$direction" = -R ] || direction=""
      on_host "$CLIENT" "iperf3 -J -c $3 -t $(limit load.stepSeconds) -b $rate -P $streams $direction" > "$DIR/iperf-$step.json" || fail "step $step ($name) failed: see $DIR/iperf-$step.json"
      # The watch must have looked, and been content, since this step began.
      sleep "$(($(limit watchSeconds) * 2))"
      watched
      node -e 'const r = JSON.parse(require("fs").readFileSync(process.argv[1])); const e = r.end; console.log(JSON.stringify({ step: process.argv[2], mbps: Math.round(e.sum_received.bits_per_second / 1e5) / 10, retransmits: e.sum_sent.retransmits ?? null }))' "$DIR/iperf-$step.json" "$name" | tee -a "$DIR/tunnel.jsonl"
    fi
    echo "$step" > "$DIR/steps-done"
    ;;
  profile)
    [ $# -eq 7 ] || fail "profile <dir> <id> balanced|max on|off <seconds> <size>"
    need_dir
    watched
    id="$3"; profile="$4"; offload="$5"; seconds="$6"; size="$7"
    [ "$id" = "$EXIT" ] || [ "$id" = "$CLIENT" ] || fail "$id is not a proof host"
    [[ "$profile" =~ ^(balanced|max)$ ]] && [[ "$offload" =~ ^(on|off)$ ]] || fail "balanced|max, then on|off"
    read -r lib dev subnet most cpu mem <<<"$(node --input-type=module -e 'import { VPN_PROOF as p } from "./limits.mjs"; console.log(p.lib, p.bench.device, p.bench.subnet, p.bench.maxSeconds, p.cpuQuota, p.memoryMax)')"
    [[ "$seconds" =~ ^[0-9]+$ ]] && [ "$seconds" -ge 1 ] && [ "$seconds" -le "$most" ] || fail "seconds: 1 to $most"
    [[ "$size" =~ ^[0-9]+$ ]] || fail "size in bytes"
    if [ "$profile" = max ] && ! no_calls; then say "the max profile SKIPPED: calls are on the relays, or their load is unread"; exit 0; fi
    say "tun_profile_bench on $id: $profile, offload $offload, ${seconds}s of ${size}-byte packets"
    # Under the proof's own ceilings, so the bench cannot take the CPU the relay's calls need.
    on_host "$id" "sudo -n systemd-run --quiet --wait --pipe --collect -p CPUQuota=$cpu -p MemoryMax=$mem $lib/tun_profile_bench --profile $profile --offload $offload --seconds $seconds --size $size --name $dev --subnet $subnet" \
      | tee -a "$DIR/bench.jsonl"
    ;;
  *) fail "tunnel or profile, not '$CMD'" ;;
esac
