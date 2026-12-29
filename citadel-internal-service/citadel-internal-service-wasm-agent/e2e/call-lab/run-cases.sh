#!/usr/bin/env bash
# Several calls in turn, each in a fresh network, with one build at both ends.
# Usage (root): run-cases.sh <build dir> <out dir> <a's kind> <b's kind> <times> <case>...
# A call that could not be made fails the run after the others had their turn. What the calls
# measured is printed, not judged.
set -uo pipefail
build=$1 out=$2 a=$3 b=$4 times=$5; shift 5
here=$(cd "$(dirname "$0")" && pwd)
failed=()
for round in $(seq 1 "$times"); do
    for name in "$@"; do
        echo "== $name, $a to $b, round $round of $times"
        node "$here/run-call.mjs" "$name" "$a" "$b" "$build" "$build" "$build" "$out/$name-$round" || failed+=("$name-$round")
    done
done
[ "${#failed[@]}" -eq 0 ] || { echo "no measurement: ${failed[*]}"; exit 1; }
