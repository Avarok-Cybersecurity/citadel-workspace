#!/usr/bin/env bash
#
# Integration test for deploy.sh's service selection AND the restart guards.
#
# WHY THIS EXISTS RATHER THAN JUST TESTING THE SELECTOR
#
# scripts/select-deploy-services.sh is unit-tested, but that only proves the *list* is right.
# The defect this guards against lives one layer down: an unconditional
# `up -d --no-deps ui` on a deployment that has no ui service. That aborts AFTER the server
# has already been swapped to its new image - a half-applied deploy, which is the single
# outcome deploy.sh's ordering exists to prevent. A selector-only test passes happily while
# that bug is reintroduced.
#
# So this runs the REAL deploy.sh end to end against fixture compose files, with `docker`
# replaced by a recording stub on PATH, and asserts what deploy.sh actually *did*: which
# services it pulled, which it restarted, and - the point - that it never touched a service
# the compose file does not declare.
#
# The stub records every invocation to $CALLS. Nothing real is pulled, started or restarted.
#
# Usage: scripts/test-deploy-services.sh        (from the repo root)

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

fail() { echo "::error::$*"; exit 1; }
pass_count=0

# ---------------------------------------------------------------------------
# The docker stub. Answers only what deploy.sh actually asks for, and records
# every call so the assertions can inspect them.
# ---------------------------------------------------------------------------
make_stub() {
  mkdir -p "$WORK/bin"
  cat > "$WORK/bin/docker" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$CALLS"

# `compose -f <file> <subcommand> ...` - find the subcommand after the -f pair.
if [ "${1:-}" = "compose" ]; then
  shift
  file=""
  while [ $# -gt 0 ]; do
    case "$1" in
      -f) file="$2"; shift 2 ;;
      --profile) shift 2 ;;
      *) break ;;
    esac
  done
  sub="${1:-}"; shift || true
  case "$sub" in
    config)
      if [ "${1:-}" = "--services" ]; then
        # Service names are the top-level keys under `services:`.
        awk '/^services:/{f=1;next} f&&/^[a-z]/{exit} f&&/^  [a-zA-Z0-9_-]+:/{gsub(/[ :]/,"");print}' "$file"
      else
        # `config --format json` - emit just what deploy.sh reads: .services[x].image
        printf '{"name":"stubproj","services":{'
        first=1
        for s in $(awk '/^services:/{f=1;next} f&&/^[a-z]/{exit} f&&/^  [a-zA-Z0-9_-]+:/{gsub(/[ :]/,"");print}' "$file"); do
          [ $first -eq 0 ] && printf ','
          printf '"%s":{"image":"ghcr.io/avarok-cybersecurity/citadel-workspace-%s:latest"}' "$s" "$s"
          first=0
        done
        printf '}}'
      fi
      ;;
    ps)
      # deploy.sh's wait_for_port reads .State/.Health from the first entry.
      printf '{"Name":"stub","State":"running","Health":"healthy"}\n'
      ;;
    pull|up|logs|down) : ;;
    *) : ;;
  esac
  exit 0
fi

