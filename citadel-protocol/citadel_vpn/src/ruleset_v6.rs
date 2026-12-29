//! The table set-up installs whenever it had to turn the host-wide `net.ipv6.conf.all.forwarding`
//! on for an exit (18-ipv6.md, 07 §7.5): the host then forwards IPv6 to and from the tunnel device
//! and nothing else, so it never becomes a v6 router for its whole segment. Its own table, so the
//! exit's table can come and go without it.

use std::fmt::Write;

use crate::ruleset::{device, RulesetError};

/// The table's name: set-up's, removed whole when set-up restores the switch.
pub const V6_GUARD_TABLE: &str = "citadel_vpn_v6";

/// Drops every forwarded IPv6 packet that neither enters nor leaves `tun`. Runs before the host's
/// own forward rules (priority -10), and judges nothing of IPv4.
pub fn v6_forward_only_tunnel(tun: &str) -> Result<String, RulesetError> {
    let tun = device(tun)?;
    let mut t = String::new();
    let _ = writeln!(t, "table inet {V6_GUARD_TABLE} {{");
    let _ = writeln!(
        t,
        "  chain forward {{\n    type filter hook forward priority -10; policy accept;"
    );
    let _ = writeln!(
        t,
        "    meta nfproto ipv6 iifname != \"{tun}\" oifname != \"{tun}\" drop"
    );
    let _ = writeln!(t, "  }}\n}}");
    Ok(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_tunnels_v6_is_forwarded() {
        let t = v6_forward_only_tunnel("citun0").unwrap();
        assert!(t.starts_with("table inet citadel_vpn_v6 {"));
        assert!(
            t.contains("policy accept;"),
            "IPv4 and the tunnel's v6 are left alone"
        );
        assert!(
            t.contains("    meta nfproto ipv6 iifname != \"citun0\" oifname != \"citun0\" drop\n")
        );
        assert_eq!(t.matches(" drop").count(), 1);
        assert_eq!(t.matches('{').count(), t.matches('}').count());
    }

    #[test]
    fn its_device_name_cannot_inject_rules() {
        for bad in ["", "citun0\" accept #", "CITUN0"] {
            assert_eq!(
                v6_forward_only_tunnel(bad),
                Err(RulesetError::DeviceName(bad.into()))
            );
        }
    }
}
