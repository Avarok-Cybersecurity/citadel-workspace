use crate::workspace_turn::*;

#[test]
fn credentials_are_never_printed() {
    let draft = WorkspaceTurnServerDraft {
        label: "Office TURN".into(),
        urls: vec!["turn:t.example:3478".into()],
        region: None,
        country: None,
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
    assert_eq!(WorkspaceTurnPriority::BeforeCitadel.relay_rank(true), 0);
    assert_eq!(WorkspaceTurnPriority::OnlyOurs.relay_rank(true), 0);
    assert!(WorkspaceTurnPriority::AfterCitadel.relay_rank(true) > 10);
}

/// With no Citadel relays to come after, every server the admin added is the workspace's own:
/// ranked below a third party's 10, "after" included.
#[test]
fn without_citadels_relays_every_admins_server_ranks_as_ours() {
    for priority in [
        WorkspaceTurnPriority::BeforeCitadel,
        WorkspaceTurnPriority::AfterCitadel,
        WorkspaceTurnPriority::OnlyOurs,
    ] {
        assert_eq!(
            priority.relay_rank(false),
            TURN_PRIORITY_BEFORE_CITADEL,
            "{priority:?}"
        );
    }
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

/// A draft or list entry in the shape sent while the region was a required string still reads,
/// region kept; one with the field absent reads as no region. (The reverse does not hold: a reader
/// built when it was a `String` refuses `"region": null`. No released build has that reader:
/// `WorkspaceTurn*` first ships with the release this change is part of.)
#[test]
fn a_region_in_the_earlier_string_shape_still_reads() {
    let draft = r#"{"label":"Office TURN","urls":["turn:t.example:3478"],"region":"EU West",
        "priority":"BeforeCitadel","enabled":true,"credential_lifetime_secs":null,"credentials":null}"#;
    let draft: WorkspaceTurnServerDraft = serde_json::from_str(draft).unwrap();
    assert_eq!(draft.region.as_deref(), Some("EU West"));
    // Sent before countries existed: none, never a guess.
    assert_eq!(draft.country, None);
    let server = r#"{"id":"a","label":"Office TURN","urls":["turn:t.example:3478"],
        "priority":"AfterCitadel","enabled":true,"credential_kind":"Static","credential_lifetime_secs":null,
        "has_credentials":true,"rotate_advised":false}"#;
    let server: WorkspaceTurnServer = serde_json::from_str(server).unwrap();
    assert_eq!(server.region, None);
}
