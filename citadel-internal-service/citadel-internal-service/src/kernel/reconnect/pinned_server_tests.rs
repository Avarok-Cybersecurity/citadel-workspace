//! The pinned server, one that names no key, and one that names another.

use super::*;
use citadel_identity::{canonical_domain, fingerprint, server_id, ServerKey};

fn pin_of(key: &ServerKey) -> pin::Pin {
    pin::Pin {
        handle: "alice".into(),
        domain: canonical_domain("acme.example").unwrap(),
        server_fp: fingerprint(key.public_key()),
        server_pk: Some(key.public_key().clone()),
        issued_at_s: None,
        id_fp: "3foriftckvpoy2rh".into(),
    }
}

fn named(key: &ServerKey) -> Option<ServerId> {
    Some(ServerId::new(server_id(key.public_key())))
}

#[test]
fn only_the_pinned_key_holds_and_no_key_is_not_another_key() {
    let (ours, theirs) = (
        ServerKey::from_seed(&[11; 32]),
        ServerKey::from_seed(&[12; 32]),
    );
    let pin = pin_of(&ours);
    assert_eq!(of(Some(&pin), named(&ours)), Standing::Holds);
    assert_eq!(of(Some(&pin), None), Standing::NamesNoKey);
    assert!(matches!(
        of(Some(&pin), named(&theirs)),
        Standing::Another(_)
    ));
    assert_eq!(of(None, named(&theirs)), Standing::Holds, "pinned nothing");
}

#[test]
fn only_a_server_that_named_a_key_before_is_waited_for() {
    assert!(stopped_naming(&Standing::NamesNoKey, true));
    assert!(!stopped_naming(&Standing::NamesNoKey, false));
    assert!(!stopped_naming(&Standing::Holds, true));
}
