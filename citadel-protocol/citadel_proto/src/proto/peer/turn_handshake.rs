//! The TURN stage's QUIC handshake bound, one value for both ends.
//!
//! The listener is ready once it has sent `ListenerReady`; the dialler dials on reading it. The
//! dialler's handshake and the listener's accept are both bounded by [`RELAYED_HANDSHAKE_WINDOW`],
//! so a handshake that fails ends both ends' stage together, as in the direct stage
//! (`link::p2p::direct::handshake_window`). Before, the dialler had a server connect's 4 s and
//! the listener waited out the whole stage.

use std::time::Duration;

use crate::proto::link::p2p::direct::accept_within;
use crate::proto::misc::net::{GenericNetworkListener, GenericNetworkStream};
use crate::proto::peer::p2p_outcome::StageError;

/// How long either end of the TURN stage waits for the QUIC handshake through the relay: one
/// connect to a TURN server, since the handshake crosses the relay as that connect did.
pub(crate) const RELAYED_HANDSHAKE_WINDOW: Duration =
    citadel_types::proto::timing::TURN_CONNECT_TIMEOUT;

/// The listening end's accept, bounded by [`RELAYED_HANDSHAKE_WINDOW`].
pub(crate) async fn accept_relayed(
    listener: GenericNetworkListener,
) -> Result<GenericNetworkStream, StageError> {
    accept_within(listener, RELAYED_HANDSHAKE_WINDOW).await
}

#[cfg(test)]
#[path = "turn_handshake_tests.rs"]
mod tests;
