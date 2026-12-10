#!/usr/bin/env bash
# One CI job runs a batch of integration specs (`npm run test:*`) one after another, each on a
# freshly started stack, and reports every failure by name.
#
#   ci-integration-batch.sh --test-minutes <m> --start-minutes <m> --out <dir> <test:name>...
#   ci-integration-batch.sh --dry-run <test:name>...
#
# Each spec used to own a job, and each job spent ~12 of its ~15 minutes downloading, loading and
# starting the stack for a test of ~2 (run 47822819124: 742 runner-minutes for 120 of tests, fifty
# jobs against a 20-job org-wide pool). A batch loads the stack once. What a job gave each spec is
# kept: before every spec but the first, the stack is taken down WITH its volumes and started again
# from the same loaded images (`up --no-build --wait`), which is the state a fresh job started in.
#
# A failing spec does not stop the batch. Each failure is an `::error` annotation naming the spec,
# its backend logs are dumped before the next spec takes the stack down, its screenshots are kept
# under <out>/screenshots/<name> and every service's whole log under <out>/service-logs/<name>, every spec's channel teardown lines (green or red) are kept in
# <out>/teardown/<name>.log, and the run summary lists every spec with its result. The exit
# status is non-zero if any spec failed.
#
# --dry-run prints, per spec, the directory and command it would run, and nothing else: the CI
# command inventory (scripts/lib/ci-commands.mjs) expands a batch the same way, and its test holds
# the two to each other.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SUITE=citadel-workspaces/integration-tests
DUMP="$ROOT/scripts/ci-dump-service-logs.sh"

die() { echo "::error::ci-integration-batch: $*" >&2; exit 2; }

dry_run=0 test_minutes="" start_minutes="" out=""
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    --test-minutes) [ $# -ge 2 ] || die "--test-minutes needs a value"; test_minutes="$2"; shift 2 ;;
    --start-minutes) [ $# -ge 2 ] || die "--start-minutes needs a value"; start_minutes="$2"; shift 2 ;;
    --out) [ $# -ge 2 ] || die "--out needs a value"; out="$2"; shift 2 ;;
    --*) die "unknown option $1" ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || die "no specs named; a batch that runs nothing must not pass"
for spec in "$@"; do
  [[ "$spec" =~ ^test:[a-z0-9:-]+$ ]] || die "'$spec' is not an integration spec script (test:<name>)"
done
dupes="$(printf '%s\n' "$@" | sort | uniq -d)"
[ -z "$dupes" ] || die "named more than once: $dupes"

if [ "$dry_run" = 1 ]; then
  for spec in "$@"; do printf '%s\tnpm run %s\n' "$SUITE" "$spec"; done
  exit 0
fi

[[ "$test_minutes" =~ ^[1-9][0-9]*$ ]] || die "--test-minutes <minutes> is required"
[[ "$start_minutes" =~ ^[1-9][0-9]*$ ]] || die "--start-minutes <minutes> is required"
[ -n "$out" ] || die "--out <dir> is required"
[ -n "${GITHUB_STEP_SUMMARY:-}" ] || die "GITHUB_STEP_SUMMARY is not set; this runs in a CI job"
cd "$ROOT"
[ -f "$SUITE/package.json" ] || die "$SUITE/package.json is missing"
for spec in "$@"; do
  jq -e --arg s "$spec" '.scripts[$s] | type == "string"' "$SUITE/package.json" >/dev/null \
    || die "$SUITE/package.json has no script '$spec'"
done
mkdir -p "$out/screenshots" "$out/teardown"

# Down with volumes, then up from the images already loaded. A stack that will not come back is
# that spec's failure (the next spec tries again), with the logs that say why.
#
# Between the two, the stack's ports must be free, as they are on a fresh runner: with host
# networking a stopped server leaves its accepted connections in TIME_WAIT on its own port, and a
# server started inside that minute exits "Address already in use" (job 148166306336, test:tree-move).
# The ports are read, not listed: the TCP ports listening before a down and not after it, kept
# across restarts so a stack that a failed restart left half up still has every port waited for.
# Linux holds TIME_WAIT for 60 s (TCP_TIMEWAIT_LEN, fixed at compile time); twice that is the bound.
PORT_RELEASE_SECONDS=120
stack_ports=""
listening() { ss -Htln | awk '{ n = split($4, a, ":"); print a[n] }' | sort -u; }

