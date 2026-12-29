#!/usr/bin/env bash
# A connection is accepted from the person the agent runs for: two real users of this machine, and
# the browsers it has.
#
#   two-users.sh <agent binary> <bundled released_page.ts> <results dir>
#
# For a disposable CI machine: it makes a second user at the start and removes it at the end. The
# runner's user runs the agent, on ports picked here. At the end the same second user is served by an
# agent told to take any user's connections, so a refusal is the rule's and not the test's.
#
# A refusal counts only as the agent gives it: the close code or status the client was sent, or the
# agent's own log line for that way in. A client that did not start or could not speak is a failure.
set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "two-users.sh makes a user: run it on a CI machine"; exit 2; }
AGENT="$1"; export RELEASED_PAGE="$2"; OUT="$3"; HERE="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$OUT"
SECOND=citadel-second
MAC=false; [ "$(uname)" = Darwin ] && MAC=true
$MAC && SECOND_HOME="/Users/$SECOND" || SECOND_HOME="/home/$SECOND"
failed=0; checked=0; started=()
say() { echo "$*" | tee -a "$OUT/summary.txt"; }
want() { # want <what> <the answer's beginning, as a pattern> <actual>
  checked=$((checked + 1))
  # shellcheck disable=SC2254 # the pattern is meant
  case "$3" in $2*) say "ok   $1: $3" ;; *) say "FAIL $1: wanted $2, got ${3:-nothing}"; failed=1 ;; esac
}
field() { python3 -c 'import json,sys; v=json.loads(sys.argv[1]); [v:=v.get(k,"") for k in sys.argv[2:]]; print(v)' "$@" 2>/dev/null; }
free_port() { python3 - <<'P'
import socket
while True:
    t=socket.socket(); t.bind(("127.0.0.1",0)); p=t.getsockname()[1]
    u=socket.socket(socket.AF_INET,socket.SOCK_DGRAM)
    try: u.bind(("127.0.0.1",p))
    except OSError: continue
    if p!=12345: print(p); break
P
}
# owner_refusal <agent> <WebSocket|WebTransport>: why the agent refused that way in, from its log.
owner_refusal() {
  local line; line="$(grep -aoE "Local $2 connection REFUSED: [^.]*" "$OUT/agent-$1.log" | sed -n 1p)"; echo "${line:-none}"
}
# left_first <agent> <WebSocket|WebTransport>: whether a caller closed before its owner was looked up,
# which the agent words differently: nobody was turned away.
left_first() { grep -aoE "Local $2 connection not served: [^.]*\. It came from port [0-9]+" "$OUT/agent-$1.log" | sed -n 1p; }
# no_common_kx <agent>: whether a browser reached it that offers no key exchange the agent takes.
no_common_kx() { grep -aq NoKxGroupsInCommon "$OUT/agent-$1.log" && echo seen || echo none; }
NOT_THEIRS="Local * connection REFUSED: it "; PAGE_TOLD="refused in * ms: close 4410"
# shellcheck source=scripts/lib/pq-handshake.sh
. "$HERE/../lib/pq-handshake.sh"
# With an environment of their own: a CI image's names the first user's folders (XDG_CONFIG_HOME, in
# /etc/environment), where Firefox finds no profile it may use. On macOS in their own launchd domain
# too, without which macOS 15's Firefox ends as it starts.
as_second() {
  local as=(sudo -n -u "$SECOND" env -i HOME="$SECOND_HOME" USER="$SECOND" PATH="$PATH")
  $MAC && as=(sudo -n launchctl asuser "$(id -u "$SECOND")" "${as[@]}")
  (cd / && "${as[@]}" "$@")
}
ways_as_second() { as_second "$WAYS_PY" "$SHARED/ways.py" "$PORT" "$1" "$SHARED/pq-handshake"; }
make_second() {
  if $MAC; then sudo sysadminctl -addUser "$SECOND" -password "$(uuidgen)" -home "$SECOND_HOME" && sudo createhomedir -c -u "$SECOND" >/dev/null
  else sudo useradd --create-home --home-dir "$SECOND_HOME" "$SECOND"; fi
}
# shellcheck disable=SC2329 # run by the trap below
clean_up() {
  for p in "${started[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
  sudo pkill -u "$SECOND" 2>/dev/null; sleep 1
  if $MAC; then sudo sysadminctl -deleteUser "$SECOND" 2>/dev/null; else sudo userdel --remove "$SECOND" 2>/dev/null; fi
  [ -n "${SHARED:-}" ] && rm -rf "$SHARED"
}
trap clean_up EXIT

make_second || { say "FAIL could not make a second user"; exit 1; }
[ "$(as_second id -u)" != "$(id -u)" ] || { say "FAIL the second user is the first"; exit 1; }
# Under /tmp: macOS's own temporary directory is closed to every other user.
SHARED="$(mktemp -d /tmp/two-users.XXXXXX)"; chmod 755 "$SHARED"
install -m 644 "$HERE/ways.py" "$SHARED/ways.py"; install -m 755 "$PQ_HANDSHAKE" "$SHARED/pq-handshake"
ways() { "$WAYS_PY" "$SHARED/ways.py" "$PORT" "$1" "$SHARED/pq-handshake"; }
PAGE="$(free_port)"; mkdir "$SHARED/page"; echo '<!doctype html><title>page</title>' > "$SHARED/page/index.html"
python3 -m http.server "$PAGE" --bind 127.0.0.1 --directory "$SHARED/page" >/dev/null 2>&1 & started+=($!)
ORIGIN="http://localhost:$PAGE"

