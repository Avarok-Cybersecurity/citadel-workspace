#!/usr/bin/env bash
# Does the pinned agent run on this host and know every flag its units give it (--vpn-startup,
# --vpn-deregister)? setup.sh asks before each install or dry run, as the login's own user, from the
# directory it staged. Nothing starts: with --help the agent reads its arguments, prints and exits.
set -euo pipefail
cd "$(dirname "$0")"
fail() { echo "vpn-proof-flags: $*" >&2; exit 1; }
UNIT_FILE=citadel-vpn-proof-deregister.service
line="$(sed -n 's/^ExecStart=[^ ]* //p' "$UNIT_FILE")"
read -ra arguments <<<"$line"
case " $line " in *" --vpn-startup "*" --vpn-deregister "*) ;; *) fail "$UNIT_FILE gives neither --vpn-startup nor --vpn-deregister" ;; esac
said="$(TMPDIR="$PWD" timeout 20 ./citadel-vpn-proof-agent "${arguments[@]}" --help 2>&1)" \
  || fail "the pinned agent does not run here with its units' flags: $(head -n 3 <<<"$said")"
echo "the pinned agent runs here and takes its units' flags"
