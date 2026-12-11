#!/usr/bin/env bash
# The relay's certificate, from Let's Encrypt over port 80, opened only while one is being issued.
#
#   certificate.sh issue     get it now (needs this host's DNS records); certbot's own timer renews it
#   certificate.sh open      (certbot's pre-hook)     port 80, closed by the firewall in 10 minutes
#   certificate.sh install   (certbot's deploy-hook)  hand the new one to the relay, calls kept
#   certificate.sh placeholder   a self-signed one, so the relay can start before DNS exists
set -euo pipefail
HOST="$(cat /etc/turn/host)"
TLS=/etc/turn/tls
SELF=/usr/local/sbin/turn-certificate

give() { # <certificate> <key>: both replaced before the relay is told
  install -d -m 750 -o root -g turnserver "$TLS"
  install -m 640 -o root -g turnserver "$1" "$TLS/fullchain.pem.new"
  install -m 640 -o root -g turnserver "$2" "$TLS/privkey.pem.new"
  mv "$TLS/privkey.pem.new" "$TLS/privkey.pem"
  mv "$TLS/fullchain.pem.new" "$TLS/fullchain.pem"
  if systemctl is-active --quiet coturn; then systemctl reload coturn; fi
}

case "${1:-}" in
  issue)
    ask() {
      certbot certonly --standalone --non-interactive --agree-tos --register-unsafely-without-email \
        --key-type ecdsa --cert-name relay -d "$HOST" --pre-hook "$SELF open" --deploy-hook "$SELF install" "$@"
    }
    # First from the staging server: a mistake must not use up the week's real certificates.
    ask --dry-run
    ask --keep-until-expiring
    # --keep-until-expiring issues nothing and runs no hook when one is already held.
    RENEWED_LINEAGE=/etc/letsencrypt/live/relay "$SELF" install
    ;;
  open) nft add element inet turn briefly '{ 80 timeout 10m }' ;;
  install) give "${RENEWED_LINEAGE:?set by certbot}/fullchain.pem" "$RENEWED_LINEAGE/privkey.pem" ;;
  placeholder)
    [ ! -s "$TLS/fullchain.pem" ] || exit 0
    made="$(mktemp -d)"; trap 'rm -rf "$made"' EXIT
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj "/CN=$HOST" \
      -addext "subjectAltName=DNS:$HOST" -keyout "$made/key" -out "$made/cert" 2>/dev/null
    give "$made/cert" "$made/key"
    ;;
  *) echo "usage: certificate.sh issue|open|install|placeholder" >&2; exit 2 ;;
esac