# Whether something holds the port, without a connection: the agent would log one that leaves at once.
is_taken() { ! python3 -c 'import socket,sys; socket.socket().bind(("127.0.0.1",int(sys.argv[1])))' "$1" 2>/dev/null; }
# start_agent <name> [extra arguments]: sets PORT and LINK.
start_agent() {
  local name="$1"; shift; PORT="$(free_port)"; local data="$SHARED/$name"; mkdir -m 700 "$data"
  INTERNAL_SERVICE_ALLOWED_ORIGINS="$ORIGIN" INTERNAL_SERVICE_TENANT_HOST_SUFFIX=.work.avarok.net \
  INTERNAL_SERVICE_STUN_SERVERS="stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302" \
  INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS=900 INTERNAL_SERVICE_WEBTRANSPORT=off \
  INTERNAL_SERVICE_DIRECT_PATH="probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000" \
    "$AGENT" --bind "127.0.0.1:$PORT" --backend filesystem --data-dir "$data" "$@" > "$OUT/agent-$name.log" 2>&1 &
  started+=($!); LINK="$data/loopback-wt/link"
  for _ in $(seq 60); do [ -f "$LINK" ] && is_taken "$PORT" && return 0; sleep 1; done
  say "FAIL the $name agent did not start"; tail -20 "$OUT/agent-$name.log"; exit 1
}
# with_driver <first|second> <chrome|firefox|safari>: sets DRIVER.
with_driver() {
  local p; p="$(free_port)"; DRIVER="http://127.0.0.1:$p"; local cmd
  case "$2" in
    chrome) cmd=("$(command -v chromedriver || echo "$CHROMEWEBDRIVER/chromedriver")" "--port=$p") ;;
    firefox) cmd=("$(command -v geckodriver || echo "$GECKOWEBDRIVER/geckodriver")" --port "$p") ;;
    safari) cmd=(safaridriver -p "$p") ;;
  esac
  if [ "$1" = second ]; then as_second "${cmd[@]}" > "$OUT/driver-$1-$2.log" 2>&1 &
  else "${cmd[@]}" > "$OUT/driver-$1-$2.log" 2>&1 & fi
  DRIVER_PID=$!; started+=("$DRIVER_PID")
  for _ in $(seq 30); do nc -z 127.0.0.1 "$p" 2>/dev/null && return 0; sleep 1; done
  say "note $2's driver has no port after 30 s. The drivers running:"
  pgrep -fl 'chromedriver|geckodriver|safaridriver' | cut -c1-200 | sed 's/^/     /' | tee -a "$OUT/summary.txt"; return 1
}
# The next browser's driver starts once this one is gone, so no two of one browser's run side by side.
end_driver() {
  kill "$DRIVER_PID" 2>/dev/null
  for _ in $(seq 20); do kill -0 "$DRIVER_PID" 2>/dev/null || return 0; sleep 1; done
  say "note the driver $DRIVER_PID did not end in 20 s and was killed"; kill -9 "$DRIVER_PID" 2>/dev/null; wait "$DRIVER_PID" 2>/dev/null
}
# browse <first|second> <browser> [ways|page]: sets SEEN to the page's own account of each way in.
browse() {
  SEEN=""; with_driver "$1" "$2" || { say "FAIL $2's driver did not start for the $1 user"; failed=1; return; }
  SEEN="$(node "$HERE/browse.mjs" "${3:-ways}" "$DRIVER" "$2" "$ORIGIN/" "$PORT" "$LINK" 2>"$OUT/browse-$1-$2-${3:-ways}.err")"
  echo "$1 $SEEN" >> "$OUT/browsers.jsonl"; end_driver
  [ -n "$SEEN" ] || said_nothing "$1" "$2" "${3:-ways}"
}
# What the browser and its driver printed, for a browser that gave no result.
said_nothing() {
  say "note $2 gave the $1 user no result ($3). It and its driver said:"
  grep -h . "$OUT/browse-$1-$2-$3.err" "$OUT/driver-$1-$2.log" | cut -c1-300 | tail -n 30 | sed 's/^/     /' | tee -a "$OUT/summary.txt"
}

# Safari's key exchange is the system's: on macOS 15 it offers none that is post-quantum.
CLASSICAL_SAFARI=false; $MAC && [ "$(sw_vers -productVersion | cut -d. -f1)" -lt 26 ] && CLASSICAL_SAFARI=true
BROWSERS=(chrome firefox); $MAC && BROWSERS+=(safari) && sudo safaridriver --enable
$MAC && WAYS_PY=/usr/bin/python3 || WAYS_PY="$(command -v python3)"

