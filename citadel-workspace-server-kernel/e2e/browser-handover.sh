#!/usr/bin/env bash
# A self-hosted workspace server's browser listener, end to end (docs/PRODUCTION_DEPLOYMENT.md, "Browser access"): the native
# server with [web], an account the installed agent registers over TCP, handed over to the browser,
# which signs in at the URL the server advertised and messages a browser peer. With `no-web` the
# server has no [web] section, and the browser must refuse the account as `no_web_endpoint`.
#
# Usage: browser-handover.sh <page root> <server bin> <e2e_agent bin> <playwright package.json>
#                            <chromium|webkit> <web|no-web>
#   page root: citadel-internal-service-wasm-agent/e2e/assemble.sh's output
#   server bin: target/release/citadel-workspace-server-kernel
#   e2e_agent bin: the agent repo's target/release/examples/e2e_agent
# Ports (none is 12345, the installed agent's): server 25681 (TCP) and 25682 (WebSocket), test
# agent 25691, page 18771, STUN 25530-25532 (the in-page agents' configured servers).
set -euo pipefail
root=$1 server_bin=$2 agent_bin=$3 playwright=$4 engine=$5 mode=$6
case "$mode" in web) outcome=continues ws=127.0.0.1:25682 ;; no-web) outcome=refused ws=- ;; *) echo "mode is web or no-web" >&2; exit 2 ;; esac
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
e2e=$repo/citadel-internal-service/citadel-internal-service-wasm-agent/e2e
run=$(mktemp -d)
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; rm -rf "$run"; }
trap cleanup EXIT

# The shipped kernel.toml, with this run's addresses and files.
sed -e 's|^bind_addr = .*|bind_addr = "127.0.0.1:25681"|' \
    -e 's|^stun_servers = .*|stun_servers = ["127.0.0.1:25530", "127.0.0.1:25531", "127.0.0.1:25532"]|' \
    -e "s|^oprf_seed_file = .*|oprf_seed_file = \"$run/oprf-seed\"|" \
    -e "s|^server_key_file = .*|server_key_file = \"$run/server-key\"|" \
    -e 's|^canonical_domain = .*|canonical_domain = "127.0.0.1:25681"|' \
    -e "s|^content_base_dir = .*|content_base_dir = \"$repo/docker/workspace-server/documents/defaults/root\"|" \
    "$repo/docker/workspace-server/kernel.toml" > "$run/kernel.toml"
if [ "$mode" = web ]; then
    printf '\n[web]\nbind = "127.0.0.1:25682"\nweb_endpoint = "ws://127.0.0.1:25682/"\n' >> "$run/kernel.toml"
fi
"$server_bin" --init-sign-in-seed "$run/oprf-seed" > /dev/null
"$server_bin" --init-server-key "$run/server-key" > /dev/null

unset WORKSPACE_WEB_BIND WORKSPACE_WEB_ENDPOINT  # [web] alone decides
export WORKSPACE_BACKEND=in-memory WORKSPACE_DATA_DIR=$run/data
WORKSPACE_MASTER_PASSWORD=$(od -An -tx1 -N16 /dev/urandom | tr -d ' \n')
export WORKSPACE_MASTER_PASSWORD
RUST_LOG=citadel=info "$server_bin" --config "$run/kernel.toml" > "$run/server.log" 2>&1 & pids+=($!)
node "$e2e/stun.mjs" 25530 25531 25532 > /dev/null 2>&1 & pids+=($!)
node "$e2e/serve.mjs" "$root" 18771 > /dev/null 2>&1 & pids+=($!)
# Ready when the TCP port accepts (and, with [web], the WebSocket one too).
listening() { nc -z 127.0.0.1 25681 && { [ "$mode" = no-web ] || nc -z 127.0.0.1 25682; }; }
for _ in $(seq 1 120); do listening && break; kill -0 "${pids[0]}" 2>/dev/null || break; sleep 1; done
listening || { tail -20 "$run/server.log"; exit 1; }
said=$(grep -cE "Browser listener on|No browser listener" "$run/server.log" || true)
[ "$said" = 1 ] || { echo "the server said whether it has a browser listener $said times, not once" >&2; exit 1; }
grep -E "Browser listener on|No browser listener" "$run/server.log" | sed 's/^/server: /'

PLAYWRIGHT_FROM=$playwright node "$e2e/handover-back.mjs" http://127.0.0.1:18771 127.0.0.1:25681 "$ws" "$engine" \
    "$run/profile" "$agent_bin" 25691 "$run/agent" "$outcome"
