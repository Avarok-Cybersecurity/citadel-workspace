#!/usr/bin/env bash
# The WebTransport edge beside the relay (README.md "WebTransport edge"); run by install.sh, as
# root, from the same directory, when render.mjs wrote wt-edge.env. Safe to run again.
#
#   install-wt.sh [--dry-run]
#
# Made here once and never shown: the edge secret and the certificate's key. The key's request
# (request.csr) is public; setup.sh brings it back for CI, which issues the certificate.
set -euo pipefail
cd "$(dirname "$0")"
DRY=no
if [ "${1:-}" = --dry-run ]; then DRY=yes; fi
# shellcheck source=put.sh
. ./put.sh
fail() { echo "install-wt: $*" >&2; exit 1; }

ETC=/etc/wt-edge
TLS=$ETC/tls
HOST="$(sed -n 's/^EDGE_HOST=//p' wt-edge.env)"
STATUS="$(sed -n 's/^EDGE_STATUS_LISTEN=//p' wt-edge.env)"
[ -n "$HOST" ] && [ -n "$STATUS" ] || fail "wt-edge.env names no EDGE_HOST or EDGE_STATUS_LISTEN"
pin() { python3 -c 'import json,sys; v=json.load(open("wt-edge-release.json"))[sys.argv[1]]; assert v, sys.argv[1]; print(v)' "$1"; }
VERSION="$(pin version)"
SHA256="$(pin sha256)" || fail "wt-edge-release.json pins no sha256: release the edge first"

# The binary setup.sh brought, checked against the pin before anything else, even in a dry run.
HOME_OF=/opt/citadel-wt-edge/$VERSION
RESTART=no
if [ -e citadel-wt-edge ]; then
  got="$(openssl dgst -sha256 -r citadel-wt-edge | cut -d' ' -f1)"
  [ "$got" = "$SHA256" ] || fail "citadel-wt-edge is $got, not the pinned $SHA256"
  if put citadel-wt-edge "$HOME_OF/citadel-wt-edge" 755 root; then RESTART=yes; fi
elif [ "$DRY" = yes ]; then
  [ -x "$HOME_OF/citadel-wt-edge" ] || echo "would install citadel-wt-edge $VERSION ($SHA256), brought by setup.sh"
else
  fail "no citadel-wt-edge beside this script: setup.sh brings it"
fi
if [ "$(readlink /usr/local/bin/citadel-wt-edge || true)" != "$HOME_OF/citadel-wt-edge" ]; then
  act ln -sfn "$HOME_OF/citadel-wt-edge" /usr/local/bin/citadel-wt-edge
  RESTART=yes
fi

getent passwd wt-edge >/dev/null 2>&1 || act useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin wt-edge
act install -d -m 750 -o root -g wt-edge "$ETC" "$TLS"
[ -s $ETC/secret ] || act sh -c "umask 077; openssl rand -hex 32 > $ETC/secret"
# The key, its request and a placeholder certificate, once: the edge starts before CI has issued
# the real one, and the Worker sends nobody to it until it reports a public certificate (ready).
if [ ! -s $TLS/privkey.pem ]; then
  act sh -c "umask 027; openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out $TLS/privkey.pem && chgrp wt-edge $TLS/privkey.pem"
fi
# OpenSSL writes a private key 0600 whatever the umask; the edge (User=wt-edge) reads it by group.
act chmod 640 $TLS/privkey.pem
if [ ! -s $ETC/request.csr ]; then
  act openssl req -new -key $TLS/privkey.pem -subj "/CN=$HOST" -addext "subjectAltName=DNS:$HOST" -out $ETC/request.csr
fi
if [ ! -s $TLS/fullchain.pem ]; then
  act sh -c "umask 027; openssl req -x509 -key $TLS/privkey.pem -days 30 -subj /CN=$HOST -addext subjectAltName=DNS:$HOST -out $TLS/fullchain.pem && chgrp wt-edge $TLS/fullchain.pem"
fi

if put wt-edge.env $ETC/edge.env 644 root; then RESTART=yes; fi
put wt-ops.env $ETC/ops.env 644 root || true
if put wt-edge.service /etc/systemd/system/wt-edge.service 644 root; then RESTART=yes; fi
# The previous secret, while one is being replaced (README.md "A new secret"): loaded while its
# file exists, and dropped once it is removed.
DROP_IN=/etc/systemd/system/wt-edge.service.d/previous-secret.conf
PREVIOUS="$(sed -n 's/^LoadCredential=edge-secret-previous://p' wt-edge-previous-secret.conf)"
[ -n "$PREVIOUS" ] || fail "wt-edge-previous-secret.conf names no previous secret"
if [ -s "$PREVIOUS" ]; then
  if put wt-edge-previous-secret.conf "$DROP_IN" 644 root; then RESTART=yes; fi
elif [ -e "$DROP_IN" ]; then
  act rm -f "$DROP_IN"
  RESTART=yes
fi
put wt-edge-ops.py /usr/local/lib/citadel/wt-edge-ops.py 755 root || true
for unit in wt-status.service wt-status.timer wt-cert.service wt-cert.timer; do
  put "$unit" "/etc/systemd/system/$unit" 644 root || true
done
act systemctl daemon-reload
act systemctl enable --quiet wt-edge wt-status.timer wt-cert.timer
if [ "$RESTART" = yes ]; then act systemctl restart wt-edge; else act systemctl start wt-edge; fi
act systemctl start wt-status.timer wt-cert.timer
act systemctl is-active wt-edge
act curl -fsS --max-time 5 "http://$STATUS/healthz"
[ "$DRY" = yes ] || echo "the edge answers on its status port"
