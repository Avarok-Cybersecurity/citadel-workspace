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
use std::sync::Arc;
use std::task::{Context, Poll};

/// The packets of whichever ends are current. When a newer pair arrives it takes over at once;
/// when the current source ends, the next pair is awaited. Ends once neither can give more.
pub struct HealingSource<S, K, H> {
    source: Option<S>,
    sink: Arc<Mutex<K>>,
    ends: BoxStream<'static, (S, K, H)>,
    ends_done: bool,
    _held: Option<H>,
}

/// Sends on whichever sink is current.
pub struct HealingSink<K>(Arc<Mutex<K>>);

/// Ends that move to each newer pair `ends` yields, `held` being whatever must stay alive with a
/// pair.
pub fn healing<S, K, H>(
    source: S,
    sink: K,
    ends: impl Stream<Item = (S, K, H)> + Send + 'static,
) -> (HealingSource<S, K, H>, HealingSink<K>) {
    let sink = Arc::new(Mutex::new(sink));
    let source = HealingSource {
        source: Some(source),
        sink: sink.clone(),
        ends: ends.boxed(),
        ends_done: false,
        _held: None,
    };
    (source, HealingSink(sink))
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

impl<S, K, H> Stream for HealingSource<S, K, H>
where
    S: Stream<Item = io::Result<Packet>> + Unpin,
    H: Unpin,
{
    type Item = io::Result<Packet>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        let this = &mut *self;
        loop {
            if !this.ends_done {
                match this.ends.poll_next_unpin(cx) {
                    Poll::Ready(Some((source, sink, held))) => {
                        *this.sink.lock() = sink;
                        this.source = Some(source);
                        this._held = Some(held);
                        continue;
                    }
                    Poll::Ready(None) => this.ends_done = true,
                    Poll::Pending => {}
                }
            }
            let Some(source) = this.source.as_mut() else {
                return match this.ends_done {
                    true => Poll::Ready(None),
                    false => Poll::Pending,
                };
            };
            match source.poll_next_unpin(cx) {
                Poll::Ready(None) => this.source = None,
                other => return other,
            }
        }
    }
}

/// A want that outlives the pairs a heal swaps in: the pairs are channels of one connection, so
/// the want stays registered on it, and its refusal is read from whichever sink is current.
impl<K: Wants + Budget + Send + 'static> Wants for HealingSink<K> {
    fn want(&self) -> VpnWant {
        let current = self.0.clone();
        let want = self.0.lock().want();
        want.reading(Arc::new(move || current.lock().budget().err()))
    }
}

/// The room of whichever sink is current when asked.
impl<K: Room> Room for HealingSink<K> {
    fn room(&self) -> futures::future::BoxFuture<'static, ()> {
        self.0.lock().room()
    }
}

impl<K: Budget> Budget for HealingSink<K> {
    fn budget(&self) -> Result<usize, citadel_types::proto::vpn::VpnPathRefusal> {
        self.0.lock().budget()
    }
}

impl<K: Sink<Packet, Error = io::Error> + Unpin> Sink<Packet> for HealingSink<K> {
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
