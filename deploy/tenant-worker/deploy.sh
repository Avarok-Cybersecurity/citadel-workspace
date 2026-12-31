#!/usr/bin/env bash
# Deploys the tenant Worker (control plane, UI and tenant Durable Objects) to one deployment:
#   production  work.avarok.net and *.work.avarok.net          (wrangler.toml's top level)
#   staging     staging.avarok.net and *.staging.avarok.net    ([env.staging]; no billing)
# Run by the OPERATOR or the deploy workflows; DEPLOY.md is the runbook (STAGING.md for staging),
# including what must exist before the first run (the D1 database, DNS, the secrets).
#
#   CITADEL_CF_TOKEN_FILE=~/cf-token.txt CITADEL_STRIPE_KEY_FILE=~/stripe.citadel.test.rk.txt ./deploy.sh --env production
#   CITADEL_CF_TOKEN_FILE=~/cf-token.txt ./deploy.sh --env staging
#   ./deploy.sh --env <name> --dry-run     # build, gates and a bundle; no token, nothing sent to Cloudflare
#   ./deploy.sh --env <name> --preflight   # with the token: every check that can refuse a deploy; changes nothing
#
# --env is required: there is no default deployment, so a forgotten flag cannot reach production.
# What differs per deployment -- its wrangler.toml section, its required and forbidden secrets,
# whether the Stripe audit runs -- is deploy-targets.mjs, read through deploy-plan.mjs. The section
# reaches every wrangler command and config read as CLOUDFLARE_ENV ("" is the top level), set only
# after the build and the gates: those run as the test configuration, whatever the deployment.
#
# CITADEL_CF_TOKEN_FILE  a file holding the Cloudflare API token. Read here, handed to wrangler in
#                        its environment only; never an argument, never printed.
# CITADEL_FIRST_PARTY_SIGNED_DIR  the first-party apps every workspace is provisioned with, signed
#                        (`node scripts/build-first-party-apps.mjs --sign <dir>`, the deploy
#                        workflow's step with the signing secret); the server wasm embeds them.
# CITADEL_STRIPE_KEY_FILE a file holding STRIPE_SECRET_KEY=... for the read-only catalogue audit
#                        (scripts/stripe-catalogue.mjs): the prices the Worker sells must exist.
#                        A live key is refused by that script, so this deploys test mode only.
#                        Production only: staging sells nothing and is never given a Stripe key.
#
# Order: build (wasm, UI) -> local gates (vitest, stored-account compat, CSP parity) -> the D1 id
# is real -> Stripe's catalogue matches -> every secret is set -> no deleted Durable Object class
# keeps a live binding name -> wrangler's dry-run bundle -> the D1 migrations a deploy would apply
# [--preflight stops here, having changed nothing] -> D1 migrations (remote) -> deploy -> smoke.
#
# Everything before the stop can refuse the deploy, and none of it changes anything, so the deploy
# workflow runs it (--preflight) BEFORE the agent is released: a site upload Cloudflare refuses
# must not leave a new agent released beside the old site (deploy.yml; a static check holds the
# order, scripts/check-deploy-order.mjs).
set -euo pipefail
cd "$(dirname "$0")"
HERE="$(pwd)"
ROOT="$(cd ../.. && pwd)"
# Marks every build below as a deploy: the server kernel's build.rs refuses its test-only CI
# first-party root under it.
export CITADEL_DEPLOY=1

usage() { echo "usage: ./deploy.sh --env <production|staging> [--dry-run|--preflight]" >&2; exit 2; }
DEPLOY_ENV=""
MODE=deploy
while [ "$#" -gt 0 ]; do
  case "$1" in
    --env) [ "$#" -ge 2 ] || usage; DEPLOY_ENV="$2"; shift 2 ;;
    --dry-run) MODE=dry-run; shift ;;
    --preflight) MODE=preflight; shift ;;
    *) usage ;;
  esac
done
[ -n "$DEPLOY_ENV" ] || { echo "deploy: --env is required (production or staging); there is no default" >&2; usage; }