# `docker ps -q --filter label=...project=X --filter label=...service=Y` - deploy.sh's check for
# services this compose file dropped that are still running. $PREEXISTING lists the services a
# PREVIOUS deploy left RUNNING containers for, so a case can model "full stack already running" and
# assert what a slimmed redeploy does about it. $PREEXISTING_ONEOFF models a `docker compose run`
# job, which carries the same project+service labels and is excluded only by oneoff=False.
#
# $PREEXISTING_EXITED and $PREEXISTING_LATENT model leftovers that are not serving right now. Real
# `docker ps` hides those unless `-a` is passed, so the stub keys off the flag rather than ignoring
# it - a deploy that queried only running containers would never see them, which is the regression
# the latent case below is built to catch.
#
# The two differ only in restart policy, which `docker inspect` reports: EXITED is
# `unless-stopped` and stays down, LATENT is `always` and comes back the next time the daemon
# starts. That distinction is the whole point of inspecting rather than trusting the state.
if [ "${1:-}" = "ps" ]; then
  svc=""; want_service_only=0; want_all=0; by_id=""
  for a in "$@"; do
    case "$a" in
      -a|-aq|-qa|--all) want_all=1 ;;
      *com.docker.compose.service=*) svc="${a##*=}" ;;
      *com.docker.compose.oneoff=False) want_service_only=1 ;;
      id=*) by_id="${a#id=}" ;;
    esac
  done
  # `ps -aq --filter id=X` is deploy.sh re-checking whether a container it failed to inspect is
  # still there. $PS_ID_FAILS models the daemon refusing that question too - the likely case, since
  # whatever broke `docker inspect` usually breaks this as well. Nothing in these fixtures removes
  # containers mid-run, so otherwise it still exists.
  if [ -n "$by_id" ]; then
    if [ -n "${PS_ID_FAILS:-}" ]; then exit 1; fi
    echo "$by_id"; exit 0
  fi
  case " ${PREEXISTING:-} " in *" $svc "*) echo "cid-$svc" ;; esac
  # Real `docker ps` lists paused and restarting containers WITHOUT -a: both are still holding
  # their published ports, so they belong with the running ones, not with the exited ones.
  case " ${PREEXISTING_PAUSED:-} " in *" $svc "*) echo "cid-paused-$svc" ;; esac
  if [ "$want_all" = "1" ]; then
    case " ${PREEXISTING_EXITED:-} " in *" $svc "*) echo "cid-exited-$svc" ;; esac
    case " ${PREEXISTING_LATENT:-} " in *" $svc "*) echo "cid-latent-$svc" ;; esac
  fi
  if [ "$want_service_only" = "0" ]; then
    case " ${PREEXISTING_ONEOFF:-} " in *" $svc "*) echo "cid-oneoff-$svc" ;; esac
  fi
  exit 0
fi

# `docker inspect -f '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' <cid>` - how deploy.sh
# tells a leftover that is merely dead from one that is waiting for the next daemon start.
if [ "${1:-}" = "inspect" ]; then
  for cid; do :; done   # last argument
  # $INSPECT_FAILS models a container docker will list but not describe. deploy.sh must refuse on
  # it rather than assume it is harmless, so the harness needs a way to produce one.
  case " ${INSPECT_FAILS:-} " in *" $cid "*) exit 1 ;; esac
  case "$cid" in
    cid-exited-*) echo "exited unless-stopped" ;;
    cid-paused-*) echo "paused unless-stopped" ;;
    cid-latent-*) echo "exited always" ;;
    *)            echo "running unless-stopped" ;;
  esac
  exit 0
fi

# verify-image-revisions.sh calls `docker image inspect --format ... <ref>`
if [ "${1:-}" = "image" ] && [ "${2:-}" = "inspect" ]; then
  for ref; do :; done   # last argument: the image reference
  case " ${IMAGE_INSPECT_FAILS:-} " in *" $ref "*) exit 1 ;; esac
  echo "testrevision0000"
  exit 0
fi
exit 0
STUB
  chmod +x "$WORK/bin/docker"
}

# ---------------------------------------------------------------------------
# Fixtures: minimal compose files with only the services under test. Written by
# hand (not derived from the production file) so the stub's simple parser is
# sufficient and the test states its inputs explicitly.
# ---------------------------------------------------------------------------
write_fixture() { # <path> <service>...
  local path="$1"; shift
  {
    echo "services:"
    for s in "$@"; do
      echo "  $s:"
      echo "    image: ghcr.io/avarok-cybersecurity/citadel-workspace-$s:latest"
    done
  } > "$path"
}

