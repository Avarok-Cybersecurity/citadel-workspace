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

/// How this session reaches its workspace server, from the address it signed in to: the page's
/// agent always over a browser WebSocket; the native agent over a WebSocket to a hosted tenant
/// (`wss://`), else over the SDK's TCP stream. WebTransport only once v3 moves a session onto it.
pub(crate) fn c2s_transport(server_address: &str) -> EdgeTransport {
    let websocket = server_address.starts_with("wss://") || server_address.starts_with("ws://");
    if cfg!(target_arch = "wasm32") {
        EdgeTransport::C2sBrowserWebSocket
    } else if websocket {
        EdgeTransport::C2sWebSocket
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
            P2pPath::PeerRelay => RankedPath::Volunteer,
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
