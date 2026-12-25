//! UDP datagram sender: the application-facing handle onto the per-session UDP subsystem.
//! Split out of `outbound_sender.rs` (exact piecewise copy) to respect the file-size limit.

use crate::constants::HDP_HEADER_BYTE_LEN;
use crate::error::NetworkError;
use crate::proto::misc::datagram_backlog::DatagramBacklog;
use crate::proto::misc::datagram_carriage::{DatagramCarriage, DatagramCarrier};
use crate::proto::outbound_sender::UnboundedSender;
use crate::proto::packet::{packet_flags, packet_sizes};
use crate::proto::remote::Ticket;
use bytes::BytesMut;
use citadel_io::{error, ErrorCode};
use citadel_types::crypto::SecurityLevel;
use futures::task::{Context, Poll};
use futures::Sink;
use std::fmt::Formatter;
use std::net::SocketAddr;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// For keeping the firewall open
pub const KEEP_ALIVE: &[u8; 2] = b"KA";

/// One queued UDP payload: command aux flag, the AEAD level to seal it at, and the plaintext.
pub type UdpQueueItem = (u8, SecurityLevel, BytesMut);

#[derive(Clone)]
pub struct OutboundUdpSender {
    sender: UnboundedSender<UdpQueueItem>,
    local_addr: SocketAddr,
    remote_addr: SocketAddr,
    security_level: SecurityLevel,
    carriage: Arc<DatagramCarriage>,
    dropped: Arc<AtomicU64>,
    backlog: Arc<DatagramBacklog>,
    pub(crate) needs_manual_ka: bool,
    /// The peer connection this channel belongs to, set when it is made a [`UdpChannel`].
    ///
    /// [`UdpChannel`]: crate::proto::peer::channel::UdpChannel
    pub(crate) connection_id: Option<Ticket>,
}

impl OutboundUdpSender {
    /// `carriage` says what carries the channel and that carrier's hard per-datagram ceiling
    /// (QUIC datagram limit, raw socket safe MTU, or SCTP message limit), as it changes;
    /// `security_level` is the level every payload is sealed at until
    /// [`Self::set_security_level`] is called.
    pub(crate) fn new(
        sender: UnboundedSender<UdpQueueItem>,
        local_addr: SocketAddr,
        remote_addr: SocketAddr,
        needs_manual_ka: bool,
        security_level: SecurityLevel,
        carriage: Arc<DatagramCarriage>,
        dropped: Arc<AtomicU64>,
    ) -> Self {
        Self {
            sender,
            local_addr,
            remote_addr,
            security_level,
            carriage,
            dropped,
            backlog: Arc::default(),
            needs_manual_ka,
            connection_id: None,
        }
    }

    /// The P2P connection whose datagrams this sends ([`DisconnectToken::connection_id`]); `None`
    /// for the C2S channel. A channel of a connection that has since been replaced under the same
    /// peer CID names the old one.
    ///
    /// [`DisconnectToken::connection_id`]: crate::proto::disconnect_tracker::DisconnectToken
    pub fn connection_id(&self) -> Option<Ticket> {
        self.connection_id
    }

    /// Enqueues one datagram payload. Fails fast if it cannot fit in a datagram at the current
    /// security level; the subsystem itself is never torn down by an oversized payload.
    pub fn unbounded_send<T: Into<BytesMut>>(&self, packet: T) -> Result<(), NetworkError> {
        let packet = packet.into();
        let max = self.max_payload_len();
        if packet.len() > max {
            return Err(error!(ErrorCode::UdpDatagramTooLarge, packet.len(), max));
        }
        self.queue(packet_flags::cmd::aux::udp::STREAM, packet)
    }

