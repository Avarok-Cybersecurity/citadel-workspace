#!/usr/bin/env bash
# Fetches one artifact of this workflow run, whole, and unzips it into a directory.
#
#   fetch-run-artifact.sh <artifact-name> <dest-dir> <attempts> <stall-bytes-per-second> \
#                         <stall-seconds> <floor-bytes-per-second>
#
# Needs GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID and GH_TOKEN (actions: read).
#
# Why not actions/download-artifact@v4: on #394 (run 48188632407, job 147986048344) its step for
# the 1.5 GB internal-service artifact logged "Starting download", then ended with success after
# 127 s with no digest line and nothing written, and the stack load found no seal. It returns
# success on a download that died part-way, by pattern or by name. Here the API's own digest for
# the artifact is the check: the zip is fetched, up to <attempts> times, until its sha256 is that
# digest, and nothing is unzipped from a zip that never matched.
#
# An attempt that ends part-way is resumed by the next with an HTTP Range request (the zip URL
# redirects to blob storage, which answers 206), so a slow runner makes progress across attempts
# instead of starting again from byte 0 each time. The partial file is discarded, and the next
# attempt starts from 0, when it is longer than the stated size, when it is the stated size but not
# the stated digest, or when the server will not resume (curl exit 33, partial left untouched).
#
# Time limits, all explicit:
#   - a stall: the transfer runs below <stall-bytes-per-second> for <stall-seconds>; curl gives up
#     on that attempt and the next resumes it.
#   - a budget for the transfers of all attempts together (sleeps between attempts excluded):
#     ceil(size / <floor-bytes-per-second>) + <stall-seconds>, the second term being one stall
#     window of grace for connecting and the redirect. Each attempt gets what remains of it.
set -euo pipefail
usage="usage: fetch-run-artifact.sh <artifact-name> <dest-dir> <attempts> <stall-bytes-per-second> <stall-seconds> <floor-bytes-per-second>"
name="${1:?$usage}"
dest="${2:?$usage}"
attempts="${3:?$usage}"
stall_rate="${4:?$usage}"
stall_seconds="${5:?$usage}"
floor_rate="${6:?$usage}"
for n in "$attempts" "$stall_rate" "$stall_seconds" "$floor_rate"; do
  [[ "$n" =~ ^[1-9][0-9]*$ ]] || { echo "::error::$usage (got '$n' where a positive integer belongs)"; exit 2; }
done
: "${GITHUB_API_URL:?}" "${GITHUB_REPOSITORY:?}" "${GITHUB_RUN_ID:?}" "${GH_TOKEN:?}"
auth="Authorization: Bearer $GH_TOKEN"
api="$GITHUB_API_URL/repos/$GITHUB_REPOSITORY/actions"

listing="$(curl -fsSL --retry 3 --max-time 60 -H "$auth" -H 'Accept: application/vnd.github+json' \
  "$api/runs/$GITHUB_RUN_ID/artifacts?name=$name")"
# Newest first: a re-run attempt that uploads the same name leaves the earlier one listed too.
matches="$(jq -c --arg n "$name" '[.artifacts[] | select(.name == $n and (.expired | not))] | sort_by(-.id)' <<<"$listing")"
[ "$(jq length <<<"$matches")" -ge 1 ] || { echo "::error::run $GITHUB_RUN_ID has no live artifact named $name"; exit 1; }
id="$(jq -r '.[0].id' <<<"$matches")"
size="$(jq -r '.[0].size_in_bytes' <<<"$matches")"
digest="$(jq -r '.[0].digest // empty' <<<"$matches")"
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "::error::artifact $name states no sha256 digest ('$digest'): it cannot be verified, so it is not used"; exit 1; }
[[ "$size" =~ ^[1-9][0-9]*$ ]] || { echo "::error::artifact $name states no size ('$size')"; exit 1; }
want="${digest#sha256:}"
budget=$(( (size + floor_rate - 1) / floor_rate + stall_seconds ))

mkdir -p "$dest"
zip="$dest/artifact.zip"
have() { if [ -f "$zip" ]; then wc -c <"$zip" | tr -d ' '; else echo 0; fi; }
sha() { if [ -f "$zip" ]; then sha256sum "$zip" | cut -d' ' -f1; else echo none; fi; }

# Leaves $zip either a prefix worth resuming, the stated size, or absent; says why when it drops it.
keep_or_drop() {
  local n; n="$(have)"
  if [ "$n" -gt "$size" ]; then
    echo "::warning::artifact $name: $n bytes is more than the stated $size; starting again from 0"
    rm -f "$zip"
  elif [ "$n" -eq "$size" ] && [ "$(sha)" != "$want" ]; then
    echo "::warning::artifact $name: all $size bytes, but sha256 $(sha) is not $want; starting again from 0"
    rm -f "$zip"
  fi
}

# One transfer within what remains of the budget, resuming a partial file. Sets rc.
transfer() {
  local resume=() start=$SECONDS
  [ "$(have)" -gt 0 ] && resume=(-C -)
  rc=0
  curl -fL --connect-timeout 30 --speed-limit "$stall_rate" --speed-time "$stall_seconds" \
    --max-time "$budget" ${resume[@]+"${resume[@]}"} -H "$auth" -o "$zip" "$api/artifacts/$id/zip" || rc=$?
  budget=$(( budget - (SECONDS - start) ))
}

for attempt in $(seq 1 "$attempts"); do
  keep_or_drop
  if [ "$(have)" -lt "$size" ]; then
    [ "$budget" -gt 0 ] || { echo "::warning::artifact $name: the transfer budget is spent"; break; }
    from="$(have)"
    transfer
    if [ "$rc" -eq 33 ]; then
      echo "::warning::artifact $name: the server will not resume from byte $from; starting again from 0"
      rm -f "$zip"
      [ "$budget" -gt 0 ] && transfer
    fi
    keep_or_drop
  else
    rc=0
  fi
  got="$(sha)"
  if [ "$got" = "$want" ]; then
    echo "artifact $name: $(have) bytes, sha256 $got as the API states (attempt $attempt/$attempts)"
    unzip -q -o "$zip" -d "$dest"
    rm -f "$zip"
    exit 0
  fi
  echo "::warning::artifact $name attempt $attempt/$attempts: curl exit $rc, $(have) of $size bytes kept, ${budget}s of transfer budget left"
  [ "$attempt" -lt "$attempts" ] && sleep $((10 * attempt))
done
rm -f "$zip"
echo "::error::artifact $name was not fetched whole after $attempts attempts"
exit 1
