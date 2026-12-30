//! A connected peer connection whose device moves to another network: ICE starts again from the
//! addresses it has now, and the channels opened before go on.

use std::net::{IpAddr, Ipv4Addr};
use std::time::Duration;

use citadel_io::tokio;
use citadel_wire::stun_servers::StunServers;
use citadel_wire::udp_traversal::webrtc::{RtcChannel, RtcLink, RtcPeer, RtcPeerSpec, RtcReach};
use citadel_wire::udp_traversal::webrtc_types::RtcChannelKind;

const STEP: Duration = Duration::from_secs(20);

fn reach() -> RtcReach {
    RtcReach::Any {
        local_ips: vec![IpAddr::V4(Ipv4Addr::LOCALHOST)],
        // Loopback ports nothing listens on: the peers here need no public address.
        stun_servers: StunServers::new(
            ["127.0.0.1:9", "127.0.0.1:10", "127.0.0.1:11"].map(String::from),
        )
        .unwrap(),
        relay: None,
    }
}

async fn open() -> RtcPeer {
    let spec = RtcPeerSpec {
        unreliable: false,
        reach: reach(),
    };
    RtcPeer::open(spec).await.unwrap()
}

/// Two connected ends, and their channels.
async fn connected() -> [(RtcLink, RtcChannel); 2] {
    let (mut alice, bob) = (open().await, open().await);
    let offer = alice.create_offer().unwrap();
    let (answer, mut bob) = bob.accept_offer(&offer, &[]).unwrap();
    let mut alice = alice.apply_answer(&answer, &[]).unwrap();
    let kind = RtcChannelKind::Reliable;
    let opened = async { tokio::join!(alice.open_channel(kind), bob.open_channel(kind)) };
    let (a, b) = tokio::time::timeout(STEP, opened).await.unwrap();
    [(alice, a.unwrap()), (bob, b.unwrap())]
}

async fn crosses(from: &RtcChannel, to: &mut RtcChannel, what: &str) {
    from.sender.send(what.as_bytes().to_vec()).await.unwrap();
    let got = tokio::time::timeout(STEP, to.messages.recv())
        .await
        .unwrap_or_else(|_| panic!("{what:?} did not arrive"));
    assert_eq!(got.as_deref(), Some(what.as_bytes()));
}

/// The end that moved has only new sockets, so nothing can cross but over a new pair.
#[tokio::test]
async fn an_end_that_moved_is_met_again_and_its_channel_goes_on() {
    for offerer_moved in [true, false] {
        let [(alice, mut a), (bob, mut b)] = connected().await;
        crosses(&a, &mut b, "before").await;
        let met_at = [alice.first_hop(), bob.first_hop()];
        assert!(met_at.iter().all(Option::is_some));
        let moved = |did: bool| did.then(reach);

        let offer = alice.restart_offer(moved(offerer_moved)).await.unwrap();
        let answer = bob
            .accept_restart(&offer, &[], moved(!offerer_moved))
            .await
            .unwrap();
        alice.finish_restart(&answer, &[]).await.unwrap();

        crosses(&a, &mut b, "after").await;
        crosses(&b, &mut a, "and back").await;
        // The end that stayed sends to where the other is now.
        let stayed = if offerer_moved { &bob } else { &alice };
        assert_ne!(stayed.first_hop(), met_at[usize::from(offerer_moved)]);
    }
}

/// Two changes in a row: the first exchange never finishes.
#[tokio::test]
async fn an_unanswered_offer_is_replaced_by_the_next() {
    let [(alice, a), (bob, mut b)] = connected().await;
    let _unanswered = alice.restart_offer(Some(reach())).await.unwrap();
    let offer = alice.restart_offer(Some(reach())).await.unwrap();
    let answer = bob.accept_restart(&offer, &[], None).await.unwrap();
    alice.finish_restart(&answer, &[]).await.unwrap();
    crosses(&a, &mut b, "after").await;
}

/// The descriptions of a restart come from the peer already met, or are not used.
#[tokio::test]
async fn a_description_from_another_certificate_is_refused() {
    let [(alice, a), (bob, mut b)] = connected().await;
    let [(stranger, _s), _other] = connected().await;
    let foreign = stranger.restart_offer(None).await.unwrap();
    assert!(bob.accept_restart(&foreign, &[], None).await.is_err());
    let _offer = alice.restart_offer(None).await.unwrap();
    assert!(alice.finish_restart(&foreign, &[]).await.is_err());
    crosses(&a, &mut b, "still there").await;
}
