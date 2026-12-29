#!/usr/bin/env bash
# Several calls in turn, each in a fresh network. Each end has a build of its own, so a call can be
# between two versions; the server is a's.
# Usage (root): run-cases.sh <a's build dir> <b's build dir> <out dir> <a's kind> <b's kind> <times> <case>...
# A call that could not be made fails the run after the others had their turn. What the calls
# measured is printed, not judged.
set -uo pipefail
build_a=$1 build_b=$2 out=$3 a=$4 b=$5 times=$6; shift 6
here=$(cd "$(dirname "$0")" && pwd)
failed=()
for round in $(seq 1 "$times"); do
    for name in "$@"; do
        echo "== $name, $a to $b, round $round of $times"
        node "$here/run-call.mjs" "$name" "$a" "$b" "$build_a" "$build_b" "$build_a" "$out/$name-$round" || failed+=("$name-$round")
    done
done
[ "${#failed[@]}" -eq 0 ] || { echo "no measurement: ${failed[*]}"; exit 1; }
