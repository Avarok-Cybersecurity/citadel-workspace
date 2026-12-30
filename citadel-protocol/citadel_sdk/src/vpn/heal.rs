//! VPN ends that survive a heal: when a recovery restores a connection's datagram channel
//! (`PeerChannel::take_restored_udp`), the VPN datagrams of the new channel replace the old ones
//! under a running pipeline, which never sees the change. Each restored channel is kept alive
//! while its datagrams are used: dropping it would stop the route it rides.

use super::link::{get_vpn_packets, Budget, Room, VpnPacketSink, VpnPacketSource, Wants};
use citadel_io::Mutex;
use citadel_proto::prelude::{Ratchet, RestoredUdpChannels, UdpChannel, VpnWant};
use citadel_vpn::Packet;
use futures::stream::{BoxStream, Stream, StreamExt};
use futures::Sink;
use std::io;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::task::{Context, Poll};

/// Moves a want made of an earlier sink to a newer one, if given one; `false` once nobody holds it.
type Follow<K> = Box<dyn Fn(Option<&K>) -> bool + Send>;

/// The sink in use, and the wants that follow it.
struct Current<K> {
    sink: K,
    wants: Vec<Follow<K>>,
}

impl<K> Current<K> {
    fn replace(&mut self, sink: K) {
        self.sink = sink;
        self.wants.retain(|follow| follow(Some(&self.sink)));
    }
}

/// The packets of whichever ends are current. When a newer pair arrives it takes over at once;
/// when the current source ends, the next pair is awaited. Ends once neither can give more.
pub struct HealingSource<S, K, H> {
    source: Option<S>,
    sink: Arc<Mutex<Current<K>>>,
    ends: BoxStream<'static, (S, K, H)>,
    /// Whether a newer pair may still take over; false once none can come or nobody would take it.
    follows: Arc<AtomicBool>,
    _held: Option<H>,
}

/// Sends on whichever sink is current. The old pair is closed before a newer one takes over: what is
/// sent in between is lost, as a datagram is, while one may follow and the path carries VPN.
pub struct HealingSink<K> {
    sink: Arc<Mutex<Current<K>>>,
    follows: Arc<AtomicBool>,
}

impl<K> Clone for HealingSink<K> {
    fn clone(&self) -> Self {
        Self {
            sink: self.sink.clone(),
            follows: self.follows.clone(),
        }
    }
}

/// Ends that move to each newer pair `ends` yields, `held` being whatever must stay alive with a
/// pair.
pub fn healing<S, K, H>(
    source: S,
    sink: K,
    ends: impl Stream<Item = (S, K, H)> + Send + 'static,
) -> (HealingSource<S, K, H>, HealingSink<K>) {
    let sink = Arc::new(Mutex::new(Current {
        sink,
        wants: Vec::new(),
    }));
    let follows = Arc::new(AtomicBool::new(true));
    let source = HealingSource {
        source: Some(source),
        sink: sink.clone(),
        ends: ends.boxed(),
        follows: follows.clone(),
        _held: None,
    };
    (source, HealingSink { sink, follows })
}

/// [`get_vpn_packets`] that follows `restored`: each channel a recovery restores takes over.
pub fn get_vpn_packets_healing<R: Ratchet>(
    channel: &mut UdpChannel<R>,
    restored: RestoredUdpChannels<R>,
) -> Option<HealingEnds<R>> {
    let (source, sink) = get_vpn_packets(channel)?;
    let ends = futures::stream::unfold(restored, |mut restored| async move {
        loop {
            let mut channel = restored.recv().await?;
            match get_vpn_packets(&mut channel) {
                Some((source, sink)) => return Some(((source, sink, channel), restored)),
                None => {
                    log::warn!(target: "citadel", "vpn: a restored channel had no VPN datagrams")
                }
            }
        }
    });
    Some(healing(source, sink, ends))
}

/// What [`get_vpn_packets_healing`] gives.
pub type HealingEnds<R> = (
    HealingSource<VpnPacketSource, VpnPacketSink, UdpChannel<R>>,
    HealingSink<VpnPacketSink>,
);

impl<S, K, H> Drop for HealingSource<S, K, H> {
    fn drop(&mut self) {
        self.follows.store(false, Ordering::Release);
    }
}

impl<S, K, H> Stream for HealingSource<S, K, H>
where
    S: Stream<Item = io::Result<Packet>> + Unpin,
    H: Unpin,
{
    type Item = io::Result<Packet>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = &mut *self;
        loop {
            if this.follows.load(Ordering::Acquire) {
                match this.ends.poll_next_unpin(cx) {
                    Poll::Ready(Some((source, sink, held))) => {
                        this.sink.lock().replace(sink);
                        this.source = Some(source);
                        this._held = Some(held);
                        continue;
                    }
                    Poll::Ready(None) => this.follows.store(false, Ordering::Release),
                    Poll::Pending => {}
                }
            }
            let Some(source) = this.source.as_mut() else {
                return match this.follows.load(Ordering::Acquire) {
                    true => Poll::Pending,
                    false => Poll::Ready(None),
                };
            };
            match source.poll_next_unpin(cx) {
                Poll::Ready(None) => this.source = None,
                other => return other,
            }
        }
    }
}

/// A want that outlives the pairs that take over: it moves with each to the connection the pair is
/// of, and its refusal is read from whichever sink is current.
impl<K: Wants + Budget + Send + 'static> Wants for HealingSink<K> {
    fn want(&self) -> VpnWant {
        let current = self.sink.clone();
        let mut held = self.sink.lock();
        let want = held.sink.want();
        let mover = want.mover();
        held.wants.retain(|follow| follow(None));
        held.wants.push(Box::new(move |newer| match newer {
            Some(newer) => mover.move_to(newer.want()),
            None => mover.is_held(),
        }));
        want.reading(Arc::new(move || current.lock().sink.budget().err()))
    }
}

/// The room of whichever sink is current when asked.
impl<K: Room> Room for HealingSink<K> {
    fn room(&self) -> futures::future::BoxFuture<'static, ()> {
        self.sink.lock().sink.room()
    }
}

impl<K: Budget> Budget for HealingSink<K> {
    fn budget(&self) -> Result<usize, citadel_types::proto::vpn::VpnPathRefusal> {
        self.sink.lock().sink.budget()
    }
}

impl<K: Sink<Packet, Error = io::Error> + Budget + Unpin> Sink<Packet> for HealingSink<K> {
    type Error = io::Error;

    fn poll_ready(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink.lock().sink).poll_ready(cx)
    }

    fn start_send(self: Pin<&mut Self>, item: Packet) -> io::Result<()> {
        let mut sink = self.sink.lock();
        let sent = Pin::new(&mut sink.sink).start_send(item);
        match self.follows.load(Ordering::Acquire) && sink.sink.budget().is_ok() {
            true => Ok(()),
            false => sent,
        }
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink.lock().sink).poll_flush(cx)
    }

    fn poll_close(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Pin::new(&mut self.sink.lock().sink).poll_close(cx)
    }
}
