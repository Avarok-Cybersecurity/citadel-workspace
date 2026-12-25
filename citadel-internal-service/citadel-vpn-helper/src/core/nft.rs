//! A client's leak rules as one nftables table (06 §6.5), the helper's own: replaced whole on
//! every change, deleted whole on restore. Every value comes from a typed field; the one name,
//! the device's, is checked before it is written.

use std::fmt::Write;
use std::net::IpAddr;

use crate::core::route::interface_ok;
use crate::core::rules::Rules;

/// The client's table. Not the exit's (`citadel_vpn::ruleset::TABLE`): a machine may be both.
pub const CLIENT_TABLE: &str = "citadel_vpn_client";

pub const LAN_V4: &str =
    "10.0.0.0/8, 100.64.0.0/10, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/4, 255.255.255.255";
pub const LAN_V6: &str = "fe80::/10, ff00::/8";

fn list(addrs: &[IpAddr], v4: bool) -> Option<String> {
    let picked: Vec<String> = addrs
        .iter()
        .filter(|a| a.is_ipv4() == v4)
        .map(IpAddr::to_string)
        .collect();
    (!picked.is_empty()).then(|| picked.join(", "))
}

/// One `nft -f` script that replaces the client's table with `table` (empty: removes it). The
/// table is declared before it is deleted, so removing a table that is already gone succeeds:
/// the undo of a removal is always "already gone" or done.
pub fn replace_script(table: &str) -> String {
    format!("table inet {CLIENT_TABLE}\ndelete table inet {CLIENT_TABLE}\n{table}")
}

/// `None` when no rule is in force: the table is then removed, not emptied.
pub fn render(rules: &Rules) -> Result<Option<String>, String> {
    if rules.rules.is_empty() {
        return Ok(None);
    }
    let dev = match &rules.device {
        Some(d) if interface_ok(d) => Some(d.as_str()),
        Some(d) => return Err(format!("device name {d:?}")),
        None => None,
    };
    let guard = rules.tunnel_only().is_some() || rules.refuses_ipv6();
    let mut t = String::new();
    let w = &mut t;
    let _ = writeln!(w, "table inet {CLIENT_TABLE} {{");
    let _ = writeln!(
        w,
        "  chain output {{\n    type filter hook output priority 0; policy accept;"
    );
    let _ = writeln!(w, "    oifname \"lo\" accept");
    if let Some(resolvers) = rules.dns_resolvers() {
        let dns = "meta l4proto { tcp, udp } th dport { 53, 853 }";
        match dev {
            Some(d) => {
                let _ = writeln!(w, "    {dns} oifname != \"{d}\" drop");
            }
            None => {
                let _ = writeln!(w, "    {dns} drop");
            }
        }
        for v4 in [true, false] {
            let (family, nfproto) = if v4 { ("ip", "ipv4") } else { ("ip6", "ipv6") };
            let _ = match list(resolvers, v4) {
                Some(l) => writeln!(w, "    {dns} {family} daddr != {{ {l} }} drop"),
                None => writeln!(w, "    meta nfproto {nfproto} {dns} drop"),
            };
        }
    }
    if guard {
        for (family, v4) in [("ip", true), ("ip6", false)] {
            if let Some(l) = list(&rules.carriers, v4) {
                let _ = writeln!(w, "    {family} daddr {{ {l} }} accept");
            }
        }
        let _ = writeln!(w, "    udp sport 68 udp dport 67 accept");
        let _ = writeln!(w, "    udp sport 546 udp dport 547 accept");
        let _ = writeln!(
            w,
            "    icmpv6 type {{ nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert }} accept"
        );
    }
    if rules.refuses_ipv6() {
        let _ = writeln!(w, "    meta nfproto ipv6 reject with icmpv6 type no-route");
    }
    if let Some(local) = rules.tunnel_only() {
        if let Some(d) = dev {
            let _ = writeln!(w, "    oifname \"{d}\" accept");
        }
        if local {
            let _ = writeln!(w, "    ip daddr {{ {LAN_V4} }} accept");
            let _ = writeln!(w, "    ip6 daddr {{ {LAN_V6} }} accept");
        }
        let _ = writeln!(w, "    reject with icmpx type admin-prohibited");
    }
    let _ = writeln!(w, "  }}\n}}");
    Ok(Some(t))
}
