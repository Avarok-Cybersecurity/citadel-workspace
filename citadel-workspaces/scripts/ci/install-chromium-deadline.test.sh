#!/usr/bin/env bash
# Tests that an attempt's deadline ends everything the attempt started, so the next one finds
# apt's locks free -- the defect behind Publish Images run 44530131940, where attempt 1's
# apt-get (PID 2677) outlived its timeout on a mirror that never answered and attempts 2 and 3
# waited 600 s each for its lock. The stand-ins are install-chromium.fakes.sh: its sudo models
# Ubuntu's `use_pty`, and its apt-get `update` can hang holding the lock, as that one did.
#
# Real processes and the real GNU timeout, with the deadline shortened: to HANG_DEADLINE_SECONDS
# for the attempt that waits for a kill, and to WORK_DEADLINE_SECONDS, which nothing reaches, for
# every other attempt, the retry after a kill included.
# Each case is run again against a mutant with its mechanism removed and must FAIL there; the
# first is the old order, the deadline above sudo rather than under it.
#
# Usage: bash scripts/ci/install-chromium-deadline.test.sh
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=install-chromium.fakes.sh
. "$(dirname "${BASH_SOURCE[0]}")/install-chromium.fakes.sh"

SUBJECT="$WORK/subject"; subject_copy "$SUBJECT" "$WORK_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
# The cases that wait for a kill run against this copy: attempt 1 is killed, the retry has WORK.
HUNG="$WORK/hung"; subject_copy "$HUNG" "$HANG_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
BIN="$WORK/bin"; make_fakes "$BIN" yes yes
cut_short() { local pid; pid=$(cat "$STATE/hung.pid") && ! kill -0 "$pid" 2>/dev/null \
  && [ ! -e "$STATE/hang-completed" ]; }
# A control's survivor is stopped at once rather than left to end its hang by itself.
cleanup_survivors() { kill -9 -- "-$(cat "$STATE/hung.pid")" 2>/dev/null || true; }

case_dead_mirror() { # <scripts> : update hangs on attempt 1; the kill frees the lock; attempt 2 installs
  FAKE_UPDATE="hang ok" run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 0 ] && installed && count_in updates 2 && cut_short \
    && has "apt-get update: killed at its deadline; apt's locks are free" \
    && has "attempt 1/3 failed: hit its" && ! has "waiting for apt's locks" && never_locked \
    && has "chromium installed (attempt 2/3)"
}
asked_first() { # <mirror host>... : the first mirror of each network round, in order
  local host hosts=''
  while read -r _ _ host _; do host=${host#*//}; host=${host%%/*}
    [ "${hosts##* }" = "$host" ] || hosts="$hosts $host"; done < <(grep '^  first mirror: ' "$STATE/log")
  [ "$hosts" = " $*" ]
}
readonly AZURE=azure.archive.ubuntu.com ARCHIVE=archive.ubuntu.com
# Merge queue run 52421790666 (2026-12-29): the first mirror sent a trickle, never silent for the
# connection timeout, and all three attempts asked it first.
case_slow_mirror() { # <scripts> : a kill moves the next attempt to the other mirrors, the next kill back
  FAKE_UPDATE="hang ok" run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 0 ] && installed && asked_first "$AZURE" "$ARCHIVE" && has "the next attempt leaves out the first mirror"
}
case_mirror_kept() { # <scripts> : with no kill the image's own order stands
  run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 0 ] && asked_first "$AZURE"
}
case_bounded_connections() { # <scripts> : every network apt-get carries the per-connection timeout and per-file retries
  run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  local t='[Acquire::http::Timeout=30 Acquire::https::Timeout=30 Acquire::Retries=3'
  [ "$CODE" -eq 0 ] && logged "apt-get update $t" && logged "apt-get install -y --download-only" \
    && grep -qF -- "$t" <<<"$(grep -- "--download-only" "$STATE/log")"
}
case_hung_browser() { # <scripts> : the browser download is bounded too, and attempt 2 installs it
  # The packages are present, so attempt 1 starts the browser at once: nothing else spends its deadline.
  PREINSTALLED=$'fonts-unifont 1.0\nxfonts-utils 1.0\n' FAKE_BROWSER="hang 0" \
    run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 0 ] && count_in browsers 2 && cut_short && has "chromium installed (attempt 2/3)"
}
case_survivor_ends_the_run() { # <scripts> : a lock holder the kill missed fails at once, named
  FAKE_UPDATE="hang ok" run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 1 ] && has "still hold apt's locks" && count_in updates 1 && ! has "attempt 2/3"
}

