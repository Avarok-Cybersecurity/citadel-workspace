use super::*;
use citadel_vpn::MasqueradePorts;

/// A section with every key: each test changes one.
fn section() -> serde_json::Value {
    serde_json::json!({
        "label": "an exit",
        "region": null,
        "device": "citun0",
        "uplink": "eth0",
        "v4_pool": "10.77.0.0/24",
        "v6_prefix": "fd00:1::/64",
        "resolvers": ["9.9.9.9", "2620:fe::fe"],
        "block_private_destinations": true,
        "block_outgoing_mail": true,
        "blocked_ports": [25],
        "new_connections_per_second": 50,
        "new_connections_per_second_total": 500,
        "tracked_connections": 2000,
        "tracked_connections_total": 8000,
        "masquerade_ports": "50000-59999",
        "bandwidth_kbps_total": 300000,
        "bandwidth_kbps_per_peer": "unlimited",
        "records": "workspace",
        "records_days": 30,
        "records_most_mb": 200,
        "profile": "balanced",
        "offload": "off",
        "nft": "/usr/sbin/nft"
    })
}

fn checked(value: serde_json::Value) -> Result<ExitRole, String> {
    let section: ExitSection = serde_json::from_value(value).map_err(|e| e.to_string())?;
    section.check().map_err(|e| e.key.to_string())
}

/// The role that section describes.
pub(crate) fn a_role() -> ExitRole {
    checked(section()).unwrap()
}

fn with(key: &str, value: serde_json::Value) -> serde_json::Value {
    let mut s = section();
    s[key] = value;
    s
}

#[test]
fn a_whole_section_is_the_exit_it_describes_and_offers_what_it_installs() {
    let exit = checked(section()).unwrap();
    assert_eq!(
        exit.rules.masquerade_ports,
        MasqueradePorts::Range {
            first: 50000,
            last: 59999
        }
    );
    assert_eq!(exit.limit.total, Bound::AtMost(300_000));
    assert_eq!(exit.limit.per_peer, Bound::Unlimited);
    assert_eq!(exit.machine.as_ref().unwrap().offload, Offload::Off);
    let offer = exit.offer(Audience::Named);
    assert_eq!(offer.v4_pool, exit.rules.v4_pool);
    assert_eq!(offer.v6_prefix, exit.rules.v6_prefix);
    assert_eq!(offer.resolvers, exit.rules.resolvers);
    assert_eq!(offer.limit, exit.limit);
    assert_eq!(offer.mtu, VPN_MTU);
    assert_eq!(offer.audience, Audience::Named);
}

#[test]
fn the_offer_says_whether_the_exit_records_by_default_and_always_the_days() {
    for (records, on) in [("on", true), ("off", false), ("workspace", false)] {
        let exit = checked(with("records", serde_json::json!(records))).unwrap();
        assert_eq!(exit.records.most_bytes, 200_000_000);
        let offer = exit.offer(Audience::Named);
        assert_eq!(offer.records, RecordsOffer { on, days: 30 }, "{records}");
    }
}

#[test]
fn each_unusable_value_is_named_by_its_key() {
    let cases = [
        ("v4_pool", serde_json::json!("fd00::/64"), "v4_pool"),
        ("v4_pool", serde_json::json!("10.77.0.1/24"), "v4_pool"),
        ("v6_prefix", serde_json::json!("10.0.0.0/8"), "v6_prefix"),
        ("resolvers", serde_json::json!([]), "resolvers"),
        (
            "resolvers",
            serde_json::json!(["not-an-address"]),
            "resolvers",
        ),
        (
            "masquerade_ports",
            serde_json::json!("60000-50000"),
            "device, uplink, pools",
        ),
        (
            "masquerade_ports",
            serde_json::json!("lots"),
            "masquerade_ports",
        ),
        (
            "bandwidth_kbps_per_peer",
            serde_json::json!("lots"),
            "bandwidth_kbps_per_peer",
        ),
        ("records_days", serde_json::json!(0), "records_days"),
        ("records_days", serde_json::json!(366), "records_days"),
        ("records_most_mb", serde_json::json!(0), "records_most_mb"),
        ("nft", serde_json::json!("nft"), "nft"),
        ("uplink", serde_json::json!("citvpn0"), "device, uplink"),
        ("device", serde_json::json!("citvpn0"), "device, uplink"),
        (
            "device",
            serde_json::json!("citun0\"; flush"),
            "device, uplink, pools",
        ),
    ];
    for (key, value, named) in cases {
        assert_eq!(
            checked(with(key, value.clone())).unwrap_err(),
            named,
            "{key} = {value}"
        );
    }
}

#[test]
fn a_key_missing_or_unknown_is_refused() {
    for key in [
        "uplink",
        "new_connections_per_second_total",
        "tracked_connections_total",
        "records",
        "records_days",
        "records_most_mb",
    ] {
        let mut missing = section();
        let _removed = missing.as_object_mut().unwrap().remove(key);
        assert!(checked(missing).unwrap_err().contains(key));
    }
    let unknown = with("hold_limit_secs", serde_json::json!(600));
    assert!(checked(unknown).unwrap_err().contains("hold_limit_secs"));
}
