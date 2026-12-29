use super::*;
use citadel_internal_service_types::vpn::VpnNetwork;

fn settings(enabled: bool, include_citadel: bool) -> VpnSettings {
    VpnSettings {
        enabled,
        include_citadel: Some(include_citadel),
        ..VpnSettings::unchosen()
    }
}

fn some_networks() -> VpnSettings {
    let one = VpnNetwork {
        addr: "192.0.2.0".parse().unwrap(),
        prefix: 24,
    };
    VpnSettings {
        send_through: VpnSendThrough::OnlyNetworks(vec![one]),
        ..settings(true, true)
    }
}

/// Control: leave out either condition and the server is asked to keep an address that people see.
#[test]
fn citadels_own_traffic_is_included_only_where_the_system_and_the_choice_allow_all_of_it() {
    let on = |settings: &VpnSettings| included_where(settings, true);
    assert_eq!(on(&settings(false, true)), None);
    assert_eq!(on(&settings(true, false)), Some(false));
    assert_eq!(on(&settings(true, true)), Some(true));
    assert_eq!(on(&some_networks()), Some(false));
    assert_eq!(included_where(&settings(true, true), false), Some(false));
}