# apt-bounded.sh run directly, as the build-agent action installs musl-tools: one attempt, so
# a mirror that never answers fails the step at its deadline, with nothing left holding a lock.
case_direct_dead_mirror() { # <scripts>
  FAKE_UPDATE=hang run_script "$1/apt-bounded.sh" "$BIN" 0 "$HANG_DEADLINE_SECONDS" musl-tools
  [ "$CODE" -eq 124 ] && cut_short && has "apt-get update: killed at its deadline; apt's locks are free" \
    && ! logged "apt-get install"
}
case_direct_installs() { # <scripts>
  FAKE_PKGS=musl-tools run_script "$1/apt-bounded.sh" "$BIN" 0 "$WORK_DEADLINE_SECONDS" musl-tools
  [ "$CODE" -eq 0 ] && grep -q "^musl-tools " "$STATE/installed" && logged "apt-get update [Acquire"
}
# A source CI never installs from, broken as packages.microsoft.com was in run 45915480397.
readonly BROKEN=https://packages.microsoft.com/ubuntu/24.04/prod
only_ubuntu_read() { # <apt-get calls> : that many, and each read the Ubuntu source and no other
  [ "$(grep -c '^  read sources: ' "$STATE/log")" -eq "$1" ] \
    && [ "$(grep '^  read sources: ' "$STATE/log" | grep -cvx '  read sources: ubuntu.sources')" -eq 0 ]
}
case_direct_third_party_broken() { # <scripts> <budget>
  FAKE_BROKEN_SOURCE=$BROKEN FAKE_PKGS=musl-tools run_script "$1/apt-bounded.sh" "$BIN" 0 "$2" musl-tools
  [ "$CODE" -eq 0 ] && grep -q "^musl-tools " "$STATE/installed" && only_ubuntu_read 3
}
case_third_party_broken() { # <scripts> : the browser install's mirror fetch, likewise
  FAKE_BROKEN_SOURCE=$BROKEN run "$1" "$BIN" 0 "$(mktemp -d "$WORK/archives.XXXX")"
  [ "$CODE" -eq 0 ] && installed && only_ubuntu_read 3 && has "chromium installed (attempt 1/3)"
}
# A runner with no source naming only the mirror list: the run fails naming what it read.
NO_UBUNTU_ETC="$WORK/etc-no-ubuntu"; mkdir -p "$NO_UBUNTU_ETC/sources.list.d"
echo "deb http://archive.ubuntu.com/ubuntu noble main" >"$NO_UBUNTU_ETC/sources.list"
cp "$FAKE_APT_ETC/sources.list.d/microsoft-prod.list" "$NO_UBUNTU_ETC/sources.list.d/"
NO_UBUNTU="$WORK/no-ubuntu"; subject_copy "$NO_UBUNTU" "$WORK_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$NO_UBUNTU/apt-bounded.sh" "s|^readonly APT_SOURCE_LIST=.*|readonly APT_SOURCE_LIST=$NO_UBUNTU_ETC/sources.list|"
mutate "$NO_UBUNTU/apt-bounded.sh" "s|^readonly APT_SOURCE_PARTS=.*|readonly APT_SOURCE_PARTS=$NO_UBUNTU_ETC/sources.list.d|"
case_no_ubuntu_source() { # <scripts>
  run_script "$1/apt-bounded.sh" "$BIN" 0 "$WORK_DEADLINE_SECONDS" musl-tools
  [ "$CODE" -ne 0 ] && has "::error::no apt source names only mirror+file:$FAKE_APT_ETC/apt-mirrors.txt" \
    && has "Read: $NO_UBUNTU_ETC/sources.list $NO_UBUNTU_ETC/sources.list.d/microsoft-prod.list" \
    && ! logged "apt-get"
}
expect "case_direct_third_party_broken" case_direct_third_party_broken "$SUBJECT" "$WORK_DEADLINE_SECONDS"
expect "case_third_party_broken" case_third_party_broken "$SUBJECT"
expect "case_no_ubuntu_source" case_no_ubuntu_source "$NO_UBUNTU"
# A loaded runner (run 47751253234): every apt-get call takes 3 s of real time. A case in which
# nothing hangs must still pass; under the old 5 s deadline for every case it failed (exit 124).
case_slow_runner() { # <budget>
  FAKE_CALL_SECONDS=3 case_direct_third_party_broken "$SUBJECT" "$1"
}
expect "case_slow_runner" case_slow_runner "$WORK_DEADLINE_SECONDS"
control "case_slow_runner passed under the old 5 s deadline for every case" case_slow_runner 5

