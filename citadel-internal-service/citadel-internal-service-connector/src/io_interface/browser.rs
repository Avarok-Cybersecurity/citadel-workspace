//! Every browser-facing transport the agent answers, accepted concurrently and presented to the
//! kernel as one interface. The kernel is generic over exactly one `IOInterface` for the life of
//! the process (kernel/mod.rs accept loop), so this is where transports are added or removed.
//!
//! Members today:
//! - `webtransport`: what hosted pages dial (webtransport/).
//! - `websocket`: the LEGACY wss bridge for UIs and agents in the field (legacy_wss_bridge.rs),
//!   or, with `--no-tls`, plain ws behind the dev container's same-origin proxy.
//!
//! Both members are page script, so the interface as a whole cannot read local files.

use crate::io_interface::websockets::{WebSocketInterface, WebSocketSink, WebSocketStream_};
use crate::io_interface::webtransport::session::{WebTransportSink, WebTransportStream};
use crate::io_interface::webtransport::WebTransportInterface;
use crate::io_interface::IOInterface;
use async_trait::async_trait;
use citadel_internal_service_types::InternalServicePayload;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use futures::{Sink, Stream};
use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

pub struct BrowserInterface {
    websocket: Option<WebSocketInterface>,
    webtransport: Option<WebTransportInterface>,
    incoming: Option<UnboundedReceiver<(BrowserSink, BrowserStream)>>,
    /// Settled here: the members leave this struct when accepting starts.
    serves_only_its_user: bool,
}

impl BrowserInterface {
    /// At least one member, or the agent would listen for nothing.
    pub fn new(
        websocket: Option<WebSocketInterface>,
        webtransport: Option<WebTransportInterface>,
    ) -> io::Result<Self> {
        if websocket.is_none() && webtransport.is_none() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "a browser interface needs at least one transport",
            ));
        }
        let serves_only_its_user = websocket
            .as_ref()
            .is_none_or(IOInterface::serves_only_its_user)
            && webtransport
                .as_ref()
                .is_none_or(IOInterface::serves_only_its_user);
        Ok(Self {
            serves_only_its_user,
            websocket,
            webtransport,
            incoming: None,
        })
    }
}

pub enum BrowserSink {
    Ws(WebSocketSink),
    Wt(WebTransportSink),
}

pub enum BrowserStream {
    Ws(WebSocketStream_),
    Wt(WebTransportStream),
}

/// Feed one member's completed handshakes into the shared channel until it stops.
async fn pump<T, F>(mut member: T, tx: UnboundedSender<(BrowserSink, BrowserStream)>, wrap: F)
where
    T: IOInterface,
    F: Fn(T::Sink, T::Stream) -> (BrowserSink, BrowserStream) + Send,
{
    while let Some((sink, stream)) = member.next_connection().await {
        if tx.send(wrap(sink, stream)).is_err() {
            return;
        }
    }
}

const _: () = assert!(!<BrowserInterface as IOInterface>::CALLER_CAN_ALREADY_READ_LOCAL_FILES);

#[async_trait]
impl IOInterface for BrowserInterface {
    type Sink = BrowserSink;
    type Stream = BrowserStream;
    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;

    /// Only where each member does.
    fn serves_only_its_user(&self) -> bool {
        self.serves_only_its_user
    }

    fn handshake_origin(sink: &Self::Sink) -> Option<&str> {
        match sink {
            BrowserSink::Ws(s) => WebSocketInterface::handshake_origin(s),
            BrowserSink::Wt(s) => WebTransportInterface::handshake_origin(s),
        }
    }

    async fn next_connection(&mut self) -> Option<(Self::Sink, Self::Stream)> {
        if self.incoming.is_none() {
            let (tx, rx) = unbounded_channel();
            self.incoming = Some(rx);
            if let Some(ws) = self.websocket.take() {
                drop(citadel_io::tokio::task::spawn(pump(
                    ws,
                    tx.clone(),
                    |s, st| (BrowserSink::Ws(s), BrowserStream::Ws(st)),
                )));
            }
            if let Some(wt) = self.webtransport.take() {
                drop(citadel_io::tokio::task::spawn(pump(wt, tx, |s, st| {
                    (BrowserSink::Wt(s), BrowserStream::Wt(st))
                })));
            }
        }
        self.incoming.as_mut()?.recv().await
    }
}

macro_rules! forward_sink {
    ($self:ident, $method:ident $(, $arg:expr)?) => {
        match $self.get_mut() {
            BrowserSink::Ws(s) => Pin::new(s).$method($($arg)?),
            BrowserSink::Wt(s) => Pin::new(s).$method($($arg)?),
        }
    };
}

impl Sink<InternalServicePayload> for BrowserSink {
    type Error = io::Error;
    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        forward_sink!(self, poll_ready, cx)
    }
    fn start_send(self: Pin<&mut Self>, item: InternalServicePayload) -> io::Result<()> {
        forward_sink!(self, start_send, item)
    }
    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        forward_sink!(self, poll_flush, cx)
    }
    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        forward_sink!(self, poll_close, cx)
    }
}

impl Stream for BrowserStream {
    type Item = io::Result<InternalServicePayload>;
    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        match self.get_mut() {
            BrowserStream::Ws(s) => Pin::new(s).poll_next(cx),
            BrowserStream::Wt(s) => Pin::new(s).poll_next(cx),
        }
    }
}

#[cfg(test)]
#[path = "browser_tests.rs"]
mod tests;
