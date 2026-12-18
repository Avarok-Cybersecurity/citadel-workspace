# shellcheck shell=bash
# The deploy's smoke reads answers from the Worker version it just uploaded, never an older one.
#
# Deploy run 50297781569 (agent 0.15.30, 9c45be3ba) failed with "the page does not say it is the
# production deployment" while the site it deployed was fine: /create was fetched once, as soon
# as it answered at all, and for a while after `wrangler deploy` the edge still answers with the
# previous version -- which carried no citadel-deployment tag. A page answering is not the new
# version answering, so each check waits, bounded, for an answer only the new version gives.
#
# Sourced by deploy.sh (and smoke.test.sh). Usage:
#   await_answer <accept> <command...>   runs the command until `<accept> <its stdout>` succeeds,
#                                        up to SMOKE_ATTEMPTS runs SMOKE_PAUSE_SECONDS apart;
#                                        prints the accepted stdout, or the last one and fails
#   built_entry <ui-dist>                the entry chunk the uploaded build's version.json names
#   new_version_page <url> <deployment> <entry>
#                                        <url>'s headers and body, once they name <entry> (the
#                                        page loads it) and <deployment> (its citadel-deployment)

readonly SMOKE_ATTEMPTS=12
readonly SMOKE_PAUSE_SECONDS=5

await_answer() { # <accept> <command...>
  local accept=$1 out="" attempt
  shift
  for ((attempt = 1; attempt <= SMOKE_ATTEMPTS; attempt++)); do
    out="$("$@")" || true
    if "$accept" "$out"; then printf '%s\n' "$out"; return 0; fi
    [ "$attempt" -eq "$SMOKE_ATTEMPTS" ] || sleep "$SMOKE_PAUSE_SECONDS"
  done
  printf '%s\n' "$out"
  return 1
}

built_entry() { # <ui-dist>
  node -e '
    const m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    if (typeof m.entry !== "string" || !m.entry.startsWith("/")) process.exit(1);
    console.log(m.entry);' "$1/version.json"
}

# The page the version just uploaded serves: its own deployment's tag, and the entry chunk only
# its build has (a content hash, so no other version's page names it). Reads new_version_page's
# locals, which bash scopes into the functions it calls.
is_new_version_page() { # <answer>
  grep -qF "name=\"citadel-deployment\" content=\"$want_deployment\"" <<<"$1" \
    && grep -qF "src=\"$want_entry\"" <<<"$1"
}

new_version_page() { # <url> <deployment> <entry>
  local url=$1 want_deployment=$2 want_entry=$3 answer last
  if answer="$(await_answer is_new_version_page curl -fsS -D - "$url")"; then
    printf '%s\n' "$answer"; return 0
  fi
  last="$(head -n 1 <<<"$answer" | tr -d '\r')"
  echo "smoke: timed out after $((SMOKE_ATTEMPTS * SMOKE_PAUSE_SECONDS))s waiting for the version just uploaded: $url never served a page naming entry $want_entry and deployment $want_deployment (last answer: ${last:-none})" >&2
  return 1
}
