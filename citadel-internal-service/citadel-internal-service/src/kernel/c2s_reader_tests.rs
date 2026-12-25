use super::*;
use citadel_multipath::server::SERVER_FRAME_TAG;

#[test]
fn the_reader_keeps_server_frames_from_the_windows() {
    let server_frames = Arc::new(ServerFrameRoutes::new(4));
    let mut path = server_frames.attach(9);
    let readers = Readers {
        telemetry: None,
        grants: None,
        challenges: None,
        server_frames,
        ilm: Arc::new(IlmRegistry::new(crate::kernel::ilm::AGENT_PACING)),
        relays: None,
        citadel: None,
        web_transport: None,
        pairs: None,
        wakes: None,
    };
    let frame = [SERVER_FRAME_TAG, 1, 2];
    assert!(!readers.pass_on(9, &frame));
    assert_eq!(path.try_recv().expect("the path has it"), frame);
    assert!(readers.pass_on(9, b"{\"workspace\":1}"));
    let notice = citadel_multipath::server::ListingChanged {
        cid: citadel_multipath::Cid(4),
    };
    assert!(
        !readers.pass_on(9, &notice.encode()),
        "kept from the windows"
    );
    assert!(path.try_recv().is_err(), "and from the server path");
}

/// A wake goes to the notice plane, not to the windows; other frames pass it.
#[test]
fn the_reader_hands_wakes_to_the_notices_and_keeps_them_from_the_windows() {
    struct Heard(parking_lot::Mutex<Vec<u64>>);
    impl LiveWakes for Heard {
        fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
            let wake = citadel_multipath::server::WakeArrived::decode(frame);
            wake.is_none() || {
                self.0.lock().push(cid);
                false
            }
        }
    }
    let heard = Arc::new(Heard(parking_lot::Mutex::new(Vec::new())));
    let readers = Readers {
        telemetry: None,
        grants: None,
        challenges: None,
        server_frames: Arc::new(ServerFrameRoutes::new(4)),
        ilm: Arc::new(IlmRegistry::new(crate::kernel::ilm::AGENT_PACING)),
        relays: None,
        citadel: None,
        web_transport: None,
        pairs: None,
        wakes: Some(heard.clone()),
    };
    let wake = citadel_multipath::server::WakeArrived {
        sender: citadel_multipath::Cid(4),
        sender_name: "Bob".into(),
        style: citadel_multipath::server::WakeStyle::Basic,
        token: "t".repeat(43),
        expires_at_ms: 1,
    };
    assert!(!readers.pass_on(9, &wake.encode()), "kept from the windows");
    assert!(readers.pass_on(9, b"{\"workspace\":1}"));
    assert_eq!(*heard.0.lock(), vec![9]);
}

/// Answers carrying the workspace's TURN credentials never reach a window.
#[test]
fn the_reader_keeps_relay_answers_from_the_windows() {
    use crate::kernel::workspace_relays::{RelaySignal, WorkspaceRelayCache, WorkspaceRelayCodec};
    struct Codec;
    impl WorkspaceRelayCodec for Codec {
        fn member_relays_query(&self, _: u64) -> Result<Vec<u8>, String> {
            Err("unused".into())
        }
        fn test_relay_query(&self, _: &str, _: u64) -> Result<Vec<u8>, String> {
            Err("unused".into())
        }
        fn classify(&self, frame: &[u8]) -> RelaySignal {
            match frame {
                b"relays" => RelaySignal::Answer {
                    tag: 1,
                    grant: None,
                    reason: None,
                },
                _ => RelaySignal::Unrelated,
            }
        }
    }
    let readers = Readers {
        telemetry: None,
        grants: None,
        challenges: None,
        server_frames: Arc::new(ServerFrameRoutes::new(4)),
        ilm: Arc::new(IlmRegistry::new(crate::kernel::ilm::AGENT_PACING)),
        relays: Some(Arc::new(WorkspaceRelayCache::new(Arc::new(Codec)))),
        citadel: None,
        web_transport: None,
        pairs: None,
        wakes: None,
    };
    assert!(!readers.pass_on(9, b"relays"));
    assert!(readers.pass_on(9, b"{\"workspace\":1}"));
}

/// A datagram pair answer holds a seat's URL, a credential: it never reaches a window.
#[test]
fn the_reader_keeps_datagram_pair_answers_from_the_windows() {
    use crate::kernel::datagram_pairs::{DatagramPairCodec, DatagramPairs, PairSignal};
    struct Codec;
    impl DatagramPairCodec for Codec {
        fn seat_query(&self, _: u64, _: &str, _: &str, _: Option<&str>) -> Result<Vec<u8>, String> {
            Err("unused".into())
        }
        fn classify(&self, frame: &[u8]) -> PairSignal {
            match frame {
                b"pair" => PairSignal::Answer {
                    tag: 1,
                    grant: None,
                },
                _ => PairSignal::Unrelated,
            }
        }
    }
    let readers = Readers {
        telemetry: None,
        grants: None,
        challenges: None,
        server_frames: Arc::new(ServerFrameRoutes::new(4)),
        ilm: Arc::new(IlmRegistry::new(crate::kernel::ilm::AGENT_PACING)),
        relays: None,
        citadel: None,
        web_transport: None,
        pairs: Some(Arc::new(DatagramPairs::new(
            Box::new(Codec),
            citadel_sdk::prelude::WebTransportPathTrust::WebPki,
        ))),
        wakes: None,
    };
    assert!(!readers.pass_on(9, b"pair"));
    assert!(readers.pass_on(9, b"{\"workspace\":1}"));
}
