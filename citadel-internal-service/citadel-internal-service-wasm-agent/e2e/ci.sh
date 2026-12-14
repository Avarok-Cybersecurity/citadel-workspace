#!/usr/bin/env bash
# Every in-page agent E2E, in one run, as CI runs them (.github/workflows/validate.yml, browser-e2e):
# a chat between two of them (chat.mjs), persistence (persist.mjs), browser to installed agent
# (handover.mjs), installed agent to browser (handover-back.mjs, continuing at the URL the server
# advertises, and refused by a server that advertises none), the handovers again over
# WebTransport (E2E_INSTALLED_TRANSPORT, handover-steps.mjs), files between both kinds of agent and
# cut off mid-transfer (files.mjs, files-interrupted.mjs), and the P2P path (run.mjs: direct with a later blackhole demoting to the relay,
# and relay with no WebRTC host), each in every engine given.
#
# Usage: ci.sh <page root> <bin dir> <playwright package.json> <out dir> <engine>...
#   page root: assemble.sh's output
#   bin dir: holds the release e2e_server and e2e_agent examples
#   out dir: one log per step, kept for upload; the failing ones are also printed
# Ports come from the environment; the test defaults, none of them 12345 (the installed agent's):
#   E2E_SERVER_TCP_PORT 26661, E2E_SERVER_WS_PORT 26662, E2E_AGENT_PORT 26671, E2E_PAGE_PORT 28761,
#   E2E_STUN_PORTS "25530 25531 25532" (passed to the pages as E2E_STUN_SERVERS).
# A port something already holds stops the run before it starts: a step would otherwise talk to
# whatever holds it, and fail, or pass against another run's server.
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
tcp_port=${E2E_SERVER_TCP_PORT:-26661} ws_port=${E2E_SERVER_WS_PORT:-26662}
agent_port=${E2E_AGENT_PORT:-26671} page_port=${E2E_PAGE_PORT:-28761}
read -r -a stun_ports <<< "${E2E_STUN_PORTS:-25530 25531 25532}"
origin=http://127.0.0.1:$page_port tcp=127.0.0.1:$tcp_port ws=127.0.0.1:$ws_port
stun=$(printf '127.0.0.1:%s,' "${stun_ports[@]}") stun=${stun%,}
export E2E_STUN_SERVERS=$stun
# Each port must be free on 127.0.0.1, TCP and UDP alike: bound here and let go, or the run stops.
taken=$(node -e '
    const net = require("node:net"), dgram = require("node:dgram");
    const tcp = (p) => new Promise((ok) => { const s = net.createServer().once("error", () => ok(`${p}/tcp`)).listen(p, "127.0.0.1", () => s.close(() => ok(null))); });
    const udp = (p) => new Promise((ok) => { const s = dgram.createSocket("udp4").once("error", () => ok(`${p}/udp`)); s.bind(p, "127.0.0.1", () => s.close(() => ok(null))); });
    const [tcps, udps] = [process.argv[1].split(" "), process.argv[2].split(" ")];
    Promise.all([...tcps.map((p) => tcp(+p)), ...udps.map((p) => udp(+p))]).then((r) => console.log(r.filter(Boolean).join(" ")));
' "$tcp_port $ws_port $agent_port $page_port" "${stun_ports[*]} $agent_port")
[ -z "$taken" ] || { echo "ports already in use: $taken; stop what holds them or choose others (E2E_*_PORT)" >&2; exit 2; }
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

node stun.mjs "${stun_ports[@]}" > "$out/stun.log" 2>&1 & pids+=($!)
node serve.mjs "$root" "$page_port" > "$out/serve.log" 2>&1 & pids+=($!)
await_port "127.0.0.1:$page_port" || exit 1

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
    d=$out/handover-$e; run "handover-$e" node handover.mjs "$origin" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent"
    d=$out/back-continues-$e
    run "back-continues-$e" node handover-back.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent" continues
    d=$out/files-$e
    run "files-$e" node files.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" "$agent_port" "$d/agent" "$d/profile"
    d=$out/files-handover-$e
    run "files-handover-$e" node files-handover.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" "$agent_port" "$d/agent" "$d/profile"
    d=$out/history-handover-$e
    run "history-handover-$e" node history-handover.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" "$agent_port" "$d/agent" "$d/profile"
    run "files-interrupted-$e" node files-interrupted.mjs "$origin" "$ws" "$e" "$out/files-interrupted-$e/profile"
    run "p2p-direct-$e" node run.mjs "$origin" "$ws" "$e" --webrtc page_host --expect direct --blackhole after-direct \
        --certificate self_signed_accepted --stun "$stun"
    run "p2p-relay-$e" node run.mjs "$origin" "$ws" "$e" --webrtc none --expect relay \
        --certificate self_signed_accepted --stun "$stun"
    d=$out/chat-takeover-$e
    run "chat-takeover-$e" node chat-after-takeover.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent"
    for turn in short long; do
        d=$out/chat-return-$turn-$e
        run "chat-return-$turn-$e" node chat-after-return.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent" "$turn"
    done
done
# The handovers again with the page reaching the installed agent over WebTransport alone, by its
# menu-bar link, as a hosted page does (page-installed.js): browser to agent and back, agent to
# browser, and the files. In every engine that opens a pinned session to the agent (wt-engine.mjs); Chromium must.
for e in "${engines[@]}"; do
    timeout "$step_s" node wt-engine.mjs "$origin" "$e" "$bin/e2e_agent" "$agent_port" "$out/wt-engine-$e-agent" > "$out/wt-engine-$e.log" 2>&1; has=$?
    if [ "$has" -eq 3 ] && [ "$e" != chromium ]; then echo "SKIP *-wt-$e: $e has no WebTransport"; continue; fi
    [ "$has" -eq 0 ] || { echo "FAIL wt-engine-$e (rc $has):"; sed 's/^/    /' "$out/wt-engine-$e.log"; failed+=("wt-engine-$e"); continue; }
    d=$out/handover-wt-$e
    E2E_INSTALLED_TRANSPORT=webtransport run "handover-wt-$e" node handover.mjs "$origin" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent"
    d=$out/back-continues-wt-$e
    E2E_INSTALLED_TRANSPORT=webtransport run "back-continues-wt-$e" node handover-back.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent" continues
    d=$out/files-handover-wt-$e
    E2E_INSTALLED_TRANSPORT=webtransport run "files-handover-wt-$e" node files-handover.mjs "$origin" "$tcp" "$ws" "$e" "$bin/e2e_agent" "$agent_port" "$d/agent" "$d/profile"
done
start_server --no-web-endpoint || exit 1
for e in "${engines[@]}"; do
    d=$out/back-refused-$e
    run "back-refused-$e" node handover-back.mjs "$origin" "$tcp" "$ws" "$e" "$d/profile" "$bin/e2e_agent" "$agent_port" "$d/agent" refused
done

if [ "${#failed[@]}" -gt 0 ]; then
    echo "${#failed[@]} step(s) failed: ${failed[*]}"
    exit 1
fi
echo "every step passed"
