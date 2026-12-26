#!/usr/bin/env bash
# A connection is accepted from the person the agent runs for: two real users of this machine, and
# the browsers it has.
#
#   two-users.sh <agent binary> <bundled released_page.ts> <results dir>
#
# For a disposable CI machine: it makes a second user at the start and removes it at the end. The
# runner's user runs the agent, on ports picked here. At the end the same second user is served by an
# agent told to take any user's connections, so a refusal is the rule's and not the test's.
set -uo pipefail
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "two-users.sh makes a user: run it on a CI machine"; exit 2; }
AGENT="$1"; export RELEASED_PAGE="$2"; OUT="$3"; HERE="$(cd "$(dirname "$0")" && pwd)"; mkdir -p "$OUT"
SECOND=citadel-second
MAC=false; [ "$(uname)" = Darwin ] && MAC=true
failed=0; checked=0; started=()
say() { echo "$*" | tee -a "$OUT/summary.txt"; }
want() { # want <what> <served|refused|...> <actual>
  checked=$((checked + 1))
  case "$3" in "$2"*) say "ok   $1: $3" ;; *) say "FAIL $1: wanted $2, got ${3:-nothing}"; failed=1 ;; esac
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
as_second() { (cd / && sudo -n -u "$SECOND" -H "$@"); }
make_second() {
  if $MAC; then sudo sysadminctl -addUser "$SECOND" -password "$(uuidgen)" -home "/Users/$SECOND" && sudo createhomedir -c -u "$SECOND" >/dev/null
  else sudo useradd --create-home "$SECOND"; fi
}
# shellcheck disable=SC2329 # run by the trap below
clean_up() {
  for p in "${started[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
  sudo pkill -u "$SECOND" 2>/dev/null; sleep 1
  if $MAC; then sudo sysadminctl -deleteUser "$SECOND" 2>/dev/null; else sudo userdel --remove "$SECOND" 2>/dev/null; fi
}
trap clean_up EXIT

make_second || { say "FAIL could not make a second user"; exit 1; }
[ "$(as_second id -u)" != "$(id -u)" ] || { say "FAIL the second user is the first"; exit 1; }
SHARED="$(mktemp -d)"; chmod 755 "$SHARED"; cp "$HERE"/*.py "$SHARED"; chmod 644 "$SHARED"/*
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
  for _ in $(seq 30); do nc -z 127.0.0.1 "$p" 2>/dev/null && return 0; sleep 1; done; return 1
}
# browse <first|second> <browser> [ways|page]: sets SEEN to the page's own account of each way in.
browse() {
  SEEN=""; with_driver "$1" "$2" || { say "FAIL $2's driver did not start for the $1 user"; failed=1; return; }
  SEEN="$(node "$HERE/browse.mjs" "${3:-ways}" "$DRIVER" "$2" "$ORIGIN/" "$PORT" "$LINK" 2>"$OUT/browse-$1-$2-${3:-ways}.err")"
  echo "$1 $SEEN" >> "$OUT/browsers.jsonl"; kill "$DRIVER_PID" 2>/dev/null
}

BROWSERS=(chrome firefox); $MAC && BROWSERS+=(safari) && sudo safaridriver --enable
$MAC && WAYS_PY=/usr/bin/python3 || WAYS_PY="$(command -v python3)"

say "== $(uname -sr)"
start_agent ships
first="$(python3 "$HERE/ways.py" "$PORT" "$ORIGIN")"
for way in native bridge; do want "first user, $way" served "$(field "$first" $way)"; done
for b in "${BROWSERS[@]}"; do
  browse first "$b"; v="$(field "$SEEN" version)"
  want "first user, $b $v, bridge" served "$(field "$SEEN" result bridge)"
  # The agent takes only a post-quantum key exchange, which Chrome's WebTransport may not offer.
  if [ "$b" = chrome ]; then say "note chrome, webtransport: $(field "$SEEN" result webtransport)"
  else want "first user, $b $v, webtransport" served "$(field "$SEEN" result webtransport)"; fi
  # The page's own released code, with the certificate hash already in its store.
  browse first "$b" page
  want "first user, $b, the page connects" installed-agent "$(field "$SEEN" result winner)"
done
want "refusals while only the first user connected" none "$(grep -aq REFUSED "$OUT/agent-ships.log" && echo some || echo none)"

second="$(as_second "$WAYS_PY" "$SHARED/ways.py" "$PORT" "$ORIGIN")"
for way in native bridge; do want "second user, $way" refused "$(field "$second" $way)"; done
browse second firefox
for way in webtransport bridge; do want "second user, firefox, $way" refused "$(field "$SEEN" result $way)"; done
want "refusals once the second user connected" some "$(grep -aq REFUSED "$OUT/agent-ships.log" && echo some || echo none)"

say "== the first user asks for the strict rule"
start_agent strict --connection-owner same-user-strict
browse first firefox
want "strict, first user, firefox, bridge" served "$(field "$SEEN" result bridge)"
$MAC && wt=refused || wt=served
want "strict, first user, firefox, webtransport" "$wt" "$(field "$SEEN" result webtransport)"

say "== an agent told to take any user's connections"
start_agent any-user --connection-owner any-user
second="$(as_second "$WAYS_PY" "$SHARED/ways.py" "$PORT" "$ORIGIN")"
for way in native bridge; do want "any-user, second user, $way" served "$(field "$second" $way)"; done
browse second firefox
for way in webtransport bridge; do want "any-user, second user, firefox, $way" served "$(field "$SEEN" result $way)"; done
wrong="$(as_second "$WAYS_PY" "$SHARED/ways.py" "$PORT" https://elsewhere.example)"
want "any-user still refuses another origin" refused "$(field "$wrong" bridge)"

# Safari, on macOS only, is three of them. A check that did not run is a failure.
expected=$($MAC && echo 23 || echo 20)
[ "$checked" -eq "$expected" ] || { say "FAIL $checked checks ran, not $expected"; failed=1; }
say "$checked checks, failed: $failed"
exit $failed
