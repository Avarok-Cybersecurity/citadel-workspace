//! The sending half of a volunteer route's datagrams. A VPN frame that finds the leg past half
//! full waits, as a datagram does on every other path: the sink keeps it and is not ready until it
//! has gone, so the writer's queue holds the rest of a burst (and drops its oldest once full).
//! Half the leg stays the route's own connection's. A frame is shed only when the leg is gone, or
//! after waiting [`WAIT_MOST`] for room, a backstop for a leg that no longer drains.

use super::super::quic::QuicUdpSendHalf;
use super::{count, VpnCarrierDrops, VpnOutlet};
use crate::proto::packet_processor::udp_packet::tagged_vpn;
use bytes::Bytes;
use citadel_io::time::{sleep, Instant};
use citadel_io::{error, ErrorCode, NetworkError};
use citadel_types::proto::volunteer::frame::{encode_tunnel_on, CHANNEL_TUNNEL_VPN};
use futures::Sink;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};
use std::time::Duration;

/// How often a waiting frame looks for room again: the leg says nothing as it drains.
const RETRY: Duration = Duration::from_millis(2);
/// The longest a frame waits for room before it is shed.
pub(super) const WAIT_MOST: Duration = Duration::from_millis(250);

enum Room {
    Fits,
    Full,
    Gone,
}

pub(super) struct VpnOut {
    tid: u32,
    outlet: Arc<dyn VpnOutlet>,
    mtu: usize,
    /// The frame that found no room, and since when.
    waiting: Option<(Bytes, Instant)>,
    retry: Option<Pin<Box<citadel_io::tokio::time::Sleep>>>,
}

impl VpnOut {
    pub(super) fn new(tid: u32, outlet: Arc<dyn VpnOutlet>, mtu: usize) -> Self {
        Self {
            tid,
            outlet,
            mtu,
            waiting: None,
            retry: None,
        }
    }

    fn room(&self) -> Room {
        match self.outlet.backlog() {
            None => Room::Gone,
            Some((held, most)) if held * 2 <= most => Room::Fits,
            Some(_) => Room::Full,
        }
    }

    fn start(&mut self, packet: Bytes, drops: &VpnCarrierDrops) -> Result<(), NetworkError> {
        if packet.len() > self.mtu {
            return Err(error!(
                ErrorCode::UdpDatagramTooLarge,
                packet.len(),
                self.mtu
            ));
        }
        let mut frame = Vec::new();
        encode_tunnel_on(CHANNEL_TUNNEL_VPN, self.tid, &packet, &mut frame);
        if self
            .waiting
            .replace((frame.into(), Instant::now()))
            .is_some()
        {
            count(&drops.shed);
        }
        Ok(())
    }

    /// Ready once no frame waits: it went, or was shed.
    fn poll_waiting(&mut self, cx: &mut Context<'_>, drops: &VpnCarrierDrops) -> Poll<()> {
        loop {
            let Some((frame, since)) = self.waiting.take() else {
                return Poll::Ready(());
            };
            match self.room() {
                Room::Fits => {
                    if self.outlet.send(frame).is_err() {
                        count(&drops.shed);
                    }
                }
                Room::Full if since.elapsed() < WAIT_MOST => {
                    self.waiting = Some((frame, since));
                    let retry = self.retry.get_or_insert_with(|| Box::pin(sleep(RETRY)));
                    ready!(retry.as_mut().poll(cx));
                    self.retry = None;
                }
                Room::Full | Room::Gone => count(&drops.shed),
            }
        }
    }
}

pub struct VolunteerDatagramSink {
    quic: QuicUdpSendHalf,
    vpn: Option<VpnOut>,
    drops: Arc<VpnCarrierDrops>,
}

impl VolunteerDatagramSink {
    pub(super) fn new(
        quic: QuicUdpSendHalf,
        vpn: Option<VpnOut>,
        drops: Arc<VpnCarrierDrops>,
    ) -> Self {
        Self { quic, vpn, drops }
    }

    fn poll_vpn(&mut self, cx: &mut Context<'_>) -> Poll<()> {
        match self.vpn.as_mut() {
            Some(out) => out.poll_waiting(cx, &self.drops),
            None => Poll::Ready(()),
        }
    }
}

impl Sink<Bytes> for VolunteerDatagramSink {
    type Error = NetworkError;

    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        ready!(self.poll_vpn(cx));
        Pin::new(&mut self.quic).poll_ready(cx)
    }

    fn start_send(mut self: Pin<&mut Self>, item: Bytes) -> Result<(), Self::Error> {
        if !tagged_vpn(&item) {
            return Pin::new(&mut self.quic).start_send(item);
        }
        let this = &mut *self;
        match this.vpn.as_mut() {
            Some(out) => out.start(item, &this.drops),
            None => {
                count(&this.drops.no_channel);
                Ok(())
            }
        }
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        ready!(self.poll_vpn(cx));
        Pin::new(&mut self.quic).poll_flush(cx)
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        ready!(self.poll_vpn(cx));
        Pin::new(&mut self.quic).poll_close(cx)
    }
}
