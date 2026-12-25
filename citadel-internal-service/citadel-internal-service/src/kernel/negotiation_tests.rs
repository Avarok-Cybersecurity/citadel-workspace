use super::*;
use citadel_internal_service_types::VolunteerMode;

const BOTH: VpnRoles = VpnRoles {
    relay: true,
    server: true,
};

#[test]
fn every_channel_kind_says_the_roles() {
    for kind in [ChannelKind::ClientServer, ChannelKind::Peer] {
        assert_eq!(agent_hello(BOTH, kind).vpn_roles(), BOTH, "{kind:?}");
        assert_eq!(
            agent_hello(VpnRoles::OFF, kind).vpn_roles(),
            VpnRoles::OFF,
            "{kind:?}"
        );
    }
}

#[test]
fn a_relay_is_a_volunteer_with_its_vpn_relay_switch_on() {
    let volunteering = VolunteerMode {
        enabled: true,
        vpn_relay: true,
        ..VolunteerMode::OFF
    };
    assert!(roles(&volunteering, false).relay);
    let switch_off = VolunteerMode {
        vpn_relay: false,
        ..volunteering
    };
    assert!(!roles(&switch_off, false).relay);
    let not_volunteering = VolunteerMode {
        enabled: false,
        ..volunteering
    };
    assert!(!roles(&not_volunteering, false).relay);
    assert!(roles(&VolunteerMode::OFF, true).server);
    assert!(!roles(&VolunteerMode::OFF, false).server);
}

/// Peers negotiate a datagram pair in band; the client-server link has nothing to pair with.
#[test]
fn only_a_peer_channel_offers_the_datagram_pair() {
    use citadel_sdk::citadel_negotiation::PeerSupport;
    let support = |kind| agent_hello(VpnRoles::OFF, kind).support_for(SettingId::DATAGRAM_PAIR);
    assert_eq!(support(ChannelKind::Peer), PeerSupport::InBand);
    assert_ne!(support(ChannelKind::ClientServer), PeerSupport::InBand);
}
