//! What carries a datagram channel now, shared by the channel's tasks and its sender: a channel
//! that follows its link across heals (`udp_replant`) moves between carriers, and its size limit
//! moves with it.

use crate::proto::packet_processor::udp_packet::tagged_vpn;
use crate::proto::peer::p2p_path::P2pPathCell;
use citadel_types::proto::vpn::VpnPathRefusal;
use citadel_types::proto::PathKind;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, AtomicUsize, Ordering};
use std::sync::OnceLock;

/// What a datagram channel's datagrams travel on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DatagramCarrier {
    /// The link's own datagrams: its QUIC connection, or its WebTransport session's.
    Link,
    /// A UDP socket punched beside the link (or, between peers, an ICE or WebRTC path).
    Punched,
    /// The reliable stream: ordered and lossless, while no datagram transport carries it.
    Stream,
    /// Nothing yet: a heal has taken the last carrier, and what is sent is dropped and counted.
    Nothing,
    /// A datagram pair on one of our relays' edges (`udp_internal_interface::PairDatagrams`).
    OurRelay,
}

impl DatagramCarrier {
    fn from_u8(value: u8) -> Self {
        match value {
            0 => Self::Link,
            1 => Self::Punched,
            2 => Self::Stream,
            4 => Self::OurRelay,
            _ => Self::Nothing,
        }
    }

    fn as_u8(self) -> u8 {
        match self {
            Self::Link => 0,
            Self::Punched => 1,
            Self::Stream => 2,
            Self::Nothing => 3,
            Self::OurRelay => 4,
        }
    }
}

#[derive(Debug)]
pub(crate) struct DatagramCarriage {
    carrier: AtomicU8,
    max_datagram_len: AtomicUsize,
    moves: AtomicU64,
    /// Whether VPN-tagged datagrams may ride our relay (`datagram_pair::pair_carries_vpn`).
    /// Read only while the carrier is [`DatagramCarrier::OurRelay`].
    our_relay_carries_vpn: AtomicBool,
    /// The path of the peer connection whose channel this is, whose class gates decide where VPN
    /// traffic may go; unset for the C2S channel, which the server's relay gate decides for.
    path: OnceLock<P2pPathCell>,
    refused_received: AtomicU64,
}

impl DatagramCarriage {
    pub(crate) fn new(carrier: DatagramCarrier, max_datagram_len: usize) -> Self {
        Self {
            carrier: AtomicU8::new(carrier.as_u8()),
            max_datagram_len: AtomicUsize::new(max_datagram_len),
            moves: AtomicU64::new(0),
            our_relay_carries_vpn: AtomicBool::new(false),
            path: OnceLock::new(),
            refused_received: AtomicU64::new(0),
        }
    }

    /// The peer connection's path cell, when this channel is one's.
    #[cfg(feature = "vpn")]
    pub(crate) fn path(&self) -> Option<&P2pPathCell> {
        self.path.get()
    }

    /// Gates VPN traffic by `path`'s classes from now on: the peer connection's own path cell.
    pub(crate) fn gate_vpn_by(&self, path: P2pPathCell) {
        let _ = self.path.set(path);
    }

    /// Says whether VPN-tagged datagrams may ride our relay, should the channel be on it.
    pub(crate) fn set_our_relay_carries_vpn(&self, carries: bool) {
        self.our_relay_carries_vpn.store(carries, Ordering::Relaxed);
    }

    /// Why a VPN-tagged datagram may not go on the channel now, if it may not. On our relay the
    /// admin's word on the Turn path decides (`pair_carries_vpn`); on any other carrier, the path
    /// the connection is on, its class gate and on TURN whose relays it crosses
    /// (`P2pPathCell::vpn_refusal`, docs/plans/vpn/08-relay-and-paths.md §8.3).
    pub(crate) fn vpn_refusal(&self) -> Option<VpnPathRefusal> {
        let path = match self.carrier() {
            DatagramCarrier::OurRelay => {
                let carries = self.our_relay_carries_vpn.load(Ordering::Relaxed);
                (!carries).then_some(PathKind::Turn)
            }
            _ => return self.path.get()?.vpn_refusal(),
        };
        path.map(|path| VpnPathRefusal::RelayNotAllowed { path })
    }

    /// Whether a datagram that arrived on the channel is taken: a VPN-tagged one only while this
    /// end's own gate would send VPN here (`vpn_refusal`), on every carrier, so one modified end
    /// gets nothing across. What it refuses is counted (`refused_received`).
    pub(crate) fn admits_received(&self, packet: &[u8]) -> bool {
        let refused = tagged_vpn(packet) && self.vpn_refusal().is_some();
        if refused {
            self.refused_received.fetch_add(1, Ordering::Relaxed);
        }
        !refused
    }

