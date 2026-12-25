//! Each tool's "already gone", and nothing near it: another device's name, a longer one, extra
//! text, or any other failure is still a failure.

use citadel_vpn::IpNet;

use crate::core::gone::*;
use crate::core::route::{Hop, Route};

fn tunnel(dev: &str) -> Route {
    Route::Tunnel {
        net: IpNet::new("198.51.100.0".parse().unwrap(), 24).unwrap(),
        dev: dev.into(),
    }
}

fn exception() -> Route {
    Route::Exception {
        net: IpNet::new("203.0.113.0".parse().unwrap(), 24).unwrap(),
        hop: Hop {
            addr: "192.168.1.1".parse().unwrap(),
            dev: "eth0".into(),
        },
    }
}

const NEVER: &[&str] = &[
    "",
    "RTNETLINK answers: Operation not permitted",
    "RTNETLINK answers: File exists",
    "route: writing to routing socket: Operation not permitted",
    "ifconfig: ioctl (SIOCDIFADDR): Operation not permitted",
    "Failed to revert DNS configuration: Access denied",
];

#[test]
fn linux_addresses_and_routes_gone_with_their_device_or_already_removed() {
    let dev = "citvpn0";
    assert!(linux_address_gone(dev, "Cannot find device \"citvpn0\"\n"));
    assert!(linux_address_gone(
        dev,
        "RTNETLINK answers: Cannot assign requested address\n"
    ));
    assert!(!linux_address_gone(
        dev,
        "Cannot find device \"citvpn01\"\n"
    ));
    assert!(!linux_address_gone(dev, "Cannot find device \"eth0\"\n"));
    assert!(linux_route_gone(
        &tunnel(dev),
        "Cannot find device \"citvpn0\"\n"
    ));
    assert!(linux_route_gone(
        &tunnel(dev),
        "RTNETLINK answers: No such process\n"
    ));
    assert!(linux_route_gone(
        &exception(),
        "Cannot find device \"eth0\"\n"
    ));
    assert!(!linux_route_gone(
        &exception(),
        "Cannot find device \"citvpn0\"\n"
    ));
    assert!(!linux_route_gone(
        &tunnel(dev),
        "RTNETLINK answers: No such process here\n"
    ));
    for other in NEVER {
        assert!(!linux_address_gone(dev, other), "{other}");
        assert!(!linux_route_gone(&tunnel(dev), other), "{other}");
    }
}

/// A kernel that explains its refusal (extended ack, Linux 6.x as on Ubuntu 24.04) makes `ip`
/// print the kernel's own words instead of the errno's: devinet.c and addrconf.c.
#[test]
fn linux_addresses_already_removed_in_the_kernels_own_words() {
    let dev = "citvpn0";
    assert!(linux_address_gone(dev, "Error: ipv4: Address not found.\n"));
    assert!(linux_address_gone(dev, "Error: ipv6: address not found.\n"));
    assert!(!linux_address_gone(dev, "Error: ipv4: Device not found.\n"));
    assert!(!linux_address_gone(
        dev,
        "Error: ipv4: Address not found here.\n"
    ));
    assert!(!linux_route_gone(
        &tunnel(dev),
        "Error: ipv4: Address not found.\n"
    ));
}

#[test]
fn a_links_dns_went_with_its_device_only_when_the_message_names_it() {
    let dev = "citvpn0";
    for gone in [
        "Failed to resolve interface \"citvpn0\": No such device",
        "Unknown interface \"citvpn0\"",
    ] {
        assert!(linux_link_dns_gone(dev, gone), "{gone}");
    }
    assert!(!linux_link_dns_gone(
        dev,
        "Failed to resolve interface \"eth0\": No such device"
    ));
    assert!(
        !linux_link_dns_gone(dev, "No such device"),
        "a device it does not name"
    );
    for other in NEVER {
        assert!(!linux_link_dns_gone(dev, other), "{other}");
    }
}

#[test]
fn macos_addresses_and_routes_gone_with_their_utun_or_already_removed() {
    let dev = "utun4";
    assert!(macos_address_gone(
        dev,
        "ifconfig: interface utun4 does not exist\n"
    ));
    assert!(macos_address_gone(
        dev,
        "ifconfig: ioctl (SIOCDIFADDR): Can't assign requested address\n"
    ));
    assert!(!macos_address_gone(
        dev,
        "ifconfig: interface utun42 does not exist\n"
    ));
    assert!(!macos_address_gone(
        dev,
        "ifconfig: interface en0 does not exist\n"
    ));
    let t = tunnel(dev);
    assert!(macos_route_gone(&t, "route: bad address: utun4\n"));
    assert!(macos_route_gone(
        &t,
        "route: writing to routing socket: not in table\ndelete net 198.51.100.0: not in table\n"
    ));
    assert!(macos_route_gone(
        &exception(),
        "delete net 203.0.113.0: gateway 192.168.1.1: not in table"
    ));
    assert!(!macos_route_gone(
        &exception(),
        "route: bad address: eth0\n"
    ));
    assert!(!macos_route_gone(
        &t,
        "add net 198.51.100.0: not in table\n"
    ));
    for other in NEVER {
        assert!(!macos_address_gone(dev, other), "{other}");
        assert!(!macos_route_gone(&t, other), "{other}");
    }
}
