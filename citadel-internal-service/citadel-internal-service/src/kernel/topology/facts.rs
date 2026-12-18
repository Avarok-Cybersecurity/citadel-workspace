//! What the network view states of this build and of a route, from facts rather than guesses.

use citadel_internal_service_types::{EdgeTransport, NodePlatform};
use citadel_sdk::prelude::{NatClass, P2pPath, P2pPathCell, RankedPath};

/// This build's platform: a fact of the binary, not a guess.
pub(crate) fn platform() -> Option<NodePlatform> {
    if cfg!(target_arch = "wasm32") {
        Some(NodePlatform::Browser)
    } else if cfg!(target_os = "macos") {
        Some(NodePlatform::NativeMacos)
    } else if cfg!(target_os = "linux") {
        Some(NodePlatform::NativeLinux)
    } else if cfg!(target_os = "windows") {
        Some(NodePlatform::NativeWindows)
    } else {
        None
    }
}

/// How this build reaches its workspace server: the page's agent over a browser WebSocket, the
/// native agent over the SDK's TCP stream.
pub(crate) fn c2s_transport() -> EdgeTransport {
    if cfg!(target_arch = "wasm32") {
        EdgeTransport::C2sBrowserWebSocket
    } else {
        EdgeTransport::C2sTcp
    }
}

/// The class of the path `cell` is on: the SDK's own selection, which names the relay's owner;
/// before its first step, a TURN route counts as third-party (its relay is not yet classed).
pub(crate) fn current(cell: &P2pPathCell) -> RankedPath {
    match cell.selections().reliable {
        Some(selection) => selection.path,
        None => match cell.get() {
            P2pPath::Direct => RankedPath::Direct,
            P2pPath::Turn => RankedPath::of_turn_relay(None),
            P2pPath::ServerRelay => RankedPath::ServerRelay,
        },
    }
}

/// This device's NAT, as any of its connections' attempts measured it; `None` before one ended.
pub(crate) fn local_nat(cells: &[(u64, P2pPathCell)]) -> Option<NatClass> {
    cells
        .iter()
        .find_map(|(_, cell)| cell.last_outcome())
        .map(|o| o.local_nat)
}

pub(crate) fn unix_ms() -> i64 {
    crate::rt::system_now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}
