#!/usr/bin/env bash
# Every guard in provision-tenant.sh must actually refuse.
#
# A provisioning script that accepts bad input does not fail loudly -- it
# creates a tenant that is subtly wrong: a directory outside its root, a port
# already serving something else, an agent exposed where the design says it
# must not be. So each refusal is asserted here, and so is the acceptance of
# valid input, because a script that refuses everything would pass a
# refusal-only suite.
#
# The port check earned its test: `ss` is Linux-only, and the first version
# returned "free" for every port on a host without it. It reported safety it
# could not establish, which is the failure mode this file exists to catch.
set -uo pipefail
cd "$(dirname "$0")/.."
S=./scripts/provision-tenant.sh
fails=0

refuses() {
  local what="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  FAIL: $what was ACCEPTED"; fails=$((fails+1))
  else echo "  ok: refused $what"; fi
}
accepts() {
  local what="$1"; shift
  if "$@" >/dev/null 2>&1; then echo "  ok: accepted $what"
  else echo "  FAIL: $what was REFUSED"; fails=$((fails+1)); fi
}

refuses "missing --tenant"            $S --dry-run
refuses "path traversal in name"      $S --tenant ../etc --dry-run
refuses "uppercase/underscore name"   $S --tenant Bad_Name --dry-run
refuses "unknown ingress"             $S --tenant a --ingress ftp --dry-run
refuses "unknown topology"            $S --tenant a --topology weird --dry-run
refuses "ingress without domain"      $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --dry-run
refuses "ingress on server-only"      $S --tenant a --ingress nginx --domain x.io --dry-run
refuses "unknown flag"                $S --tenant a --nope --dry-run
refuses "no port tool available"      env PATH=/nonexistent bash $S --tenant a --dry-run

accepts "server-only, no ingress"     $S --tenant ok1 --dry-run
accepts "full + tunnel"               $S --tenant ok2 --topology full --loopback-origin https://127.0.0.1:12345 --ingress tunnel --domain w.example --dry-run
accepts "full + nginx"                $S --tenant ok3 --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain w.example --dry-run

# An occupied port must be rejected. Bind one here rather than trusting that
# some well-known port happens to be busy on the runner -- a port that is free
# would make this assertion pass without testing anything.
PORTFILE=$(mktemp)
python3 -c "
import socket, sys, time
s = socket.socket(); s.bind(('127.0.0.1', 0)); s.listen(1)
open(sys.argv[1], 'w').write(str(s.getsockname()[1]))
time.sleep(10)
" "$PORTFILE" &
BINDER=$!
for _ in $(seq 1 20); do [ -s "$PORTFILE" ] && break; sleep 0.2; done
PORT=$(cat "$PORTFILE" 2>/dev/null || true)
if [ -n "$PORT" ]; then
  refuses "port already in use ($PORT)" $S --tenant a --base-port "$PORT" --dry-run
else
  echo "  FAIL: could not bind a port, so the occupied-port guard went untested"
  fails=$((fails+1))
fi
kill "$BINDER" 2>/dev/null || true
wait "$BINDER" 2>/dev/null || true   # suppress the shell's "Terminated" job notice
rm -f "$PORTFILE"

# The agent bind must be loopback in EVERY topology. Asserted on the rendered
# output, not on the source text: a comment saying 127.0.0.1 is not the same as
# an .env that carries it.
for topo in server-only full; do
  out=$($S --tenant a --topology "$topo" $([ "$topo" = full ] && echo "--loopback-origin https://127.0.0.1:12345") --dry-run 2>/dev/null || true)
  if grep -q "^INTERNAL_SERVICE_BIND_HOST=127.0.0.1$" <<<"$out"; then
    echo "  ok: agent binds loopback ($topo)"
  else
    echo "  FAIL: agent is not pinned to loopback in $topo"
    fails=$((fails+1))
  fi
done

refuses "domain with a scheme"        $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain https://w.example --dry-run
refuses "domain with a trailing slash" $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain w.example/ --dry-run
refuses "domain with a semicolon"     $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain "w.example;return 200" --dry-run
refuses "uppercase domain"            $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain W.example --dry-run

