use super::*;
use crate::rtc_wire::WireCandidate;

#[derive(Debug, PartialEq)]
enum Event {
    Data(Vec<u8>),
    Closed,
    Error(String),
}

impl ChannelEvents for Event {
    fn closed() -> Self {
        Event::Closed
    }
    fn error(reason: String) -> Self {
        Event::Error(reason)
    }
}

fn core() -> BridgeCore<Event> {
    BridgeCore::new()
}

fn description() -> WireDescription {
    WireDescription {
        sdp: "v=0".into(),
        ice_candidates: vec![WireCandidate {
            candidate: "candidate:1".into(),
            sdp_mid: Some("0".into()),
            sdp_mline_index: Some(0),
        }],
    }
}

#[test]
fn each_request_gets_its_own_answer() {
    let mut core = core();
    let (first, mut first_rx) = core.request(|id| ToPage::Offer { id, peer: 1 });
    let (second, mut second_rx) = core.request(|id| ToPage::Close { peer: id });
    let ToPage::Offer { id: first_id, .. } = first else {
        panic!()
    };
    let ToPage::Close { peer: second_id } = second else {
        panic!()
    };
    assert_ne!(first_id, second_id);

    core.receive(FromPage::Reply {
        id: second_id,
        error: Some("no".into()),
        failure: None,
        description: None,
        route: None,
        relay: None,
    })
    .unwrap();
    core.receive(FromPage::Reply {
        id: first_id,
        error: None,
        failure: None,
        description: Some(description()),
        route: None,
        relay: None,
    })
    .unwrap();
    assert_eq!(
        first_rx.try_recv().unwrap(),
        Ok(Answer {
            description: Some(description()),
            route: None,
            relay: None,
        })
    );
    assert_eq!(second_rx.try_recv().unwrap(), Err(Refusal::unnamed("no")));
}

#[test]
fn a_reply_to_nothing_pending_is_refused() {
    let mut core = core();
    let (_, _rx) = core.request(|id| ToPage::Offer { id, peer: 1 });
    let reply = |id| FromPage::Reply {
        id,
        error: None,
        failure: None,
        description: None,
        route: None,
        relay: None,
    };
    assert!(core.receive(reply(99)).is_err());
    core.receive(reply(1)).unwrap();
    assert!(
        core.receive(reply(1)).is_err(),
        "a request is answered once"
    );
}

#[test]
fn events_before_the_channel_is_opened_are_kept_in_order() {
    let mut core = core();
    let (peer, mut receivers) = core.add_peer(true);
    core.deliver(peer, WireChannel::Reliable, Event::Data(vec![1]))
        .unwrap();
    core.deliver(peer, WireChannel::Unreliable, Event::Data(vec![9]))
        .unwrap();
    core.deliver(peer, WireChannel::Reliable, Event::Data(vec![2]))
        .unwrap();
    core.receive(FromPage::Closed {
        peer,
        channel: WireChannel::Reliable,
    })
    .unwrap();

    let reliable = receivers.get_mut(&WireChannel::Reliable).unwrap();
    assert_eq!(reliable.try_recv().unwrap(), Event::Data(vec![1]));
    assert_eq!(reliable.try_recv().unwrap(), Event::Data(vec![2]));
    assert_eq!(reliable.try_recv().unwrap(), Event::Closed);
    let unreliable = receivers.get_mut(&WireChannel::Unreliable).unwrap();
    assert_eq!(unreliable.try_recv().unwrap(), Event::Data(vec![9]));
}

#[test]
fn a_peer_without_the_unreliable_channel_refuses_its_events() {
    let mut core = core();
    let (peer, receivers) = core.add_peer(false);
    assert!(!receivers.contains_key(&WireChannel::Unreliable));
    assert!(core
        .deliver(peer, WireChannel::Unreliable, Event::Data(vec![1]))
        .is_err());
}

