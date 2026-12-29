//! Where a Plan's route goes on this machine (06 §6.3). A tunnel route needs the device; an
//! exception goes by the gateway the machine had when the Plan began, recorded in the journal so
//! that undoing it never guesses. An exception for a network the gateway is on is already the
//! machine's own connected route, more specific than the tunnel's halves: nothing is added.

use serde::{Deserialize, Serialize};
use std::net::IpAddr;

use citadel_vpn::{IpNet, Via};

/// The next hop of a default route: an address and the interface it is reached by.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub struct Hop {
    pub addr: IpAddr,
    pub dev: String,
}

/// The machine's default routes before the Plan, per family.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Gateways {
    pub v4: Option<Hop>,
    pub v6: Option<Hop>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Route {
    Tunnel {
        net: IpNet,
        dev: String,
    },
    Exception {
        net: IpNet,
        hop: Hop,
    },
    /// Directly on a physical link, beside the machine's own routes.
    OnLink {
        net: IpNet,
        dev: String,
    },
}

/// One route of the machine's table, as far as following it needs: which way `net` goes. The
/// default routes are [`Gateways`], and loopback's are not read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub net: IpNet,
    pub dev: String,
}

pub fn route_for(net: IpNet, via: Via, device: Option<&str>, gateways: &Gateways) -> Option<Route> {
    match via {
        Via::Tunnel => device.map(|dev| Route::Tunnel {
            net,
            dev: dev.to_owned(),
        }),
        Via::OriginalGateway => {
            let hop = match net.addr() {
                IpAddr::V4(_) => gateways.v4.as_ref(),
                IpAddr::V6(_) => gateways.v6.as_ref(),
            }?;
            (!net.contains(hop.addr)).then(|| Route::Exception {
                net,
                hop: hop.clone(),
            })
        }
    }
}

/// Whether a failed removal of `route` on macOS says only that the route went with its device.
/// `route` resolves a tunnel route's `-interface` name before it touches the table, so once the
/// utun has closed (and the kernel removed its routes with it) the one message is
/// `route: bad address: <dev>`. Exactly that line, for this route's own device; any other
/// failure, or any failure of an exception route, is still a failure.
pub fn macos_device_gone(route: &Route, output: &str) -> bool {
    let Route::Tunnel { dev, .. } = route else {
        return false;
    };
    let gone = format!("route: bad address: {dev}");
    output.lines().any(|line| line.trim() == gone)
}

/// An interface name the OS reported, safe to pass as an argument: 1 to 15 of `[A-Za-z0-9._-]`.
pub fn interface_ok(name: &str) -> bool {
    (1..=15).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !name.starts_with('-')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn net(s: &str, p: u8) -> IpNet {
        IpNet::new(s.parse().unwrap(), p).unwrap()
    }

    fn gw() -> Gateways {
        Gateways {
            v4: Some(Hop {
                addr: "192.168.1.1".parse().unwrap(),
                dev: "en0".into(),
            }),
            v6: None,
        }
    }

    #[test]
    fn tunnel_routes_need_the_device() {
        assert_eq!(route_for(net("0.0.0.0", 1), Via::Tunnel, None, &gw()), None);
        assert!(route_for(net("0.0.0.0", 1), Via::Tunnel, Some("utun7"), &gw()).is_some());
    }

    #[test]
    fn the_local_network_is_left_to_its_connected_route() {
        let lan = net("192.168.1.0", 24);
        assert_eq!(
            route_for(lan, Via::OriginalGateway, Some("utun7"), &gw()),
            None
        );
        let other = net("198.51.100.0", 24);
        assert_eq!(
            route_for(other, Via::OriginalGateway, Some("utun7"), &gw()),
            Some(Route::Exception {
                net: other,
                hop: gw().v4.unwrap()
            })
        );
        let v6 = net("2001:db8::", 32);
        assert_eq!(route_for(v6, Via::OriginalGateway, None, &gw()), None);
    }

    #[test]
    fn only_routes_own_vanished_device_counts_as_already_removed() {
        let tunnel = Route::Tunnel {
            net: net("198.51.100.0", 24),
            dev: "utun4".into(),
        };
        assert!(macos_device_gone(&tunnel, "route: bad address: utun4\n"));
        for other in [
            "route: bad address: utun42\n",
            "route: bad address: utun5\n",
            "route: bad address: utun4 or more\n",
            "my route: bad address: utun4\n",
            "route: writing to routing socket: Operation not permitted\n",
            "",
        ] {
            assert!(!macos_device_gone(&tunnel, other), "{other}");
        }
        let exception =
            route_for(net("203.0.113.0", 24), Via::OriginalGateway, None, &gw()).unwrap();
        assert!(!macos_device_gone(&exception, "route: bad address: en0\n"));
        assert!(!macos_device_gone(
            &exception,
            "route: bad address: 192.168.1.1\n"
        ));
    }

    #[test]
    fn interface_names_cannot_become_options_or_text() {
        for good in ["en0", "wlp2s0", "eth0.100", "br-1a2b"] {
            assert!(interface_ok(good), "{good}");
        }
        for bad in ["", "-dev", "a b", "en0;rm", "averyveryverylongname"] {
            assert!(!interface_ok(bad), "{bad}");
        }
    }
}
