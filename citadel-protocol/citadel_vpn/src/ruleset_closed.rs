//! The exit's table while it lets nothing through, and what a table closes beside its clients.

use std::fmt::Write;

use crate::ruleset::{device, RulesetError, TABLE};

/// Forwards nothing from or to `tun`: in force while the machine has no uplink, or goes over to
/// another.
pub fn closed_table(tun: &str) -> Result<String, RulesetError> {
    let tun = device(tun)?;
    let mut t = String::new();
    let _ = writeln!(t, "table inet {TABLE} {{");
    for (hook, ends) in [
        ("forward", &["iifname", "oifname"][..]),
        ("input", &["iifname"]),
    ] {
        let _ = writeln!(
            t,
            "  chain {hook} {{\n    type filter hook {hook} priority 0; policy accept;"
        );
        for end in ends {
            let _ = writeln!(t, "    {end} \"{tun}\" drop");
        }
        t.push_str("  }\n");
    }
    t.push_str("}\n");
    Ok(t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::forwarding::Family;
    use crate::own_networks::OwnNetworks;
    use crate::ruleset::tests::rules;
    use crate::ruleset::{ruleset, ruleset_closing};

    #[test]
    fn a_closed_table_accepts_nothing_of_the_device() {
        let t = closed_table("citun0").unwrap();
        assert!(!t.contains(" accept\n"), "{t}");
        assert_eq!(t.matches("\"citun0\" drop").count(), 3, "{t}");
        assert!(closed_table("citun0\" accept #").is_err());
    }

    #[test]
    fn an_address_outside_the_pool_and_a_family_without_one_are_dropped() {
        let t = ruleset(&rules(), &OwnNetworks::default(), "citun0", "eth0").unwrap();
        let spoofed = t.find("iifname \"citun0\" ip saddr != 10.77.0.0/16 drop");
        let six = t.find("iifname \"citun0\" meta nfproto ipv6 drop");
        let first_out = t.find("oifname \"eth0\" accept").unwrap();
        assert!(spoofed.unwrap() < first_out && six.unwrap() < first_out);
    }

    #[test]
    fn forwarding_the_exit_turns_on_is_for_its_clients_alone() {
        let own = OwnNetworks::default();
        let guard = "iifname \"wlp2s0\" oifname != \"citun0\" meta nfproto ipv4 drop";
        let closing = |closes: &[Family]| {
            ruleset_closing(&rules(), &own, "citun0", "wlp2s0", closes).unwrap()
        };
        assert!(closing(&[Family::V4]).contains(guard));
        assert!(!closing(&[]).contains(guard), "a router stays one");
    }

    #[test]
    fn an_uplinks_name_is_the_machines_and_carries_no_rule() {
        let own = OwnNetworks::default();
        for good in ["enP4p65s0", "br-lan", "eth0.100"] {
            assert!(ruleset(&rules(), &own, "citun0", good).is_ok(), "{good}");
        }
        for bad in ["", "..", "a/b", "eth0\" accept", "-x", "a-name-too-long-x"] {
            assert!(ruleset(&rules(), &own, "citun0", bad).is_err(), "{bad}");
        }
    }
}