run_deploy() { # <name> <service>...
  local name="$1"; shift
  local dir="$WORK/$name"
  mkdir -p "$dir/scripts"
  write_fixture "$dir/docker-compose.production.yml" "$@"
  # The whole scripts/ directory, as provision-tenant.sh gives a real tenant. A hand-picked
  # list broke the day deploy.sh gained a helper (scripts/load-dotenv.sh) the list did not name.
  cp -R "$REPO_ROOT/scripts/." "$dir/scripts/"
  cp "$REPO_ROOT/deploy.sh" "$dir/deploy.sh"
  # deploy.sh requires a .env with a real master password.
  # The .env a real tenant has. Origins are required whenever internal-service is
  # deployed, so every fixture carries them unless a case says otherwise (NO_ORIGINS=1
  # for the server-only case that must succeed without them). CI exports the variable in
  # its own environment; deploy.sh is run with it unset below so the FILE is what is tested.
  {
    [ -n "${NO_MASTER_PW:-}" ] || printf 'WORKSPACE_MASTER_PASSWORD=test-password-not-a-placeholder\n'
    [ -n "${NO_ORIGINS:-}" ] || printf 'INTERNAL_SERVICE_ALLOWED_ORIGINS=https://tenant.example\n'
    # The agent's other required setting, under the same rule (NO_STUN=1 for the case that
    # proves deploy.sh refuses without it).
    [ -n "${NO_STUN:-}" ] || printf 'INTERNAL_SERVICE_STUN_SERVERS=stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302\n'
    # And the identity's unlock idle (NO_IDENTITY=1 for the refusal).
    [ -n "${NO_IDENTITY:-}" ] || printf 'INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS=900\n'
    # And the direct-path policy (NO_DIRECT_PATH=1 for the refusal).
    [ -n "${NO_DIRECT_PATH:-}" ] || printf 'INTERNAL_SERVICE_DIRECT_PATH=probe_interval_ms=2000,probe_timeout_ms=10000,ack_timeout_ms=10000\n'
    # Required whenever a `ui` service is deployed, for the same reason as the
    # origins above: with the /ws proxy off, an empty value ships a page that
    # loads and can reach no agent. NO_LOOPBACK=1 for the case that proves
    # deploy.sh refuses without it.
    [ -n "${NO_LOOPBACK:-}" ] || printf 'LOOPBACK_AGENT_ORIGIN=wss://local.tenant.example:12345\n'
    [ -z "${BIND_PORT:-}" ] || printf 'WORKSPACE_BIND_ADDR=0.0.0.0:%s\n' "$BIND_PORT"
  } > "$dir/.env"
  export CALLS="$dir/calls.txt"
  export PREEXISTING="${PREEXISTING:-}"
  export PREEXISTING_ONEOFF="${PREEXISTING_ONEOFF:-}"
  export PREEXISTING_EXITED="${PREEXISTING_EXITED:-}"
  export PREEXISTING_LATENT="${PREEXISTING_LATENT:-}"
  export PREEXISTING_PAUSED="${PREEXISTING_PAUSED:-}"
  export INSPECT_FAILS="${INSPECT_FAILS:-}"
  export IMAGE_INSPECT_FAILS="${IMAGE_INSPECT_FAILS:-}"
  export PS_ID_FAILS="${PS_ID_FAILS:-}"
  : > "$CALLS"
  # --no-pull skips step 1 (git pull); the fixture dir is deliberately not a git repo, and the
  # git step is not what is under test here.
  #
  # The status is RECORDED rather than discarded. Asserting only on the recorded docker calls
  # would let a deploy that makes every expected call and then dies in a later step pass the
  # whole suite - "it called the right things" is not the same claim as "it completed", and this
  # test exists to make the second one.
  #
  # HOME is redirected into the fixture so the project lock deploy.sh takes lands here rather than
  # in the real user's runtime directory - otherwise the suite would contend with an actual deploy
  # on the same machine, and leave files behind outside its own workspace.
  local status=0
  if [ -n "${HOLD_CHECKOUT:-}" ]; then
    # Model a deploy already running from this same checkout: hold the directory's own lock. The
    # second run must refuse before its git step, not after mutating the shared working tree.
    exec 7<"$dir"
    flock -n 7 || fail "test harness could not take the checkout lock it is meant to hold"
  fi
  if [ -n "${HOLD_LOCK:-}" ]; then
    # Model a deploy of the same project already in flight: hold its lock across the run. The
    # second deploy must refuse instead of interleaving with the first.
    mkdir -p "$dir/.cache/citadel-deploy"
    exec 8>"$dir/.cache/citadel-deploy/stubproj.lock"
    flock -n 8 || fail "test harness could not take the lock it is meant to hold"
  fi
  ( cd "$dir" && HOME="$dir" PATH="$WORK/bin:$PATH" \
      env -u INTERNAL_SERVICE_ALLOWED_ORIGINS -u INTERNAL_SERVICE_STUN_SERVERS \
        -u INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS -u INTERNAL_SERVICE_DIRECT_PATH \
        bash ./deploy.sh --no-pull ${DEPLOY_ARGS:-} >"$dir/out.txt" 2>&1 ) || status=$?
  [ -n "${HOLD_LOCK:-}" ] && exec 8>&-
  [ -n "${HOLD_CHECKOUT:-}" ] && exec 7<&-
  echo "$status" > "$dir/status.txt"
  echo "$dir"
}

