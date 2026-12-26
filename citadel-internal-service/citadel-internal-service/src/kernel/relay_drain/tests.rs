//! Which relays a new config withdraws.

use super::*;
use citadel_internal_service_types::{IceServer, TurnPolicy};

fn server(label: Option<&str>, region: Option<&str>) -> IceServer {
    IceServer {
        urls: vec!["turn:relay.example:3478".into()],
        username: Some("u".into()),
        credential: Some("p".into()),
        label: label.map(Into::into),
        region: region.map(Into::into),
        priority: None,
        country: None,
    }
}

fn config(servers: Vec<IceServer>) -> PeerTurnConfig {
    PeerTurnConfig {
        policy: TurnPolicy::Fallback,
        ice_servers: servers,
        expires_at: 0,
    }
}

fn named(label: &str, region: Option<&str>) -> TurnRelayIdentity {
    TurnRelayIdentity::new(label, region.map(Into::into)).unwrap()
}

#[test]
fn a_relay_the_new_config_no_longer_names_is_withdrawn() {
    let old = config(vec![
        server(Some("office"), None),
        server(Some("cloud"), Some("eu")),
        server(None, None),
    ]);
    let new = config(vec![server(Some("cloud"), Some("eu"))]);
    assert_eq!(
        withdrawn(Some(&old), Some(&new)),
        vec![named("office", None)]
    );
    // Every relay deleted.
    assert_eq!(
        withdrawn(Some(&old), Some(&config(vec![]))),
        vec![named("office", None), named("cloud", Some("eu"))]
    );
}

/// The controls: the same relays (fresh credentials), a relay moved to another region, a new
/// relay added, and a window that sent no config.
#[test]
fn nothing_is_withdrawn_while_every_named_relay_is_still_named() {
    let old = config(vec![server(Some("office"), None)]);
    let refreshed = config(vec![
        server(Some("office"), None),
        server(Some("new"), None),
    ]);
    assert!(withdrawn(Some(&old), Some(&refreshed)).is_empty());
    assert!(withdrawn(Some(&old), None).is_empty());
    assert!(withdrawn(None, Some(&old)).is_empty());
    let moved = config(vec![server(Some("office"), Some("us"))]);
    assert_eq!(
        withdrawn(Some(&old), Some(&moved)),
        vec![named("office", None)]
    );
}

#[test]
fn draining_nothing_touches_no_connection() {
    let supervisors = Supervisors::default();
    assert_eq!(
        drain_relays(&supervisors, 1, &[], DrainReason::PolicyChange),
        0
    );
    assert_eq!(
        drain_relays(
            &supervisors,
            1,
            &[named("office", None)],
            DrainReason::PolicyChange
        ),
        0
    );
}