# Every apt-get reading every source again, as in the failed run.
ALL_SOURCES="$WORK/all-sources"; subject_copy "$ALL_SOURCES" "$WORK_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$ALL_SOURCES/apt-bounded.sh" 's/^  local only=(.*)$/  local only=(-o APT::Get::List-Cleanup=false)/'
control "case_direct_third_party_broken passed reading every source" case_direct_third_party_broken "$ALL_SOURCES" "$WORK_DEADLINE_SECONDS"
control "case_third_party_broken passed reading every source" case_third_party_broken "$ALL_SOURCES"
# Only the dpkg step reading every source: it would resolve against lists the download did not.
DPKG_ALL_SOURCES="$WORK/dpkg-all-sources"; subject_copy "$DPKG_ALL_SOURCES" "$WORK_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$DPKG_ALL_SOURCES/apt-bounded.sh" \
  's/^    sudo apt-get install -y --no-download --no-install-recommends "\${only\[@\]}" "\$@"; }/    sudo apt-get install -y --no-download --no-install-recommends "$@"; }/'
control "case_direct_third_party_broken passed with the dpkg step reading every source" \
  case_direct_third_party_broken "$DPKG_ALL_SOURCES" "$WORK_DEADLINE_SECONDS"
NO_FAIL_FAST="$WORK/no-fail-fast"; mkdir -p "$NO_FAIL_FAST"; cp "$NO_UBUNTU"/*.sh "$NO_FAIL_FAST/"
mutate "$NO_FAIL_FAST/apt-bounded.sh" 's/^  if \[ "\${#kept\[@\]}" -eq 0 \]; then$/  if false; then/'
control "case_no_ubuntu_source passed with no check for an Ubuntu source" case_no_ubuntu_source "$NO_FAIL_FAST"

expect "case_direct_dead_mirror" case_direct_dead_mirror "$HUNG"
expect "case_direct_installs" case_direct_installs "$SUBJECT"
run_script "$SUBJECT/apt-bounded.sh" "$BIN" 0 musl-tools
expect "apt-bounded.sh with no budget: usage, exit 64, no apt-get" eval '[ "$CODE" -eq 64 ] && ! logged "apt-get"'

expect "case_dead_mirror" case_dead_mirror "$HUNG"
expect "case_slow_mirror" case_slow_mirror "$HUNG"
expect "case_mirror_kept" case_mirror_kept "$SUBJECT"
SAME_MIRROR="$WORK/same-mirror"; subject_copy "$SAME_MIRROR" "$HANG_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$SAME_MIRROR/apt-bounded.sh" 's/^  if \[ "\$skip_first_mirror" = yes \]; then$/  if false; then/'
control "case_slow_mirror passed asking the same mirror first again" case_slow_mirror "$SAME_MIRROR"
# A loaded runner again, now after a kill: the retry's three apt-get calls take 2 s each, 6 s
# in all, past the hang deadline. The retry has WORK; when it shared the hang deadline it failed.
case_slow_retry() { FAKE_CALL_SECONDS=2 case_dead_mirror "$1"; }
expect "case_slow_retry" case_slow_retry "$HUNG"
RETRY_SHORT="$WORK/retry-short"; subject_copy "$RETRY_SHORT" "$HANG_DEADLINE_SECONDS" "$HANG_DEADLINE_SECONDS"
control "case_slow_retry passed with the retry under the hang deadline" case_slow_retry "$RETRY_SHORT"
expect "case_bounded_connections" case_bounded_connections "$SUBJECT"
expect "case_hung_browser" case_hung_browser "$HUNG"

# The old order: the deadline above sudo, which neither relays its TERM nor survives its KILL.
ABOVE_SUDO="$WORK/above-sudo"; subject_copy "$ABOVE_SUDO" "$HANG_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$ABOVE_SUDO/apt-bounded.sh" \
  's/^  sudo timeout --kill-after="\$KILL_GRACE_SECONDS" "\$left" \\$/  timeout --kill-after="$KILL_GRACE_SECONDS" "$left" sudo \\/'
control "case_dead_mirror passed with the deadline above sudo" case_dead_mirror "$ABOVE_SUDO"
cleanup_survivors
control "case_direct_dead_mirror passed with the deadline above sudo" case_direct_dead_mirror "$ABOVE_SUDO"
cleanup_survivors
expect "the deadline above sudo leaves a holder, and the run names it at once" \
  case_survivor_ends_the_run "$ABOVE_SUDO"
cleanup_survivors

# The check after a kill, removed from the old order: the holder is then waited on, 600 s a
# time, as in the failed run.
NO_CHECK="$WORK/no-check"; subject_copy "$NO_CHECK" "$HANG_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
cp "$ABOVE_SUDO/apt-bounded.sh" "$NO_CHECK/apt-bounded.sh"
mutate "$NO_CHECK/apt-bounded.sh" 's/^  case "\$status" in 124|137) locks_free_after_kill "apt-get \$1" ;; esac$/  : check removed/'
control "case_survivor_ends_the_run passed with the post-kill check removed" \
  case_survivor_ends_the_run "$NO_CHECK"
cleanup_survivors

NO_CONNECTION_TIMEOUT="$WORK/no-connection-timeout"; subject_copy "$NO_CONNECTION_TIMEOUT" "$WORK_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$NO_CONNECTION_TIMEOUT/apt-bounded.sh" 's/^    apt-get "\${APT_NETWORK_OPTIONS\[@\]}" "\$@" || status=\$?$/    apt-get "$@" || status=$?/'
control "case_bounded_connections passed with no connection timeout" \
  case_bounded_connections "$NO_CONNECTION_TIMEOUT"

NO_BROWSER_DEADLINE="$WORK/no-browser-deadline"; subject_copy "$NO_BROWSER_DEADLINE" "$HANG_DEADLINE_SECONDS" "$WORK_DEADLINE_SECONDS"
mutate "$NO_BROWSER_DEADLINE/install-chromium.sh" \
  's/^  timeout --kill-after="\$KILL_GRACE_SECONDS" "\$left" npx playwright install "\${BROWSERS\[@\]}"$/  npx playwright install "${BROWSERS[@]}"/'
control "case_hung_browser passed with the browser deadline removed" case_hung_browser "$NO_BROWSER_DEADLINE"

summary="including controls on the order under sudo, the post-kill check, the connection timeout,"
summary+=" the browser deadline, the Ubuntu-only sources, the dpkg step's sources and the no-source check"
report install-chromium-deadline.test.sh "$summary"
