//! Whose rules an editor may change, the Owner included.

use super::authority::Editor;
use super::test_policy::{member, role};
use citadel_workspace_types::app_policy::PolicySubject;
use citadel_workspace_types::roles::{RoleDefinition, WorkspaceRoles, OWNER_POSITION};
use std::collections::BTreeMap;

fn role_at(id: &str) -> RoleDefinition {
    let roles = WorkspaceRoles::seeded().roles;
    roles.into_iter().find(|role| role.id == id).expect(id)
}

fn may(editor: &RoleDefinition, members: &[(&str, u16)], subject: &PolicySubject) -> bool {
    let table = WorkspaceRoles::seeded().roles;
    let editor = Editor {
        username: "me",
        role: editor,
        roles: table.into_iter().map(|r| (r.id, r.position)).collect(),
        members: members
            .iter()
            .map(|(name, at)| (name.to_string(), *at))
            .collect::<BTreeMap<_, _>>(),
    };
    editor.may_edit(subject).is_ok()
}

#[test]
fn an_owner_rules_on_those_below_and_not_on_owners() {
    let owner = role_at("owner");
    let members = [
        ("me", OWNER_POSITION),
        ("peer", OWNER_POSITION),
        ("ed", 100),
    ];
    for owners in [member("me"), member("peer"), role("owner")] {
        assert!(!may(&owner, &members, &owners), "{owners:?}");
    }
    for below in [member("ed"), role("admin"), PolicySubject::Everyone] {
        assert!(may(&owner, &members, &below), "{below:?}");
    }
}

/// The editor's role and the members' positions are read one after the other: a demotion between
/// the two reads does not open the editor's own rules to them.
#[test]
fn an_editor_demoted_meanwhile_still_may_not_edit_their_own() {
    let admin = role_at("admin");
    assert!(!may(&admin, &[("me", 0)], &member("me")));
    assert!(may(&admin, &[("other", 0)], &member("other")));
}