# What needs only the deployment's name, before anything is installed (deploy-targets.mjs).
plan() { node "$HERE/deploy-plan.mjs" "$DEPLOY_ENV" "$1"; }
WRANGLER_ENV="$(plan wrangler-env)" || exit 2
# vitest's Workers pool reads wrangler.toml through CLOUDFLARE_ENV: under staging's section every
# Stripe fixture is refused, and the gate failed 262 tests (deploy-staging run 50314397900). Not
# inherited from the caller either; exported for wrangler below, once the gates have run.
unset CLOUDFLARE_ENV
read -r -a REQUIRED_SECRETS <<< "$(plan required-secrets)"
read -r -a FORBIDDEN_SECRETS <<< "$(plan forbidden-secrets)"
STRIPE_AUDIT="$(plan stripe-audit)"
# Optional: TURN_KEY_ID and TURN_KEY_API_TOKEN, Cloudflare's relay (control/ice.mjs; DEPLOY.md step 4).
say() { printf '\n== %s\n' "$*"; }
fail() { echo "deploy: $*" >&2; exit 1; }

node -e 'const [maj] = process.versions.node.split("."); process.exit(Number(maj) >= 22 ? 0 : 1)' \
  || fail "Node >= 22 is required (node $(node --version))"

# The token: from the file the environment names, into this process only.
TOKEN=""
if [ "$MODE" != dry-run ]; then
  [ -n "${CITADEL_CF_TOKEN_FILE:-}" ] || fail "set CITADEL_CF_TOKEN_FILE to the file holding the Cloudflare API token"
  [ -f "$CITADEL_CF_TOKEN_FILE" ] || fail "CITADEL_CF_TOKEN_FILE names no file"
  # GNU first: on Linux `stat -f` means filesystem status and SUCCEEDS with other output, so a
  # BSD-first chain never reached its fallback and refused every CI deploy's 0600 file.
  # BSD/macOS rejects -c, so the chain falls through to its form there.
  case "$(stat -c '%a' "$CITADEL_CF_TOKEN_FILE" 2>/dev/null || stat -f '%Lp' "$CITADEL_CF_TOKEN_FILE")" in
    600|400) ;;
    *) fail "the token file is readable by others; chmod 600 it" ;;
  esac
  TOKEN="$(tr -d '\r\n ' < "$CITADEL_CF_TOKEN_FILE")"
  [ -n "$TOKEN" ] || fail "the token file is empty"
  if [ "$STRIPE_AUDIT" = 1 ]; then
    [ -n "${CITADEL_STRIPE_KEY_FILE:-}" ] || fail "set CITADEL_STRIPE_KEY_FILE for the Stripe catalogue audit"
  else
    # A deployment that sells nothing is never handed a Stripe key, not even a read-only one.
    [ -z "${CITADEL_STRIPE_KEY_FILE:-}" ] || fail "CITADEL_STRIPE_KEY_FILE is set, but the $DEPLOY_ENV deployment takes no payments; unset it"
  fi
  # Without it the server builds with no first-party apps, and every new workspace lacks them.
  [ -n "${CITADEL_FIRST_PARTY_SIGNED_DIR:-}" ] || fail "set CITADEL_FIRST_PARTY_SIGNED_DIR to the signed first-party apps (build-first-party-apps.mjs --sign)"
  [ -f "$CITADEL_FIRST_PARTY_SIGNED_DIR/calendar/app.mldsa.sig" ] || fail "CITADEL_FIRST_PARTY_SIGNED_DIR holds no signed calendar"
  [ -f "$CITADEL_FIRST_PARTY_SIGNED_DIR/synchronized-work/app.mldsa.sig" ] || fail "CITADEL_FIRST_PARTY_SIGNED_DIR holds no signed synchronized-work"
  # An app-ABI app is listed only with the module the server stores for it (kernel build.rs).
  [ -s "$CITADEL_FIRST_PARTY_SIGNED_DIR/synchronized-work/module.wasm" ] || fail "CITADEL_FIRST_PARTY_SIGNED_DIR holds no synchronized-work module.wasm"
  [ -f "$CITADEL_FIRST_PARTY_SIGNED_DIR/notepad/app.mldsa.sig" ] || fail "CITADEL_FIRST_PARTY_SIGNED_DIR holds no signed notepad"
  [ -s "$CITADEL_FIRST_PARTY_SIGNED_DIR/notepad/module.wasm" ] || fail "CITADEL_FIRST_PARTY_SIGNED_DIR holds no notepad module.wasm"
fi

