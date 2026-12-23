//! A leg over a WebRTC route's framed unordered channel, on either platform: a native node's
//! webrtc-rs channel, or the browser's data channel (directly, or through the page that holds it
//! for a Worker). A frame is one message, queued here and written into the channel with its
//! backpressure.

use bytes::Bytes;
use citadel_io::tokio::sync::mpsc;
use citadel_types::proto::volunteer::Leg;

/// The largest datagram a WebRTC leg carries. Its channel takes up to 64 KiB, but SCTP fragments
/// anything past one packet and loses the lot with one fragment, so a leg reports what fits one
/// packet on a 1280-byte IPv6 path after the DTLS, SCTP and UDP headers.
pub(crate) const RTC_LEG_DATAGRAM: usize = 1252;

/// Frames a WebRTC leg holds for its channel. A channel takes only a few at a time (webrtc-rs
/// queues two for its driver; the browser holds 4 KiB, a Worker's page eight messages), and a QUIC
/// sender's initial window, about a dozen datagrams, arrives in one burst, so the leg holds a
/// burst and hands it on as the channel takes each.
pub(crate) const RTC_LEG_QUEUE: usize = 32;

/// What a leg writes into: the channel's sending half.
#[cfg(not(target_family = "wasm"))]
pub(crate) type RtcWriter = mpsc::Sender<Vec<u8>>;
#[cfg(target_family = "wasm")]
pub(crate) type RtcWriter = std::rc::Rc<dyn crate::proto::misc::wasm_rtc_host::RtcChannelSender>;

/// Writes one frame once the channel has room; `false` once it is closed.
#[cfg(not(target_family = "wasm"))]
async fn write(channel: &RtcWriter, frame: Vec<u8>) -> bool {
    channel.send(frame).await.is_ok()
}

#[cfg(target_family = "wasm")]
async fn write(channel: &RtcWriter, frame: Vec<u8>) -> bool {
    futures::future::poll_fn(|cx| channel.poll_ready(cx)).await;
    channel.send(&frame).is_ok()
}

/// The backlog is counted in messages, not bytes; the plane reads only the ratio.
#[derive(Clone, Debug)]
pub(crate) struct RtcLeg(mpsc::Sender<Vec<u8>>);

impl RtcLeg {
    /// A leg writing into `channel`, until either the leg or the channel is gone.
    pub(crate) fn spawn(channel: RtcWriter) -> Self {
        let (queue, mut queued) = mpsc::channel::<Vec<u8>>(RTC_LEG_QUEUE);
        spawn!(async move {
            while let Some(frame) = queued.recv().await {
                if !write(&channel, frame).await {
                    return;
                }
            }
        });
        Self(queue)
    }

    /// Whether the channel still takes frames.
    pub(crate) fn open(&self) -> bool {
        !self.0.is_closed()
    }
}

impl Leg for RtcLeg {
    fn backlog(&self) -> (usize, usize) {
        let most = self.0.max_capacity();
        (most - self.0.capacity(), most)
    }

    fn send(&self, frame: Bytes) -> bool {
        self.0.try_send(frame.into()).is_ok()
    }
}

#[cfg(not(target_family = "wasm"))]
impl citadel_wire::udp_traversal::peer_relay::TunnelOutlet for RtcLeg {
    fn send(&self, frame: Bytes) -> std::io::Result<()> {
        self.0.try_send(frame.into()).map_err(std::io::Error::other)
    }
}
