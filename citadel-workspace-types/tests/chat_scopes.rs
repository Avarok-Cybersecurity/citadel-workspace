//! A calendar (or any app) installed into a group chat or a direct chat: the scope's wire shape,
//! its storage key, and the people it names.

use citadel_workspace_types::apps::{InstallScope, ScopeKind};
use serde_json::json;

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|n| n.to_string()).collect()
}

fn group(id: &str, members: &[&str]) -> InstallScope {
    InstallScope::GroupChat {
        group_id: id.into(),
        members: names(members),
    }
}

fn peer(members: &[&str]) -> InstallScope {
    InstallScope::PeerChat {
        members: names(members),
    }
}

#[test]
fn a_group_chat_is_keyed_by_its_id_so_a_change_of_members_keeps_its_calendar() {
    assert_eq!(
        group("g1", &["alice", "bob"]).scope_key().unwrap(),
        "group:g1"
    );
    assert_eq!(
        group("g1", &["alice", "bob"]).scope_key(),
        group("g1", &["alice", "bob", "carol"]).scope_key()
    );
    assert_ne!(
        group("g1", &["alice"]).scope_key(),
        group("g2", &["alice"]).scope_key()
    );
    assert_eq!(group("g1", &["alice"]).kind(), ScopeKind::GroupChat);
}

#[test]
fn a_peer_chat_is_the_same_scope_from_either_side_and_never_a_users_scope() {
    let ab = peer(&["alice", "bob"]).scope_key().unwrap();
    assert_eq!(Some(ab.clone()), peer(&["bob", "alice"]).scope_key());
    assert!(ab.starts_with("peer:") && ab.len() == "peer:".len() + 32);
    let users = InstallScope::Users(names(&["alice", "bob"]))
        .scope_key()
        .unwrap();
    assert_ne!(
        ab, users,
        "a direct chat's calendar is not the one installed for those two people"
    );
    assert_ne!(Some(ab), peer(&["alice", "carol"]).scope_key());
    assert_eq!(peer(&["alice", "bob"]).kind(), ScopeKind::PeerChat);
}

#[test]
fn malformed_chat_scopes_have_no_key() {
    for bad in [
        group("", &["alice"]),
        group("a/b", &["alice"]),
        group("g1", &[]),
        group("g1", &["alice", ""]),
        peer(&["alice"]),
        peer(&["alice", "alice"]),
        peer(&["alice", "bob", "carol"]),
        peer(&["alice", "b c"]),
    ] {
        assert_eq!(bad.scope_key(), None, "{bad:?}");
    }
}

#[test]
fn a_chat_names_its_members_as_users_and_self_do() {
    assert_eq!(
        group("g1", &["alice", "bob"]).named_members(),
        names(&["alice", "bob"])
    );
    assert_eq!(
        peer(&["alice", "bob"]).named_members(),
        names(&["alice", "bob"])
    );
    assert_eq!(
        InstallScope::SelfOnly("al".into()).named_members(),
        names(&["al"])
    );
    assert!(InstallScope::Workspace.named_members().is_empty());
    assert!(InstallScope::Node("n".into()).named_members().is_empty());
}

#[test]
fn chat_scopes_are_appended_to_the_wire() {
    assert_eq!(
        serde_json::to_value(group("g1", &["a"])).unwrap(),
        json!({ "GroupChat": { "group_id": "g1", "members": ["a"] } })
    );
    assert_eq!(
        serde_json::to_value(peer(&["a", "b"])).unwrap(),
        json!({ "PeerChat": { "members": ["a", "b"] } })
    );
    assert_eq!(
        serde_json::to_value(ScopeKind::GroupChat).unwrap(),
        json!("group_chat")
    );
    assert_eq!(
        serde_json::to_value(ScopeKind::PeerChat).unwrap(),
        json!("peer_chat")
    );
    // What was already persisted reads as it did.
    assert_eq!(
        serde_json::from_value::<ScopeKind>(json!("self")).unwrap(),
        ScopeKind::SelfOnly
    );
    assert_eq!(
        serde_json::from_value::<InstallScope>(json!({ "Users": ["a"] })).unwrap(),
        InstallScope::Users(names(&["a"]))
    );
}
