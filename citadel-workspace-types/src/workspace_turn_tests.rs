use crate::workspace_turn::*;

#[test]
fn credentials_are_never_printed() {
    let draft = WorkspaceTurnServerDraft {
        label: "Office TURN".into(),
        urls: vec!["turn:t.example:3478".into()],
        region: "EU-West".into(),
        priority: WorkspaceTurnPriority::OnlyOurs,
        enabled: true,
        credential_lifetime_secs: None,
        credentials: Some(WorkspaceTurnCredentials::Static {
            username: "office".into(),
            password: "hunter2-static-password".into(),
        }),
    };
    let secret = WorkspaceTurnCredentials::SharedSecret {
        secret: "rest-shared-secret-value".into(),
    };
    let printed = format!("{draft:?} {secret:?}");
    assert!(!printed.contains("hunter2"), "{printed}");
    assert!(!printed.contains("rest-shared-secret"), "{printed}");
    assert!(printed.contains("<redacted>"), "{printed}");
}

/// Before ranks with Citadel's own relays and only-ours does too; after ranks behind
/// Cloudflare's 10 (deploy/tenant-worker/control/turn/cloudflare.mjs).
#[test]
fn each_priority_has_its_rank() {
    assert_eq!(WorkspaceTurnPriority::BeforeCitadel.relay_rank(), 0);
    assert_eq!(WorkspaceTurnPriority::OnlyOurs.relay_rank(), 0);
    assert!(WorkspaceTurnPriority::AfterCitadel.relay_rank() > 10);
}

/// The before rank is the rank deploy/turn/inventory.json gives Citadel's own relays, read from
/// the file rather than copied, so moving theirs cannot leave this one behind.
#[test]
fn before_is_the_rank_of_citadels_own_relays() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../deploy/turn/inventory.json");
    let inventory: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("inventory")).unwrap();
    let ranks: Vec<u64> = inventory["servers"]
        .as_array()
        .expect("servers")
        .iter()
        .map(|s| s["priority"].as_u64().expect("priority"))
        .collect();
    assert!(!ranks.is_empty());
    let owned = *ranks.iter().min().unwrap();
    assert_eq!(u64::from(TURN_PRIORITY_BEFORE_CITADEL), owned);
    assert!(u64::from(TURN_PRIORITY_AFTER_CITADEL) > *ranks.iter().max().unwrap());
}
