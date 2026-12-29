//! `ruleset` (docs/plans/vpn/07-exit.md §7.1, §7.6): an exit's egress policy rendered as one
//! nftables table. Called by the helper, which names the two devices itself; every value in the
//! text comes from typed fields, and a device name is checked before it is written.

use std::fmt::Write;
use std::net::IpAddr;

use crate::ip::is_internal;
use crate::plan::{ExitRules, MasqueradePorts};

/// The table the helper owns, and removes whole on restore.
pub const TABLE: &str = "citadel_vpn";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RulesetError {
    /// A device name that is not 1 to 15 of `[a-z0-9]`.
    DeviceName(String),
    NoPool,
    /// A range that is empty or starts at port 0.
    MasqueradePorts {
        first: u16,
        last: u16,
    },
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
    let ranged = match rules.masquerade_ports {
        MasqueradePorts::Any => None,
        MasqueradePorts::Range { first, last } if first == 0 || first > last => {
            return Err(RulesetError::MasqueradePorts { first, last })
        }
        MasqueradePorts::Range { first, last } => Some(format!(
            "meta l4proto {{ tcp, udp }} masquerade to :{first}-{last} fully-random"
        )),
    };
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
    let pools = [("ip", rules.v4_pool), ("ip6", rules.v6_prefix)];
    for (family, pool) in pools.iter().filter_map(|(f, p)| Some((f, (*p)?))) {
        let from = format!(
            "{family} saddr {}/{} oifname \"{uplink}\"",
            pool.addr(),
            pool.prefix()
        );
        if let Some(ranged) = &ranged {
            let _ = writeln!(w, "    {from} {ranged}");
        }
        // What has no ports (ICMP) is translated too.
        let _ = writeln!(w, "    {from} masquerade");
    }
    let _ = writeln!(w, "  }}\n}}");
    Ok(t)
}

#[cfg(test)]
#[path = "ruleset_tests.rs"]
mod tests;
