# shellcheck shell=bash
# Sourced: builds tools/pq-handshake and sets PQ_HANDSHAKE to it. Every check that opens TLS to an
# agent's loopback speaks through that client: the agent admits the browser's post-quantum key
# exchange alone (docs/plans/aws-lc-rs.md), and curl, openssl s_client and Python's ssl offer none
# on most runners. Agent 0.15.37's package smokes still dialled with curl, got '000' from all three
# platforms, and blocked its release (Deploy run 51663135980).
#
# Its own target dir, so a CARGO_TARGET_DIR set for the agent's build does not move it.
PQ_TOOL="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../tools/pq-handshake" && pwd)"
cargo build --quiet --release --locked --manifest-path "$PQ_TOOL/Cargo.toml" --target-dir "$PQ_TOOL/target"
PQ_HANDSHAKE="$PQ_TOOL/target/release/pq-handshake"
[ -x "$PQ_HANDSHAKE" ] || PQ_HANDSHAKE="$PQ_HANDSHAKE.exe"
[ -x "$PQ_HANDSHAKE" ] || { echo "::error::tools/pq-handshake built no binary at $PQ_HANDSHAKE" >&2; exit 1; }
export PQ_HANDSHAKE