assert_succeeded() { # <dir>
  local got; got=$(cat "$1/status.txt")
  [ "$got" = "0" ] || fail "deploy.sh exited $got, expected 0. Output:
$(cat "$1/out.txt")"
}

assert_failed() { # <dir>
  local got; got=$(cat "$1/status.txt")
  [ "$got" != "0" ] || fail "deploy.sh exited 0 on a compose file it must reject (see $1/out.txt)"
}

assert_pulled() { # <dir> <expected space-separated>
  local got
  # `|| true` on each stage: a non-matching grep exits 1, which under `set -e` would abort the
  # whole run silently instead of reporting which assertion failed.
  got=$(grep -E '^compose .* pull ' "$1/calls.txt" 2>/dev/null | head -1 | sed 's/.* pull //' || true)
  [ "$got" = "$2" ] || fail "pull was [$got], expected [$2] (see $1/out.txt)"
}

assert_restarted() { # <dir> <service>...
  local dir="$1"; shift
  local got
  got=$(grep -oE 'up -d --no-deps [a-z-]+' "$dir/calls.txt" 2>/dev/null | awk '{print $NF}' | tr '\n' ' ' | sed 's/ $//' || true)
  [ "$got" = "$*" ] || fail "restarts were [$got], expected [$*] (see $dir/out.txt)"
}

assert_never_mentions() { # <dir> <service>
  if grep -qE "up -d --no-deps $2\b" "$1/calls.txt"; then
    fail "deploy.sh tried to restart '$2', which this compose file does not declare - that is the half-applied deploy this guard exists to prevent"
  fi
}

echo "== deploy.sh service-selection integration test =="
make_stub

# --- full stack -------------------------------------------------------------
d=$(run_deploy full server internal-service ui)
assert_succeeded "$d"
assert_pulled "$d" "server internal-service ui"
assert_restarted "$d" server internal-service ui
echo "  full        -> pulled and restarted all three"; pass_count=$((pass_count+1))

# --- server only: the documented slimmed deployment --------------------------
d=$(run_deploy server-only server)
assert_succeeded "$d"
assert_pulled "$d" "server"
assert_restarted "$d" server
assert_never_mentions "$d" ui
assert_never_mentions "$d" internal-service
echo "  server-only -> completed; pulled/restarted server only, never touched ui or internal-service"; pass_count=$((pass_count+1))

# --- server + ui ------------------------------------------------------------
d=$(run_deploy server-ui server ui)
assert_succeeded "$d"
assert_pulled "$d" "server ui"
assert_restarted "$d" server ui
assert_never_mentions "$d" internal-service
echo "  server-ui   -> never touched internal-service"; pass_count=$((pass_count+1))

# --- server + internal-service ----------------------------------------------
d=$(run_deploy server-is server internal-service)
assert_succeeded "$d"
assert_pulled "$d" "server internal-service"
assert_restarted "$d" server internal-service
assert_never_mentions "$d" ui
echo "  server-is   -> never touched ui"; pass_count=$((pass_count+1))

# --local-images: no registry contact, and a missing image still stops the deploy
# before anything is restarted. The second case is the control for the first: if
# the revision gate stopped inspecting, or ran after `up`, it goes red.
d=$(DEPLOY_ARGS=--local-images run_deploy local-images server)
assert_succeeded "$d"
if grep -qE '^compose .* pull ' "$d/calls.txt"; then
  fail "--local-images still ran 'compose pull' (see $d/out.txt)"
fi
grep -qE '^image inspect .*citadel-workspace-server' "$d/calls.txt" \
  || fail "--local-images skipped the pull but never inspected the image it is about to run (see $d/out.txt)"
