#!/usr/bin/env bash
# Builds the coturn our relays run, from its pinned source, into <directory>/bin.
#
#   build-coturn.sh <directory>
#   build-coturn.sh version        the pinned version
#
# Our own build, because Ubuntu's coturn is years behind on security fixes (README.md). To update:
# change both values, let the tests pass with the new version, then run setup.sh on one server at a
# time. The turn-check workflow says when there is a newer release.
set -euo pipefail
VERSION=4.19.2
SHA256=2c80e4dffd0eb410951ba469f5cf8bd9b4a0658afc72d816f5c519c0c988d75c
[ "${1:?usage: build-coturn.sh <directory>|version}" != version ] || { echo "$VERSION"; exit 0; }
OUT="$1"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/coturn.tar.gz" "https://github.com/coturn/coturn/archive/refs/tags/$VERSION.tar.gz"
echo "$SHA256  $work/coturn.tar.gz" | sha256sum --check --quiet
tar -xzf "$work/coturn.tar.gz" -C "$work"
mkdir -p "$OUT/bin"
cd "$work/coturn-$VERSION"
# Without the databases, the metrics server and SCTP, none of which we use; with the distribution's
# hardening flags.
export TURN_NO_SQLITE=1 TURN_NO_PQ=1 TURN_NO_MYSQL=1 TURN_NO_MONGO=1 TURN_NO_HIREDIS=1 TURN_NO_PROMETHEUS=1 TURN_NO_SCTP=1
export DEB_BUILD_MAINT_OPTIONS=hardening=+all
CFLAGS="$(dpkg-buildflags --get CFLAGS) $(dpkg-buildflags --get CPPFLAGS)"
LDFLAGS="$(dpkg-buildflags --get LDFLAGS)"
export CFLAGS LDFLAGS
logged() { "$@" > build.log 2>&1 || { tail -40 build.log >&2; exit 1; }; }
logged ./configure --prefix=/nonexistent
logged make -j"$(nproc)"
logged bin/turnutils_rfc5769check
install -m 755 -t "$OUT/bin" bin/turnserver bin/turnutils_stunclient bin/turnutils_uclient bin/turnutils_peer
