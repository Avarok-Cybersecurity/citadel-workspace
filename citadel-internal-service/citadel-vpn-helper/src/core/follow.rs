//! Following the network (06 §6.3, §6.7): what the machine's route table needs now, so that the
//! local network is reached directly and nothing else leaves the tunnel by a route. This only
//! decides where allowed traffic goes; the firewall already refuses whatever a route gets wrong,
//! so a change of network opens nothing while this catches up.

use citadel_vpn::{tunnel_covers, IpNet};

use crate::core::route::{Gateways, Route, Row};

/// More tunnel routes than this are not added: past it a hostile network's routes stay blocked
/// by the firewall instead of growing the table.
pub const MAX_COVERS: usize = 64;

/// What the tunnel in force asks of the table.
pub struct Tunnel<'a> {
    pub device: &'a str,
    pub reserved: &'a [IpNet],
    pub local_network: bool,
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Wanted {
    pub covers: Vec<IpNet>,
    pub on_link: Vec<Route>,
    /// Covers left out past [`MAX_COVERS`].
    pub left_out: usize,
}

/// Multicast of the local scopes, and broadcast: on Linux only the default route carries them, so
/// the tunnel's halves would take them from a program that names no interface.
fn link_wide() -> [IpNet; 3] {
    let net = |a: [u8; 4], p| IpNet::new(a.into(), p).expect("literal");
    [
        net([224, 0, 0, 0], 24),
        net([239, 0, 0, 0], 8),
        net([255, 255, 255, 255], 32),
    ]
}

/// `on_link` is what this helper already added, so its own routes are not read as the machine's.
pub fn wanted(rows: &[Row], gateways: &Gateways, on_link: &[Route], t: &Tunnel<'_>) -> Wanted {
    let mine = |row: &&Row| {
        let as_mine = Route::OnLink {
            net: row.net,
            dev: row.dev.clone(),
        };
        on_link.contains(&as_mine)
    };
    let outside: Vec<IpNet> = rows
        .iter()
        .filter(|r| r.dev != t.device && !mine(r))
        .map(|r| r.net)
        .collect();
    let mut covers = tunnel_covers(&outside, t.reserved);
    let left_out = covers.len().saturating_sub(MAX_COVERS);
    covers.truncate(MAX_COVERS);
    let on_link = match (&gateways.v4, t.local_network) {
        (Some(hop), true) => link_wide()
            .into_iter()
            // The machine's own (macOS has 224.0.0.0/4) already takes it to the link.
            .filter(|net| !outside.iter().any(|o| o.prefix() >= 4 && o.covers(net)))
            .map(|net| Route::OnLink {
                net,
                dev: hop.dev.clone(),
            })
            .collect(),
        _ => Vec::new(),
    };
    Wanted {
        covers,
        on_link,
        left_out,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::route::Hop;

    fn net(s: &str) -> IpNet {
        let (a, p) = s.split_once('/').unwrap();
        IpNet::new(a.parse().unwrap(), p.parse().unwrap()).unwrap()
    }

    fn row(n: &str, dev: &str) -> Row {
        Row {
            net: net(n),
            dev: dev.into(),
        }
    }

    fn via(dev: &str) -> Gateways {
        Gateways {
            v4: Some(Hop {
                addr: "192.168.1.1".parse().unwrap(),
                dev: dev.into(),
            }),
            v6: None,
        }
    }

    fn link(n: &str, dev: &str) -> Route {
        Route::OnLink {
            net: net(n),
            dev: dev.into(),
        }
    }

    fn ask(rows: &[Row], on_link: &[Route], local_network: bool) -> Wanted {
        let reserved = [net("10.77.0.0/16")];
        let t = Tunnel {
            device: "citvpn0",
            reserved: &reserved,
            local_network,
        };
        wanted(rows, &via("eth0"), on_link, &t)
    }

    #[test]
    fn a_public_local_network_is_covered_and_the_tunnels_own_routes_are_not_read_as_outside() {
        let rows = [
            row("192.168.1.0/24", "eth0"),
            row("8.8.8.0/24", "eth0"),
            row("0.0.0.0/1", "citvpn0"),
            row("10.77.0.0/16", "citvpn0"),
        ];
        for local in [true, false] {
            assert_eq!(
                ask(&rows, &[], local).covers,
                [net("8.8.8.0/25"), net("8.8.8.128/25")]
            );
        }
    }

    #[test]
    fn multicast_and_broadcast_go_by_the_physical_link_only_with_the_option_on() {
        let both = [
            link("224.0.0.0/24", "eth0"),
            link("239.0.0.0/8", "eth0"),
            link("255.255.255.255/32", "eth0"),
        ];
        assert_eq!(ask(&[], &[], true).on_link, both);
        assert_eq!(ask(&[], &[], false).on_link, []);
        // Already ours, after a second look: still wanted, and not taken for the machine's.
        let ours = [
            row("224.0.0.0/24", "eth0"),
            row("239.0.0.0/8", "eth0"),
            row("255.255.255.255/32", "eth0"),
        ];
        assert_eq!(ask(&ours, &both, true).on_link, both);
        // The machine's own (macOS has them): nothing to add.
        let macos = [row("224.0.0.0/4", "en0"), row("255.255.255.255/32", "en0")];
        assert_eq!(ask(&macos, &[], true).on_link, []);
    }

    #[test]
    fn a_flood_of_routes_is_bounded() {
        let rows: Vec<Row> = (0..100)
            .map(|i| row(&format!("8.8.{i}.0/24"), "eth0"))
            .collect();
        let w = ask(&rows, &[], true);
        assert_eq!((w.covers.len(), w.left_out), (MAX_COVERS, 200 - MAX_COVERS));
    }
}