assert_restarted "$d" server
echo "  local-images -> no pull; inspected and restarted server"; pass_count=$((pass_count+1))

d=$(DEPLOY_ARGS=--local-images IMAGE_INSPECT_FAILS="ghcr.io/avarok-cybersecurity/citadel-workspace-server:latest" run_deploy local-images-missing server)
assert_failed "$d"
if grep -qE 'up -d' "$d/calls.txt"; then
  fail "--local-images with a missing image still ran 'up -d' - the gate must stop it first (see $d/out.txt)"
fi
echo "  local-images -> a missing image aborts before any restart (control)"; pass_count=$((pass_count+1))

# A .env WITHOUT INTERNAL_SERVICE_ALLOWED_ORIGINS (the harness never writes one) on a
# server-only deploy must succeed. It used to die silently after the banner: grep found
# no key, pipefail made the pipeline fail, set -e exited. CI exported the variable in
# its environment, so deploy.sh never reached the file read there and this was never
# measured. The harness now runs deploy.sh with the variable unset, always.
d=$(NO_ORIGINS=1 run_deploy no-origins-key server)
assert_succeeded "$d"
assert_restarted "$d" server
echo "  no-origins  -> a .env without the origins key deploys server-only (was a silent exit)"; pass_count=$((pass_count+1))

# A .env without the master password must be refused WITH the message that says so.
# The read had the same shape as the origins one: grep exit 1, pipefail, set -e, and
# the deploy died before the "unset" branch could speak. An operator got a banner and
# exit 1, and nothing to act on.
d=$(NO_MASTER_PW=1 run_deploy no-master-password server)
assert_failed "$d"
grep -q "WORKSPACE_MASTER_PASSWORD is unset" "$d/out.txt" \
  || fail "a .env without the master password was refused without saying why (see $d/out.txt)"
echo "  no-master   -> refused, and says so (was a silent exit)"; pass_count=$((pass_count+1))

# A deployment that serves the UI must not go out without a loopback agent origin.
# With the /ws proxy off -- which is what a publicly-served UI does, deliberately --
# an empty value ships an empty agent meta tag and a `connect-src 'self'` that
# forbids the agent: the page loads, looks entirely correct, and can open no socket
# at all. Nothing in the image can catch it, because empty is RIGHT for a local
# deployment where the proxy is on.
d=$(NO_LOOPBACK=1 run_deploy no-loopback-origin server ui)
assert_failed "$d"
grep -q "LOOPBACK_AGENT_ORIGIN is unset" "$d/out.txt" \
  || fail "a ui deployment without LOOPBACK_AGENT_ORIGIN was not refused with a reason (see $d/out.txt)"
echo "  no-loopback -> a ui deploy without an agent origin is refused"; pass_count=$((pass_count+1))

# ...and a server-only tenant is never interrogated about a UI it does not serve.
d=$(NO_LOOPBACK=1 run_deploy no-loopback-server-only server)
assert_succeeded "$d"
echo "  no-loopback -> server-only is not asked for one"; pass_count=$((pass_count+1))

# The agent refuses to start without its STUN servers, but only once its new container is
# up. deploy.sh must refuse first, naming the key, and only
# when the agent is deployed: a server-only tenant runs no agent to configure.
d=$(NO_STUN=1 run_deploy no-stun server internal-service)
assert_failed "$d"
grep -q "INTERNAL_SERVICE_STUN_SERVERS is unset" "$d/out.txt" \
  || fail "an agent deployment without STUN servers was not refused with a reason (see $d/out.txt)"
grep -qE 'up -d' "$d/calls.txt" && fail "the STUN refusal came after a restart (see $d/out.txt)"
echo "  no-stun     -> an agent deploy without STUN servers is refused"; pass_count=$((pass_count+1))

# The same for how long the portable identity stays unlocked.
d=$(NO_IDENTITY=1 run_deploy no-identity server internal-service)
assert_failed "$d"
grep -q "INTERNAL_SERVICE_IDENTITY_UNLOCK_IDLE_SECS is unset" "$d/out.txt" \
  || fail "an agent deployment without the identity's unlock idle was not refused with a reason (see $d/out.txt)"
