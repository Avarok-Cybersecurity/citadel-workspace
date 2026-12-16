//! What the labels in `guarantee_labels` say, pinned, so a change to a label is a deliberate,
//! reviewed change to this file too.

use crate::proto::misc::net::GenericNetworkStream;
use crate::proto::misc::udp_internal_interface::{
    QuicUdpSocketConnector, RawUdpSocketConnector, RtcDatagrams, UdpSplittableTypes,
};
use crate::proto::peer::channel::{PeerChannel, UdpChannel};
use citadel_crypt::ratchets::stacked::StackedRatchet;
use citadel_types::guarantees::{
    ConnectionStream, DatagramLike, Guarantee, GuaranteeSet, Guaranteed, Reach, ReplayProtected,
};

fn set<T: Guaranteed>() -> GuaranteeSet {
    T::SET
}

fn tcp_like<T: ConnectionStream>() {}
fn datagram_like<T: DatagramLike>() {}

#[test]
fn stream_carriers_are_tcp_like_for_one_connection_only() {
    tcp_like::<GenericNetworkStream>();
    let s = set::<GenericNetworkStream>();
    assert_eq!(s.reach(Guarantee::Reliable), Some(Reach::Connection));
    assert!(
        !s.has(Guarantee::Framed),
        "a byte stream keeps no frame boundary"
    );
    assert!(
        !s.has(Guarantee::Authenticated),
        "transport crypto claims no security marker"
    );
}

#[test]
fn raw_udp_promises_whole_datagrams_and_nothing_more() {
    datagram_like::<RawUdpSocketConnector>();
    let s = set::<RawUdpSocketConnector>();
    for g in [
        Guarantee::Checksum,
        Guarantee::Reliable,
        Guarantee::Ordered,
        Guarantee::AtMostOnce,
    ] {
        assert!(!s.has(g), "raw UDP claims {g:?}");
    }
    assert!(set::<QuicUdpSocketConnector>().has(Guarantee::Checksum));
    assert!(set::<RtcDatagrams>().has(Guarantee::Checksum));
    assert_eq!(set::<UdpSplittableTypes>(), set::<RawUdpSocketConnector>());
}

#[test]
fn the_session_is_ordered_and_secure_but_not_yet_reliable() {
    let s = set::<PeerChannel<StackedRatchet>>();
    assert_eq!(s.reach(Guarantee::Ordered), Some(Reach::Connection));
    assert_eq!(
        s.reach(Guarantee::Reliable),
        None,
        "a refused frame is still dropped silently"
    );
    for g in [
        Guarantee::Confidential,
        Guarantee::Authenticated,
        Guarantee::PostQuantum,
    ] {
        assert!(s.has(g));
    }
    assert!(!s.has(Guarantee::PqPeerAuthenticated) && !s.has(Guarantee::NonRepudiable));
    assert_eq!(s.replay_window(), Some(65_536));
    assert_eq!(s.retained_epochs(), Some(32));
    let u = set::<UdpChannel<StackedRatchet>>();
    assert!(!u.has(Guarantee::Ordered) && u.replay_window() == s.replay_window());
}

#[test]
fn the_production_journal_fits_the_session_replay_window() {
    let frames = super::link::PRODUCTION_LINK_POLICY.journal.max_frames as u64;
    assert!(frames <= <PeerChannel<StackedRatchet> as ReplayProtected>::WINDOW);
}
