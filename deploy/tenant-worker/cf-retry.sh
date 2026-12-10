# shellcheck shell=bash
# Cloudflare calls that may be repeated, repeated when Cloudflare says it failed on its side.
#
# Deploy for 8f6f76e (2026-12-07) died on one answer: `wrangler d1 migrations list --remote`,
# a read, got "A request to the Cloudflare API (/accounts) failed. unhandled server error
# [code: 500]". A 5xx or a 429 says nothing about the request, so a read, or a call whose second
# run changes nothing the first did not, is run again: up to CF_ATTEMPTS runs, pausing 5, 10 and
# 20 s. Anything else -- a 4xx, an auth error, a refusal -- fails at once, as it did.
#
# Only for calls that are safe to repeat. deploy.sh does NOT pass these through it, and why:
#   wrangler d1 migrations apply  runs SQL; a 500 after a statement landed but before wrangler
#                                 recorded the file leaves state a second run would act on.
#   wrangler deploy               a 500 can arrive after the upload, routes or DO migrations
#                                 took effect; the next Deploy run, not this one, repeats it.
#
# Sourced by deploy.sh (and its test). Usage:
#   wr <wrangler arguments...>   wrangler with the token, auth-header lines dropped
#   cf_retry <command...>        runs it; the success's stdout to stdout, everything else to stderr

readonly CF_ATTEMPTS=4
readonly CF_PAUSE_SECONDS=5
# What a 5xx or 429 looks like in wrangler's error ("[code: 500]", "unhandled server error"), in
# curl -f's ("returned error: 503") and in this repo's own messages ("HTTP 502").
readonly CF_TRANSIENT='\[code: (5[0-9]{2}|429)\]|unhandled server error|Too Many Requests|returned error: (5[0-9]{2}|429)([^0-9]|$)|HTTP (5[0-9]{2}|429)([^0-9]|$)'

# wrangler with the token in its environment, and any line that could echo an auth header dropped.
# awk, not `grep -v`: grep exits 1 when it prints nothing, which pipefail would read as a failure.
# wrangler's own status, whether or not the caller set pipefail.
wr() {
  CLOUDFLARE_API_TOKEN="$TOKEN" CI=1 npx --no-install wrangler "$@" 2>&1 | awk '!/Bearer|Authorization/'
  return "${PIPESTATUS[0]}"
}

cf_retry() { # <command...>
  local attempt=1 status out err pause
  err="$(mktemp)"
  while :; do
    status=0
    out="$("$@" 2>"$err")" || status=$?
    cat "$err" >&2
    # Only a success's stdout is the caller's: a failed attempt's goes to the log, so a caller
    # capturing JSON never reads an error page in front of it.
    if [ "$status" -eq 0 ]; then
      [ -z "$out" ] || printf '%s\n' "$out"
      rm -f "$err"; return 0
    fi
    [ -z "$out" ] || printf '%s\n' "$out" >&2
    if ! grep -qE "$CF_TRANSIENT" <<<"$out$(cat "$err")"; then rm -f "$err"; return "$status"; fi
    if [ "$attempt" -ge "$CF_ATTEMPTS" ]; then
      echo "cf_retry: Cloudflare still failing on its side after $CF_ATTEMPTS attempts: $*" >&2
      rm -f "$err"; return "$status"
    fi
    pause=$((CF_PAUSE_SECONDS << (attempt - 1)))
    echo "cf_retry: a 5xx/429 from Cloudflare (attempt $attempt/$CF_ATTEMPTS); again in ${pause}s: $*" >&2
    sleep "$pause"
    attempt=$((attempt + 1))
  done
}
