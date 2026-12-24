//! The `Balanced` profile with Linux offload (05 §5.3): tun-rs's async `recv_multiple` and
//! `send_multiple`, each run as one owned future over buffers allocated once and handed back.

use citadel_vpn::Packet;
use futures::{Future, Sink, Stream};
use std::collections::VecDeque;
use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};
use tun_rs::{AsyncDevice, GROTable};

use crate::batch::{RecvBatch, SendBatch, BATCH, HEADROOM};
use crate::stop::Stop;

type Fut<T> = Pin<Box<dyn Future<Output = T> + Send>>;

enum Reading {
    Idle(Box<RecvBatch>),
    Busy(Fut<(Box<RecvBatch>, io::Result<usize>)>),
}

pub(crate) struct OffloadSource {
    dev: Arc<AsyncDevice>,
    state: Option<Reading>,
    ready: VecDeque<Packet>,
    stop: Arc<Stop>,
}

impl OffloadSource {
    pub(crate) fn new(dev: Arc<AsyncDevice>, segment: usize, stop: Arc<Stop>) -> Self {
        Self {
            dev,
            state: Some(Reading::Idle(Box::new(RecvBatch::new(segment)))),
            ready: VecDeque::with_capacity(BATCH),
            stop,
        }
    }
}

impl Stream for OffloadSource {
    type Item = io::Result<Packet>;

    fn poll_next(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = self.get_mut();
        loop {
            if this.stop.source_stopped(cx) {
                return Poll::Ready(None);
            }
            if let Some(p) = this.ready.pop_front() {
                return Poll::Ready(Some(Ok(p)));
            }
            let mut fut = match this.state.take() {
                Some(Reading::Idle(mut b)) => {
                    let dev = this.dev.clone();
                    Box::pin(async move {
                        let r = dev
                            .recv_multiple(&mut b.original, &mut b.bufs, &mut b.sizes, 0)
                            .await;
                        (b, r)
                    }) as Fut<_>
                }
                Some(Reading::Busy(f)) => f,
                None => return Poll::Ready(None),
            };
            match fut.as_mut().poll(cx) {
                Poll::Pending => {
                    this.state = Some(Reading::Busy(fut));
                    return Poll::Pending;
                }
                Poll::Ready((b, r)) => {
                    let n = match r {
                        Ok(n) => n,
                        Err(e) => {
                            this.state = Some(Reading::Idle(b));
                            return Poll::Ready(Some(Err(e)));
                        }
                    };
                    this.ready.extend(b.packets(n));
                    this.state = Some(Reading::Idle(b));
                }
            }
        }
    }
}

type Sent = (SendBatch, Box<GROTable>, io::Result<usize>);

enum Writing {
    Idle(SendBatch, Box<GROTable>),
    Busy(Fut<Sent>),
}

pub(crate) struct OffloadSink {
    dev: Arc<AsyncDevice>,
    state: Option<Writing>,
    stop: Arc<Stop>,
}

impl OffloadSink {
    pub(crate) fn new(dev: Arc<AsyncDevice>, stop: Arc<Stop>) -> Self {
        let idle = Writing::Idle(SendBatch::with_capacity(BATCH), Box::new(GROTable::new()));
        Self {
            dev,
            state: Some(idle),
            stop,
        }
    }

    /// Drives a write in progress to its end; true once idle.
    fn poll_idle(&mut self, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        if let Some(Writing::Busy(fut)) = &mut self.state {
            let (batch, gro, r) = ready!(fut.as_mut().poll(cx));
            self.state = Some(Writing::Idle(batch, gro));
            r?;
        }
        Poll::Ready(Ok(()))
    }
}

impl Sink<Packet> for OffloadSink {
    type Error = io::Error;

    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        this.stop.sink_open(cx)?;
        ready!(this.poll_idle(cx))?;
        if matches!(&this.state, Some(Writing::Idle(b, _)) if b.is_full()) {
            return Pin::new(this).poll_flush(cx);
        }
        Poll::Ready(Ok(()))
    }

    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        let this = self.get_mut();
        this.stop.check()?;
        match &mut this.state {
            Some(Writing::Idle(b, _)) => {
                b.push(&item);
                Ok(())
            }
            _ => Err(io::Error::other("start_send without poll_ready")),
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        let this = self.get_mut();
        this.stop.sink_open(cx)?;
        ready!(this.poll_idle(cx))?;
        match this.state.take() {
            Some(Writing::Idle(b, gro)) if b.is_empty() => {
                this.state = Some(Writing::Idle(b, gro));
                Poll::Ready(Ok(()))
            }
            Some(Writing::Idle(mut b, mut gro)) => {
                let dev = this.dev.clone();
                this.state = Some(Writing::Busy(Box::pin(async move {
                    let r = dev.send_multiple(&mut gro, &mut b.bufs, HEADROOM).await;
                    b.clear();
                    (b, gro, r)
                })));
                this.poll_idle(cx)
            }
            other => {
                this.state = other;
                Poll::Ready(Ok(()))
            }
        }
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.poll_flush(cx)
    }
}
