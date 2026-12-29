//! Unit tests for the media transport that need no live peer: the pump's
//! borrow-and-return contract for the UDP receive half, frame delivery through
//! reassembly + jitter, and the outbound packetization path via a fake sink.

use super::lane::media_lane;
use super::outbound::Reports;
use super::pump::pump_inbound;
use super::{FragmentSink, MediaOutbound, MediaSession, Outgoing, MEDIA_CONFIG};

/// The epoch a test's session runs under, where which one does not matter.
pub(super) const TEST_EPOCH: u16 = 7;
use bytes::BytesMut;
use citadel_internal_service_types::InternalServiceResponse;
use citadel_sdk::citadel_media::{FrameFlags, Packetizer, TrackId, TrackKind};
use citadel_sdk::prelude::{DatagramLane, NetworkError, SecBuffer};
use futures::channel::mpsc as futures_mpsc;
use std::time::Duration;
use uuid::Uuid;

type ClientRx = tokio::sync::mpsc::UnboundedReceiver<InternalServiceResponse>;
type ClientTx = tokio::sync::mpsc::UnboundedSender<InternalServiceResponse>;

pub(super) struct FakeSink(pub(super) tokio::sync::mpsc::UnboundedSender<BytesMut>);

impl FragmentSink for FakeSink {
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

/// For a pump whose reports nobody sends.
pub(super) fn unread_reports() -> Reports {
    let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
    MediaOutbound::new(FakeSink(tx), TEST_EPOCH)
        .unwrap()
        .reports()
}

fn outgoing(flags: u8, bytes: usize) -> Outgoing {
    Outgoing {
        track: 0,
        kind: TrackKind::Audio as u8,
        timestamp: 0,
        flags,
        payload: vec![1u8; bytes],
        delivery: None,
    }
}

/// The next fragment a fake sink was given.
async fn sent(out: &mut tokio::sync::mpsc::UnboundedReceiver<BytesMut>) -> Option<BytesMut> {
    citadel_io::time::timeout(Duration::from_secs(5), out.recv())
        .await
        .expect("a fragment within deadline")
}

fn client_channel() -> (ClientTx, ClientRx) {
    tokio::sync::mpsc::unbounded_channel()
}

/// Packetizes one frame and renders its fragments as on-the-wire datagrams.
fn frame_datagrams(
    packetizer: &mut Packetizer,
    timestamp: u32,
    payload: Vec<u8>,
) -> Vec<SecBuffer> {
    packetizer
        .packetize(
            TrackId(0),
            TrackKind::Audio,
            timestamp,
            FrameFlags::NONE,
            payload.into(),
        )
        .expect("packetize")
        .map(|fragment| {
            let mut buf = BytesMut::new();
            fragment.write_into(&mut buf);
            SecBuffer::from(buf.to_vec())
        })
        .collect()
}

/// Feeds two frames separated by more than the jitter hold-back so the buffer
/// locks on and releases the first frame.
async fn feed_two_frames(datagram_tx: &futures_mpsc::UnboundedSender<SecBuffer>) {
    let mut packetizer = Packetizer::new(MEDIA_CONFIG, TEST_EPOCH).expect("packetizer");
    for datagram in frame_datagrams(&mut packetizer, 0, vec![7u8; 2500]) {
        datagram_tx.unbounded_send(datagram).expect("send datagram");
    }
    // Real-time sleep: the jitter buffer holds the first frame back for
    // jitter_depth_micros (60 ms) measured against a wall-clock origin.
    citadel_io::time::sleep(Duration::from_millis(100)).await;
    for datagram in frame_datagrams(&mut packetizer, 1, vec![9u8; 100]) {
        datagram_tx.unbounded_send(datagram).expect("send datagram");
    }
}

#[tokio::test]
async fn pump_returns_receive_half_on_shutdown() {
    let (_datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, _client_rx) = client_channel();
    let (lane_tx, _lane_rx) = media_lane(8);

    let pump = crate::rt::spawn(pump_inbound(
        datagram_rx,
        shutdown_rx,
        1,
        2,
        client_tx,
        lane_tx,
        unread_reports(),
    ));
    shutdown_tx.send(()).expect("pump alive");
    let recovered = pump.await.expect("pump join");
    assert!(recovered.is_some(), "orderly close must return the rx half");
}

#[tokio::test]
async fn pump_reports_dead_path_when_stream_ends() {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (_shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, _client_rx) = client_channel();
    let (lane_tx, _lane_rx) = media_lane(8);

    let pump = crate::rt::spawn(pump_inbound(
        datagram_rx,
        shutdown_rx,
        1,
        2,
        client_tx,
        lane_tx,
        unread_reports(),
    ));
    drop(datagram_tx);
    let recovered = pump.await.expect("pump join");
    assert!(recovered.is_none(), "an exhausted rx must not be re-parked");
}

#[tokio::test]
async fn pump_delivers_reassembled_frames_in_order() {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, _client_rx) = client_channel();
    // Read from the media lane, not the control channel: frames were moved onto
    // their own bounded queue, and asserting on the old one would pass only for
    // as long as nothing was actually separated.
    let (lane_tx, mut lane_rx) = media_lane(8);

    let pump = crate::rt::spawn(pump_inbound(
        datagram_rx,
        shutdown_rx,
        11,
        22,
        client_tx,
        lane_tx,
        unread_reports(),
    ));
    feed_two_frames(&datagram_tx).await;