classical_safari() {
  want "browsers without a post-quantum key exchange before Safari" none "$(no_common_kx ships)"
  browse first safari; local v; v="$(field "$SEEN" version)"
  want "first user, safari $v, bridge" "refused in * ms: close 1006" "$(field "$SEEN" result bridge)"
  want "first user, safari $v, webtransport" "refused in " "$(field "$SEEN" result webtransport)"
  want "the agent's log on Safari's key exchange" seen "$(no_common_kx ships)"
  browse first safari page
  want "first user, safari, the page connects to nothing" None "$(field "$SEEN" result winner)"
}

say "== $(uname -sr)"
# A machine's first Safari takes about as long to start as its driver allows (30 s), and the next one
# seconds. So it is started once here, before there is an agent; every check of it comes later.
if $MAC && with_driver first safari; then
  if node "$HERE/browse.mjs" trace "$DRIVER" safari "$ORIGIN/" >/dev/null 2>"$OUT/browse-first-start.err"; then say "note Safari has started once"
  else say "note Safari's first start: $(grep -m1 Error: "$OUT/browse-first-start.err" | cut -c1-200)"; fi
  end_driver
fi
start_agent ships
first="$(ways "$ORIGIN")"
for way in native bridge; do want "first user, $way" served "$(field "$first" $way)"; done
for b in "${BROWSERS[@]}"; do
  if [ "$b" = safari ] && $CLASSICAL_SAFARI; then classical_safari; continue; fi
  browse first "$b"; v="$(field "$SEEN" version)"
  want "first user, $b $v, bridge" served "$(field "$SEEN" result bridge)"
  # The agent takes only a post-quantum key exchange, which Chrome's WebTransport may not offer.
  if [ "$b" = chrome ]; then say "note chrome, webtransport: $(field "$SEEN" result webtransport)"
  else want "first user, $b $v, webtransport" served "$(field "$SEEN" result webtransport)"; fi
  # The page's own released code, with the certificate hash already in its store.
  browse first "$b" page
  want "first user, $b, the page connects" installed-agent "$(field "$SEEN" result winner)"
done
# browse.mjs also dials the native path from its page, which the agent refuses to every page by its
# Origin and logs as a handshake. That line is not this rule's; the page's own code never dials it.
for way in WebSocket WebTransport; do
  want "the owner rule's $way refusals while only the first user connected" none "$(owner_refusal ships $way)"
  left="$(left_first ships "$way")"; [ -z "$left" ] || say "note $left"
done

second="$(ways_as_second "$ORIGIN")"
want "second user, native" "refused: closed" "$(field "$second" native)"
want "second user, bridge" "refused: close 4410" "$(field "$second" bridge)"
want "the agent's log on the second user's WebSocket" "$NOT_THEIRS" "$(owner_refusal ships WebSocket)"
want "the owner rule's WebTransport refusals before the second user's browser" none "$(owner_refusal ships WebTransport)"
browse second firefox
want "second user, firefox, bridge" "$PAGE_TOLD" "$(field "$SEEN" result bridge)"
want "second user, firefox, webtransport" "refused in " "$(field "$SEEN" result webtransport)"
want "the agent's log on the second user's WebTransport" "$NOT_THEIRS" "$(owner_refusal ships WebTransport)"

# For the record, never a check: what a browser agrees with the hosted page's own site.
trace_of() {
  local seen=""; with_driver first "$1" && seen="$(node "$HERE/browse.mjs" trace "$DRIVER" "$1" https://work.avarok.net/cdn-cgi/trace 2>/dev/null)"
  end_driver
  if [ -n "$seen" ]; then say "note $1 with work.avarok.net: kex=$(field "$seen" kex) tls=$(field "$seen" tls)"
  else say "note $1 with work.avarok.net: not reached"; fi
}
if $MAC; then for b in chrome safari; do trace_of "$b"; done; fi

say "== the first user asks for the strict rule"
start_agent strict --connection-owner same-user-strict
browse first firefox
want "strict, first user, firefox, bridge" served "$(field "$SEEN" result bridge)"
if $MAC; then wt="refused in "; why="$NOT_THEIRS"; else wt=served; why=none; fi
want "strict, first user, firefox, webtransport" "$wt" "$(field "$SEEN" result webtransport)"
want "strict, the agent's log on it" "$why" "$(owner_refusal strict WebTransport)"

say "== an agent told to take any user's connections"
start_agent any-user --connection-owner any-user
second="$(ways_as_second "$ORIGIN")"
for way in native bridge; do want "any-user, second user, $way" served "$(field "$second" $way)"; done
browse second firefox
for way in webtransport bridge; do want "any-user, second user, firefox, $way" served "$(field "$SEEN" result $way)"; done
# The client that was just served, from another page.
wrong="$(ways_as_second https://elsewhere.example)"
want "any-user still refuses another origin" "refused: HTTP/1.1 403" "$(field "$wrong" bridge)"

# Safari, on macOS only, is three of them, and five where it is refused. A check that did not run is
# a failure.
expected=24; $MAC && expected=27; $CLASSICAL_SAFARI && expected=29
[ "$checked" -eq "$expected" ] || { say "FAIL $checked checks ran, not $expected"; failed=1; }
say "$checked checks, failed: $failed"
exit $failed
