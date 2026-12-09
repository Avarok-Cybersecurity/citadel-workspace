#!/usr/bin/env bash
# Fetches one artifact of this workflow run, whole, and unzips it into a directory.
#
#   fetch-run-artifact.sh <artifact-name> <dest-dir> <attempts> <seconds-per-attempt>
#
# Needs GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID and GH_TOKEN (actions: read).
#
# Why not actions/download-artifact@v4: on #394 (run 48188632407, job 147986048344) its step for
# the 1.5 GB internal-service artifact logged "Starting download", then ended with success after
# 127 s with no digest line and nothing written, and the stack load found no seal. It returns
# success on a download that died part-way, by pattern or by name. Here the API's own digest for
# the artifact is the check: the zip is fetched again, up to <attempts> times, until its sha256 is
# that digest, and nothing is unzipped from a zip that never matched.
set -euo pipefail
name="${1:?usage: fetch-run-artifact.sh <artifact-name> <dest-dir> <attempts> <seconds-per-attempt>}"
dest="${2:?missing <dest-dir>}"
attempts="${3:?missing <attempts>}"
per_attempt="${4:?missing <seconds-per-attempt>}"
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
want="${digest#sha256:}"

mkdir -p "$dest"
zip="$dest/artifact.zip"
for attempt in $(seq 1 "$attempts"); do
  rm -f "$zip"
  rc=0
  curl -fL --connect-timeout 30 --max-time "$per_attempt" -H "$auth" -o "$zip" "$api/artifacts/$id/zip" || rc=$?
  got="$( [ -f "$zip" ] && sha256sum "$zip" | cut -d' ' -f1 || echo none)"
  if [ "$rc" -eq 0 ] && [ "$got" = "$want" ]; then
    echo "artifact $name: $(wc -c <"$zip" | tr -d ' ') bytes, sha256 $got as the API states (attempt $attempt/$attempts)"
    unzip -q -o "$zip" -d "$dest"
    rm -f "$zip"
    exit 0
  fi
  echo "::warning::artifact $name attempt $attempt/$attempts: curl exit $rc, $( [ -f "$zip" ] && wc -c <"$zip" | tr -d ' ' || echo 0) of $size bytes, sha256 $got (want $want)"
  [ "$attempt" -lt "$attempts" ] && sleep $((10 * attempt))
done
rm -f "$zip"
echo "::error::artifact $name was not fetched whole after $attempts attempts"
exit 1
