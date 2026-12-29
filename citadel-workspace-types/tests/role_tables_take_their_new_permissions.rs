//! Each one-time role-table migration the owner accepted: a table of the format before a
//! permission existed is read with it on every role but Guest, once; a table of the current
//! format is read as stored, so an admin's removal stands.
//!
//! - Format 2 gains `UseExternalApps` (pq-oauth contract §7), and the later ones on the way to 5.
//! - Format 3 gains `SendWakeNotice` (wake notifications, W7), and `UseVpn` on the way to 5.
//! - Format 4 gains `UseVpn` (the VPN plan, 03 §3.4).
//!
//! Control: make `upgrade_from_2`, `upgrade_from_3` or `upgrade_from_4` return the roles
//! unchanged → its row in
//! `an_older_table_gains_what_its_format_lacked_on_every_role_but_guest` goes red.

use citadel_workspace_types::roles::{seed_roles, RoleDefinition, GUEST_ROLE_ID, MEMBER_ROLE_ID};
use citadel_workspace_types::roles_stored::{StoredRoles, ROLE_TABLE_VERSION};
use citadel_workspace_types::structs::Permission;

const ADDED: [Permission; 3] = [
    Permission::UseExternalApps,
    Permission::SendWakeNotice,
    Permission::UseVpn,
];

fn editable_seeds_without(missing: &[Permission]) -> Vec<RoleDefinition> {
    seed_roles()
        .into_iter()
        .filter(|role| !role.is_owner())
        .map(|mut role| {
            for permission in missing {
                role.permissions.remove(permission);
            }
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
fn an_older_table_gains_what_its_format_lacked_on_every_role_but_guest() {
    // (format, the permissions that format's tables never held)
    for (version, missing) in [(2, &ADDED[..]), (3, &ADDED[1..]), (4, &ADDED[2..])] {
        let (table, _) = stored(version, editable_seeds_without(missing))
            .into_table()
            .unwrap();
        for role in table.roles.iter().filter(|role| !role.is_owner()) {
            for permission in missing {
                let holds = role.permissions.contains(permission);
                let should = role.id != GUEST_ROLE_ID;
                assert_eq!(
                    holds, should,
                    "format {version}: {} and {permission:?}",
                    role.id
                );
            }
        }
    }
}

#[test]
fn a_current_table_is_read_as_stored() {
    let (table, _) = stored(ROLE_TABLE_VERSION, editable_seeds_without(&ADDED))
        .into_table()
        .unwrap();
    let member = table.get(MEMBER_ROLE_ID).unwrap();
    for permission in &ADDED {
        assert!(!member.permissions.contains(permission), "{permission:?}");
    }
}

#[test]
fn the_member_seed_has_them_and_the_guest_seed_does_not() {
    let seeds = seed_roles();
    let find = |id: &str| seeds.iter().find(|r| r.id == id).unwrap().clone();
    for permission in ADDED {
        assert!(find(MEMBER_ROLE_ID).grants(permission), "{permission:?}");
        assert!(!find(GUEST_ROLE_ID).grants(permission), "{permission:?}");
    }
}