grep -qE 'up -d' "$d/calls.txt" && fail "the identity refusal came after a restart (see $d/out.txt)"
echo "  no-identity -> an agent deploy without the identity's unlock idle is refused"; pass_count=$((pass_count+1))

# The same for the direct-path policy.
d=$(NO_DIRECT_PATH=1 run_deploy no-direct-path server internal-service)
assert_failed "$d"
grep -q "INTERNAL_SERVICE_DIRECT_PATH is unset" "$d/out.txt" \
  || fail "an agent deployment without the direct-path policy was not refused with a reason (see $d/out.txt)"
grep -qE 'up -d' "$d/calls.txt" && fail "the direct-path refusal came after a restart (see $d/out.txt)"
echo "  no-direct-path -> an agent deploy without the direct-path policy is refused"; pass_count=$((pass_count+1))

# ...and a server-only tenant is not asked for it.
d=$(NO_IDENTITY=1 run_deploy no-identity-server-only server)
assert_succeeded "$d"
echo "  no-identity -> server-only is not asked for it"; pass_count=$((pass_count+1))

# The control: the same agent deploy with no apps setting at all deploys. LAN access for
# apps is each member's own grant on the agent page, not a deployment setting.
d=$(run_deploy no-apps-setting server internal-service)
assert_succeeded "$d"
echo "  no-apps-env -> an agent deploy without any apps setting deploys"; pass_count=$((pass_count+1))

d=$(NO_STUN=1 run_deploy no-agent-settings-server-only server)
assert_succeeded "$d"
echo "  agent-keys  -> server-only is not asked for STUN servers"; pass_count=$((pass_count+1))

# The health wait names the port the .env binds, not a literal 12349. A tenant on any
# other port was told to look at the wrong socket when the server did not come up.
d=$(BIND_PORT=12400 run_deploy bind-port server)
assert_succeeded "$d"
grep -q "healthy (port 12400)" "$d/out.txt" || fail "the health wait did not name the .env port (see $d/out.txt)"
if grep -q "12349" "$d/out.txt"; then fail "the health wait still names 12349 for a tenant bound to 12400 (see $d/out.txt)"; fi
echo "  bind-port   -> the health wait names the port from .env"; pass_count=$((pass_count+1))

# --- slimming an EXISTING full stack: refuse, do not half-apply --------------
# `docker compose up` leaves containers for undeclared services running and merely warns, so
# guarding the restart alone would turn a loud failure into a silent one: the deploy would succeed
# while the old ui kept serving its previous image. The deploy must refuse BEFORE pulling or
# restarting - leaving the running stack exactly as it was - and say how to clear the leftovers.
d=$(PREEXISTING="server internal-service ui" PREEXISTING_ONEOFF="ui" run_deploy slim-transition server)
assert_failed "$d"
for verb in 'pull ' 'up -d'; do
  if grep -qF "$verb" "$d/calls.txt"; then
    fail "a deploy that cannot be completed still ran '$verb' - it must refuse before mutating anything: $(grep -F "$verb" "$d/calls.txt" | sed -n 1p)"
  fi
done
grep -q "no longer declares" "$d/out.txt" \
  || fail "the refusal did not name the dropped services; output was: $(tail -8 "$d/out.txt")"
grep -qE "docker rm -f .*cid-ui" "$d/out.txt" \
  || fail "the refusal did not print the command to clear the leftovers; output was: $(tail -8 "$d/out.txt")"
# A `docker compose run` job shares the project+service labels. It is somebody's migration or
# debugging session, not a stale service, and must not be reported as one.
grep -q "cid-oneoff-" "$d/out.txt" \
  && fail "a 'docker compose run' one-off container was reported as a stale service"
echo "  slim-transition -> refused before pulling or restarting, named the leftovers and how to clear them"; pass_count=$((pass_count+1))

# --- slimming with nothing left over: just deploys ---------------------------
# The refusal is about leftovers, not about the shape. A server-only deploy on a host where ui was
# never running has nothing to reconcile and must proceed untouched - otherwise the documented
# slim option would need a manual step it does not actually need.
d=$(run_deploy slim-clean server)
assert_succeeded "$d"
assert_pulled "$d" "server"
assert_restarted "$d" server
echo "  slim-clean  -> deployed normally when the dropped services left nothing behind"; pass_count=$((pass_count+1))

