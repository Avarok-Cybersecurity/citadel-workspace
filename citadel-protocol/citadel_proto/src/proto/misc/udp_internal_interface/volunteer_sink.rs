//! The sending half of a volunteer route's datagrams: a VPN packet goes to the route's VPN
//! channel (`channel::VpnOut`), which may keep it until the leg has room, and everything else to
//! the inner connection. With no channel a VPN packet is dropped and counted.

use super::super::quic::QuicUdpSendHalf;
use super::channel::VpnOut;
use super::{count, VpnCarrierDrops};
use crate::proto::packet_processor::udp_packet::tagged_vpn;
use bytes::Bytes;
use citadel_io::NetworkError;
use futures::Sink;
use std::pin::Pin;
use std::sync::Arc;
use std::task::{ready, Context, Poll};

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