#[test]
fn a_removed_peer_ends_its_channels_and_takes_no_more_events() {
    let mut core = core();
    let (peer, mut receivers) = core.add_peer(false);
    let (other, mut other_receivers) = core.add_peer(false);
    core.remove_peer(peer);
    let reliable = receivers.get_mut(&WireChannel::Reliable).unwrap();
    assert!(reliable.try_recv().is_err());
    assert!(reliable.is_closed());
    core.deliver(peer, WireChannel::Reliable, Event::Data(vec![1]))
        .unwrap();
    core.deliver(other, WireChannel::Reliable, Event::Data(vec![2]))
        .unwrap();
    let other = other_receivers.get_mut(&WireChannel::Reliable).unwrap();
    assert_eq!(other.try_recv().unwrap(), Event::Data(vec![2]));
    assert!(other.try_recv().is_err(), "the removed peer's event leaked");
}

/// The worker lets a failed attempt's peer go (`PeerGuard` drop: removed, then `Close` to the
/// page), and the page's channels then report closing. Those echoes are the worker's own
/// teardown, not news: they were logged as "an event for peer 1 Unreliable, which is not open"
/// for every channel of every failed attempt. An event for a peer never added still is refused.
#[test]
fn the_pages_close_echo_for_a_removed_peer_is_taken_quietly() {
    let mut core = core();
    let (peer, _receivers) = core.add_peer(true);
    core.remove_peer(peer);
    for channel in [WireChannel::Reliable, WireChannel::Unreliable] {
        core.receive(FromPage::Closed { peer, channel }).unwrap();
        let reason = "closed".to_string();
        core.receive(FromPage::Error {
            peer,
            channel,
            reason,
        })
        .unwrap();
    }
    assert!(core
        .receive(FromPage::Closed {
            peer: peer + 1,
            channel: WireChannel::Reliable
        })
        .is_err());
    assert!(core
        .deliver(0, WireChannel::Reliable, Event::Data(vec![1]))
        .is_err());
}

#[test]
fn losing_the_page_fails_every_request_and_channel() {
    let mut core = core();
    let (peer, mut receivers) = core.add_peer(false);
    let (_, mut rx) = core.request(|id| ToPage::Open {
        id,
        peer,
        channel: WireChannel::Reliable,
    });
    core.fail_all("the page is gone");
    assert_eq!(
        rx.try_recv().unwrap(),
        Err(Refusal::unnamed("the page is gone"))
    );
    let reliable = receivers.get_mut(&WireChannel::Reliable).unwrap();
    assert_eq!(
        reliable.try_recv().unwrap(),
        Event::Error("the page is gone".into())
    );
}

#[test]
fn datagrams_wait_for_the_page_to_let_go_of_others() {
    let mut core = core();
    let (peer, _receivers) = core.add_peer(true);
    let waker = std::task::Waker::noop();
    let mut given = 0;
    while core.room.poll(peer, waker).is_ready() {
        core.room.sent(peer);
        given += 1;
        assert!(given < 100, "the page is given no end of datagrams");
    }
    for _ in 0..given {
        core.receive(FromPage::Sent { peer }).unwrap();
    }
    assert!(
        core.receive(FromPage::Sent { peer }).is_err(),
        "it has none"
    );

    for _ in 0..given {
        assert!(core.room.poll(peer, waker).is_ready());
        core.room.sent(peer);
    }
    assert!(core.room.poll(peer, waker).is_pending());
    core.receive(FromPage::Closed {
        peer,
        channel: WireChannel::Unreliable,
    })
    .unwrap();
    assert!(
        core.room.poll(peer, waker).is_ready(),
        "its end is found out"
    );
}

#[test]
fn a_named_refusal_reaches_the_sdk_as_its_own_failure() {
    let named: io::Error = Refusal {
        reason: "no ICE candidate was gathered within 10000 ms".into(),
        failure: Some(WireFailure::NoIceCandidates {
            deadline_ms: 10_000,
        }),
    }
    .into();
    assert!(NoIceCandidates::is(&named));
    assert!(named.to_string().contains("10s"), "{named}");

    let unnamed: io::Error =
        Refusal::unnamed("no ICE candidate was gathered within 10000 ms").into();
    assert!(!NoIceCandidates::is(&unnamed));
    assert_eq!(
        unnamed.to_string(),
        "no ICE candidate was gathered within 10000 ms"
    );
}
