//! The local network on a real Mac, as root: the CI job `vpn_helper_root` runs it, never a
//! developer's machine.
#![cfg(target_os = "macos")]

mod common;

use std::time::Duration;

use citadel_vpn::IpNet;
use citadel_vpn_helper::core::route::Route;
use citadel_vpn_helper::os::macos::MacOs;
use citadel_vpn_helper::os::watch::Watch;
use citadel_vpn_helper::ports::Os;

use common::sh;
/// A network that calls public addresses local, on a real second link (a feth pair): the table is
/// read, the watch is told, and the tunnel's halves win on macOS's own word (`route get`). The
/// option's own private network keeps its connected route.
#[test]
#[ignore]
fn a_public_local_network_is_read_and_beaten_by_the_tunnels_routes() {
    let mut os = MacOs::new().unwrap();
    let watch = Watch::new().unwrap();
    let opened = os.open_device(citadel_vpn::VPN_MTU).unwrap();
    os.add_address(&opened.name, "10.77.0.9".parse().unwrap(), 16)
        .unwrap();
    std::thread::sleep(Duration::from_millis(200));
    watch.changed().unwrap();
    let _link = Feth::up();
    std::thread::sleep(Duration::from_millis(300));
    assert!(watch.changed().unwrap(), "the watch was told");

    let public = IpNet::new("203.0.113.0".parse().unwrap(), 24).unwrap();
    let rows = os.routes().unwrap();
    let there = |net: &IpNet| rows.iter().any(|r| r.net == *net && r.dev == "feth250");
    assert!(there(&public), "{rows:?}");
    let by = |to: &str| {
        sh(&format!(
            "route -n get {to} | awk '/interface:/ {{print $2}}'"
        ))
    };
    assert_eq!(by("203.0.113.77").trim(), "feth250", "before");
    for net in citadel_vpn::tunnel_covers(&[public], &[]) {
        let dev = opened.name.clone();
        os.add_route(&Route::Tunnel { net, dev }).unwrap();
    }
    assert_eq!(by("203.0.113.77").trim(), opened.name);
    assert_eq!(by("203.0.113.200").trim(), opened.name);
    assert_eq!(by("172.29.7.77").trim(), "feth250", "the private one stays");
}

/// Two virtual Ethernet links joined to each other, one with a public and a private network.
struct Feth;

impl Feth {
    fn up() -> Self {
        sh("ifconfig feth250 create && ifconfig feth251 create && ifconfig feth250 peer feth251");
        let link = Self;
        sh("ifconfig feth251 up && ifconfig feth250 inet 203.0.113.2/24 up && ifconfig feth250 inet 172.29.7.2/24 alias");
        link
    }
}

impl Drop for Feth {
    fn drop(&mut self) {
        let _ = std::process::Command::new("sh")
            .args(["-c", "ifconfig feth250 destroy; ifconfig feth251 destroy"])
            .status();
    }
}
