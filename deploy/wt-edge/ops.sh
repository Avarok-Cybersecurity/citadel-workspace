#!/usr/bin/env bash
# The WebTransport edge's operations, one subcommand each, run by .github/workflows/wt-edge.yml.
#
#   ops.sh edge-secret   the secret the edge and the Worker share (plan D2): when the Worker holds
#                        none (or ROTATE=1), a new one is put on the Worker first, then staged on fly
#   certificate          *.wt.avarok.net from Let's Encrypt by DNS-01, when the edge holds none it
#                        issued or the one it holds is older than RENEW_AFTER_DAYS; staged on fly
#   deploy               fly's remote builder builds the image; one machine on a first deploy
#   apply-secrets        rolls out staged secrets without a new image (scheduled runs)
#   dns                  *.wt.avarok.net -> the app's dedicated IPv4 (DNS only: UDP cannot be proxied)
#
# Secrets arrive in the environment and leave only through stdin: none is echoed, logged or put
# in an argument. fly secrets: EDGE_SECRET, EDGE_TLS_CERT_PEM, EDGE_TLS_KEY_PEM, EDGE_TLS_CERT_ACME
# (a marker: the certificate was issued here, not placed by hand).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
worker="$here/../tenant-worker"
toml() { sed -n "s/^ *$1 = \"\(.*\)\"$/\1/p" "$here/fly.toml" | head -1; }
APP="$(toml app)"
SUFFIX="$(toml EDGE_HOST_SUFFIX)"
[ -n "$APP" ] && [ -n "$SUFFIX" ] || { echo "::error::fly.toml names no app or EDGE_HOST_SUFFIX"; exit 1; }
NAME="*$SUFFIX"
ZONE="$(printf '%s' "$SUFFIX" | awk -F. '{print $(NF-1)"."$NF}')"

need() { [ -n "${!1:-}" ] || { echo "::error::$1 is not set ($2)"; exit 1; }; }
need FLY_API_TOKEN "org secret CITADEL_FLY_API_TOKEN"
fly_secrets() { flyctl secrets list -a "$APP" --json; }
fly_has() { fly_secrets | jq -e --arg n "$1" 'any(.[]; .name == $n)' >/dev/null; }

edge_secret() {
  need CLOUDFLARE_API_TOKEN "org secret CITADEL_CF_DEPLOY_TOKEN"
  local held
  held="$(cd "$worker" && npx --no-install wrangler secret list --format json | jq 'any(.[]; .name == "WT_EDGE_SECRET")')"
  if [ "$held" = true ] && fly_has EDGE_SECRET && [ "${ROTATE:-0}" != 1 ]; then
    echo "edge secret: the Worker and the edge hold one"
    return
  fi
  # Worker first: until the edge restarts with the new value, its sessions are refused (403) and
  # clients take the WebSocket, which is the safe direction for a few seconds.
  local secret
  secret="$(openssl rand -hex 32)"
  printf '%s' "$secret" | (cd "$worker" && npx --no-install wrangler secret put WT_EDGE_SECRET >/dev/null)
  printf 'EDGE_SECRET=%s\n' "$secret" | flyctl secrets import --stage -a "$APP" >/dev/null
  unset secret
  echo "edge secret: new one put on the Worker and staged on the edge"
}