    /// VPN-tagged datagrams refused on arrival so far (`admits_received`).
    #[cfg(test)]
    pub(crate) fn refused_received(&self) -> u64 {
        self.refused_received.load(Ordering::Relaxed)
    }

    /// The channel moved onto `carrier`, whose datagrams are at most `max_datagram_len`.
    pub(crate) fn moved(&self, carrier: DatagramCarrier, max_datagram_len: usize) {
        self.max_datagram_len
            .store(max_datagram_len, Ordering::Relaxed);
        self.carrier.store(carrier.as_u8(), Ordering::Relaxed);
        self.moves.fetch_add(1, Ordering::Relaxed);
    }

    /// The channel lost its carrier; its size limit stays until the next one says otherwise.
    pub(crate) fn lost(&self) {
        self.carrier
            .store(DatagramCarrier::Nothing.as_u8(), Ordering::Relaxed);
    }

    pub(crate) fn carrier(&self) -> DatagramCarrier {
        DatagramCarrier::from_u8(self.carrier.load(Ordering::Relaxed))
    }

    pub(crate) fn max_datagram_len(&self) -> usize {
        self.max_datagram_len.load(Ordering::Relaxed)
    }

    pub(crate) fn moves(&self) -> u64 {
        self.moves.load(Ordering::Relaxed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_move_changes_the_carrier_and_its_limit_and_is_counted() {
        let carriage = DatagramCarriage::new(DatagramCarrier::Link, 1200);
        carriage.lost();
        assert_eq!(carriage.carrier(), DatagramCarrier::Nothing);
        assert_eq!(carriage.max_datagram_len(), 1200);
        assert_eq!(carriage.moves(), 0);
        carriage.moved(DatagramCarrier::Stream, 65_507);
        assert_eq!(carriage.carrier(), DatagramCarrier::Stream);
        assert_eq!(carriage.max_datagram_len(), 65_507);
        assert_eq!(carriage.moves(), 1);
    }

    #[test]
    fn our_relay_carries_vpn_only_when_allowed_and_an_ungated_carrier_always() {
        let carriage = DatagramCarriage::new(DatagramCarrier::OurRelay, 1200);
        assert_eq!(carriage.carrier(), DatagramCarrier::OurRelay);
        let turn = VpnPathRefusal::RelayNotAllowed {
            path: PathKind::Turn,
        };
        assert_eq!(carriage.vpn_refusal(), Some(turn), "off unless allowed");
        carriage.set_our_relay_carries_vpn(true);
        assert_eq!(carriage.vpn_refusal(), None);
        carriage.set_our_relay_carries_vpn(false);
        carriage.moved(DatagramCarrier::Punched, 1200);
        assert_eq!(carriage.vpn_refusal(), None, "no path: the C2S channel");
    }

    /// A sealed packet's first bytes: its command under UDP.
    fn sealed(aux: u8) -> [u8; 2] {
        use crate::proto::packet::packet_flags::cmd::primary::UDP;
        [UDP, aux]
    }

    #[test]
    fn a_vpn_datagram_is_taken_on_arrival_only_where_this_end_would_send_one() {
        use crate::proto::packet::packet_flags::cmd::aux::udp::{STREAM, VPN};
        use crate::proto::peer::p2p_path::P2pRoute;
        use crate::proto::peer::p2p_volunteer_vpn::VolunteerVpn;
        use crate::proto::peer::vpn_route_fixtures::{gates, on_turn};
        use citadel_types::proto::RelayClass::{Ours, ThirdParty};
        let (vpn, chat) = (sealed(VPN), sealed(STREAM));
        let pair = DatagramCarriage::new(DatagramCarrier::OurRelay, 1200);
        assert!(
            !pair.admits_received(&vpn),
            "our relay, VPN not allowed on it"
        );
        assert!(pair.admits_received(&chat));
        pair.set_our_relay_carries_vpn(true);
        assert!(pair.admits_received(&vpn));
        assert_eq!(pair.refused_received(), 1, "counted");

        let on = |cell| {
            let carriage = DatagramCarriage::new(DatagramCarrier::Link, 1200);
            carriage.gate_vpn_by(cell);
            carriage
        };
        let turn = on(on_turn(Some(ThirdParty), gates(true)));
        assert!(!turn.admits_received(&vpn), "a third party's TURN relay");
        assert!(turn.admits_received(&chat));
        assert!(on(on_turn(Some(Ours), gates(true))).admits_received(&vpn));

        let cell = on_turn(Some(Ours), gates(true));
        cell.set_attached(P2pRoute::PeerRelay, Default::default());
        let volunteer = on(cell.clone());
        assert!(
            !volunteer.admits_received(&vpn),
            "a volunteer that does not relay VPN"
        );
        cell.set_volunteer_vpn(VolunteerVpn::Relays);
        assert!(volunteer.admits_received(&vpn));
    }
}
