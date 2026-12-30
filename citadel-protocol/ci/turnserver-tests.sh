#!/usr/bin/env bash
# Runs every test of a crate that is ignored because it needs coturn's `turnserver`, and no other.
#
#   turnserver-tests.sh <crate directory> <nextest arguments...>
#   turnserver-tests.sh <crate directory> --names      only lists them
#
# The tests are found by their own `#[ignore = "... turnserver ..."]`, so a new one runs here
# without being named anywhere. No job ran them until thirteen had gone red unnoticed.
# `--locked` always. Needs `turnserver` on PATH, or its path in CITADEL_TURNSERVER_BIN.
set -euo pipefail
crate="${1:?usage: turnserver-tests.sh <crate directory> --names|<nextest arguments...>}"
shift
[ $# -gt 0 ] || { echo "turnserver-tests: what to run is missing (nextest arguments, or --names)" >&2; exit 2; }

sources=()
for dir in "$crate/src" "$crate/tests"; do
  if [ -d "$dir" ]; then sources+=("$dir"); fi
done
[ "${#sources[@]}" -gt 0 ] || { echo "turnserver-tests: $crate has no src or tests" >&2; exit 1; }
names="$(find "${sources[@]}" -name '*.rs' -exec awk '
  FNR == 1 { wanted = 0 }
  /#\[ignore *= *"[^"]*turnserver/ { wanted = 1; next }
  wanted && match($0, /fn +[a-z0-9_]+/) { split(substr($0, RSTART, RLENGTH), f, / +/); print f[2]; wanted = 0 }
' {} + | sort -u)"
[ -n "$names" ] || { echo "turnserver-tests: $crate ignores no test for want of turnserver" >&2; exit 1; }
if [ "$1" = --names ]; then echo "$names"; exit 0; fi

# `name` alone, in a module, and with rstest's cases after it.
filter="test(/(^|::)($(paste -sd '|' - <<<"$names"))(::|\$)/)"
exec cargo nextest run --locked "$@" --run-ignored only -E "$filter"
