//! A route's quality: what an attach starts from, and what later readings may change.

use super::RouteQuality;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell, P2pRoute};
use citadel_wire::udp_traversal::turn_relay::{
    AllocationSample, RelayChoice, TurnRelayIdentity, TurnTransport,
};
use std::time::Duration;

fn relay() -> TurnRelayIdentity {
    TurnRelayIdentity::new("Avarok relay 1", Some("US East".into())).unwrap()
}

fn choice() -> RelayChoice {
    RelayChoice {
        relay: Some(relay()),
        transport: Some(TurnTransport::Tls),
        samples: vec![AllocationSample {
            relay: Some(relay()),
            priority: Some(0),
            transport: TurnTransport::Udp,
            elapsed: Duration::from_millis(31),
            allocated: true,
        }],
        owner: None,
    }
}

#[test]
fn a_turn_route_names_its_relay_until_the_route_is_lost() {
    let cell = P2pPathCell::server_relayed();
    assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
    let rx = cell.subscribe();
    let quality = RouteQuality {
        relay: choice(),
        rtt: Some(Duration::from_millis(48)),
    };
    cell.set_attached(
        P2pRoute::Turn {
            relayed_both: false,
        },
        quality,
    );
    assert!(rx.has_changed().unwrap());
    assert_eq!(cell.get(), P2pPath::Turn);
    assert_eq!(cell.relay(), Some(relay()));
    assert_eq!(cell.relay_transport(), Some(TurnTransport::Tls));
    assert_eq!(cell.smoothed_rtt(), Some(Duration::from_millis(48)));
    assert_eq!(cell.relay_samples(), choice().samples);
    cell.fall_back_to_server_relay();
    assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
    assert!(cell.relay_samples().is_empty());
}

#[test]
fn a_new_route_does_not_inherit_the_old_one_s_relay_or_round_trip() {
    let cell = P2pPathCell::server_relayed();
    let quality = RouteQuality {
        relay: choice(),
        rtt: Some(Duration::from_millis(48)),
    };
    cell.set_attached(P2pRoute::Turn { relayed_both: true }, quality);
    cell.set(P2pRoute::Direct);
    assert_eq!((cell.relay(), cell.smoothed_rtt()), (None, None));
}

#[test]
fn later_samples_are_smoothed_into_the_route_s_round_trip() {
    let cell = P2pPathCell::server_relayed();
    let quality = RouteQuality {
        relay: Default::default(),
        rtt: Some(Duration::from_millis(40)),
    };
    cell.set_attached(P2pRoute::Direct, quality);
    assert_eq!(
        cell.observe_rtt(Duration::from_millis(200)),
        Duration::from_millis(60)
    );
    assert_eq!(cell.smoothed_rtt(), Some(Duration::from_millis(60)));
}

/// A route is named WebRTC when it is made the connection's, until the next attach, which may be
/// QUIC.
#[test]
fn a_webrtc_route_is_named_until_the_route_moves() {
    let cell = P2pPathCell::server_relayed();
    cell.set_attached(P2pRoute::Direct, RouteQuality::default());
    assert!(!cell.on_webrtc(), "a QUIC route is not WebRTC");
    cell.set_carried(P2pRoute::Direct, true, RelayChoice::default());
    assert!(cell.on_webrtc());
    cell.set_carried(P2pRoute::Direct, false, RelayChoice::default());
    assert!(!cell.on_webrtc());
    cell.set_carried(P2pRoute::Direct, true, RelayChoice::default());
    cell.fall_back_to_server_relay();
    assert!(!cell.on_webrtc());
}