    let notification = citadel_io::time::timeout(Duration::from_secs(5), lane_rx.recv())
        .await
        .expect("frame within deadline")
        .expect("media lane open");
    match notification {
        InternalServiceResponse::MediaFrameNotification(frame) => {
            assert_eq!(frame.cid, 11);
            assert_eq!(frame.peer_cid, 22);
            assert_eq!(frame.track, 0);
            assert_eq!(frame.payload, vec![7u8; 2500]);
        }
        other => panic!("expected MediaFrameNotification, got {other:?}"),
    }

    shutdown_tx.send(()).expect("pump alive");
    assert!(pump.await.expect("pump join").is_some());
}

#[tokio::test]
async fn pump_survives_client_loss_and_returns_receive_half() {
    let (datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (_shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
    let (client_tx, client_rx) = client_channel();
    drop(client_rx); // the browser's WebSocket dropped
                     // The lane is closed on the same event, and it is the lane the frame path
                     // now consults to discover the client is gone.
    let (lane_tx, _lane_rx) = media_lane(8);
    lane_tx.close();

    let pump = crate::rt::spawn(pump_inbound(
        datagram_rx,
        shutdown_rx,
        1,
        2,
        client_tx,
        lane_tx,
        unread_reports(),
    ));
    // Delivery of the first frame fails against the dead client, which must end
    // the pump WITHOUT consuming the receive half.
    feed_two_frames(&datagram_tx).await;
    let recovered = citadel_io::time::timeout(Duration::from_secs(5), pump)
        .await
        .expect("pump ends after client loss")
        .expect("pump join");
    assert!(recovered.is_some(), "rx must survive a client disconnect");
}

#[tokio::test]
async fn session_close_recovers_receive_half_and_reports_dead_pump() {
    let (fragment_tx, _fragment_rx) = tokio::sync::mpsc::unbounded_channel();
    let (_datagram_tx, datagram_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (client_tx, _client_rx) = client_channel();
    let owner = Uuid::new_v4();

    let outbound = MediaOutbound::new(FakeSink(fragment_tx), TEST_EPOCH).expect("outbound");
    let session = MediaSession::start(
        outbound,
        datagram_rx,
        1,
        2,
        owner,
        super::Binding {
            connection: None,
            generation: 0,
        },
        client_tx,
        media_lane(8).0,
    );
    assert_eq!(session.owner(), owner);
    assert!(session.pump_alive());
    let recovered = session.close().await;
    assert!(recovered.is_some(), "close must hand the rx half back");
}

#[tokio::test]
async fn outbound_fragments_frames_and_rejects_unknown_flags() {
    let (fragment_tx, mut fragment_rx) = tokio::sync::mpsc::unbounded_channel();
    let outbound = MediaOutbound::new(FakeSink(fragment_tx), TEST_EPOCH).expect("outbound");

    // 2500 bytes at 1000-byte fragments must yield three datagrams.
    outbound.send_frame(outgoing(0, 2500)).expect("send_frame");
    for _ in 0..3 {
        assert!(sent(&mut fragment_rx).await.is_some());
    }

    // Reserved flag bits are a protocol dialect we do not speak: reject loudly.
    assert!(outbound.send_frame(outgoing(0b1000_0000, 10)).is_err());
}

/// A call whose path fell back and was restored keeps going on the new channel: its next
/// outbound frame leaves by the new sink and the new stream's frames reach the client.
#[tokio::test]
async fn a_call_moves_to_a_restored_transport() {
    let (old_tx, mut old_out) = tokio::sync::mpsc::unbounded_channel();
    let (_old_datagrams, old_rx) = futures_mpsc::unbounded::<SecBuffer>();
    let (client_tx, _client_rx) = client_channel();
    let (lane_tx, mut lane_rx) = media_lane(8);
    let mut session = MediaSession::start(
        MediaOutbound::new(FakeSink(old_tx), TEST_EPOCH).expect("outbound"),
        old_rx,
        1,
        2,
        Uuid::new_v4(),
        super::Binding {
            connection: None,
            generation: 0,
        },
        client_tx,
        lane_tx,
    );
    let send = |session: &MediaSession<_>| {
        session
            .outbound()
            .lock()
            .send_frame(outgoing(0, 100))
            .expect("send_frame");
    };
    send(&session);
    assert!(
        sent(&mut old_out).await.is_some(),
        "before the move, the old sink carries it"
    );

    let (new_tx, mut new_out) = tokio::sync::mpsc::unbounded_channel();
    let (new_datagrams, new_rx) = futures_mpsc::unbounded::<SecBuffer>();
    session.rebind_transport(FakeSink(new_tx), new_rx, 1, 2);
    assert!(session.pump_alive());
    send(&session);
    assert!(
        sent(&mut new_out).await.is_some(),
        "after the move, the new sink carries it"
    );
    assert!(old_out.try_recv().is_err(), "and the old one nothing more");

    feed_two_frames(&new_datagrams).await;
    let delivered = citadel_io::time::timeout(Duration::from_secs(5), lane_rx.recv())
        .await
        .expect("the new stream's frame reaches the client");
    assert!(matches!(
        delivered,
        Some(InternalServiceResponse::MediaFrameNotification(_))
    ));
}