# --- slimming past INERT leftovers: also just deploys -------------------------
# An exited `unless-stopped` container serves nothing, holds no ports, and cannot come back on its
# own - the policy leaves a hand-stopped container stopped even across a daemon restart. Every host
# that has ever run the full stack accumulates these, so refusing over them would fail the
# documented slim deploy on exactly the hosts it is meant for, and send the operator to force-remove
# something already harmless.
d=$(PREEXISTING_EXITED="ui internal-service" run_deploy slim-exited server)
assert_succeeded "$d"
assert_pulled "$d" "server"
assert_restarted "$d" server
grep -q "cid-exited-" "$d/out.txt" \
  && fail "an inert exited container was reported as a stale service"
echo "  slim-exited -> deployed past inert exited leftovers instead of refusing over them"; pass_count=$((pass_count+1))

# --- an exited container that WILL come back: refuse -------------------------
# `restart: always` is the one policy that starts a hand-stopped container again the next time the
# Docker daemon does. Such a container is not serving now but is a stale service waiting on the
# next host reboot, so letting the deploy report success over it is the silent half-applied
# topology this guard exists to prevent - just deferred. Only the restart policy separates this
# from the case above, which is why the state alone cannot decide it.
d=$(PREEXISTING_LATENT="ui" run_deploy slim-latent server)
assert_failed "$d"
for verb in 'pull ' 'up -d'; do
  grep -qF "$verb" "$d/calls.txt" && fail "refused only after running '$verb'; it must refuse before mutating anything"
done
grep -qE "docker rm -f .*cid-latent-ui" "$d/out.txt" \
  || fail "an exited restart:always leftover was not reported; output was: $(tail -8 "$d/out.txt")"
grep -q "restarts on reboot" "$d/out.txt" \
  || fail "the refusal did not say WHY a stopped container blocks the deploy; output was: $(tail -8 "$d/out.txt")"
echo "  slim-latent -> refused on an exited restart:always leftover before mutating anything"; pass_count=$((pass_count+1))

# --- a PAUSED leftover refuses too -------------------------------------------
# A paused container is frozen, not gone: the daemon still holds its published ports, so a slim
# deploy that walked past one would leave :8080 bound by a service its compose file no longer
# declares. "Not running" is not the same as "not serving", which is why the classification keys
# off the full set of live states rather than a single equality against `running`.
d=$(PREEXISTING_PAUSED="ui" run_deploy slim-paused server)
assert_failed "$d"
grep -qE "docker rm -f .*cid-paused-ui" "$d/out.txt" \
  || fail "a paused leftover was not reported; output was: $(tail -8 "$d/out.txt")"
echo "  slim-paused -> refused on a paused leftover still holding its ports"; pass_count=$((pass_count+1))

# --- a RUNNING leftover still refuses, even beside exited ones ----------------
# Pins the boundary from the other side: classifying by policy must not have classified away the
# plain running container the guard exists to catch.
d=$(PREEXISTING="ui" PREEXISTING_EXITED="internal-service" run_deploy slim-mixed server)
assert_failed "$d"
grep -qE "docker rm -f .*cid-ui" "$d/out.txt" \
  || fail "a running leftover was not reported when an exited one was also present; output was: $(tail -8 "$d/out.txt")"
grep -q "cid-exited-" "$d/out.txt" \
  && fail "an inert container was listed alongside the running one the operator must clear"
echo "  slim-mixed  -> refused on the running leftover, ignored the inert one"; pass_count=$((pass_count+1))

# --- a leftover docker will list but not describe: refuse --------------------
# Whether a stopped leftover is inert or latent is decided entirely by its restart policy, so a
# container that cannot be inspected cannot be classified. Treating that as "probably fine" would
# put the guard's one unanswerable case on the silent-success side; it refuses instead.
d=$(PREEXISTING="ui" INSPECT_FAILS="cid-ui" run_deploy inspect-fails server)
assert_failed "$d"
grep -q "cannot inspect container" "$d/out.txt" \
  || fail "an uninspectable leftover did not stop the deploy; output was: $(tail -8 "$d/out.txt")"
echo "  inspect-fails -> refused on a leftover it could not classify"; pass_count=$((pass_count+1))

