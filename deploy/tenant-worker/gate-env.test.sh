#!/usr/bin/env bash
# Tests that deploy.sh's build and gates run as the TEST configuration whatever --env names, and
# that wrangler alone is given the deployment's section (CLOUDFLARE_ENV). deploy-staging run
# 50314397900 failed 262 vitest tests: the export reached the gate, whose Workers pool then read
# wrangler.toml as staging and refused every Stripe fixture.
#
# Runs the real deploy.sh, --dry-run, from a copy of its directory: the build scripts and gates are
# fakes that record the CLOUDFLARE_ENV they were given, so nothing is built and nothing is sent.
# deploy-plan.mjs, check-publish-separation.mjs and both wrangler.toml are the real ones (links), so it needs this directory's
# `npm ci` and Node >= 22, as deploy.sh does.
#
# Usage: bash deploy/tenant-worker/gate-env.test.sh
# shellcheck disable=SC2016 # the checks are eval'd strings, expanded when run
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
FAILS=()
[ -d "$HERE/node_modules/wrangler" ] || { echo "gate-env.test.sh: run npm ci in $HERE first" >&2; exit 2; }

# Each fake records "<what> CLOUDFLARE_ENV=<value, or unset>".
record='echo "$WHAT CLOUDFLARE_ENV=${CLOUDFLARE_ENV-unset}" >>"$STATE/calls"'
mkdir -p "$WORK/bin" "$WORK/scripts"
fake() { # <path> <what>
  printf '#!/usr/bin/env bash\nWHAT="%s"\n%s\n' "$2" "$record" >"$1"; chmod +x "$1"
}
fake "$WORK/bin/npm" npm
fake "$WORK/bin/cargo" "cargo test"
printf '#!/usr/bin/env bash\ncase "$2" in vitest) WHAT=vitest ;; wrangler) WHAT="wrangler $3" ;; *) WHAT="npx $*" ;; esac\n%s\n' "$record" >"$WORK/bin/npx"
chmod +x "$WORK/bin/npx"
fake "$WORK/scripts/ci-first-party-key.sh" "first-party key check"
printf 'import { appendFileSync } from "node:fs";\nappendFileSync(`${process.env.STATE}/calls`, `csp parity CLOUDFLARE_ENV=${process.env.CLOUDFLARE_ENV ?? "unset"}\\n`);\n' \
  >"$WORK/scripts/check-preview-csp-matches-production.mjs"

tree() { # <deploy.sh> : a copy of deploy/tenant-worker in which only <deploy.sh> and the builds differ
  local dir="$WORK/tree/deploy/tenant-worker"
  rm -rf "$WORK/tree"; mkdir -p "$dir"
  ln -s "$WORK/scripts" "$WORK/tree/scripts"
  for f in deploy-plan.mjs deploy-targets.mjs check-publish-separation.mjs publish-separation-rule.mjs publish-worker \
    control node_modules wrangler.toml cf-retry.sh smoke.sh; do ln -s "$HERE/$f" "$dir/$f"; done
  cp "$1" "$dir/deploy.sh"
  fake "$dir/build.sh" "build.sh"
  fake "$dir/build-ui.sh" "build-ui.sh"
  echo "$dir/deploy.sh"
}

run_deploy() { # <deploy.sh> <env> [caller's CLOUDFLARE_ENV] : sets CODE, OUT, CALLS
  local script; script="$(tree "$1")"
  export STATE; STATE="$(mktemp -d "$WORK/state.XXXX")"
  CODE=0
  if [ "$#" -ge 3 ]; then
    OUT=$(PATH="$WORK/bin:$PATH" CLOUDFLARE_ENV="$3" bash "$script" --env "$2" --dry-run 2>&1) || CODE=$?
  else
    OUT=$(PATH="$WORK/bin:$PATH" bash -c 'unset CLOUDFLARE_ENV; exec bash "$@"' _ "$script" --env "$2" --dry-run 2>&1) || CODE=$?
  fi
  CALLS=$(cat "$STATE/calls" 2>/dev/null || true)
}
saw() { grep -qxF "$1 CLOUDFLARE_ENV=$2" <<<"$CALLS"; }
gates_unset() { local g; for g in build.sh build-ui.sh vitest "cargo test" "csp parity"; do saw "$g" unset || return 1; done; }
expect() { local name=$1; shift; if "$@"; then echo "ok: $name"; else FAILS+=("$name"); echo "FAIL: $name (exit $CODE)"; printf '%s\n' "$OUT" "$CALLS" | sed 's/^/    /'; fi; }

cases() { # <deploy.sh>
  run_deploy "$1" staging
  expect "staging: the build and every gate run with no CLOUDFLARE_ENV" eval '[ "$CODE" -eq 0 ] && gates_unset'
  expect "staging: wrangler is given the staging section" eval 'saw "wrangler deploy" staging'
  run_deploy "$1" staging staging
  expect "staging, the caller exporting CLOUDFLARE_ENV=staging: the gates still run without it" eval '[ "$CODE" -eq 0 ] && gates_unset && saw "wrangler deploy" staging'
  run_deploy "$1" production
  expect "production: the gates run with no CLOUDFLARE_ENV, wrangler with the top level" eval '[ "$CODE" -eq 0 ] && gates_unset && saw "wrangler deploy" ""'
}
echo "== deploy.sh --dry-run"
cases "$HERE/deploy.sh"

control() { # <name> <sed expression> <case expected to fail>
  local copy="$WORK/control-$1.sh" before=${#FAILS[@]}
  sed "$2" "$HERE/deploy.sh" >"$copy"
  if cmp -s "$copy" "$HERE/deploy.sh"; then FAILS+=("control $1 did not apply"); return; fi
  cases "$copy" >"$WORK/control-$1.log" 2>&1 || true
  FAILS=("${FAILS[@]:0:$before}")
  if grep -q "^FAIL: $3" "$WORK/control-$1.log"; then echo "ok: control $1 fails \"$3\""
  else FAILS+=("control $1 did not fail \"$3\""); echo "FAIL: control $1 did not fail \"$3\""; fi
}
# The defect itself: the deployment's section exported before the gates.
control export-before-gates 's/^unset CLOUDFLARE_ENV$/export CLOUDFLARE_ENV="$WRANGLER_ENV"/' "staging: the build and every gate"
control caller-env-inherited '/^unset CLOUDFLARE_ENV$/d' "staging, the caller exporting"
control never-exported '/^export CLOUDFLARE_ENV="\$WRANGLER_ENV"$/d' "staging: wrangler is given"

if [ "${#FAILS[@]}" -gt 0 ]; then printf 'FAILED: %s\n' "${FAILS[@]}"; exit 1; fi
echo "gate-env.test.sh: every case and 3 controls passed"
