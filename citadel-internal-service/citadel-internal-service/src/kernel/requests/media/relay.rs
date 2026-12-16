//! A call's relay servers reach the path attempts it waits on.
//!
//! A connection's relay credentials are the ones its windows gave when it was dialled or
//! accepted, and they expire within the hour. A call placed later that woke the connection
//! (path_gate.rs) looked for a path with none of them usable, so behind a network that lets only
//! a relay through it could never start. The window's current servers, sent with the open,
//! replace them: the SDK gives every later attempt credentials that outlive its own.

use crate::kernel::requests::peer::answer::remember_window_relay;
use crate::kernel::requests::peer::turn::{relay_config, set_peer_turn};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::PeerTurnConfig;
use citadel_sdk::logging::warn;
use citadel_sdk::prelude::Ratchet;

/// Gives `cid`'s path attempts to `peer_cid` the servers in `turn`, and keeps them as the relay
/// the agent's own dials carry. Servers no attempt could use are not sent: setting them would
/// clear the relay a dial in flight set. A failure is logged: the call waits on what it had.
pub(super) async fn refresh<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    peer_cid: u64,
    turn: &PeerTurnConfig,
) {
    if relay_config(Some(turn), crate::rt::system_now()).is_none() {
        return;
    }
    remember_window_relay(this, cid, Some(turn));
    if let Err(err) = set_peer_turn(this.remote(), cid, peer_cid, Some(turn)).await {
        warn!(target: "citadel", "[Media] the relay for {cid} -> {peer_cid} could not be refreshed: {err}");
    }
}
