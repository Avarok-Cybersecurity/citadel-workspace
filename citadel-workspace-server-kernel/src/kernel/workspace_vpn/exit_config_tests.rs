use super::exit_config::*;

/// The section as an operator writes it in kernel.toml, every key present.
const SECTION: &str = r#"
label = "the office"
device = "citun0"
uplink = "eth0"
v4_pool = "10.77.0.0/24"
v6_prefix = "fd00:1::/64"
resolvers = ["9.9.9.9"]
block_private_destinations = true
block_outgoing_mail = true
blocked_ports = [25]
new_connections_per_second = 50
new_connections_per_second_total = 500
tracked_connections = 2000
tracked_connections_total = 8000
masquerade_ports = "50000-59999"
bandwidth_kbps_total = 300000
bandwidth_kbps_per_peer = "unlimited"
records = "off"
records_days = 30
records_most_mb = 200
profile = "balanced"
offload = "off"
nft = "/usr/sbin/nft"
"#;

fn table(text: &str) -> toml::Table {
    text.parse().expect("toml")
}

#[test]
fn no_section_is_no_exit_in_any_build_or_host() {
    for hosted in [false, true] {
        assert!(matches!(resolve(None, hosted), Ok(None)), "hosted {hosted}");
    }
}

#[test]
fn a_hosted_server_refuses_the_section() {
    let why = resolve(Some(&table(SECTION)), true).expect_err("refused");
    assert!(why.contains("hosted"), "{why}");
}

#[cfg(not(all(feature = "vpn", not(target_family = "wasm"))))]
#[test]
fn a_server_built_without_vpn_refuses_the_section() {
    let why = resolve(Some(&table(SECTION)), false).expect_err("refused");
    assert!(why.contains("without VPN"), "{why}");
}

#[cfg(all(feature = "vpn", not(target_family = "wasm")))]
mod with_vpn {
    use super::*;

    #[test]
    fn a_whole_section_is_the_exit_it_describes() {
        let role = resolve(Some(&table(SECTION)), false)
            .expect("checked")
            .expect("an exit");
        let ends = role.machine.expect("this machine's ends");
        assert_eq!(
            (role.label.as_str(), ends.uplink.as_str()),
            ("the office", "eth0")
        );
    }

    #[test]
    fn a_bad_value_is_named_by_its_key_in_the_file() {
        let relative = SECTION.replace("\"/usr/sbin/nft\"", "\"nft\"");
        let why = resolve(Some(&table(&relative)), false).expect_err("refused");
        assert!(why.starts_with("[vpn_exit] `vpn_exit.nft`"), "{why}");
    }

    #[test]
    fn a_missing_or_unknown_key_is_refused() {
        let missing = SECTION.replace("uplink = \"eth0\"\n", "");
        let why = resolve(Some(&table(&missing)), false).expect_err("refused");
        assert!(why.contains("uplink"), "{why}");
        let unknown = format!("{SECTION}\nexit_nodes = 3\n");
        let why = resolve(Some(&table(&unknown)), false).expect_err("refused");
        assert!(why.contains("exit_nodes"), "{why}");
    }
}
