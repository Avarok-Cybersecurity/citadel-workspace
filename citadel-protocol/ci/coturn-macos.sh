#!/usr/bin/env bash
# Builds coturn on macOS from the source our relays run, into <directory>/bin, for the browser tests
# that need a TURN server where the runner's browser gathers no candidate of its own (WebKit on the
# hosted macOS runner, run 50690817939).
#
#   coturn-macos.sh <directory>
#   coturn-macos.sh version        the pinned version and checksum
#
# The pin is the one deploy/turn/server/build-coturn.sh builds the relays from; this folder is a
# workspace of its own in CI and cannot read it, so scripts/check-coturn-pins-agree.mjs holds the
# two equal. Needs libevent and OpenSSL from Homebrew.
set -euo pipefail
VERSION=4.19.2
SHA256=2c80e4dffd0eb410951ba469f5cf8bd9b4a0658afc72d816f5c519c0c988d75c
[ "${1:?usage: coturn-macos.sh <directory>|version}" != version ] || { echo "$VERSION $SHA256"; exit 0; }
OUT="$1"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/coturn.tar.gz" "https://github.com/coturn/coturn/archive/refs/tags/$VERSION.tar.gz"
echo "$SHA256  $work/coturn.tar.gz" | shasum -a 256 --check --quiet
tar -xzf "$work/coturn.tar.gz" -C "$work"
mkdir -p "$OUT/bin"
cd "$work/coturn-$VERSION"
# As the relays build it: no databases, metrics server or SCTP.
export TURN_NO_SQLITE=1 TURN_NO_PQ=1 TURN_NO_MYSQL=1 TURN_NO_MONGO=1 TURN_NO_HIREDIS=1 TURN_NO_PROMETHEUS=1 TURN_NO_SCTP=1
libevent="$(brew --prefix libevent)"
# The OpenSSL libevent itself links (openssl@3 here, openssl@4 on newer runners): coturn's
# configure refuses two OpenSSL majors in one turnserver.
deps="$(brew deps libevent)"
openssl_formula="$(grep -E '^openssl@[0-9]+$' <<<"$deps" | sed -n 1p)"
[ -n "$openssl_formula" ] || { echo "libevent names no OpenSSL dependency: $deps" >&2; exit 1; }
openssl="$(brew --prefix "$openssl_formula")"
export CFLAGS="-I$libevent/include -I$openssl/include"
export LDFLAGS="-L$libevent/lib -L$openssl/lib"
export PKG_CONFIG_PATH="$libevent/lib/pkgconfig:$openssl/lib/pkgconfig"
logged() { "$@" > build.log 2>&1 || { tail -40 build.log >&2; exit 1; }; }
logged ./configure --prefix=/nonexistent
logged make -j"$(sysctl -n hw.ncpu)"
logged bin/turnutils_rfc5769check
install -m 755 bin/turnserver "$OUT/bin/"
