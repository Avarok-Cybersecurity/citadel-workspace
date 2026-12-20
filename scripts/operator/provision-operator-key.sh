#!/usr/bin/env bash
# The owner's operator key (docs/plans/operator-dashboard/PLAN.md), made and announced. Run by the
# owner, on the machine whose agent should answer the operator dashboard:
#
#   scripts/operator/provision-operator-key.sh --data-dir <agent data dir> --env production|staging
#
# 1. makes <data dir>/operator-key with tools/operator-key (a new 32-byte seed from the OS, mode
#    0600, never written over an existing file). If the file exists already, its public key is
#    read instead, so a run whose step 2 failed can simply be run again.
# 2. hands the PUBLIC key to `wrangler secret put CITADEL_OPERATOR_MLDSA_PUBLIC_KEY` on stdin:
#    never an argument, never printed. The private key never leaves the file.
# 3. the owner then restarts the agent, which loads the key at start.
#
# Needs CITADEL_CF_TOKEN_FILE (a file holding a Cloudflare API token allowed to set the Worker's
# secrets), as deploy/tenant-worker/DEPLOY.md's `cfw` does, and `npm ci` done in deploy/tenant-worker.
set -euo pipefail

usage() { echo "usage: $0 --data-dir <agent data dir> --env production|staging" >&2; exit 2; }
data_dir=""; target=""
while [ $# -gt 0 ]; do
  case "$1" in
    --data-dir) data_dir="${2:-}"; shift 2 || usage ;;
    --env) target="${2:-}"; shift 2 || usage ;;
    *) usage ;;
  esac
done
[ -n "$data_dir" ] && [ -n "$target" ] || usage
case "$target" in
  production) wrangler_env=() ;;
  staging) wrangler_env=(--env staging) ;;
  *) usage ;;
esac
[ -d "$data_dir" ] || { echo "no directory $data_dir: start the agent once first, or name its --data-dir" >&2; exit 1; }
[ -n "${CITADEL_CF_TOKEN_FILE:-}" ] && [ -r "$CITADEL_CF_TOKEN_FILE" ] || { echo "CITADEL_CF_TOKEN_FILE must name a readable token file" >&2; exit 1; }

root="$(cd "$(dirname "$0")/../.." && pwd)"
key="$data_dir/operator-key"
cargo build --quiet --locked --release --manifest-path "$root/tools/operator-key/Cargo.toml"
bin="$root/tools/operator-key/target/release/operator-key"

if [ -e "$key" ]; then
  echo "using the existing $key (never replaced; delete it yourself to make a new one)" >&2
  public="$("$bin" public --private-key "$key")"
else
  public="$("$bin" keygen --private-key "$key")"
  echo "made $key (mode 0600)" >&2
fi
[[ "$public" =~ ^[0-9a-f]{3904}$ ]] || { echo "operator-key did not print a public key" >&2; exit 1; }

cd "$root/deploy/tenant-worker"
printf '%s' "$public" | CLOUDFLARE_API_TOKEN="$(tr -d '\r\n ' < "$CITADEL_CF_TOKEN_FILE")" \
  npx --no-install wrangler secret put CITADEL_OPERATOR_MLDSA_PUBLIC_KEY ${wrangler_env[@]+"${wrangler_env[@]}"}
echo "set CITADEL_OPERATOR_MLDSA_PUBLIC_KEY on $target. Restart the agent so it loads $key." >&2
