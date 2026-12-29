//! A macOS client's leak rules as a `pf` anchor (06 §6.5). The anchor sits under `com.apple/`,
//! which the system's own pf.conf already evaluates, so pf.conf is never edited. Rules are
//! first-match (`quick`), in the same order and with the same meaning as the nft table.

use std::fmt::Write;
use std::net::IpAddr;

use crate::core::route::interface_ok;
use crate::core::rules::{local_texts, texts, Rules};

/// The anchor's name, loaded with `pfctl -a`.
pub const ANCHOR: &str = "com.apple/250.CitadelVPN";

/// A state made in the tunnel holds only there. pf's default matches a state on any interface, so
/// a connection begun in the tunnel could go on outside it once the device is gone. Closed from
/// reading pf's rules; the leak itself was never reproduced.
const IN_TUNNEL: &str = "keep state (if-bound)";

// The two passes with `no state` are for connections that may be older than the rules: the page's to
// the agent, the agent's to its server. A pass that keeps state matches a connection's first packet
// alone, so theirs would run on into the last block. Read from pf's own expansion of the rules, not
// seen on a Mac.

/// pf's address families, and whether each is IPv4.
const FAMILIES: [(&str, bool); 2] = [("inet", true), ("inet6", false)];

fn joined(addrs: &[IpAddr]) -> String {
    addrs
        .iter()
        .map(IpAddr::to_string)
        .collect::<Vec<_>>()
        .join(" ")
}

/// `None` when no rule is in force: the anchor is then flushed.
pub fn render(rules: &Rules) -> Result<Option<String>, String> {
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
    if guard && !rules.carriers.is_empty() {
        let _ = writeln!(
            w,
            "table <citadel_carriers> const {{ {} }}",
            joined(&rules.carriers)
        );
    }
    let _ = writeln!(w, "pass quick on lo0 all no state");
    if let Some(resolvers) = rules.dns_resolvers() {
        let _ = writeln!(w, "table <citadel_dns> const {{ {} }}", joined(resolvers));
        if let Some(d) = dev {
            let _ = writeln!(
                w,
                "pass out quick on {d} proto {{ tcp udp }} to <citadel_dns> port {{ 53 853 }} {IN_TUNNEL}"
            );
        }
    }
    // Not even to the local network: its router's resolver sees every name asked of it.
    let inside = dev
        .filter(|_| rules.dns_resolvers().is_none())
        .map(|d| format!("on ! {d} "))
        .unwrap_or_default();
    if rules.dns_resolvers().is_some() || rules.tunnel_only().is_some() {
        let _ = writeln!(
            w,
            "block return out quick {inside}proto {{ tcp udp }} to any port {{ 53 853 }}"
        );
    }
    if guard {
        if !rules.carriers.is_empty() {
            let _ = writeln!(w, "pass out quick to <citadel_carriers> no state");
        }
        let _ = writeln!(
            w,
            "pass out quick inet proto udp from any port 68 to any port 67"
        );
        let _ = writeln!(
            w,
            "pass out quick inet6 proto udp from any port 546 to any port 547"
        );
        let _ = writeln!(
            w,
            "pass out quick inet6 proto icmp6 icmp6-type {{ routersol neighbrsol neighbradv }}"
        );
    }
    let outside = dev.map(|d| format!("on ! {d} ")).unwrap_or_default();
    for (family, v4) in FAMILIES {
        let chosen = texts(rules.only_by_tunnel(), v4).join(" ");
        if !chosen.is_empty() {
            let _ = writeln!(
                w,
                "block return out quick {outside}{family} to {{ {chosen} }}"
            );
        }
    }
    if let Some(local) = rules.tunnel_only() {
        // The exit's own addresses before the local network's: a network that uses the same
        // ones never gets what is meant for the exit.
        for (family, v4) in FAMILIES {
            let reserved = texts(&rules.reserved, v4).join(" ");
            if !reserved.is_empty() {
                let _ = writeln!(
                    w,
                    "block return out quick {outside}{family} to {{ {reserved} }}"
                );
            }
        }
        // Before IPv6 is refused: that is about the exit, not the local network. No state, so
        // turning the option off ends what it allowed.
        if local {
            for (family, v4) in FAMILIES {
                let lan = local_texts(v4).join(" ");
                let _ = writeln!(
                    w,
                    "pass out quick {outside}{family} to {{ {lan} }} no state"
                );
            }
        }
    }
    if rules.refuses_ipv6() {
        let _ = writeln!(w, "block return out quick inet6 all");
    }
    if let Some(d) = dev {
        // Whoever runs the VPN server is at the tunnel's other end: only what the state of a
        // connection from here lets in comes in.
        let _ = writeln!(w, "pass out quick on {d} all {IN_TUNNEL}");
        let _ = writeln!(w, "block drop in quick on {d} all");
    }
    if rules.tunnel_only().is_some() {
        let _ = writeln!(w, "block return out quick all");
    }
    Ok(Some(t))
}
