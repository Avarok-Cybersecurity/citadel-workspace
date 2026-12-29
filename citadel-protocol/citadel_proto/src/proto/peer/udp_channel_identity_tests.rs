//! A UDP channel says which peer connection it belongs to, on both halves, so the agent can
//! refuse a channel of a connection that has since been replaced under the same peer CID.

use super::*;
use crate::proto::outbound_sender::unbounded;
use crate::proto::state_container::test_support::node_remote;
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_io::tokio;
use std::sync::atomic::AtomicU64;

const LOCAL_CID: u64 = 10;
const PEER_CID: u64 = 20;

async fn channel(token: Option<DisconnectToken>) -> UdpChannel<StackedRatchet> {
    let (queue, _) = unbounded();
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 0));
    let send_half = OutboundUdpSender::new(
        queue,
        addr,
        addr,
        false,
        SecurityLevel::Standard,
        Arc::new(
            crate::proto::misc::datagram_carriage::DatagramCarriage::new(
                crate::proto::misc::datagram_carriage::DatagramCarrier::Punched,
                1200,
            ),
        ),
        Arc::new(AtomicU64::new(0)),
    );
    let (_datagrams, rx) = citadel_io::tokio::sync::mpsc::unbounded_channel();
    UdpChannel::new(
        send_half,
        rx,
        PEER_CID,
        VirtualConnectionType::LocalGroupPeer {
            session_cid: LOCAL_CID,
            peer_cid: PEER_CID,
        },
        Ticket(1),
        Arc::new(AtomicBool::new(true)),
        node_remote().await,
        token,
        Arc::new(AtomicBool::new(true)),
    )
}

#[tokio::test]
async fn both_halves_name_the_peer_connection_the_channel_belongs_to() {
    let connection_id = Ticket(4242);
    let channel = channel(Some(DisconnectToken {
        cid: LOCAL_CID,
        connection_id,
    }))
    .await;
    assert_eq!(channel.connection_id(), Some(connection_id));
    let (tx, rx) = channel.split();
    assert_eq!(tx.connection_id(), Some(connection_id), "the send half");
    assert_eq!(rx.connection_id(), Some(connection_id), "the receive half");
    // A clone of the send half, as the agent keeps one, says the same.
    assert_eq!(tx.clone().connection_id(), Some(connection_id));
}

#[tokio::test]
async fn a_channel_with_no_peer_connection_names_none() {
    let (tx, rx) = channel(None).await.split();
    assert_eq!(tx.connection_id(), None);
    assert_eq!(rx.connection_id(), None);
}
