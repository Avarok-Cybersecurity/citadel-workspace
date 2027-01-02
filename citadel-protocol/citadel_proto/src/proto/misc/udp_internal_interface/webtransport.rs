//! WebTransport datagrams: the unreliable side of the WebTransport session whose one
//! bidirectional stream carries a C2S link (`native_webtransport`). Unordered and lossy, like
//! QUIC's; sealed before they reach the socket, like every other datagram.
//!
//! The socket holds the same handles the stream's halves hold, so the session lives while either
//! side does.

use super::DatagramCitadelSocket;
use crate::proto::misc::native_webtransport::WebTransportHandles;
use crate::proto::misc::udp_internal_interface::UdpSink;
use bytes::{Bytes, BytesMut};
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_wire::udp_traversal::hole_punched_socket::TargettedSocketAddr;
use futures::{Sink, Stream};
use std::net::SocketAddr;
use std::pin::Pin;
use std::task::{Context, Poll};
use wtransport::error::SendDatagramError;

/// The datagrams of one WebTransport session. Its receiver is made when it is split, so an
/// unsplit socket holds only the session's handles.
pub struct WtDatagrams {
    handles: WebTransportHandles,
    local_addr: SocketAddr,
}

impl WtDatagrams {
    /// `None` when the session takes no datagrams: the peer did not offer them, or they are off
    /// locally.
    pub(crate) fn new(handles: WebTransportHandles, local_addr: SocketAddr) -> Option<Self> {
        handles.0.max_datagram_size()?;
        Some(Self {
            handles,
            local_addr,
        })
    }

    /// Sends one datagram as it is, outside any channel (the pre-connect's probe).
    pub(crate) fn send_raw(&self, datagram: &[u8]) -> bool {
        self.handles.0.send_datagram(datagram).is_ok()
    }

    /// The next datagram as it is; `None` once the session has ended.
    pub(crate) async fn recv_raw(&self) -> Option<Vec<u8>> {
        let datagram = self.handles.0.receive_datagram().await.ok()?;
        Some(datagram.payload().to_vec())
    }

    /// Another handle on the same session's datagrams, for the probe's echo.
    pub(crate) fn echoer(&self) -> Self {
        Self {
            handles: self.handles.clone(),
            local_addr: self.local_addr,
        }
    }

    fn receiver(&self) -> WtDatagramStream {
        let peer = self.handles.0.remote_address();
        let receiving = self.handles.clone();
        let receiver = Box::pin(async_stream::try_stream! {
            loop {
                let datagram = receiving.0.receive_datagram()
                    .await
                    .map_err(|err| std::io::Error::other(err.to_string()))?;
                // Copied: the payload is a slice of the connection's receive buffer.
                yield (BytesMut::from(&datagram.payload()[..]), peer);
            }
        });
        WtDatagramStream { receiver }
    }
}

impl DatagramCitadelSocket for WtDatagrams {
    type Sender = WtDatagramSink;
    type Receiver = WtDatagramStream;

    fn into_split(self) -> (Self::Sender, Self::Receiver) {
        let receiver = self.receiver();
        (
            WtDatagramSink {
                handles: self.handles,
            },
            receiver,
        )
    }

    fn local_addr(&self) -> std::io::Result<SocketAddr> {
        Ok(self.local_addr)
    }

    fn peer_addr(&self) -> TargettedSocketAddr {
        TargettedSocketAddr::new_invariant(self.handles.0.remote_address())
    }

    /// The session's own ceiling, the WebTransport datagram header already taken off. It only
    /// grows with path-MTU discovery, so the value at spawn is a safe floor.
    fn max_datagram_len(&self) -> Result<usize, NetworkError> {
        self.handles.0.max_datagram_size().ok_or_else(|| {
            error!(
                ErrorCode::UdpDatagramsUnsupported,
                "WebTransport datagrams disabled"
            )
        })
    }

    /// QUIC keeps its own path alive.
    fn needs_manual_ka(&self) -> bool {
        false
    }
}

pub struct WtDatagramSink {
    handles: WebTransportHandles,
}

type ReceiverStream =
    Pin<Box<dyn Stream<Item = Result<(BytesMut, SocketAddr), std::io::Error>> + Send + 'static>>;

pub struct WtDatagramStream {
    receiver: ReceiverStream,
}

impl Sink<Bytes> for WtDatagramSink {
    type Error = NetworkError;

    /// Never waits: a full send buffer drops its oldest datagram, as QUIC's does.
    fn poll_ready(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        let connection = &self.handles.0;
        connection.send_datagram(&item).map_err(|err| match err {
            SendDatagramError::TooLarge => error!(
                ErrorCode::UdpDatagramTooLarge,
                item.len(),
                connection.max_datagram_size().unwrap_or(0)
            ),
            other => NetworkError::generic(format!("WebTransport datagram: {other}")),
        })
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

/// The session's buffer never waits, so nothing has to overtake in it.
impl UdpSink for WtDatagramSink {}

impl Stream for WtDatagramStream {
    type Item = Result<(BytesMut, SocketAddr), std::io::Error>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.receiver.as_mut().poll_next(cx)
    }
}
