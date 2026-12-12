#!/usr/bin/env bash
# Every in-page agent E2E, in one run, as CI runs them (.github/workflows/validate.yml, browser-e2e):
# a chat between two of them (chat.mjs), persistence (persist.mjs), browser to installed agent
# (handover.mjs), installed agent to browser (handover-back.mjs, continuing at the URL the server
# advertises, and refused by a server that advertises none), files between both kinds of agent and
# cut off mid-transfer (files.mjs, files-interrupted.mjs), and the P2P path (run.mjs: direct with a later blackhole demoting to the relay,
# and relay with no WebRTC host), each in every engine given.
#
# Usage: ci.sh <page root> <bin dir> <playwright package.json> <out dir> <engine>...
#   page root: assemble.sh's output
#   bin dir: holds the release e2e_server and e2e_agent examples
#   out dir: one log per step, kept for upload; the failing ones are also printed
# Ports are this script's alone, and none is 12345, the installed agent's: server 26661 (TCP) and
# 26662 (WebSocket), test agent 26671, page 28761, STUN 25530-25532 (what the pages configure).
set -uo pipefail
root=$1 bin=$2 playwright=$3 out=$4
shift 4
engines=("$@")
[ "${#engines[@]}" -gt 0 ] || { echo "name at least one engine" >&2; exit 2; }
for need in "$bin/e2e_server" "$bin/e2e_agent" "$root/e2e/index.html" "$playwright"; do
    [ -e "$need" ] || { echo "missing $need" >&2; exit 2; }
done
mkdir -p "$out"
abs() { (cd "$(dirname "$1")" && echo "$(pwd)/$(basename "$1")"); }
root=$(abs "$root") bin=$(abs "$bin") playwright=$(abs "$playwright") out=$(abs "$out")
cd "$(dirname "$0")"
export PLAYWRIGHT_FROM=$playwright
origin=http://127.0.0.1:28761 tcp=127.0.0.1:26661 ws=127.0.0.1:26662
stun=127.0.0.1:25530,127.0.0.1:25531,127.0.0.1:25532
# Test bound per step (PCND): each script bounds its own waits; this only stops a hung browser.
step_s=900

pids=() server=
stop() { [ -n "$1" ] && kill "$1" 2>/dev/null; wait "$1" 2>/dev/null || true; }
cleanup() { stop "$server"; for p in "${pids[@]}"; do stop "$p"; done; }
trap cleanup EXIT

listening() { (exec 3<>"/dev/tcp/${1%:*}/${1##*:}") 2>/dev/null; }
await_port() {
    for _ in $(seq 1 60); do listening "$1" && return 0; sleep 1; done
    echo "nothing listens on $1 after 60 s" >&2; return 1
}
start_server() {
    stop "$server"
    "$bin/e2e_server" "$tcp" "$ws" "$@" > "$out/server$*.log" 2>&1 & server=$!
    await_port "$tcp" && await_port "$ws"
}

node stun.mjs 25530 25531 25532 > "$out/stun.log" 2>&1 & pids+=($!)
node serve.mjs "$root" 28761 > "$out/serve.log" 2>&1 & pids+=($!)
await_port 127.0.0.1:28761 || exit 1

failed=()
run() {
    local name=$1; shift
    local dir="$out/$name"
    rm -rf "$dir"; mkdir -p "$dir"
    if timeout "$step_s" "$@" > "$dir.log" 2>&1; then
        echo "PASS $name"
    else
        echo "FAIL $name (rc $?); the end of $dir.log:"
        tail -40 "$dir.log" | sed 's/^/    /'
        failed+=("$name")
    fi
}

start_server || exit 1
for e in "${engines[@]}"; do
    run "chat-$e" node chat.mjs "$origin" "$ws" "$e"
    d=$out/persist-$e; run "persist-$e" node persist.mjs "$origin" "$ws" "$e" "$d/profile" probe
    d=$out/handover-$e; run "handover-$e" node handover.mjs "$origin" "$ws" "$e" "$d/profile" "$bin/e2e_agent" 26671 "$d/agent"
    d=$out/back-continues-$e
    run "back-continues-$e" node handover-back.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" 26671 "$d/agent" continues
    d=$out/files-$e
    run "files-$e" node files.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" 26671 "$d/agent" "$d/profile"
    d=$out/files-handover-$e
    run "files-handover-$e" node files-handover.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" 26671 "$d/agent" "$d/profile"
    d=$out/history-handover-$e
    run "history-handover-$e" node history-handover.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" 26671 "$d/agent" "$d/profile"
    run "files-interrupted-$e" node files-interrupted.mjs "$origin" "$ws" "$e" "$out/files-interrupted-$e/profile"
    run "p2p-direct-$e" node run.mjs "$origin" "$ws" "$e" --webrtc page_host --expect direct --blackhole after-direct \
        --certificate self_signed_accepted --stun "$stun"
    run "p2p-relay-$e" node run.mjs "$origin" "$ws" "$e" --webrtc none --expect relay \
        --certificate self_signed_accepted --stun "$stun"
    d=$out/chat-takeover-$e
    run "chat-takeover-$e" node chat-after-takeover.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" 26671 "$d/agent"
    for turn in short long; do
        d=$out/chat-return-$turn-$e
        run "chat-return-$turn-$e" node chat-after-return.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" 26671 "$d/agent" "$turn"
    done
done
start_server --no-web-endpoint || exit 1
for e in "${engines[@]}"; do
    d=$out/back-refused-$e
    run "back-refused-$e" node handover-back.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" 26671 "$d/agent" refused
done

if [ "${#failed[@]}" -gt 0 ]; then
    echo "${#failed[@]} step(s) failed: ${failed[*]}"
    exit 1
fi
echo "every step passed"
