//! `ruleset` (docs/plans/vpn/07-exit.md §7.1, §7.6): an exit's egress policy rendered as one
//! nftables table. Called by the helper, which names the two devices itself; every value in the
//! text comes from typed fields, and a device name is checked before it is written.

use std::fmt::Write;
use std::net::IpAddr;

use crate::ip::is_internal;
use crate::plan::ExitRules;

/// The table the helper owns, and removes whole on restore.
pub const TABLE: &str = "citadel_vpn";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RulesetError {
    /// A device name that is not 1 to 15 of `[a-z0-9]`.
    DeviceName(String),
    NoPool,
}

pub(crate) fn device(name: &str) -> Result<&str, RulesetError> {
    let ok = (1..=15).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
    ok.then_some(name)
        .ok_or_else(|| RulesetError::DeviceName(name.to_string()))
}

const INTERNAL_V4: &str =
    "10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4, 255.255.255.255/32";
const INTERNAL_V6: &str = "::1/128, fc00::/7, fe80::/10, ff00::/8";

/// The table for traffic from `tun` leaving by `uplink`.
pub fn ruleset(rules: &ExitRules, tun: &str, uplink: &str) -> Result<String, RulesetError> {
    let (tun, uplink) = (device(tun)?, device(uplink)?);
    if rules.v4_pool.is_none() && rules.v6_prefix.is_none() {
        return Err(RulesetError::NoPool);
    }
    let mut t = String::new();
    let w = &mut t;
    let _ = writeln!(w, "table inet {TABLE} {{");
    let _ = writeln!(
        w,
        "  chain forward {{\n    type filter hook forward priority 0; policy accept;"
    );
    let _ = writeln!(w, "    ct state established,related accept");
    let _ = writeln!(
        w,
        "    iifname \"{tun}\" tcp flags syn tcp option maxseg size set rt mtu"
    );
    for r in rules.resolvers.iter().filter(|r| is_internal(**r)) {
        let family = if matches!(r, IpAddr::V4(_)) {
            "ip"
        } else {
            "ip6"
        };
        let _ = writeln!(
            w,
            "    iifname \"{tun}\" {family} daddr {r} udp dport 53 accept"
        );
        let _ = writeln!(
            w,
            "    iifname \"{tun}\" {family} daddr {r} tcp dport 53 accept"
        );
    }
    if rules.block_private_destinations {
        let _ = writeln!(w, "    iifname \"{tun}\" ip daddr {{ {INTERNAL_V4} }} drop");
        let _ = writeln!(
            w,
            "    iifname \"{tun}\" ip6 daddr {{ {INTERNAL_V6} }} drop"
        );
    }
    if rules.block_outgoing_mail {
        let _ = writeln!(w, "    iifname \"{tun}\" tcp dport 25 drop");
    }
    if !rules.blocked_ports.is_empty() {
        let ports: Vec<String> = rules.blocked_ports.iter().map(u16::to_string).collect();
        let ports = ports.join(", ");
        let _ = writeln!(w, "    iifname \"{tun}\" tcp dport {{ {ports} }} drop");
        let _ = writeln!(w, "    iifname \"{tun}\" udp dport {{ {ports} }} drop");
    }
    let (rate, tracked) = (rules.new_connections_per_second, rules.tracked_connections);
    // Each client's limits, in each family it has an address in.
    let families = [
        ("ip", "", rules.v4_pool.is_some()),
        ("ip6", "6", rules.v6_prefix.is_some()),
    ];
    for (family, n, _) in families.iter().filter(|f| f.2) {
        let _ = writeln!(w, "    iifname \"{tun}\" ct state new meter citadel_vpn_rate{n} {{ {family} saddr limit rate over {rate}/second }} drop");
        let _ = writeln!(w, "    iifname \"{tun}\" ct state new meter citadel_vpn_ct{n} {{ {family} saddr ct count over {tracked} }} drop");
    }
    let _ = writeln!(w, "    iifname \"{tun}\" oifname \"{uplink}\" accept");
    // Only traffic to or from the tunnel is judged here; every other forward is the host's.
    let _ = writeln!(w, "    iifname \"{tun}\" drop");
    let _ = writeln!(w, "    oifname \"{tun}\" drop");
    let _ = writeln!(w, "  }}");
    let _ = writeln!(
        w,
        "  chain input {{\n    type filter hook input priority 0; policy accept;"
    );
    let _ = writeln!(
        w,
        "    iifname \"{tun}\" ct state established,related accept"
    );
    let _ = writeln!(w, "    iifname \"{tun}\" reject with tcp reset");
    let _ = writeln!(w, "    iifname \"{tun}\" drop\n  }}");
    let _ = writeln!(
        w,
        "  chain postrouting {{\n    type nat hook postrouting priority 100;"
    );
    if let Some(pool) = rules.v4_pool {
        let _ = writeln!(
            w,
            "    ip saddr {}/{} oifname \"{uplink}\" masquerade",
            pool.addr(),
            pool.prefix()
        );
    }
    if let Some(prefix) = rules.v6_prefix {
        let _ = writeln!(
            w,
            "    ip6 saddr {}/{} oifname \"{uplink}\" masquerade",
            prefix.addr(),
            prefix.prefix()
        );
    }
    let _ = writeln!(w, "  }}\n}}");
    Ok(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::net::IpNet;

    fn rules() -> ExitRules {
        ExitRules {
            v4_pool: Some(IpNet::new("10.77.0.0".parse().unwrap(), 16).unwrap()),
            v6_prefix: None,
            resolvers: vec!["9.9.9.9".parse().unwrap()],
            block_private_destinations: true,
            block_outgoing_mail: true,
            blocked_ports: vec![],
            new_connections_per_second: 50,
            tracked_connections: 2000,
        }
    }

    #[test]
    fn renders_the_default_policy() {
        let t = ruleset(&rules(), "citun0", "eth0").unwrap();
        assert!(t.starts_with("table inet citadel_vpn {"));
        assert!(t.contains("tcp dport 25 drop"));
        assert!(t.contains("169.254.0.0/16"));
        assert!(t.contains("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade"));
        // The host's other forwards (containers, its own routing) are left to its own rules.
        assert!(t.contains("forward priority 0; policy accept;"));
        assert!(!t.contains("policy drop"));
        assert!(t.contains("    iifname \"citun0\" drop\n    oifname \"citun0\" drop\n"));
        assert_eq!(t.matches('{').count(), t.matches('}').count());
    }

    #[test]
    fn a_dual_stack_exit_gets_v6_nat_limits_and_blocks_beside_v4() {
        let mut r = rules();
        r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
        r.resolvers.push("fd00:53::1".parse().unwrap());
        let t = ruleset(&r, "citun0", "eth0").unwrap();
        assert!(t.contains("ip6 saddr fd00:77::/64 oifname \"eth0\" masquerade"));
        assert!(t.contains("ip saddr 10.77.0.0/16 oifname \"eth0\" masquerade"));
        assert!(t.contains("meter citadel_vpn_rate6 { ip6 saddr limit rate over 50/second }"));
        assert!(t.contains("meter citadel_vpn_ct6 { ip6 saddr ct count over 2000 }"));
        assert!(t.contains("meter citadel_vpn_rate { ip saddr limit rate over 50/second }"));
        assert!(t.contains("ip6 daddr { ::1/128, fc00::/7, fe80::/10, ff00::/8 } drop"));
        assert!(t.contains("ip6 daddr fd00:53::1 udp dport 53 accept"));
        assert_eq!(t.matches('{').count(), t.matches('}').count());
    }

    #[test]
    fn a_v6_only_exit_renders_no_v4_nat_or_limits() {
        let mut r = rules();
        r.v4_pool = None;
        r.v6_prefix = Some(IpNet::new("fd00:77::".parse().unwrap(), 64).unwrap());
        let t = ruleset(&r, "citun0", "eth0").unwrap();
        assert!(!t.contains("ip saddr"));
        assert!(t.contains("ip6 saddr fd00:77::/64"));
    }

    #[test]
    fn what_the_operator_turned_off_is_not_rendered() {
        let mut r = rules();
        r.block_outgoing_mail = false;
        r.block_private_destinations = false;
        let t = ruleset(&r, "citun0", "eth0").unwrap();
        assert!(!t.contains("dport 25"));
        assert!(!t.contains("169.254.0.0/16"));
    }

    #[test]
    fn device_names_cannot_inject_rules() {
        for bad in [
            "",
            "eth0\"; flush ruleset",
            "ETH0",
            "a-very-long-device-name",
        ] {
            assert_eq!(
                ruleset(&rules(), bad, "eth0"),
                Err(RulesetError::DeviceName(bad.into()))
            );
        }
        let mut r = rules();
        r.v4_pool = None;
        assert_eq!(ruleset(&r, "citun0", "eth0"), Err(RulesetError::NoPool));
    }
}
