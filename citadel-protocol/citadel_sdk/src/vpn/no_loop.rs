//! A client's ends toward an exit that may itself ask to go through this node: traffic that went
//! both ways would go round. While this node's tunnel is through a peer, that peer's `ask` is
//! refused here with a reason of its own. When both ask at the same moment, the node with the
//! lower cid goes on and the other gives way, each deciding alike from what it hears, so exactly
//! one of the two works.

use super::link::{Budget, Room, Wants};
use bytes::BytesMut;
use citadel_io::Mutex;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_vpn::{
    Frame, Packet, PacketSink, PacketSource, RefuseReason, KIND_ASK, KIND_CLOSE, KIND_GRANT,
    KIND_REFUSE,
};
use futures::{Sink, Stream, StreamExt};
use std::io;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

/// What becomes of an exit's own `ask`, heard by a client of it.
#[derive(Debug, PartialEq, Eq)]
enum Crossed {
    /// It is refused, and this node's tunnel goes on.
    RefuseIt,
    /// This node's ask ends, and the exit's is answered once its ends are the exit's again.
    GiveWay,
}

fn crossed(me: u64, peer: u64, granted: bool) -> Crossed {
    match granted || me < peer {
        true => Crossed::RefuseIt,
        false => Crossed::GiveWay,
    }
}

fn refusal() -> Packet {
    let frame = Frame::Refuse(RefuseReason::WouldLoop);
    Packet(BytesMut::from(&frame.encode()[..]))
}

/// What `peer`'s ends give a client of it, its asks taken out.
pub struct NoLoopSource<S, K> {
    source: S,
    sink: Arc<Mutex<K>>,
    me: u64,
    peer: u64,
    granted: bool,
}

/// `peer`'s sink, which answers its asks too.
pub struct NoLoopSink<K>(Arc<Mutex<K>>);

/// Node `me`'s ends toward `peer`, for a tunnel through it.
pub fn no_loop<S, K>(
    (me, peer): (u64, u64),
    (source, sink): (S, K),
) -> (NoLoopSource<S, K>, NoLoopSink<K>) {
    let sink = Arc::new(Mutex::new(sink));
    let source = NoLoopSource {
        source,
        sink: sink.clone(),
        me,
        peer,
        granted: false,
    };
    (source, NoLoopSink(sink))
}

impl<S: PacketSource, K: PacketSink + Budget> Stream for NoLoopSource<S, K> {
    type Item = io::Result<Packet>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = &mut *self;
        loop {
            let came = match this.source.poll_next_unpin(cx) {
                Poll::Ready(Some(Ok(packet))) => packet,
                other => return other,
            };
            match came.0.first() {
                Some(&KIND_ASK) => match crossed(this.me, this.peer, this.granted) {
                    Crossed::RefuseIt => this.refuse(cx),
                    Crossed::GiveWay => return Poll::Ready(Some(Ok(refusal()))),
                },
                kind => {
                    match kind {
                        Some(&KIND_GRANT) => this.granted = true,
                        Some(&(KIND_REFUSE | KIND_CLOSE)) => this.granted = false,
                        _ => {}
                    }
                    return Poll::Ready(Some(Ok(came)));
                }
            }
        }
    }
}

impl<S, K: PacketSink + Budget> NoLoopSource<S, K> {
    /// Refuses the peer's ask, once: it asks again, so one that finds no room is let go.
    fn refuse(&self, cx: &mut Context<'_>) {
        let mut sink = self.sink.lock();
        if sink.budget().is_err() {
            return;
        }
        let sink = &mut *sink;
        if let Poll::Ready(Ok(())) = Pin::new(&mut *sink).poll_ready(cx) {
            if let Err(why) = Pin::new(&mut *sink).start_send(refusal()) {
                log::debug!(target: "citadel", "vpn: {} was not refused: {why}", self.peer);
            }
            let _ = Pin::new(sink).poll_flush(cx);
        }
    }
}

impl<K: Wants> Wants for NoLoopSink<K> {
    fn want(&self) -> citadel_proto::prelude::VpnWant {
        self.0.lock().want()
    }
}

impl<K: Room> Room for NoLoopSink<K> {
    fn room(&self) -> futures::future::BoxFuture<'static, ()> {
        self.0.lock().room()
    }
}

impl<K: Budget> Budget for NoLoopSink<K> {
    fn budget(&self) -> Result<usize, VpnPathRefusal> {
        self.0.lock().budget()
    }
}

impl<K: PacketSink> Sink<Packet> for NoLoopSink<K> {
    type Error = io::Error;

    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0.lock()).poll_ready(cx)
    }

    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        Pin::new(&mut *self.0.lock()).start_send(item)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0.lock()).poll_flush(cx)
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut *self.0.lock()).poll_close(cx)
    }
}

#[cfg(test)]
#[path = "no_loop_tests.rs"]
mod tests;
