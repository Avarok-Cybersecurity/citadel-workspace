//! Which keys of a snapshot may name an address. The rule was "none" until the owner allowed a
//! relay's (2026-12-17): `relay_address` and `relay_ips` (2026-12-18) are the only keys that may,
//! and only relays fill them (the agent's topology/place_tests.rs proves who does).

use super::wire_tests::{notification, sample};
use serde_json::Value;

/// The keys of a snapshot that name an address: a relay's, and nobody else's.
const RELAY_KEYS: [&str; 2] = ["relay_address", "relay_ips"];

/// Every key of `value`, with whether its value is a flag (a boolean says whether an operator
/// sees an address, `endpoint_ips`, never what it is).
fn keys(value: &Value, out: &mut Vec<(String, bool)>) {
    match value {
        Value::Object(map) => map.iter().for_each(|(k, v)| {
            out.push((k.clone(), v.is_boolean()));
            keys(v, out);
        }),
        Value::Array(items) => items.iter().for_each(|v| keys(v, out)),
        _ => {}
    }
}

/// The keys of `value`, but the relay's own and flags, that name an address.
fn address_keys(value: &Value) -> Vec<String> {
    const FORBIDDEN: [&str; 9] = [
        "ip", "ips", "addr", "address", "port", "host", "hostname", "socket", "url",
    ];
    let mut found = Vec::new();
    keys(value, &mut found);
    found
        .into_iter()
        .filter(|(k, flag)| !flag && !RELAY_KEYS.contains(&k.as_str()))
        .map(|(k, _)| k)
        .filter(|k| k.split('_').any(|part| FORBIDDEN.contains(&part)))
        .collect()
}

/// Every key but a relay's stays address-free: a peer's or this device's IP, port or host
/// never has a key to travel in.
#[test]
fn no_field_but_a_relays_names_an_address() {
    let value = serde_json::to_value(notification()).unwrap();
    let mut found = Vec::new();
    keys(&value, &mut found);
    assert!(found.len() > 40, "walked too little: {found:?}");
    for relay_key in RELAY_KEYS {
        assert!(
            found.iter().any(|(k, _)| k == relay_key),
            "the sample's relay carries no {relay_key}, so the exception went untested"
        );
    }
    assert_eq!(address_keys(&value), Vec::<String>::new());
}

/// Control: the check sees an address key that is not the relay's, so its silence above means
/// something. `peer_ips` is the key a careless copy of `relay_ips` would add.
#[test]
fn the_check_flags_an_address_key_that_is_not_a_relays() {
    let mut value = serde_json::to_value(sample()).unwrap();
    let node = value["nodes"][0].as_object_mut().unwrap();
    node.insert("peer_ips".into(), serde_json::json!(["198.51.100.4"]));
    assert_eq!(address_keys(&value), ["peer_ips"]);
}
