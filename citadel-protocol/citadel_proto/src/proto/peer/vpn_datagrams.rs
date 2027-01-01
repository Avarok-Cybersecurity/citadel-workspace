//! The VPN-tagged half of a connection's datagram channel (docs/plans/vpn/02-pipelines.md §2.1,
//! `get_vpn_packets`). A datagram whose header's `cmd_aux` is the VPN tag is delivered here, not
//! to the application's [`UdpChannel`] stream, and [`VpnSender`] sends with the tag. Sealing,
//! replay protection, routes and relays are the datagram path's own.

use crate::error::NetworkError;
use crate::proto::misc::datagram_backlog::DatagramLane;
use crate::proto::outbound_sender::{OutboundUdpSender, UnboundedReceiver};
use crate::proto::packet::packet_flags::cmd::aux::udp;
use crate::proto::peer::channel::UdpChannel;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::ErrorCode;
use citadel_types::crypto::SecBuffer;
use citadel_types::proto::vpn::VpnPathRefusal;

/// Sends VPN frames on a connection's datagram channel, tagged.
#[derive(Clone)]
pub struct VpnSender(OutboundUdpSender);

impl std::fmt::Debug for VpnSender {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VpnSender").finish()
    }
}

impl VpnSender {
    /// Enqueues one VPN frame. Fails fast when it does not fit the live budget.
    pub fn send(&self, frame: BytesMut) -> Result<(), NetworkError> {
        let max = self.0.max_payload_len();
        if frame.len() > max {
            return Err(citadel_io::error!(
                ErrorCode::UdpDatagramTooLarge,
                frame.len(),
                max
            ));
        }
        self.0.queue(DatagramLane::Waits, udp::VPN, frame)
    }

    /// The largest frame that fits one datagram now, or why the path the connection is on may
    /// not carry VPN traffic. Read before every packet: a route change, a finished path-MTU
    /// discovery or a move onto a relay takes effect on the next one.
    pub fn budget(&self) -> Result<usize, VpnPathRefusal> {
        match self.0.vpn_refusal() {
            Some(refusal) => Err(refusal),
            None => Ok(self.0.max_payload_len()),
        }
    }

    /// Wants VPN carried on this connection until the guard drops: a connection whose route is
    /// on a relay that may not carry VPN makes it again on one of ours meanwhile (08 §8.3).
    pub fn want(&self) -> crate::proto::peer::vpn_want::VpnWant {
        self.0.vpn_want()
    }

    /// Returns once the link takes another datagram soon after it is sent here.
    pub async fn room(&self) -> Result<(), NetworkError> {
        self.0.room().await
    }
}

/// The VPN datagrams of one connection: what arrived tagged, and the tagged sender.
pub struct VpnDatagrams {
    pub inbound: UnboundedReceiver<SecBuffer>,
    pub outbound: VpnSender,
}

impl std::fmt::Debug for VpnDatagrams {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("VpnDatagrams").finish()
    }
}

impl<R: Ratchet> UdpChannel<R> {
    /// Takes this channel's VPN datagrams; `None` once taken. Take them before
    /// [`UdpChannel::split`], which drops them.
    pub fn take_vpn_datagrams(&mut self) -> Option<VpnDatagrams> {
        Some(VpnDatagrams {
            inbound: self.vpn_rx.take()?,
            outbound: VpnSender(self.send_half.clone()),
        })
    }

    pub(crate) fn attach_vpn(&mut self, rx: UnboundedReceiver<SecBuffer>) {
        self.vpn_rx = Some(rx);
    }
}
