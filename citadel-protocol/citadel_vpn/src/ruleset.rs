//! `ruleset` (docs/plans/vpn/07-exit.md §7.1, §7.6): an exit's egress policy rendered as one
//! nftables table. Called by the helper, which names the two devices itself; every value in the
//! text comes from typed fields, and a device name is checked before it is written.

use std::fmt::Write;
use std::net::Ipv4Addr;

use crate::forwarding::Family;
use crate::ip::{INTERNAL_V4, INTERNAL_V6, NEVER_V4, NEVER_V6};
use crate::own_networks::OwnNetworks;
use crate::plan::{ExitRules, MasqueradePorts};

/// The table the helper owns, and removes whole on restore.
pub const TABLE: &str = "citadel_vpn";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum RulesetError {
    /// The exit's own device is 1 to 15 of `[a-z0-9]`, the uplink 1 to 15 of `[A-Za-z0-9._-]`.
    DeviceName(String),
    NoPool,
    UplinkIsTheDevice,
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

/// The machine's own name for its uplink: what may stand inside quotes, and in a path.
pub fn uplink(name: &str) -> Result<&str, RulesetError> {
    let ok = (1..=15).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !name.starts_with(['-', '.']);
    ok.then_some(name)
        .ok_or_else(|| RulesetError::DeviceName(name.to_string()))
}

/// The ranges as the elements of an nftables set, each address as `text` writes it.
fn listed<A: Copy>(ranges: &[(A, u8)], text: impl Fn(A) -> String) -> String {
    let each: Vec<String> = ranges
        .iter()
        .map(|(net, prefix)| format!("{}/{prefix}", text(*net)))
        .collect();
    each.join(", ")
}

/// The IPv6 ranges, every group in hexadecimal: the usual form ends some in an IPv4 address.
fn listed_v6(ranges: &[([u16; 8], u8)]) -> String {
    listed(ranges, |groups| groups.map(|g| format!("{g:x}")).join(":"))
}

/// Drops what a client sends into `v4` and `v6`.
fn drop_ranges(w: &mut String, tun: &str, v4: &[([u8; 4], u8)], v6: &[([u16; 8], u8)]) {
    let v4 = listed(v4, |a| Ipv4Addr::from(a).to_string());
    let _ = writeln!(w, "    iifname \"{tun}\" ip daddr {{ {v4} }} drop");
    let v6 = listed_v6(v6);
    let _ = writeln!(w, "    iifname \"{tun}\" ip6 daddr {{ {v6} }} drop");
}

/// What opens a connection: each client's limits, in each family it has an address in, and behind
/// them the ones all clients share. A connection over a client's own takes nothing of the shared.
fn limits(w: &mut String, rules: &ExitRules, tun: &str) {
    let (rate, open) = (rules.new_connections_per_second, rules.tracked_connections);
    let families = [
        ("ip", "", rules.v4_pool.is_some()),
        ("ip6", "6", rules.v6_prefix.is_some()),
    ];
    for (family, n, _) in families.iter().filter(|f| f.2) {
        let _ = writeln!(w, "    iifname \"{tun}\" ct state new meter citadel_vpn_rate{n} {{ {family} saddr limit rate over {rate}/second }} drop");
        let _ = writeln!(w, "    iifname \"{tun}\" ct state new meter citadel_vpn_ct{n} {{ {family} saddr ct count over {open} }} drop");
    }
    let (rate, open) = (
        rules.new_connections_per_second_total,
        rules.tracked_connections_total,
    );
    let _ = writeln!(w, "    iifname \"{tun}\" ct state new limit rate over {rate}/second burst {rate} packets drop");
    let _ = writeln!(
        w,
        "    iifname \"{tun}\" ct state new ct count over {open} drop"
    );
}

/// The table for traffic from `tun` leaving by `uplink`, on a machine whose own networks are `own`.
pub fn ruleset(
    rules: &ExitRules,
    own: &OwnNetworks,
    tun: &str,
    uplink: &str,
) -> Result<String, RulesetError> {
    ruleset_closing(rules, own, tun, uplink, &[])
}

/// The same, on a machine that does not forward what arrives at `uplink` in the families
/// `closes`: the exit turns that on for its clients' answers, and for nobody else.
pub fn ruleset_closing(
    rules: &ExitRules,
    own: &OwnNetworks,
    tun: &str,
    uplink: &str,
    closes: &[Family],
) -> Result<String, RulesetError> {
    let (tun, uplink) = (device(tun)?, self::uplink(uplink)?);
    if rules.v4_pool.is_none() && rules.v6_prefix.is_none() {
        return Err(RulesetError::NoPool);
    }
    if tun == uplink {
        return Err(RulesetError::UplinkIsTheDevice);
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
    w.push_str(&own.sets());
    let _ = writeln!(
        w,
        "  chain forward {{\n    type filter hook forward priority 0; policy accept;"
    );
    let _ = writeln!(
        w,
        "    oifname \"{tun}\" ct state established,related accept"
    );
    for family in closes {
        let family = match family {
            Family::V4 => "ipv4",
            Family::V6 => "ipv6",
        };
        let _ = writeln!(
            w,
            "    iifname \"{uplink}\" oifname != \"{tun}\" meta nfproto {family} drop"
        );
    }
    // A client's address is one of the pool's; a family without a pool has no client.
    for (family, nfproto, pool) in [
        ("ip", "ipv4", rules.v4_pool),
        ("ip6", "ipv6", rules.v6_prefix),
    ] {
        let _ = match pool {
            Some(p) => writeln!(
                w,
                "    iifname \"{tun}\" {family} saddr != {}/{} drop",
                p.addr(),
                p.prefix()
            ),
            None => writeln!(w, "    iifname \"{tun}\" meta nfproto {nfproto} drop"),
        };
    }
    let _ = writeln!(
        w,
        "    iifname \"{tun}\" tcp flags syn tcp option maxseg size set rt mtu"
    );
    limits(w, rules, tun);
    for r in &rules.resolvers {
        let family = if r.is_ipv4() { "ip" } else { "ip6" };
        for l4 in ["udp", "tcp"] {
            let _ = writeln!(w, "    iifname \"{tun}\" {family} daddr {r} {l4} dport 53 oifname \"{uplink}\" accept");
        }
    }
    drop_ranges(w, tun, &NEVER_V4, &NEVER_V6);
    if rules.block_private_destinations {
        drop_ranges(w, tun, &INTERNAL_V4, &INTERNAL_V6);
        let _ = writeln!(w, "    iifname \"{tun}\" ip daddr @own4 drop");
        let _ = writeln!(w, "    iifname \"{tun}\" ip6 daddr @own6 drop");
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
pub(crate) mod tests;
