//! The VPN-tagged half of a connection's datagram channel (docs/plans/vpn/02-pipelines.md §2.1,
//! `get_vpn_packets`). A datagram whose header's `cmd_aux` is the VPN tag is delivered here, not
//! to the application's [`UdpChannel`] stream, and [`VpnSender`] sends with the tag. Sealing,
//! replay protection, routes and relays are the datagram path's own.

use crate::error::NetworkError;
use crate::proto::outbound_sender::{OutboundUdpSender, UnboundedReceiver};
use crate::proto::packet::packet_flags::cmd::aux::udp;
use crate::proto::peer::channel::UdpChannel;
use bytes::BytesMut;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::ErrorCode;
use citadel_types::crypto::SecBuffer;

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
        self.0.queue(udp::VPN, frame)
    }

    /// The largest frame that fits one datagram now. Read before every packet: a route change
    /// or a finished path-MTU discovery takes effect on the next one.
    pub fn max_payload_len(&self) -> usize {
        self.0.max_payload_len()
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