restart_stack() {
  local before after
  before="$(listening)"
  # -t 0: the previous spec's logs are already dumped and -v discards every volume, so nothing
  # needs a graceful stop; internal-service and stun ignored SIGTERM and spent the full 10 s
  # default each, about 20 s of each of the ~46 restarts in a run.
  docker compose down -t 0 -v --remove-orphans || return 1
  after="$(listening)"
  stack_ports="$(printf '%s\n' "$stack_ports" "$(comm -23 <(printf '%s\n' "$before") <(printf '%s\n' "$after"))" | grep . | sort -u || true)"
  [ -n "$stack_ports" ] || { echo "::error::no port of the stack was listening before the down"; return 1; }
  # shellcheck disable=SC2086 # one port per word
  "$ROOT/scripts/wait-for-ports-released.sh" "$PORT_RELEASE_SECONDS" $stack_ports || return 1
  timeout --kill-after=30s "${start_minutes}m" docker compose up -d --no-build --wait
}

declare -a rows=()
failed=()

record() { # <spec> <result> <minutes>
  rows+=("| \`$1\` | $2 | $3 |")
}

minutes_since() { awk -v s="$1" -v e="$(date +%s)" 'BEGIN { printf "%.1f", (e - s) / 60 }'; }

run_spec() { # <spec> <index>
  local spec="$1" index="$2" name status began took
  name="${spec#test:}"; name="${name//:/-}"
  began="$(date +%s)"
  if [ "$index" -gt 0 ]; then
    echo "::group::$spec - fresh stack"
    if ! restart_stack; then
      echo "::endgroup::"
      took="$(minutes_since "$began")"
      echo "::error title=Integration test failed ($name)::the stack did not start again for $spec"
      echo "::group::$spec - service logs (the restart failed)"
      docker compose ps -a || true
      "$DUMP" test-failure || true
      echo "::endgroup::"
      "$DUMP" full "$out/service-logs/$name" || true
      failed+=("$spec"); record "$spec" "failed: the stack did not restart" "$took"
      return 0
    fi
    echo "::endgroup::"
  fi
  rm -rf "$SUITE/screenshots"
  echo "::group::$spec"
  set +e
  (cd "$SUITE" && timeout --kill-after=30s "${test_minutes}m" npm run "$spec")
  status=$?
  set -e
  echo "::endgroup::"
  took="$(minutes_since "$began")"
  "$DUMP" teardown > "$out/teardown/$name.log" 2>&1 || true
  echo "::group::$spec - UDP negotiation timings"
  "$DUMP" udp || true
  echo "::endgroup::"
  if [ "$status" -eq 0 ]; then
    echo "$spec passed in $took min"
    record "$spec" "passed" "$took"
    return 0
  fi
  local why="exited $status"
  [ "$status" -eq 124 ] && why="hit its ${test_minutes}-minute budget"
  echo "::error title=Integration test failed ($name)::$spec $why after $took min; its service logs are in the group below, its screenshots in this batch's artifact under $name/"
  echo "::group::$spec - service logs"
  "$DUMP" test-failure || true
  echo "::endgroup::"
  "$DUMP" full "$out/service-logs/$name" || true
  if [ -d "$SUITE/screenshots" ]; then
    mkdir -p "$out/screenshots/$name"
    cp -R "$SUITE/screenshots/." "$out/screenshots/$name/"
  fi
  failed+=("$spec"); record "$spec" "**failed** ($why)" "$took"
}

index=0
for spec in "$@"; do
  run_spec "$spec" "$index"
  index=$((index + 1))
done

{
  echo "### Integration batch: ${#failed[@]} of $# failed"
  echo
  echo "| Spec | Result | Minutes |"
  echo "| --- | --- | --- |"
  printf '%s\n' "${rows[@]}"
} >> "$GITHUB_STEP_SUMMARY"

if [ "${#failed[@]}" -gt 0 ]; then
  echo "::error title=Integration batch failed::${#failed[@]} of $# specs failed: ${failed[*]}"
  exit 1
fi
echo "All $# specs passed: $*"
