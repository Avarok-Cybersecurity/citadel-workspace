//! One admitted WebTransport session as the kernel sees a connection: a sink and a stream of
//! `InternalServicePayload`, carried as frame_codec.rs frames on the page's control stream, plus
//! the certificate announcements the agent writes to the page on a stream of its own.
//!
//! Three pump tasks per session, all ending with it: inbound frames into a bounded channel the
//! kernel reads, the kernel's payloads out to the control stream, and the announcements.

use super::certs::{hex, ServedCerts};
use super::frame_codec::{read_frame, write_frame};
use citadel_internal_service_types::InternalServicePayload;
use citadel_io::tokio::io::{AsyncRead, AsyncWrite};
use citadel_io::tokio::sync::watch;
use futures::channel::mpsc;
use futures::{Sink, SinkExt, Stream, StreamExt};
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

/// Payloads buffered each way before the slower side waits: backpressure, not unbounded memory.
const LANE_CAPACITY: usize = 256;

pub struct WebTransportSink {
    tx: mpsc::Sender<InternalServicePayload>,
    origin: String,
}

impl WebTransportSink {
    /// The page's origin from the CONNECT; always present on an admitted session.
    pub fn origin(&self) -> &str {
        &self.origin
    }
}

fn closed(_: mpsc::SendError) -> io::Error {
    io::Error::new(
        io::ErrorKind::BrokenPipe,
        "the WebTransport session has closed",
    )
}

impl Sink<InternalServicePayload> for WebTransportSink {
    type Error = io::Error;
    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.tx.poll_ready(cx).map_err(closed)
    }
    fn start_send(mut self: Pin<&mut Self>, item: InternalServicePayload) -> io::Result<()> {
        self.tx.start_send(item).map_err(closed)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.tx).poll_flush(cx).map_err(closed)
    }
    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.tx).poll_close(cx).map_err(closed)
    }
}

pub struct WebTransportStream {
    rx: mpsc::Receiver<io::Result<InternalServicePayload>>,
}

impl Stream for WebTransportStream {
    type Item = io::Result<InternalServicePayload>;
    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.rx.poll_next_unpin(cx)
    }
}

/// Frames from the page, parsed. A frame that is not a payload is reported to the kernel as an
/// error and reading continues, as on the WebSocket; a broken stream ends the connection.
async fn inbound<R: AsyncRead + Unpin>(
    mut recv: R,
    mut tx: mpsc::Sender<io::Result<InternalServicePayload>>,
) {
    loop {
        let item = match read_frame(&mut recv).await {
            Ok(Some(frame)) => serde_json::from_slice::<InternalServicePayload>(&frame)
                .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
            Ok(None) => return,
            Err(e) => {
                log::debug!(target: "citadel", "WebTransport control stream ended: {e}");
                return;
            }
        };
        if tx.send(item).await.is_err() {
            return;
        }
    }
}

async fn outbound<W: AsyncWrite + Unpin>(
    mut send: W,
    mut rx: mpsc::Receiver<InternalServicePayload>,
) {
    while let Some(payload) = rx.next().await {
        let written = match serde_json::to_vec(&payload) {
            Ok(bytes) => write_frame(&mut send, &bytes).await,
            Err(e) => Err(io::Error::new(io::ErrorKind::InvalidData, e)),
        };
        if let Err(e) = written {
            log::debug!(target: "citadel", "WebTransport control stream write failed: {e}");
            return;
        }
    }
}

/// The announcement frame: the served hash first, then the next one if minted.
pub fn announcement(certs: &ServedCerts) -> Vec<u8> {
    let hashes: Vec<String> = certs.hashes().iter().map(hex).collect();
    serde_json::to_vec(&serde_json::json!({ "v": 1, "hashes": hashes })).expect("strings serialise")
}

/// Tell the page the current hashes now, and again whenever they change, until either ends.
pub async fn announce<W: AsyncWrite + Unpin>(mut send: W, mut certs: watch::Receiver<ServedCerts>) {
    loop {
        let frame = announcement(&certs.borrow_and_update());
        if let Err(e) = write_frame(&mut send, &frame).await {
            log::debug!(target: "citadel", "WebTransport announcement stream ended: {e}");
            return;
        }
        if certs.changed().await.is_err() {
            return;
        }
    }
}

/// Start the pumps over a session's control stream halves; the kernel's sink and stream.
pub fn spawn_pumps<R, W>(recv: R, send: W, origin: String) -> (WebTransportSink, WebTransportStream)
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let (in_tx, in_rx) = mpsc::channel(LANE_CAPACITY);
    let (out_tx, out_rx) = mpsc::channel(LANE_CAPACITY);
    drop(citadel_io::tokio::task::spawn(inbound(recv, in_tx)));
    drop(citadel_io::tokio::task::spawn(outbound(send, out_rx)));
    (
        WebTransportSink { tx: out_tx, origin },
        WebTransportStream { rx: in_rx },
    )
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod tests;