# A full tenant must be deployable as provisioned. It shipped with neither UI_PORT
# nor LOOPBACK_AGENT_ORIGIN: deploy.sh refused it (no origin), and with the origin
# added by hand, compose published the UI on its own default while the vhost
# proxied to the tenant's port -- a 502 on every request.
refuses "full without --loopback-origin"      $S --tenant a --topology full --ingress nginx --domain w.example --dry-run
refuses "a loopback origin that is wss"       $S --tenant a --topology full --loopback-origin wss://local.avarok.net:12345 --ingress nginx --domain w.example --dry-run
refuses "the old plain-ws loopback origin"    $S --tenant a --topology full --loopback-origin ws://127.0.0.1:12345 --ingress nginx --domain w.example --dry-run
refuses "a loopback origin with a path"       $S --tenant a --topology full --loopback-origin https://127.0.0.1:12345/x --ingress nginx --domain w.example --dry-run
refuses "a loopback origin with no port"        $S --tenant a --topology full --loopback-origin https://127.0.0.1 --ingress nginx --domain w.example --dry-run
refuses "--loopback-origin on server-only"    $S --tenant a --loopback-origin https://127.0.0.1:12345 --dry-run
out=$($S --tenant ok8 --topology full --loopback-origin https://127.0.0.1:12345 --ingress nginx --domain w.example --base-port 21500 --dry-run 2>/dev/null || true)
env_ui_port=$(sed -n 's/^UI_PORT=//p' <<<"$out")
vhost_port=$(sed -n 's|.*proxy_pass http://127\.0\.0\.1:\([0-9]*\);.*|\1|p' <<<"$out" | sort -u)
if [ -n "$env_ui_port" ] && [ "$env_ui_port" = "$vhost_port" ]; then
  echo "  ok: the UI is published on the port the vhost proxies to ($env_ui_port)"
else
  echo "  FAIL: .env UI_PORT=[$env_ui_port] but the vhost proxies to [$vhost_port]"; fails=$((fails+1))
fi
if grep -qx "LOOPBACK_AGENT_ORIGIN=https://127.0.0.1:12345" <<<"$out"; then
  echo "  ok: a full tenant carries the loopback agent origin deploy.sh requires"
else
  echo "  FAIL: a full tenant's .env has no LOOPBACK_AGENT_ORIGIN"; fails=$((fails+1))
fi

# A full tenant runs the agent, which refuses to start without its STUN servers, and deploy.sh
# refuses such a tenant before any restart. The provisioner wrote none, so every full tenant it
# made was refused at its first deploy. The value is the packaged agents' own, from one file.
want_stun=$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get CitadelAgentStunServers 2>/dev/null || true)
got_stun=$(sed -n 's/^INTERNAL_SERVICE_STUN_SERVERS=//p' <<<"$out")
if [ -n "$want_stun" ] && [ "$got_stun" = "$want_stun" ]; then
  echo "  ok: a full tenant carries the agent's STUN servers deploy.sh requires ($got_stun)"
else
  echo "  FAIL: a full tenant's INTERNAL_SERVICE_STUN_SERVERS is [$got_stun], not the agents' [$want_stun]"; fails=$((fails+1))
fi

# And its identity unlock idle, under the same rule and from the same file.
for key in UnlockIdleSecs:UNLOCK_IDLE; do
  want=$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get "CitadelAgentIdentity${key%%:*}" 2>/dev/null || true)
  got=$(sed -n "s/^INTERNAL_SERVICE_IDENTITY_${key#*:}_SECS=//p" <<<"$out")
  if [ -n "$want" ] && [ "$got" = "$want" ]; then
    echo "  ok: a full tenant carries the agent's identity ${key#*:} deploy.sh requires ($got)"
  else
    echo "  FAIL: a full tenant's INTERNAL_SERVICE_IDENTITY_${key#*:}_SECS is [$got], not the agents' [$want]"; fails=$((fails+1))
  fi
done

# And its direct-path policy, under the same rule and from the same file.
want_dp=$(python3 scripts/lib/agent-settings.py apps/macos-agent/Info.plist get CitadelAgentDirectPath 2>/dev/null || true)
got_dp=$(sed -n 's/^INTERNAL_SERVICE_DIRECT_PATH=//p' <<<"$out")
if [ -n "$want_dp" ] && [ "$got_dp" = "$want_dp" ]; then
  echo "  ok: a full tenant carries the agent's direct-path policy deploy.sh requires ($got_dp)"
else
  echo "  FAIL: a full tenant's INTERNAL_SERVICE_DIRECT_PATH is [$got_dp], not the agents' [$want_dp]"; fails=$((fails+1))
fi