# --- the recheck query ALSO fails: still refuse, never skip -------------------
# Whatever stops `docker inspect` answering usually stops `docker ps` answering too, so this is the
# likely shape of the case above rather than an exotic one. "Query returned nothing" and "query
# failed" must not collapse into the same branch: reading a failed query as "the container is gone"
# would skip the one leftover the guard could not classify, and proceed.
d=$(PREEXISTING="ui" INSPECT_FAILS="cid-ui" PS_ID_FAILS=1 run_deploy inspect-and-ps-fail server)
assert_failed "$d"
grep -q "cannot confirm whether it is still there" "$d/out.txt" \
  || fail "a failed re-query was treated as proof the container vanished; output was: $(tail -8 "$d/out.txt")"
for verb in 'pull ' 'up -d'; do
  grep -qF "$verb" "$d/calls.txt" && fail "ran '$verb' despite being unable to classify a leftover"
done
echo "  inspect+ps-fail -> refused when it could not confirm the leftover was gone"; pass_count=$((pass_count+1))

# --- a concurrent deploy of the same project: refuse -------------------------
# The stale-service check is a point-in-time snapshot and everything it protects happens after it.
# A second deploy of the same project can start a dropped service's container in that window,
# leaving this run to report success over a topology it never verified. It must refuse to start
# while another deploy holds the project lock, and must do so before touching anything.
d=$(HOLD_LOCK=1 run_deploy concurrent server ui internal-service)
assert_failed "$d"
for verb in 'pull ' 'up -d'; do
  grep -qF "$verb" "$d/calls.txt" && fail "a deploy that could not take the lock still ran '$verb'"
done
grep -q "another deploy of project" "$d/out.txt" \
  || fail "the refusal did not say a concurrent deploy holds the lock; output was: $(tail -8 "$d/out.txt")"
echo "  concurrent  -> refused while another deploy held the project lock"; pass_count=$((pass_count+1))

# --- a second deploy from the SAME CHECKOUT: refuse before the git step -------
# The project lock cannot cover this: it is keyed on the compose project name, so it cannot be
# taken until the compose file has been read - by which point a competing run has already pulled
# new code into the shared working tree. The first run would then verify one revision of the
# compose file and restart against another. The checkout lock is taken before anything reads or
# writes the directory, so the second run stops there.
d=$(HOLD_CHECKOUT=1 run_deploy same-checkout server ui internal-service)
assert_failed "$d"
grep -q "already running from this checkout" "$d/out.txt" \
  || fail "a second deploy from the same checkout was not refused; output was: $(tail -8 "$d/out.txt")"
grep -q "\[1/4\]" "$d/out.txt" \
  && fail "the refusal came after step 1 had already run against the shared working tree"
echo "  same-checkout -> refused before touching the shared working tree"; pass_count=$((pass_count+1))

# --- the lock must not outlive the deploy that took it -----------------------
# Same fixture, so the same HOME and the same lock file, run twice in a row. The kernel drops the
# lock when the process exits and the file is deliberately left in place; if that ever became a
# lock that had to be released explicitly - a trap, a stale marker, a lock directory - the second
# run would refuse and every deploy after the first would be blocked until someone cleaned up.
d=$(run_deploy lock-reuse server)
assert_succeeded "$d"
d=$(run_deploy lock-reuse server)
assert_succeeded "$d"
grep -q "another deploy of project" "$d/out.txt" \
  && fail "the lock outlived the deploy that took it; the next run was refused"
echo "  lock-reuse  -> a second sequential deploy took the same lock again"; pass_count=$((pass_count+1))

# --- no server: must abort BEFORE restarting anything ------------------------
d=$(run_deploy no-server ui)
assert_failed "$d"
if grep -qE 'up -d' "$d/calls.txt"; then
  fail "a compose file with no 'server' service still reached the restart phase; it must abort first"
fi
grep -qi "no 'server' service" "$d/out.txt" \
  || fail "no-server case did not report why it aborted; output was: $(head -3 "$d/out.txt")"
echo "  no-server   -> exited nonzero before any restart, with a clear reason"; pass_count=$((pass_count+1))

echo "== all $pass_count deploy-selection assertions passed =="