certificate() {
  local due
  due="$(fly_secrets | jq -r --argjson now "$(date +%s)" --argjson max "$(( ${RENEW_AFTER_DAYS:?} * 86400 ))" '
    (map(select(.name == "EDGE_TLS_CERT_ACME")) | length) as $issued
    | (map(select(.name == "EDGE_TLS_CERT_PEM"))[0].updated_at // null) as $at
    | if $issued == 0 or $at == null then "yes"
      elif ($now - ($at | fromdateiso8601)) > $max then "yes" else "no" end')"
  if [ "$due" != yes ]; then echo "certificate: current"; return; fi
  need CF_DNS_TOKEN "secret CLOUDFLARE_DNS_API_TOKEN, Zone:DNS:Edit on $ZONE"
  local dir="$RUNNER_TEMP/wt-edge-acme"
  mkdir -p "$dir" && chmod 700 "$dir"
  printf 'dns_cloudflare_api_token = %s\n' "$CF_DNS_TOKEN" > "$dir/cf.ini" && chmod 600 "$dir/cf.ini"
  python3 -m pip install --quiet --upgrade certbot certbot-dns-cloudflare
  certbot certonly --non-interactive --agree-tos --register-unsafely-without-email \
    --dns-cloudflare --dns-cloudflare-credentials "$dir/cf.ini" --dns-cloudflare-propagation-seconds 60 \
    --key-type ecdsa --elliptic-curve secp256r1 --cert-name wt-edge -d "$NAME" \
    --config-dir "$dir/etc" --work-dir "$dir/work" --logs-dir "$dir/logs"
  local live="$dir/etc/live/wt-edge"
  openssl x509 -in "$live/fullchain.pem" -noout -ext subjectAltName | grep -qF "DNS:$NAME" \
    || { echo "::error::the issued certificate does not cover $NAME"; exit 1; }
  python3 - "$live" <<'PY' | flyctl secrets import --stage -a "$APP" >/dev/null
import sys
live = sys.argv[1]
print(f'EDGE_TLS_CERT_PEM="""{open(f"{live}/fullchain.pem").read().strip()}"""')
print(f'EDGE_TLS_KEY_PEM="""{open(f"{live}/privkey.pem").read().strip()}"""')
print("EDGE_TLS_CERT_ACME=1")
PY
  rm -rf "$dir"
  echo "certificate: issued for $NAME and staged"
}

deploy() {
  (cd "$here" && flyctl deploy --remote-only --ha=false --yes)
}

apply_secrets() {
  if fly_secrets | jq -e 'any(.[]; .status == "Staged")' >/dev/null; then
    flyctl secrets deploy -a "$APP"
  else
    echo "secrets: nothing staged"
  fi
}

dns() {
  need CF_DNS_TOKEN "secret CLOUDFLARE_DNS_API_TOKEN, Zone:DNS:Edit on $ZONE"
  local ip api="https://api.cloudflare.com/client/v4" zone record body
  ip="$(flyctl ips list -a "$APP" --json | jq -r '[.[] | select(.Type == "v4")][0].Address // empty')"
  [ -n "$ip" ] || { echo "::error::$APP has no dedicated IPv4 (UDP needs one; fly's Pay As You Go plan, \$2/month)"; exit 1; }
  cf() { curl -fsS -H "Authorization: Bearer $CF_DNS_TOKEN" -H "content-type: application/json" "$@"; }
  zone="$(cf -G "$api/zones" --data-urlencode "name=$ZONE" | jq -r '.result[0].id // empty')"
  [ -n "$zone" ] || { echo "::error::no zone $ZONE for this token"; exit 1; }
  record="$(cf -G "$api/zones/$zone/dns_records" --data-urlencode "type=A" --data-urlencode "name=$NAME" | jq -c '.result[0] // empty')"
  body="$(jq -nc --arg name "$NAME" --arg ip "$ip" '{type: "A", name: $name, content: $ip, ttl: 300, proxied: false, comment: "WebTransport edge (fly.io); deploy/wt-edge/ops.sh"}')"
  if [ -z "$record" ]; then
    cf -X POST "$api/zones/$zone/dns_records" --data "$body" >/dev/null && echo "dns: $NAME A $ip created"
  elif [ "$(jq -r '.content' <<<"$record")" != "$ip" ] || [ "$(jq -r '.proxied' <<<"$record")" != false ]; then
    cf -X PUT "$api/zones/$zone/dns_records/$(jq -r '.id' <<<"$record")" --data "$body" >/dev/null && echo "dns: $NAME A $ip updated"
  else
    echo "dns: $NAME A $ip"
  fi
}

case "${1:-}" in
  edge-secret) edge_secret ;;
  certificate) certificate ;;
  deploy) deploy ;;
  apply-secrets) apply_secrets ;;
  dns) dns ;;
  *) echo "usage: ops.sh edge-secret|certificate|deploy|apply-secrets|dns" >&2; exit 2 ;;
esac
