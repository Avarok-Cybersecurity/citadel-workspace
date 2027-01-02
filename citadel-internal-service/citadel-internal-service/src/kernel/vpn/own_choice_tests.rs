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

/// The workspace's own server carries the tunnel over the session's link, which is outside from the
/// first connection on: nothing has to be made again before a tunnel is opened toward it.
///
/// Control: ask of a peer's link instead (`Use::Peer`), and it is through the tunnel at first.
#[test]
fn the_link_to_the_workspaces_own_server_is_outside_before_the_tunnel_is_opened() {
    use crate::kernel::vpn::other_end::OWN_SERVER;
    use citadel_io::egress::{Side, Use};
    let mut traffic = OwnTraffic::default();
    traffic.chose(7, Some(true));
    let side = |traffic: &OwnTraffic, end: OtherEnd| traffic.side(Some(end.link_of(7)));
    assert_eq!(side(&traffic, OtherEnd::of(OWN_SERVER)), Side::Outside);
    assert_eq!(side(&traffic, OtherEnd::Peer(9)), Side::Through);
    traffic.toward(7, OWN_SERVER);
    assert_eq!(side(&traffic, OtherEnd::of(OWN_SERVER)), Side::Outside);
    assert_eq!(OtherEnd::Server.link_of(7), Use::Server { cid: 7 });
}
