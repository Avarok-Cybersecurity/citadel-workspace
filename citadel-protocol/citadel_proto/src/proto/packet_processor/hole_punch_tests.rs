//! A hole-punch packet is opened only under a live connection's key (#525).
//!
//! After a re-dial, the ended connection's ratchet is kept for its in-flight messages, at the
//! same version the next connection reaches once it rekeys. Opening punch frames with it let an
//! ended connection's late frames into the next connection's puncher.
use super::*;
use crate::proto::remote::Ticket;
use crate::proto::state_container::test_support::state_container;
use crate::proto::udp_packet_tests::connected_pair;
use citadel_io::tokio;
use citadel_types::crypto::SecurityLevel;

const PEER_CID: u64 = 20;
const LOCAL_CID: u64 = 10;

#[tokio::test]
async fn an_ended_connections_key_opens_no_punch_frame() {
    let container = state_container(false, 0).await;
    let mut inner = inner_mut_state!(container);
    let (ended, _) = connected_pair(SecurityLevel::Standard);
    let version = ended.version();
    inner
        .peer_keys
        .keep_stale_ratchet(PEER_CID, ended, Ticket(1));
    let sender = Some((PEER_CID, LOCAL_CID));

    assert!(
        get_orientation_safe_ratchet(version, &inner, sender).is_some(),
        "the ended connection's in-flight messages still open: the premise of this test"
    );
    assert!(
        live_hole_punch_ratchet(version, &inner, sender).is_none(),
        "a punch frame at the ended connection's version was opened with its key"
    );
}
