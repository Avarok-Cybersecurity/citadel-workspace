#!/usr/bin/env bash
# A throwaway self-signed certificate for the TLS edge, made in the caller's temp dir, for one
# hostname. Prints the base64 SHA-256 of its public key (SPKI), which run.mjs --trust-spki
# gives Chromium so it trusts this certificate and no other.
# Usage: make-cert.sh <dir> <hostname>
set -euo pipefail
dir=$1 host=$2
mkdir -p "$dir"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1 \
    -subj "/CN=$host" -addext "subjectAltName=DNS:$host" \
    -keyout "$dir/key.pem" -out "$dir/cert.pem" 2>/dev/null
openssl x509 -in "$dir/cert.pem" -pubkey -noout | openssl pkey -pubin -outform der |
    openssl dgst -sha256 -binary | base64
