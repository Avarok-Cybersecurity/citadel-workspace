//! A session can deliver only while both halves run. The inbound pump outliving the outbound
//! sender is a one-way call: this end hears the peer, the peer hears nothing, and a re-open that
//! confirmed it on the pump alone kept it that way.

use super::lane::media_lane;
use super::tests::TEST_EPOCH;
use super::{FragmentSink, MediaOutbound, MediaSession, Outgoing};
use bytes::BytesMut;
use citadel_sdk::citadel_media::TrackKind;
use citadel_sdk::prelude::{DatagramLane, NetworkError, SecBuffer};
use futures::channel::mpsc as futures_mpsc;
use std::time::Duration;
use uuid::Uuid;

/// A sink whose route has gone: every send fails, as the UDP sender does once its path ends.
struct EndedSink;

impl FragmentSink for EndedSink {
    async fn room(&self, _: DatagramLane) -> Result<(), NetworkError> {
        Ok(())
    }

    fn send(&self, _: DatagramLane, _fragment: BytesMut) -> Result<(), NetworkError> {
        Err(NetworkError::msg("route released"))
    }

    fn round_trip(&self) -> Option<Duration> {
        None
    }
}

struct LiveSink(tokio::sync::mpsc::UnboundedSender<BytesMut>);

impl FragmentSink for LiveSink {
    async fn room(&self, _: DatagramLane) -> Result<(), NetworkError> {
        Ok(())
    }

    fn send(&self, _: DatagramLane, fragment: BytesMut) -> Result<(), NetworkError> {
        self.0
            .send(fragment)
            .map_err(|e| NetworkError::msg(e.to_string()))
    }

    fn round_trip(&self) -> Option<Duration> {
        None
    }
}

fn audio() -> Outgoing {
    Outgoing {
        track: 0,
        kind: TrackKind::Audio as u8,
        timestamp: 0,
        flags: 0,
        payload: vec![1u8; 100],
        delivery: None,
    }
}

fn session(
    outbound: MediaOutbound,
) -> (
    MediaSession<futures_mpsc::UnboundedReceiver<SecBuffer>>,
    futures_mpsc::UnboundedSender<SecBuffer>,
) {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (client_tx, _client_rx) = tokio::sync::mpsc::unbounded_channel();
    let s = MediaSession::start(
        outbound,
        datagram_rx,
        1,
        2,
        Uuid::new_v4(),
        super::Binding {
            connection: None,
            generation: 0,
        },
        client_tx,
        media_lane(8).0,
    );
    (s, datagram_tx)
}

async fn until(mut done: impl FnMut() -> bool) {
    for _ in 0..200 {
        if done() {
            return;
        }
        citadel_io::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test]
async fn a_session_whose_sender_ended_cannot_deliver_though_it_still_hears() {
    let outbound = MediaOutbound::new(EndedSink, TEST_EPOCH).expect("outbound");
    let (session, _keep_inbound_open) = session(outbound);
    session
        .outbound()
        .lock()
        .send_frame(audio())
        .expect("queued");
    let sender = session.outbound();
    until(|| sender.lock().send_frame(audio()).is_err()).await;
    assert!(session.pump_alive(), "the peer is still heard");
    assert!(!session.can_deliver(), "but this end is no longer heard");
}

#[tokio::test]
async fn a_session_with_both_halves_running_can_deliver() {
    let (fragment_tx, _fragment_rx) = tokio::sync::mpsc::unbounded_channel();
    let outbound = MediaOutbound::new(LiveSink(fragment_tx), TEST_EPOCH).expect("outbound");
    let (session, _keep_inbound_open) = session(outbound);
    session
        .outbound()
        .lock()
        .send_frame(audio())
        .expect("queued");
    assert!(session.can_deliver());
}
