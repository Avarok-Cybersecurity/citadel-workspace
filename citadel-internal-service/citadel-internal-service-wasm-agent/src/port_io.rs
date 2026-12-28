//! The agent's `IOInterface` inside the worker: exactly one connection, the page that owns
//! this dedicated worker. Frames cross as channels here; worker.rs moves them to and from
//! postMessage, so nothing here touches a JS object (which could not be `Send`).

use async_trait::async_trait;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::InternalServicePayload;
use citadel_io::tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use futures::{Sink, Stream};
use std::pin::Pin;
use std::task::{Context, Poll};

pub(crate) struct WorkerPortInterface {
    connection: Option<(PortSink, PortStream)>,
}

impl WorkerPortInterface {
    /// `origin` is this worker's own `location.origin`, which a dedicated worker shares with
    /// the page that created it; no message from the page can set it.
    pub(crate) fn new(
        to_page: UnboundedSender<InternalServicePayload>,
        from_page: UnboundedReceiver<std::io::Result<InternalServicePayload>>,
        origin: String,
    ) -> Self {
        Self {
            connection: Some((PortSink { to_page, origin }, PortStream(from_page))),
        }
    }
}

pub(crate) struct PortSink {
    to_page: UnboundedSender<InternalServicePayload>,
    origin: String,
}

impl Sink<InternalServicePayload> for PortSink {
    type Error = std::io::Error;

    fn poll_ready(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: InternalServicePayload) -> Result<(), Self::Error> {
        self.to_page
            .send(item)
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::BrokenPipe, "the page is gone"))
    }

    fn poll_flush(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Poll::Ready(Ok(()))
    }
}

pub(crate) struct PortStream(UnboundedReceiver<std::io::Result<InternalServicePayload>>);

impl Stream for PortStream {
    type Item = std::io::Result<InternalServicePayload>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.0.poll_recv(cx)
    }
}

#[async_trait]
impl IOInterface for WorkerPortInterface {
    type Sink = PortSink;
    type Stream = PortStream;

    /// Page script cannot read the filesystem (and the worker has none): a path in
    /// `SendFile` would be an escalation, exactly as for the loopback WebSocket.
    const CALLER_CAN_ALREADY_READ_LOCAL_FILES: bool = false;

    /// The one page that started this worker holds the other end.
    fn serves_only_its_user(&self) -> bool {
        true
    }

    fn handshake_origin(sink: &Self::Sink) -> Option<&str> {
        Some(&sink.origin)
    }

    /// The page, once; then nothing, for the life of the worker (ending here would end the
    /// service, and a dedicated worker never gains a second page).
    async fn next_connection(&mut self) -> Option<(Self::Sink, Self::Stream)> {
        match self.connection.take() {
            Some(connection) => Some(connection),
            None => futures::future::pending().await,
        }
    }
}