    pub(crate) fn queue(&self, cmd_aux: u8, packet: BytesMut) -> Result<(), NetworkError> {
        if cmd_aux == packet_flags::cmd::aux::udp::VPN {
            if let Some(refusal) = self.carriage.vpn_refusal() {
                return Err(error!(ErrorCode::UdpVpnPathDenied, refusal));
            }
        }
        // Before it is sent: the task that sends it may be done with it by the next line.
        self.backlog.added();
        self.sender
            .unbounded_send((cmd_aux, self.security_level, packet))
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    /// Returns once the link takes another datagram soon after it is sent here, so that a caller
    /// with more than the link can carry chooses what to leave out. What is sent without waiting
    /// is queued, and the oldest is dropped when too much is. Fails once the channel is over.
    pub async fn room(&self) -> Result<(), NetworkError> {
        self.backlog.room().await
    }

    pub(crate) fn backlog(&self) -> Arc<DatagramBacklog> {
        self.backlog.clone()
    }

    /// Why a VPN-tagged datagram may not be sent now, if it may not (`DatagramCarriage`).
    #[cfg(any(test, feature = "vpn"))]
    pub(crate) fn vpn_refusal(&self) -> Option<citadel_types::proto::vpn::VpnPathRefusal> {
        self.carriage.vpn_refusal()
    }

    /// A tunnel's want of VPN on this channel's connection (`vpn_want`): its refusal read here.
    #[cfg(feature = "vpn")]
    pub(crate) fn vpn_want(&self) -> crate::proto::peer::vpn_want::VpnWant {
        let sender = self.clone();
        let refusal = std::sync::Arc::new(move || sender.vpn_refusal());
        crate::proto::peer::vpn_want::VpnWant::new(self.carriage.path().cloned(), refusal)
    }

    /// Gates this channel's VPN traffic by its peer connection's `path`.
    pub(crate) fn gate_vpn_by(&self, path: crate::proto::peer::p2p_path::P2pPathCell) {
        self.carriage.gate_vpn_by(path);
    }

    pub fn send_keep_alive(&self) -> bool {
        self.queue(
            packet_flags::cmd::aux::udp::KEEP_ALIVE,
            BytesMut::from(&KEEP_ALIVE[..]),
        )
        .is_ok()
    }

    /// Changes the AEAD level applied to subsequently enqueued payloads. The receiver reads the
    /// level from each packet header, so no negotiation is required.
    pub fn set_security_level(&mut self, security_level: SecurityLevel) {
        self.security_level = security_level;
    }

    pub fn security_level(&self) -> SecurityLevel {
        self.security_level
    }

    /// The transport's hard per-datagram ceiling, including the Citadel header and AEAD trailer.
    pub fn max_datagram_len(&self) -> usize {
        self.carriage.max_datagram_len()
    }

    /// What carries the channel now, and how many times it has moved (`udp_replant`).
    pub fn carrier(&self) -> (DatagramCarrier, u64) {
        (self.carriage.carrier(), self.carriage.moves())
    }

    /// Largest application payload that fits in one datagram at the current security level.
    pub fn max_payload_len(&self) -> usize {
        let layers = self.security_level.value() as usize + 1;
        self.max_datagram_len()
            .saturating_sub(HDP_HEADER_BYTE_LEN + packet_sizes::protection_overhead(layers))
    }

    /// Number of queued datagrams discarded because the transport sink stalled.
    pub fn dropped_datagrams(&self) -> u64 {
        self.dropped.load(Ordering::Relaxed)
    }

    pub fn local_addr(&self) -> SocketAddr {
        self.local_addr
    }

    pub fn remote_addr(&self) -> SocketAddr {
        self.remote_addr
    }
}

impl Sink<BytesMut> for OutboundUdpSender {
    type Error = NetworkError;

    fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_ready(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn start_send(mut self: Pin<&mut Self>, item: BytesMut) -> Result<(), Self::Error> {
        let max = self.max_payload_len();
        if item.len() > max {
            return Err(error!(ErrorCode::UdpDatagramTooLarge, item.len(), max));
        }
        let level = self.security_level;
        self.backlog.added();
        Pin::new(&mut self.sender)
            .start_send((packet_flags::cmd::aux::udp::STREAM, level, item))
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_flush(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }

    fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), Self::Error>> {
        Pin::new(&mut self.sender)
            .poll_close(cx)
            .map_err(|err| NetworkError::generic(err.to_string()))
    }
}

impl std::fmt::Debug for OutboundUdpSender {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "UDP Sender")
    }
}

#[cfg(test)]
#[path = "outbound_udp_sender_tests.rs"]
mod tests;
