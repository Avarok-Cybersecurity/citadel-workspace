use super::grant::*;
use super::records::StoredTurnServer;
use super::seal::AtRestKey;
use citadel_workspace_types::workspace_turn::WorkspaceTurnCredentialKind;
use citadel_workspace_types::workspace_turn::{WorkspaceTurnCredentials, WorkspaceTurnPriority};

fn stored(
    key: &AtRestKey,
    id: &str,
    priority: WorkspaceTurnPriority,
    credentials: WorkspaceTurnCredentials,
    lifetime: Option<u32>,
) -> StoredTurnServer {
    let sealed = key
        .seal(&serde_json::to_vec(&credentials).unwrap(), id.as_bytes())
        .unwrap();
    StoredTurnServer {
        id: id.into(),
        label: format!("{id} label"),
        urls: vec!["turn:turn.example.org:3478?transport=udp".into()],
        region: Some("Frankfurt".into()),
        country: Some("DE".into()),
        priority,
        enabled: true,
        credential_kind: credentials.kind(),
        credential_lifetime_secs: lifetime,
        sealed_credentials: sealed,
        rotate_advised: false,
    }
}

fn secret() -> WorkspaceTurnCredentials {
    WorkspaceTurnCredentials::SharedSecret {
        secret: "north-star-shared-secret".into(),
    }
}

fn pair() -> WorkspaceTurnCredentials {
    WorkspaceTurnCredentials::Static {
        username: "office".into(),
        password: "hunter2hunter2".into(),
    }
}

#[test]
fn a_shared_secret_is_minted_per_member_and_never_handed_out() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let rest = stored(
        &key,
        "a",
        WorkspaceTurnPriority::BeforeCitadel,
        secret(),
        Some(600),
    );
    let (grant, failures) = grant(&key, [&rest], "alice", 1_433_895_318, true);
    assert!(failures.is_empty());
    let grant = grant.expect("a grant");
    let ice = &grant.ice_servers[0];
    assert_eq!(ice.username.as_deref(), Some("1433895918:alice"));
    assert_eq!(
        ice.credential.as_deref(),
        Some("9pmoqMcEtyOg8XyOTroEg52Rkl4=")
    );
    assert_eq!(grant.expires_at, 1_433_895_918);
    let wire = serde_json::to_string(&grant).unwrap();
    assert!(
        !wire.contains("north-star"),
        "the secret left the server: {wire}"
    );
}

#[test]
fn a_static_pair_is_handed_to_the_agent_and_reasked_hourly() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let fixed = stored(&key, "s", WorkspaceTurnPriority::AfterCitadel, pair(), None);
    let (grant, _) = grant(&key, [&fixed], "alice", 1_000, true);
    let grant = grant.unwrap();
    assert_eq!(grant.ice_servers[0].username.as_deref(), Some("office"));
    assert_eq!(
        grant.ice_servers[0].credential.as_deref(),
        Some("hunter2hunter2")
    );
    assert_eq!(grant.expires_at, 1_000 + STATIC_REASK_SECS);
    assert_eq!(grant.ice_servers[0].priority, Some(20));
    assert!(!grant.only_ours);
}

#[test]
fn the_grant_lasts_as_long_as_its_shortest_credential() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let rest = stored(
        &key,
        "a",
        WorkspaceTurnPriority::BeforeCitadel,
        secret(),
        Some(120),
    );
    let fixed = stored(&key, "s", WorkspaceTurnPriority::OnlyOurs, pair(), None);
    let (grant, _) = grant(&key, [&rest, &fixed], "alice", 1_000, true);
    let grant = grant.unwrap();
    assert_eq!(grant.expires_at, 1_120);
    assert!(grant.only_ours);
    assert_eq!(
        grant
            .ice_servers
            .iter()
            .map(|s| s.priority)
            .collect::<Vec<_>>(),
        vec![Some(0), Some(0)]
    );
}

