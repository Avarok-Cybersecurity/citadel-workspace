use super::*;
use crate::kernel::volunteer::settings::volunteer_config;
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

/// The Hello's relay bit is the word the SDK's volunteer config gives, never a second read of the
/// account's choice.
#[test]
fn the_relay_bit_is_the_vpn_relay_word_of_the_config_given_to_the_sdk() {
    for enabled in [false, true] {
        for vpn_relay in [false, true] {
            let mode = VolunteerMode {
                enabled,
                vpn_relay,
                ..VolunteerMode::OFF
            };
            let config = volunteer_config(mode).unwrap();
            assert_eq!(config.vpn_relay(), enabled && vpn_relay, "{mode:?}");
            #[allow(clippy::needless_update)] // Without VPN a session says its relay word alone.
            let says = Says {
                relay: relay(&config),
                ..Says::default()
            };
            for lane in [Lane::Server, Lane::Peer(7)] {
                let said = hello_for(&says, lane).vpn_roles();
                assert_eq!(said.relay, config.vpn_relay(), "{mode:?} {lane:?}");
            }
        }
    }
}

/// Peers negotiate a datagram pair in band; the client-server link has nothing to pair with.
#[test]
fn only_a_peer_channel_offers_the_datagram_pair() {
    use citadel_sdk::citadel_negotiation::PeerSupport;
    let support = |kind| agent_hello(VpnRoles::OFF, kind).support_for(SettingId::DATAGRAM_PAIR);
    assert_eq!(support(ChannelKind::Peer), PeerSupport::InBand);
    assert_ne!(support(ChannelKind::ClientServer), PeerSupport::InBand);
}
