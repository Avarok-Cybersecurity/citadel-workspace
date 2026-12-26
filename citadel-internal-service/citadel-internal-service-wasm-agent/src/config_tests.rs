use super::*;
use serde_json::json;

fn parse(value: serde_json::Value) -> Result<AgentConfig, String> {
    serde_json::from_value(value).map_err(|e| e.to_string())
}

fn valid() -> serde_json::Value {
    json!({
        "stun_servers": ["127.0.0.1:25530", "127.0.0.1:25531", "127.0.0.1:25532"],
        "backend": {"kind": "in_memory"},
        "server_certificate": "self_signed_accepted",
        "store_lock_wait_ms": 5000,
        "role": {"kind": "active", "lease_ttl_ms": 15000},
        "webrtc": "page_host",
        "direct_path": { "probe_interval_ms": 2000, "probe_timeout_ms": 10000, "ack_timeout_ms": 10000 },
        "tenant_host_suffix": ".staging.avarok.net",
    })
}

#[test]
fn a_complete_config_resolves() {
    let resolved = parse(valid()).unwrap().resolve().unwrap();
    assert_eq!(resolved.stun_servers.as_slice().len(), 3);
    assert_eq!(resolved.store, AgentStore::InMemory);
    assert!(!resolved.store.keeps_sessions());
    assert_eq!(resolved.store.lock_name(), None);
    assert!(!resolved.server_certificate.is_required());
}

#[test]
fn a_required_certificate_stays_required() {
    let mut value = valid();
    value["server_certificate"] = json!("required");
    let resolved = parse(value).unwrap().resolve().unwrap();
    assert!(resolved.server_certificate.is_required());
}

#[test]
fn every_field_is_required() {
    for field in [
        "stun_servers",
        "backend",
        "server_certificate",
        "store_lock_wait_ms",
        "role",
        "webrtc",
        "direct_path",
        "tenant_host_suffix",
    ] {
        let mut value = valid();
        value.as_object_mut().unwrap().remove(field);
        let err = parse(value).expect_err(field);
        assert!(err.contains(field), "{field}: {err}");
    }
}

#[test]
fn the_tenant_host_suffix_is_the_pages_own_and_a_malformed_one_is_refused() {
    let resolved = parse(valid()).unwrap().resolve().unwrap();
    assert_eq!(resolved.tenant_hosts.as_str(), ".staging.avarok.net");
    for bad in ["", "staging.avarok.net", ".Staging.avarok.net", ".net"] {
        let mut value = valid();
        value["tenant_host_suffix"] = json!(bad);
        let err = parse(value).unwrap().resolve().unwrap_err();
        assert!(err.contains("tenant_host_suffix"), "{bad:?}: {err}");
    }
}

#[test]
fn an_unknown_field_is_refused_not_ignored() {
    let mut value = valid();
    value["max_security_level"] = json!(10);
    assert!(parse(value).unwrap_err().contains("max_security_level"));
}

#[test]
fn a_backend_that_is_not_ported_is_refused() {
    let mut value = valid();
    value["backend"] = json!({"kind": "filesystem", "root": "x"});
    assert!(parse(value).is_err());
}

#[test]
fn a_browser_store_resolves_with_its_own_lock_and_keeps_sessions() {
    let mut value = valid();
    value["backend"] = json!({"kind": "opfs", "root": "citadel-agent"});
    let opfs = parse(value.clone()).unwrap().resolve().unwrap().store;
    assert_eq!(opfs, AgentStore::Opfs("citadel-agent".into()));
    assert!(opfs.keeps_sessions());

    value["backend"] = json!({"kind": "indexeddb", "database": "citadel-agent"});
    let idb = parse(value).unwrap().resolve().unwrap().store;
    assert_eq!(idb, AgentStore::IndexedDb("citadel-agent".into()));
    assert_ne!(opfs.lock_name(), idb.lock_name(), "two stores, two locks");
    assert!(idb.lock_name().unwrap().ends_with("citadel-agent"));
}

#[test]
fn a_store_name_that_is_empty_or_more_than_one_segment_is_refused() {
    for root in ["", "a/b", "..", "a b", &"x".repeat(65)] {
        let mut value = valid();
        value["backend"] = json!({"kind": "opfs", "root": root});
        assert!(parse(value).unwrap().resolve().is_err(), "{root:?}");
    }
}

#[test]
fn a_zero_lock_wait_is_refused() {
    let mut value = valid();
    value["store_lock_wait_ms"] = json!(0);
    assert!(parse(value).unwrap().resolve().is_err());
}

#[test]
fn stun_servers_are_held_to_the_installed_agents_rules() {
    let mut value = valid();
    value["stun_servers"] = json!(["127.0.0.1:25530", "127.0.0.1:25531"]);
    let err = parse(value).unwrap().resolve().unwrap_err();
    assert!(err.starts_with("invalid stun_servers"), "{err}");
}

#[test]
fn a_standby_needs_a_browser_store_and_an_active_lease_a_positive_ttl() {
    let mut standby = valid();
    standby["role"] = json!({"kind": "standby"});
    assert!(parse(standby.clone()).unwrap().resolve().is_err());
    standby["backend"] = json!({"kind": "opfs", "root": "citadel"});
    assert_eq!(
        parse(standby).unwrap().resolve().unwrap().role,
        AgentRole::Standby
    );
    let mut zero = valid();
    zero["role"] = json!({"kind": "active", "lease_ttl_ms": 0});
    assert!(parse(zero).unwrap().resolve().is_err());
}

#[test]
fn webrtc_is_the_page_host_or_none_and_nothing_else() {
    assert_eq!(parse(valid()).unwrap().webrtc, WebRtc::PageHost);
    let mut value = valid();
    value["webrtc"] = json!("none");
    assert_eq!(parse(value).unwrap().webrtc, WebRtc::None);
    let mut value = valid();
    value["webrtc"] = json!("worker");
    assert!(parse(value).is_err());
}

#[test]
fn the_direct_path_thresholds_are_all_required_and_checked() {
    let resolved = parse(valid()).unwrap().resolve().unwrap();
    assert_eq!(resolved.direct_path, DirectPathPolicy::CONSERVATIVE);
    for field in ["probe_interval_ms", "probe_timeout_ms", "ack_timeout_ms"] {
        let mut value = valid();
        value["direct_path"].as_object_mut().unwrap().remove(field);
        assert!(parse(value).unwrap_err().contains(field), "{field}");
    }
    let mut value = valid();
    value["direct_path"]["probe_interval_ms"] = json!(10000);
    let err = parse(value).unwrap().resolve().unwrap_err();
    assert!(err.starts_with("invalid direct_path"), "{err}");
}
