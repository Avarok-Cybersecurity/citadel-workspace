//! The `Balanced` profile without offload (05 §5.2): tun-rs's async device on the runtime the
//! process already has, one packet per call, no queue of ours.

use bytes::BytesMut;
use citadel_vpn::Packet;
use futures::{Sink, Stream};
use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};
use tun_rs::AsyncDevice;

use crate::batch::{ready_read, take_read};
use crate::stop::Stop;

pub(crate) struct AsyncSource {
    dev: Arc<AsyncDevice>,
    buf: BytesMut,
    read: usize,
    stop: Arc<Stop>,
}

impl AsyncSource {
    pub(crate) fn new(dev: Arc<AsyncDevice>, read: usize, stop: Arc<Stop>) -> Self {
        Self {
            dev,
            buf: BytesMut::new(),
            read,
            stop,
        }
    }
}

impl Stream for AsyncSource {
    type Item = io::Result<Packet>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        if this.stop.source_stopped(cx) {
            return Poll::Ready(None);
        }
        ready_read(&mut this.buf, this.read);
        match ready!(this.dev.poll_recv(cx, &mut this.buf[..])) {
            Ok(n) => Poll::Ready(take_read(&mut this.buf, n).map(Ok)),
            Err(e) => Poll::Ready(Some(Err(e))),
        }
    }
}

pub(crate) struct AsyncSink {
    dev: Arc<AsyncDevice>,
    pending: Option<Packet>,
    stop: Arc<Stop>,
}

impl AsyncSink {
    pub(crate) fn new(dev: Arc<AsyncDevice>, stop: Arc<Stop>) -> Self {
        Self {
            dev,
            pending: None,
            stop,
        }
    }
}

impl Sink<Packet> for AsyncSink {
    type Error = io::Error;

    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.poll_flush(cx)
    }

    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        let this = self.get_mut();
        this.stop.check()?;
        debug_assert!(this.pending.is_none(), "start_send without poll_ready");
        this.pending = Some(item);
        Ok(())
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        this.stop.sink_open(cx)?;
        if let Some(packet) = &this.pending {
            let n = ready!(this.dev.poll_send(cx, &packet.0))?;
            if n != packet.0.len() {
                return Poll::Ready(Err(io::Error::other("the device took part of a packet")));
            }
            this.pending = None;
        }
        Poll::Ready(Ok(()))
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.poll_flush(cx)
    }
}
