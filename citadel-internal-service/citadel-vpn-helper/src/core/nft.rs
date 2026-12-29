//! A client's leak rules as one nftables table (06 §6.5), the helper's own: replaced whole on
//! every change, deleted whole on restore. Every value comes from a typed field; the one name,
//! the device's, is checked before it is written.

use std::fmt::Write;
use std::net::IpAddr;

use crate::core::route::interface_ok;
use crate::core::rules::{local_texts, texts, Rules};

/// The client's table. Not the exit's (`citadel_vpn::ruleset::TABLE`): a machine may be both.
pub const CLIENT_TABLE: &str = "citadel_vpn_client";

/// nft's address families, and whether each is IPv4.
const FAMILIES: [(&str, bool); 2] = [("ip", true), ("ip6", false)];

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

/// `agent` is the group the agent makes its own sockets in: they carry Citadel, the tunnel among
/// it, so they leave by the machine's own links (06 §6.4). No address does: an address is anyone's.
/// `None` when no rule is in force: the table is then removed, not emptied.
pub fn render(rules: &Rules, agent: Option<u32>) -> Result<Option<String>, String> {
    if rules.rules.is_empty() {
        return Ok(None);
    }
    let dev = match &rules.device {
        Some(d) if interface_ok(d) => Some(d.as_str()),
        Some(d) => return Err(format!("device name {d:?}")),
        None => None,
    };
    let guard = rules.guards();
    let mut t = String::new();
    let w = &mut t;
    let _ = writeln!(w, "table inet {CLIENT_TABLE} {{");
    let _ = writeln!(
        w,
        "  chain output {{\n    type filter hook output priority 0; policy accept;"
    );
    let _ = writeln!(w, "    oifname \"lo\" accept");
    let outside = dev
        .map(|d| format!("oifname != \"{d}\" "))
        .unwrap_or_default();
    if let (true, Some(group)) = (guard || rules.dns_resolvers().is_some(), agent) {
        let _ = writeln!(
            w,
            "    {outside}meta l4proto {{ tcp, udp }} meta skgid {group} accept"
        );
    }
    let dns = "meta l4proto { tcp, udp } th dport { 53, 853 }";
    // Not even to the local network: its router's resolver sees every name asked of it.
    if rules.dns_resolvers().is_some() || rules.tunnel_only().is_some() {
        let _ = writeln!(w, "    {outside}{dns} drop");
    }
    if let Some(resolvers) = rules.dns_resolvers() {
        for v4 in [true, false] {
            let (family, nfproto) = if v4 { ("ip", "ipv4") } else { ("ip6", "ipv6") };
            let _ = match list(resolvers, v4) {
                Some(l) => writeln!(w, "    {dns} {family} daddr != {{ {l} }} drop"),
                None => writeln!(w, "    meta nfproto {nfproto} {dns} drop"),
            };
        }
    }
    if guard {
        let _ = writeln!(w, "    udp sport 68 udp dport 67 accept");
        let _ = writeln!(w, "    udp sport 546 udp dport 547 accept");
        let _ = writeln!(
            w,
            "    icmpv6 type {{ nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert }} accept"
        );
    }
    for (family, v4) in FAMILIES {
        let chosen = texts(rules.only_by_tunnel(), v4).join(", ");
        if !chosen.is_empty() {
            let _ = writeln!(
                w,
                "    {outside}{family} daddr {{ {chosen} }} reject with icmpx type admin-prohibited"
            );
        }
    }
    if let Some(local) = rules.tunnel_only() {
        // The exit's own addresses before the local network's: a network that uses the same
        // ones never gets what is meant for the exit.
        for (family, v4) in FAMILIES {
            let reserved = texts(&rules.reserved, v4).join(", ");
            if !reserved.is_empty() {
                let _ = writeln!(
                    w,
                    "    {outside}{family} daddr {{ {reserved} }} reject with icmpx type admin-prohibited"
                );
            }
        }
        // Before IPv6 is refused: that is about the exit, not the local network.
        if local {
            for (family, v4) in FAMILIES {
                let lan = local_texts(v4).join(", ");
                let _ = writeln!(w, "    {outside}{family} daddr {{ {lan} }} accept");
            }
        }
    }
    if rules.refuses_ipv6() {
        // Linux tells a connecting socket of an ICMP refusal only at its first retransmission, a
        // second later; a reset is heard at once.
        let _ = writeln!(
            w,
            "    meta nfproto ipv6 meta l4proto tcp reject with tcp reset"
        );
        let _ = writeln!(w, "    meta nfproto ipv6 reject with icmpv6 type no-route");
    }
    if rules.tunnel_only().is_some() {
        if let Some(d) = dev {
            let _ = writeln!(w, "    oifname \"{d}\" accept");
        }
        let _ = writeln!(w, "    reject with icmpx type admin-prohibited");
    }
    let _ = writeln!(w, "  }}");
    if let Some(d) = dev {
        for hook in ["input", "forward"] {
            only_answers(w, hook, d);
        }
    }
    let _ = writeln!(w, "}}");
    Ok(Some(t))
}

/// Whoever runs the VPN server is at the tunnel's other end: what this computer did not ask for
/// reaches no program on it and nothing behind it.
fn only_answers(w: &mut String, hook: &str, dev: &str) {
    let _ = writeln!(
        w,
        "  chain {hook} {{\n    type filter hook {hook} priority 0; policy accept;"
    );
    let from = format!("    iifname \"{dev}\"");
    let _ = writeln!(w, "{from} ct state established,related accept");
    let _ = writeln!(w, "{from} drop\n  }}");
}
