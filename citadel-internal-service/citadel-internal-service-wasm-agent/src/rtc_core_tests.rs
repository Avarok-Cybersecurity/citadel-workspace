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
        description: None,
        route: None,
    })
    .unwrap();
    core.receive(FromPage::Reply {
        id: first_id,
        error: None,
        description: Some(description()),
        route: None,
    })
    .unwrap();
    assert_eq!(
        first_rx.try_recv().unwrap(),
        Ok(Answer {
            description: Some(description()),
            route: None,
        })
    );
    assert_eq!(second_rx.try_recv().unwrap(), Err("no".to_string()));
}

#[test]
fn a_reply_to_nothing_pending_is_refused() {
    let mut core = core();
    let (_, _rx) = core.request(|id| ToPage::Offer { id, peer: 1 });
    let reply = |id| FromPage::Reply {
        id,
        error: None,
        description: None,
        route: None,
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
    let (other, _other_receivers) = core.add_peer(false);
    core.remove_peer(peer);
    let reliable = receivers.get_mut(&WireChannel::Reliable).unwrap();
    assert!(reliable.try_recv().is_err());
    assert!(reliable.is_closed());
    assert!(core
        .deliver(peer, WireChannel::Reliable, Event::Data(vec![1]))
        .is_err());
    core.deliver(other, WireChannel::Reliable, Event::Data(vec![1]))
        .unwrap();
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
    assert_eq!(rx.try_recv().unwrap(), Err("the page is gone".to_string()));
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
