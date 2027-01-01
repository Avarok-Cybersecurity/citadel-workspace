use super::*;
use crate::proto::outbound_sender::{
    unbounded, OutboundPacket, OutboundPrimaryStreamSender, UnboundedReceiver,
};
use crate::proto::peer::link_journal::tests::{first_bytes, message, tag};
use crate::proto::peer::p2p_conn_handler::next_route_id;
use crate::proto::peer::p2p_path::{P2pPathCell, P2pRoute};
use citadel_io::tokio::sync::oneshot;

fn route(
    from_listener: bool,
) -> (
    DirectP2PRemote,
    UnboundedReceiver<OutboundPacket>,
    oneshot::Receiver<()>,
) {
    let (tx, rx) = unbounded();
    let (stop_tx, stop_rx) = oneshot::channel();
    let remote = DirectP2PRemote {
        stopper: Some(stop_tx),
        p2p_primary_stream: OutboundPrimaryStreamSender::from(tx),
        from_listener,
        route_id: next_route_id(),
        revival: None,
        webrtc: false,
        relay: Default::default(),
    };
    (remote, rx, stop_rx)
}

/// The old route carried messages 1 to 4 and the peer acknowledged 1. The move re-sends 2, 3
/// and 4 on the new route, ahead of anything new, whichever end listened on either route: no
/// tie-breaker keeps the old one.
#[test]
fn a_move_loses_no_unacknowledged_message_and_hands_back_the_old_route() {
    let mut journal = LinkJournal::new(None);
    for (old_listened, new_listened) in [(true, false), (false, true), (true, true)] {
        let (old, _old_rx, mut old_stop) = route(old_listened);
        let old_id = old.route_id;
        let mut slot = Some(old);
        for id in 1u8..=4 {
            journal.record(id as u64, message(id));
        }
        journal.ack(1);
        let (new, mut new_rx, _new_stop) = route(new_listened);
        let new_id = new.route_id;
        let left = move_onto(&mut slot, new, old_id, 9, &mut journal, tag).expect("moved");
        assert_eq!(slot.as_ref().unwrap().route_id, new_id);
        assert_eq!(first_bytes(&mut new_rx), vec![2, 3, 4]);
        assert_eq!(left.route_id, old_id);
        assert!(
            old_stop.try_recv().is_err(),
            "the old route keeps running until its end of the move stops it"
        );
        stop(left);
        assert!(old_stop.try_recv().is_ok());
        for id in 2u8..=4 {
            journal.ack(id as u64);
        }
    }
}

/// The connection left the route the move started from (lost, or replaced) while the new one
/// opened: the new route is stopped and the slot left as it is.
#[test]
fn a_move_from_a_route_the_connection_has_left_is_refused() {
    let mut journal = LinkJournal::new(None);
    journal.record(1, message(1));
    let (current, mut current_rx, _current_stop) = route(true);
    let current_id = current.route_id;
    let mut slot = Some(current);
    let (new, mut new_rx, mut new_stop) = route(false);
    let stale = next_route_id();
    assert_eq!(
        move_onto(&mut slot, new, stale, 9, &mut journal, tag).map(|r| r.route_id),
        Err(MoveRefused::RouteChanged)
    );
    assert!(new_stop.try_recv().is_ok(), "the new route is stopped");
    assert_eq!(slot.as_ref().unwrap().route_id, current_id);
    assert!(first_bytes(&mut new_rx).is_empty() && first_bytes(&mut current_rx).is_empty());
    // And from no route at all (the connection fell back to the server relay).
    let mut empty = None;
    let (new, _rx, mut new_stop) = route(false);
    assert!(move_onto(&mut empty, new, current_id, 9, &mut journal, tag).is_err());
    assert!(new_stop.try_recv().is_ok() && empty.is_none());
}

/// A move names the route it lands on by what carries it, from the route itself: onto a WebRTC
/// data channel it reads WebRTC, and back onto QUIC it does not.
#[test]
fn a_move_names_the_route_it_lands_on_by_what_carries_it() {
    let cell = P2pPathCell::server_relayed();
    let mut journal = LinkJournal::new(None);
    let (quic, _quic_rx, _quic_stop) = route(true);
    let mut slot = Some(quic);
    let (mut rtc, _rtc_rx, _rtc_stop) = route(false);
    rtc.webrtc = true;
    let from = slot.as_ref().unwrap().route_id;
    let left = move_onto(&mut slot, rtc, from, 9, &mut journal, tag).expect("moved");
    publish(&cell, &slot, P2pRoute::Direct);
    assert!(cell.on_webrtc(), "onto the data channel");
    let from = slot.as_ref().unwrap().route_id;
    let _rtc = move_onto(&mut slot, left, from, 9, &mut journal, tag).expect("moved back");
    publish(&cell, &slot, P2pRoute::Direct);
    assert!(!cell.on_webrtc(), "back onto QUIC");
}

/// Found live: a call relayed over WebRTC was shown through "The peer's relay" while it ran on this
/// end's own, the route having had no way to say so.
#[test]
fn a_move_onto_a_relayed_route_names_its_relay_and_how_it_is_reached() {
    use citadel_wire::udp_traversal::turn_relay::{RelayChoice, TurnRelayIdentity, TurnTransport};
    let cell = P2pPathCell::server_relayed();
    let name = TurnRelayIdentity::new("Relay 1", None).unwrap();
    let (mut rtc, _rtc_rx, _rtc_stop) = route(false);
    rtc.webrtc = true;
    rtc.relay = RelayChoice {
        owner: None,
        relay: Some(name.clone()),
        transport: Some(TurnTransport::Tls),
        samples: Vec::new(),
    };
    let relayed = P2pRoute::Turn {
        relayed_both: false,
    };
    publish(&cell, &Some(rtc), relayed);
    let tls = Some(TurnTransport::Tls);
    assert_eq!((cell.relay(), cell.relay_transport()), (Some(name), tls));
    // Control: off that route, nothing of it is said.
    let (quic, _quic_rx, _quic_stop) = route(true);
    publish(&cell, &Some(quic), P2pRoute::Direct);
    assert_eq!((cell.relay(), cell.relay_transport()), (None, None));
}
