//! Starting a connection's lane: its driver takes lane frames off the reliable stream, and the
//! application receives what is left.

use super::driver::{Driver, SharedMessengerTx};
use super::reason::PeerClosing;
use super::shared::LaneShared;
use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::peer::channel::ReceiverType;
use crate::proto::remote::NodeRemote;
use crate::proto::state_container::VirtualConnectionType;
use crate::ProtocolMessengerRx;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::crypto::SecurityLevel;
use std::sync::Arc;

/// On a connection that runs a lane (`lane_connection`), starts the lane's driver over the
/// reliable stream and receives the application's messages from it; any other reads the
/// stream directly.
#[allow(clippy::too_many_arguments)]
pub(crate) fn start_lane<R: Ratchet>(
    node_remote: &NodeRemote<R>,
    vconn_type: VirtualConnectionType,
    security_level: SecurityLevel,
    lane: Option<(citadel_negotiation::ConnectionId, Option<DisconnectToken>)>,
    closing: PeerClosing,
    tx: &SharedMessengerTx<R>,
    inbound: ProtocolMessengerRx<R>,
) -> (ReceiverType<R>, Option<Arc<LaneShared<R>>>) {
    let Some((connection, disconnect_token)) = lane else {
        let rx = Box::new(inbound);
        return (ReceiverType::OrderedReliable { rx }, None);
    };
    let (outbound_tx, outbound_rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let shared = Arc::new(LaneShared::new(
        connection,
        outbound_tx,
        closing,
        node_remote.clone(),
        vconn_type,
        disconnect_token,
    ));
    let (app_tx, app_rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    let driver = Driver {
        shared: shared.clone(),
        tx: tx.clone(),
        target: vconn_type,
        security_level,
    };
    spawn!(driver.run(inbound, app_tx, outbound_rx));
    (ReceiverType::Lane { rx: app_rx }, Some(shared))
}
