//! The shell feeds an upgrade's "no live connection" back to the core, which redials.

use super::shell::Signal;
use super::shell_rig::*;
use super::types::SupervisorEvent;
use citadel_internal_service_types::P2pPathReport;
use std::sync::atomic::Ordering;
use std::time::Duration;

#[tokio::test]
async fn an_upgrade_that_finds_no_connection_redials_the_peer() {
    let mut rig = rig(POLICY);
    rig.doubles.no_link.store(true, Ordering::SeqCst);
    rig.signals
        .send(Signal::PeerUp(PEER, P2pPathReport::ServerRelay, None))
        .unwrap();
    rig.signals
        .send(Signal::Interest {
            peer: PEER,
            ttl: Duration::from_secs(100),
        })
        .unwrap();
    rig.sync().await;
    rig.advance(5000);
    assert_eq!(rig.next().await, Call::Upgrade(PEER, true));
    assert_eq!(
        rig.next().await,
        Call::Report(SupervisorEvent::PathRetry {
            peer_cid: PEER,
            attempt: 1,
            next_in: Duration::from_secs(10),
        })
    );
    rig.advance(1000);
    assert_eq!(
        rig.next().await,
        Call::Report(SupervisorEvent::PeerDialing { peer_cid: PEER })
    );
    assert_eq!(rig.next().await, Call::Dial(PEER));
}
