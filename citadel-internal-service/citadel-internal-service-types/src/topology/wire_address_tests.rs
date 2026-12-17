//! Which keys of a snapshot may name an address. The rule was "none" until the owner allowed a
//! relay's (2026-12-17): `relay_address` is the one key that may, and only relays fill it
//! (the agent's topology/build_tests.rs proves who does).

use super::wire_tests::notification;
use serde_json::Value;

/// The one key of a snapshot that names an address.
const RELAY_ADDRESS: &str = "relay_address";

fn keys(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::Object(map) => map.iter().for_each(|(k, v)| {
            out.push(k.clone());
            keys(v, out);
        }),
        Value::Array(items) => items.iter().for_each(|v| keys(v, out)),
        _ => {}
    }
}

/// Every key but `relay_address` stays address-free: a peer's or this device's IP, port or host
/// never has a key to travel in.
#[test]
fn no_field_but_a_relays_names_an_address() {
    const FORBIDDEN: [&str; 8] = [
        "ip", "addr", "address", "port", "host", "hostname", "socket", "url",
    ];
    let mut found = Vec::new();
    keys(&serde_json::to_value(notification()).unwrap(), &mut found);
    assert!(found.len() > 40, "walked too little: {found:?}");
    assert!(
        found.iter().any(|k| k == RELAY_ADDRESS),
        "the sample's relay carries no address, so the exception went untested: {found:?}"
    );
    for key in found.iter().filter(|k| *k != RELAY_ADDRESS) {
        let parts: Vec<&str> = key.split('_').collect();
        assert!(
            !FORBIDDEN.iter().any(|f| parts.contains(f)),
            "{key} names an address"
        );
    }
}