# wr (wrangler with the token) and cf_retry (a read repeated on Cloudflare's 5xx/429).
# shellcheck source-path=SCRIPTDIR source=cf-retry.sh
. "$HERE/cf-retry.sh"
# await_answer and new_version_page: the smoke waits for the version it uploaded.
# shellcheck source-path=SCRIPTDIR source=smoke.sh
. "$HERE/smoke.sh"

say "dependencies"
npm ci --no-audit --no-fund

say "build: the server wasm (build.sh)"
./build.sh
# The server that ships must not carry the CI first-party root's key, whatever built it.
"$ROOT/scripts/ci-first-party-key.sh" absent server-wasm/pkg/*.wasm
say "build: the UI (build-ui.sh)"
./build-ui.sh

say "gates"
npx --no-install vitest run
# The auth-record census reads the account records this SDK stores.
cargo test --locked -p tenant-storage-compat
node "$ROOT/scripts/check-preview-csp-matches-production.mjs"

say "published pages: apart from the workspaces"
node "$HERE/check-publish-separation.mjs" "$DEPLOY_ENV"

# From here on every wrangler command and config read is the deployment's.
export CLOUDFLARE_ENV="$WRANGLER_ENV"
# The configuration wrangler will deploy, as wrangler reads it: the section's D1 and hosts.
DB_NAME="$(plan d1-name)"
DB_PLACEHOLDER="$(plan d1-placeholder)"
CONTROL_HOST="$(plan control-host)"
SMOKE_TENANT_HOST="$(plan smoke-tenant-host)"
# The published pages' own Worker is deployed only while the deployment has a domain for it.
PUBLISHED_DOMAIN="$(plan published-domain)"
PUBLISH_CONFIG="$HERE/publish-worker/wrangler.toml"

if [ "$MODE" = dry-run ]; then
  say "dry run ($DEPLOY_ENV): bundling without uploading"
  CI=1 npx --no-install wrangler deploy --dry-run --outdir "$HERE/.deploy-dry-run"
  CI=1 npx --no-install wrangler deploy --dry-run --config "$PUBLISH_CONFIG" --outdir "$HERE/.deploy-dry-run/published"
  [ "$DB_PLACEHOLDER" = 0 ] || echo "NOTE: the $DEPLOY_ENV D1 database_id in wrangler.toml is still the placeholder; a real deploy refuses it."
  echo "dry run OK: nothing was sent to Cloudflare"
  exit 0
fi

[ "$DB_PLACEHOLDER" = 0 ] \
  || fail "the $DEPLOY_ENV D1 database_id in wrangler.toml is the placeholder; run \`wrangler d1 create $DB_NAME\` and paste its id (DEPLOY.md step 2)"

if [ "$STRIPE_AUDIT" = 1 ]; then
  say "Stripe: the catalogue matches billing/tiers.json (read-only)"
  node "$ROOT/scripts/stripe-catalogue.mjs" "$CITADEL_STRIPE_KEY_FILE"
else
  say "Stripe: skipped; the $DEPLOY_ENV deployment takes no payments"
fi

say "secrets: every required one is set"
# And one per relay server TURN_POOL lists: without it no member could be given that server.
RELAY_SECRETS="$(node turn-secret-names.mjs ./wrangler.toml "$DEPLOY_ENV")" || fail "could not read TURN_POOL from wrangler.toml"
for name in $RELAY_SECRETS; do REQUIRED_SECRETS+=("$name"); done
# JSON on stdout; wrangler's notes, minus any auth-header line, on stderr.
secret_names() {
  CLOUDFLARE_API_TOKEN="$TOKEN" CI=1 npx --no-install wrangler secret list --format json 2> >(awk '!/Bearer|Authorization/' >&2)
}
SECRETS_JSON="$(cf_retry secret_names)" \
  || fail "could not list the Worker's secrets (does the $DEPLOY_ENV Worker exist? DEPLOY.md step 4 creates it with its secrets)"
# The names in "$@" that are set (want=1) or not set (want=0) on the Worker.
secrets_where() {
  printf '%s' "$SECRETS_JSON" | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const have = new Set(JSON.parse(s).map((x) => x.name));
      const want = process.argv[1] === "1";
      console.log(process.argv.slice(2).filter((n) => have.has(n) === want).join(" "));
    });' "$@"
}
missing="$(secrets_where 0 "${REQUIRED_SECRETS[@]}")"
[ -z "$missing" ] || fail "secrets not set: $missing (wrangler secret put <NAME> --env \"$WRANGLER_ENV\"; DEPLOY.md step 4)"
echo "set: ${REQUIRED_SECRETS[*]}"
# A secret that belongs to another deployment (a staging-only check, a Stripe key on staging) is
# refused before anything changes, beside the Worker's own refusal at request time.
present="$(secrets_where 1 "${FORBIDDEN_SECRETS[@]}")"
[ -z "$present" ] || fail "secrets that must not exist on the $DEPLOY_ENV Worker are set: $present (wrangler secret delete <NAME>)"

say "Durable Objects: no deleted class keeps a live binding name"
# The API refuses that (code 10061) only after the build and the D1 migrations, and the dry run
# cannot see it, so ask the live Worker first (do-binding-rule.mjs; DEPLOY.md).
cf_retry env CLOUDFLARE_API_TOKEN="$TOKEN" node "$HERE/check-do-bindings.mjs" ./wrangler.toml "$DEPLOY_ENV"

say "bundle: what wrangler would upload (dry run)"
cf_retry wr deploy --dry-run --outdir "$HERE/.deploy-dry-run"
cf_retry wr deploy --dry-run --config "$PUBLISH_CONFIG" --outdir "$HERE/.deploy-dry-run/published"

say "D1: the migrations a deploy would apply (remote, read-only)"
cf_retry wr d1 migrations list "$DB_NAME" --remote

if [ "$MODE" = preflight ]; then
  echo "preflight OK: every check passed; nothing was changed on Cloudflare"
  exit 0
fi

# Not repeated on a 5xx: these two change Cloudflare's state (cf-retry.sh says why).
say "D1: migrations, remote"
wr d1 migrations apply "$DB_NAME" --remote

if [ -n "$PUBLISHED_DOMAIN" ]; then
  # First: the Worker below is bound to it, and Cloudflare refuses a binding to one that is not there.
  say "deploy: published pages, on $PUBLISHED_DOMAIN"
  wr deploy --config "$PUBLISH_CONFIG"
fi

say "deploy"
wr deploy

say "smoke: the deployed site and a tenant host"
# Newly attached routes take seconds to reach the edge (until then the proxied placeholder record
# answers 522), and the version just uploaded seconds more to answer everywhere: until then the
# previous one does. Every check on `page`, its headers included, reads the new version's answer
# (smoke.sh); a site still not serving it after 60s is a failed deploy.
ENTRY="$(built_entry "$HERE/ui-dist")" || fail "ui-dist/version.json names no entry chunk"
page="$(new_version_page "https://$CONTROL_HOST/create" "$DEPLOY_ENV" "$ENTRY")" || exit 1
grep -q 'name="citadel-control-plane" content="/api"' <<<"$page" || fail "the page does not carry the control-plane meta tag"
grep -qi '^content-security-policy:.*challenges.cloudflare.com' <<<"$page" || fail "the page's CSP does not allow Turnstile"
# A 5xx or 429 here is Cloudflare's edge, not the answer being checked; any other code is.
probe_status() {
  local code; code="$(curl -s -o /dev/null -w '%{http_code}' "https://$SMOKE_TENANT_HOST/")"
  case "$code" in 5??|429) echo "HTTP $code"; return 1 ;; esac
  echo "$code"
}
status="$(cf_retry probe_status)" || true
[ "$status" = 426 ] || fail "a tenant host answered a plain request with $status, not 426"

# The app's "Sign in with another device" passes its codes through /pair/ on the site itself. An
# empty slot answers 404 in JSON; the site's own page there means no device can be added. The
# version just uploaded takes a few seconds to answer everywhere, so it is waited for as above.
is_pairing_drop_box() { [[ "$1" == "404 application/json"* ]]; }
pairing="$(await_answer is_pairing_drop_box curl -s -o /dev/null -w '%{http_code} %{content_type}' "https://$CONTROL_HOST/pair/v1/$(printf '0%.0s' $(seq 1 64))/offer")" \
  || fail "the pairing drop box on $CONTROL_HOST answered '$pairing', not 404 in JSON"
echo "deploy OK ($DEPLOY_ENV)"