# A dry run is what an operator pastes where others can see it. The master password has always
# been redacted there; the tunnel token was printed in full.
out=$(TUNNEL_TOKEN=tunnel-token-not-a-placeholder $S --tenant ok9 --topology full --loopback-origin https://127.0.0.1:12345 --ingress tunnel --domain w.example --dry-run 2>/dev/null || true)
if grep -q "tunnel-token-not-a-placeholder" <<<"$out"; then
  echo "  FAIL: --dry-run printed the live TUNNEL_TOKEN"; fails=$((fails+1))
else
  echo "  ok: --dry-run redacts the tunnel token"
fi

# A --force re-provision must REPLACE the tenant's scripts, not nest a copy inside the old one.
# `cp -r src dst` copies INTO dst when dst exists, so the previous revision's gate scripts kept
# running while the fresh ones sat unused at scripts/scripts/.
FROOT="$(mktemp -d)"
$S --tenant reprov --topology server-only --base-port 21400 --root "$FROOT" >/dev/null 2>&1 || true
if [ -d "$FROOT/reprov/scripts" ]; then
  echo "STALE" > "$FROOT/reprov/scripts/verify-image-revisions.sh"
  $S --tenant reprov --topology server-only --base-port 21400 --root "$FROOT" --force >/dev/null 2>&1 || true
  if [ -d "$FROOT/reprov/scripts/scripts" ]; then
    echo "  FAIL: a --force re-provision nested scripts/scripts inside the tenant"; fails=$((fails+1))
  elif grep -q "^STALE$" "$FROOT/reprov/scripts/verify-image-revisions.sh" 2>/dev/null; then
    echo "  FAIL: a --force re-provision left the previous revision's verify-image-revisions.sh in place"; fails=$((fails+1))
  else
    echo "  ok: --force replaces the tenant's scripts rather than nesting a copy"
  fi
else
  echo "  FAIL: the first provision wrote no scripts directory"; fails=$((fails+1))
fi
rm -rf "$FROOT"

# The public vhost must carry HSTS: only the :80 redirect protects a first request otherwise.
# Captured, not piped into `grep -q`. See the note on the healthcheck assertion
# below: under `pipefail`, a `grep -q` that matches early kills its upstream with
# SIGPIPE and the pipeline reports failure on a successful match.
VHOST="$(bash scripts/render-nginx-vhost.sh w.example 12402 t)"
if grep -q "Strict-Transport-Security" <<<"$VHOST"; then
  echo "  ok: the TLS vhost sends HSTS"
else
  echo "  FAIL: the TLS vhost sends no Strict-Transport-Security"; fails=$((fails+1))
fi

# The compose the provisioner ships must probe the port the server was TOLD to bind.
# A literal port in the server healthcheck made every tenant on a non-default port run
# "unhealthy" forever while answering registrations, and deploy.sh's health wait timed
# out on a working server. Asserted on the trimmed file, which is what a tenant gets.
# `grep -q` EXITS THE INSTANT IT MATCHES. This script sets `pipefail` (line 14),
# so that early exit sends SIGPIPE to `python3` upstream, the pipeline inherits
# its non-zero status, and the `if` takes the FAIL branch ON A SUCCESSFUL MATCH.
#
# It is a race, which is why it passed here, in a Linux container, and against
# the exact file the runner checks out -- and failed on the runner three times.
# The diagnostic below is what settled it: the line was present in the source,
# survived the trim, and was found by a plain `grep -n`, while the `grep -qE`
# in this condition still reported no match.
#
# Capturing first removes the upstream process, so there is nothing to signal.
TRIMMED="$(python3 scripts/trim-compose.py docker-compose.production.yml server \
             | awk '/^  server:/{f=1} f')"
if grep -qE 'nc -z 127\.0\.0\.1 \$\$\{WORKSPACE_BIND_ADDR##\*:\}' <<<"$TRIMMED"; then
  echo "  ok: server healthcheck derives its port from WORKSPACE_BIND_ADDR"
else
  echo "  FAIL: server healthcheck does not derive its port from WORKSPACE_BIND_ADDR"; fails=$((fails+1))
  # Say what was actually seen, because this assertion passes on macOS, in a
  # Linux container, and against the exact file CI checks out -- and still fails
  # on the runner. Every hypothesis available without this output has been
  # tested and refuted: file contents (byte-identical to the API copy), grep
  # implementation (matches under ugrep, BSD grep and GNU grep 3.11), the
  # working directory (the script cd's to the repo root on line 15), and the
  # file being mutated mid-run (unchanged, verified by diff). A guard that only
  # says "no" cannot end that, so it now shows its input.
  echo "  ---- diagnostic ----" >&2
  echo "  pwd: $(pwd)" >&2
  echo "  compose: $(ls -l docker-compose.production.yml 2>&1)" >&2
  echo "  sha256: $(sha256sum docker-compose.production.yml 2>/dev/null || shasum -a 256 docker-compose.production.yml 2>&1)" >&2
  echo "  healthcheck lines in the SOURCE file:" >&2
  grep -n "nc -z" docker-compose.production.yml >&2 || echo "    (none in source)" >&2
  echo "  trim exit: $(python3 scripts/trim-compose.py docker-compose.production.yml server >/dev/null 2>&1; echo $?)" >&2
  echo "  healthcheck lines AFTER trim+awk:" >&2
  python3 scripts/trim-compose.py docker-compose.production.yml server 2>&1 \
    | awk '/^  server:/{f=1} f' | grep -n "nc -z" >&2 || echo "    (none after trim+awk)" >&2
  echo "  --------------------" >&2
fi
if [ "$fails" -ne 0 ]; then echo "FAIL: $fails assertion(s)"; exit 1; fi
echo "provision-tenant: all guards refuse, all valid inputs accepted."
