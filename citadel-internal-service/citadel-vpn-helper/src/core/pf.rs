//! A macOS client's leak rules as a `pf` anchor (06 §6.5). The anchor sits under `com.apple/`,
//! which the system's own pf.conf already evaluates, so pf.conf is never edited. Rules are
//! first-match (`quick`), in the same order and with the same meaning as the nft table.

use std::fmt::Write;
use std::net::IpAddr;

use crate::core::route::interface_ok;
use crate::core::rules::Rules;

/// The anchor's name, loaded with `pfctl -a`.
pub const ANCHOR: &str = "com.apple/250.CitadelVPN";

const LAN_V4: &str =
    "10.0.0.0/8 100.64.0.0/10 169.254.0.0/16 172.16.0.0/12 192.168.0.0/16 224.0.0.0/4 255.255.255.255";
const LAN_V6: &str = "fe80::/10 ff00::/8";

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
    let guard = rules.tunnel_only().is_some() || rules.refuses_ipv6();
    let mut t = String::new();
    let w = &mut t;
    if guard && !rules.carriers.is_empty() {
        let _ = writeln!(
            w,
            "table <citadel_carriers> const {{ {} }}",
            joined(&rules.carriers)
        );
    }
    let _ = writeln!(w, "pass quick on lo0 all");
    if let Some(resolvers) = rules.dns_resolvers() {
        let _ = writeln!(w, "table <citadel_dns> const {{ {} }}", joined(resolvers));
        if let Some(d) = dev {
            let _ = writeln!(
                w,
                "pass out quick on {d} proto {{ tcp udp }} to <citadel_dns> port {{ 53 853 }}"
            );
        }
        let _ = writeln!(
            w,
            "block return out quick proto {{ tcp udp }} to any port {{ 53 853 }}"
        );
    }
    if guard {
        if !rules.carriers.is_empty() {
            let _ = writeln!(w, "pass out quick to <citadel_carriers>");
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
    if rules.refuses_ipv6() {
        let _ = writeln!(w, "block return out quick inet6 all");
    }
    if let Some(local) = rules.tunnel_only() {
        if let Some(d) = dev {
            let _ = writeln!(w, "pass out quick on {d} all");
        }
        if local {
            let _ = writeln!(w, "pass out quick inet to {{ {LAN_V4} }}");
            let _ = writeln!(w, "pass out quick inet6 to {{ {LAN_V6} }}");
        }
        let _ = writeln!(w, "block return out quick all");
    }
    Ok(Some(t))
}