#[test]
fn a_server_sealed_under_another_key_is_left_out_and_reported_by_id() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let foreign = stored(
        &AtRestKey::from_identity_seed(&[2; 32]),
        "moved",
        WorkspaceTurnPriority::BeforeCitadel,
        pair(),
        None,
    );
    let (grant, failures) = grant(&key, [&foreign], "alice", 1_000, true);
    assert!(grant.is_none());
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("moved"), "{failures:?}");
    assert!(!failures[0].contains("example.org"), "{failures:?}");
}

#[test]
fn only_ours_counts_enabled_servers() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let mut ours = stored(&key, "o", WorkspaceTurnPriority::OnlyOurs, pair(), None);
    assert!(only_ours(std::slice::from_ref(&ours)));
    ours.enabled = false;
    assert!(!only_ours(&[ours]));
    assert_eq!(pair().kind(), WorkspaceTurnCredentialKind::Static);
}

/// A member is shown the region the admin gave, and none when none was given: an unset region is
/// granted as absent, never as an empty name (which the agent's `TurnRelayIdentity` refuses,
/// dropping the relay's label with it).
#[test]
fn the_admins_region_is_granted_as_given_and_never_invented() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let named = stored(
        &key,
        "n",
        WorkspaceTurnPriority::BeforeCitadel,
        pair(),
        None,
    );
    let mut unnamed = stored(
        &key,
        "u",
        WorkspaceTurnPriority::BeforeCitadel,
        pair(),
        None,
    );
    unnamed.region = None;
    let (grant, _) = grant(&key, [&named, &unnamed], "alice", 1_000, true);
    let regions: Vec<Option<String>> = grant
        .unwrap()
        .ice_servers
        .into_iter()
        .map(|s| s.region)
        .collect();
    assert_eq!(regions, vec![Some("Frankfurt".to_string()), None]);
}

/// A list stored while the region was required (a plain string) still loads, region kept.
#[test]
fn a_record_stored_with_a_required_region_still_loads() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let mut json = serde_json::to_value(stored(
        &key,
        "old",
        WorkspaceTurnPriority::AfterCitadel,
        pair(),
        None,
    ))
    .unwrap();
    json["region"] = "EU West".into();
    let record: StoredTurnServer = serde_json::from_value(json).unwrap();
    assert_eq!(record.summary().region.as_deref(), Some("EU West"));
}

/// A member's agent is handed the country the admin chose, and none when none was chosen; a list
/// stored before countries existed loads with none rather than failing.
#[test]
fn the_admins_country_is_granted_as_given_and_an_older_record_has_none() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let lifetime = None;
    let chosen = stored(
        &key,
        "c",
        WorkspaceTurnPriority::AfterCitadel,
        pair(),
        lifetime,
    );
    let mut unchosen = stored(
        &key,
        "u",
        WorkspaceTurnPriority::AfterCitadel,
        pair(),
        lifetime,
    );
    unchosen.country = None;
    let (grant, _) = grant(&key, [&chosen, &unchosen], "alice", 1_000, true);
    let countries: Vec<Option<String>> = grant
        .unwrap()
        .ice_servers
        .into_iter()
        .map(|s| s.country)
        .collect();
    assert_eq!(countries, vec![Some("DE".to_string()), None]);
    let mut json = serde_json::to_value(&chosen).unwrap();
    json.as_object_mut().unwrap().remove("country");
    let older: StoredTurnServer = serde_json::from_value(json).unwrap();
    assert_eq!(older.summary().country, None);
}

/// An admin's edit sets the stored country and clears it: the list then says what was saved.
#[test]
fn an_edit_sets_and_clears_the_country() {
    let key = AtRestKey::from_identity_seed(&[1; 32]);
    let mut record = stored(&key, "e", WorkspaceTurnPriority::AfterCitadel, pair(), None);
    let mut draft = citadel_workspace_types::workspace_turn::WorkspaceTurnServerDraft {
        label: record.label.clone(),
        urls: record.urls.clone(),
        region: None,
        country: Some("FR".into()),
        priority: record.priority,
        enabled: true,
        credential_lifetime_secs: None,
        credentials: None,
    };
    record.apply(&draft);
    assert_eq!(record.summary().country.as_deref(), Some("FR"));
    draft.country = None;
    record.apply(&draft);
    assert_eq!(record.summary().country, None);
}
