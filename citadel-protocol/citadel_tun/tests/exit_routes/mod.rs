//! An exit's own routing table against the real kernel, in both families: what is taken away is
//! gone, so an exit that starts on what another left behind finds nothing in its way.

use crate::nft;
use citadel_tun::{EgressPort, Family, NftEgress};
use citadel_vpn::EXIT_ROUTES;

fn shown(family: &str) -> String {
    let table = EXIT_ROUTES.to_string();
    let out = std::process::Command::new("ip")
        .args([family, "route", "show", "table", &table])
        .output()
        .unwrap();
    String::from_utf8(out.stdout).unwrap()
}

#[test]
#[ignore = "needs CAP_NET_ADMIN: CI's Linux VPN job runs it under sudo"]
fn an_exits_routes_can_be_put_again_and_leave_nothing() {
    let mut port = NftEgress::new(nft()).unwrap();
    for (family, flag) in [(Family::V4, "-4"), (Family::V6, "-6")] {
        for _ in 0..2 {
            port.put_routes(family, "lo", &[]).unwrap();
            let routes = shown(flag);
            assert_eq!(routes.matches("unreachable default").count(), 1, "{routes}");
        }
        port.clear_routes(family).unwrap();
        assert_eq!(shown(flag), "", "{family:?}");
    }
}
