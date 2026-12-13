//! pq-oauth contract §7: a format-2 role table is read with `UseExternalApps` on every role but
//! Guest, once; a format-3 table is read as stored, so an admin's removal stands.
//!
//! Control: make `upgrade_from_2` return the roles unchanged → `a_format_2_table_gains_it_on_every_role_but_guest`
//! goes red.

use citadel_workspace_types::roles::{seed_roles, RoleDefinition, GUEST_ROLE_ID, MEMBER_ROLE_ID};
use citadel_workspace_types::roles_stored::{StoredRoles, ROLE_TABLE_VERSION};
use citadel_workspace_types::structs::Permission;

fn editable_seeds_without_it() -> Vec<RoleDefinition> {
    seed_roles()
        .into_iter()
        .filter(|role| !role.is_owner())
        .map(|mut role| {
            role.permissions.remove(&Permission::UseExternalApps);
            role
        })
        .chain(std::iter::once(RoleDefinition {
            id: "staff".into(),
            name: "Staff".into(),
            permissions: [Permission::ViewContent].into_iter().collect(),
            position: 250,
            color: None,
        }))
        .collect()
}

fn stored(version: u32, roles: Vec<RoleDefinition>) -> StoredRoles {
    StoredRoles {
        roles,
        default_role_id: MEMBER_ROLE_ID.into(),
        version,
    }
}

#[test]
fn a_format_2_table_gains_it_on_every_role_but_guest() {
    let (table, _) = stored(2, editable_seeds_without_it()).into_table().unwrap();
    for role in &table.roles {
        let holds = role.permissions.contains(&Permission::UseExternalApps);
        if role.id == GUEST_ROLE_ID {
            assert!(!holds, "Guest must not gain it");
        } else if !role.is_owner() {
            assert!(holds, "{} must gain it", role.id);
        }
    }
}

#[test]
fn a_format_3_table_is_read_as_stored() {
    let (table, _) = stored(ROLE_TABLE_VERSION, editable_seeds_without_it())
        .into_table()
        .unwrap();
    let member = table.get(MEMBER_ROLE_ID).unwrap();
    assert!(!member.permissions.contains(&Permission::UseExternalApps));
}

#[test]
fn the_member_seed_has_it_and_the_guest_seed_does_not() {
    let seeds = seed_roles();
    let find = |id: &str| seeds.iter().find(|r| r.id == id).unwrap().clone();
    assert!(find(MEMBER_ROLE_ID).grants(Permission::UseExternalApps));
    assert!(!find(GUEST_ROLE_ID).grants(Permission::UseExternalApps));
}
