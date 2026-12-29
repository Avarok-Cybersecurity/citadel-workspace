//! A role table as it is stored.
//!
//! The stored form is the wire form without the Owner, which is never written, plus the format
//! `version`. A table stored by an earlier server (no `default_role_id`, or another version) is
//! refused, not upgraded, with two exceptions, each a one-time migration the owner accepted:
//! format 2 is read as format 3 by giving every role but Guest `UseExternalApps` (pq-oauth
//! contract §7), and format 3 as format 4 by giving every role but Guest `SendWakeNotice`
//! (wake notifications, W7), and format 4 as format 5 by giving every role but Guest `UseVpn`
//! (the VPN plan, 03 §3.4). The upgraded table is written as format 5 by the next edit; until
//! then each read upgrades it the same way, so an admin's later removal of a permission is never
//! undone.

use crate::roles::{seed_roles, RoleDefinition, WorkspaceRoles, GUEST_ROLE_ID, MEMBER_ROLE_ID};
use crate::structs::Permission;
use serde::{Deserialize, Serialize};

/// The stored format. A table with any other version was written by another server.
pub const ROLE_TABLE_VERSION: u32 = 5;

/// The format before `UseVpn` existed; read through `upgrade_from_4`.
pub const ROLE_TABLE_VERSION_BEFORE_VPN: u32 = 4;

/// The format before `SendWakeNotice` existed; read through `upgrade_from_3`.
pub const ROLE_TABLE_VERSION_BEFORE_WAKE_NOTICES: u32 = 3;

/// The format before `UseExternalApps` existed; read through `upgrade_from_2`.
pub const ROLE_TABLE_VERSION_BEFORE_EXTERNAL_APPS: u32 = 2;

/// Format 2's roles as format 3 reads them: every role but Guest gains `UseExternalApps`.
fn upgrade_from_2(mut roles: Vec<RoleDefinition>) -> Vec<RoleDefinition> {
    for role in roles.iter_mut().filter(|role| role.id != GUEST_ROLE_ID) {
        role.permissions.insert(Permission::UseExternalApps);
    }
    roles
}

/// Format 3's roles as format 4 reads them: every role but Guest gains `SendWakeNotice`.
fn upgrade_from_3(mut roles: Vec<RoleDefinition>) -> Vec<RoleDefinition> {
    for role in roles.iter_mut().filter(|role| role.id != GUEST_ROLE_ID) {
        role.permissions.insert(Permission::SendWakeNotice);
    }
    roles
}

/// Format 4's roles as format 5 reads them: every role but Guest gains `UseVpn`.
fn upgrade_from_4(mut roles: Vec<RoleDefinition>) -> Vec<RoleDefinition> {
    for role in roles.iter_mut().filter(|role| role.id != GUEST_ROLE_ID) {
        role.permissions.insert(Permission::UseVpn);
    }
    roles
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StoredRoles {
    pub roles: Vec<RoleDefinition>,
    pub default_role_id: String,
    pub version: u32,
}

/// How the stored table's default was read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DefaultRoleRead {
    /// Stored, and naming a role the table has.
    Stored,
    /// Stored, but naming no role a member can hold. No edit writes that; chosen by
    /// `fallback_default_role` all the same, and worth a warning.
    Dangling { named: String },
}

/// The role a damaged table's new members get: Member when the table still has it, otherwise
/// the lowest role below the Owner, the one with the least reach. `None` for a table with no
/// role but the Owner.
pub fn fallback_default_role(table: &WorkspaceRoles) -> Option<&RoleDefinition> {
    table.get(MEMBER_ROLE_ID).or_else(|| {
        table
            .roles
            .iter()
            .filter(|role| !role.is_owner())
            .min_by_key(|role| role.position)
    })
}

impl StoredRoles {
    /// What is written for `table`.
    pub fn of(table: &WorkspaceRoles) -> Self {
        Self {
            roles: table.editable(),
            default_role_id: table.default_role_id.clone(),
            version: ROLE_TABLE_VERSION,
        }
    }

    /// The table this record holds, Owner first, with a default every member can be given; an
    /// error for a table of another version.
    pub fn into_table(self) -> Result<(WorkspaceRoles, DefaultRoleRead), String> {
        let roles = match self.version {
            ROLE_TABLE_VERSION => self.roles,
            ROLE_TABLE_VERSION_BEFORE_VPN => upgrade_from_4(self.roles),
            ROLE_TABLE_VERSION_BEFORE_WAKE_NOTICES => upgrade_from_4(upgrade_from_3(self.roles)),
            ROLE_TABLE_VERSION_BEFORE_EXTERNAL_APPS => {
                upgrade_from_4(upgrade_from_3(upgrade_from_2(self.roles)))
            }
            other => {
                return Err(format!(
                    "a role table of format {other} (this server reads {ROLE_TABLE_VERSION}) was \
                     written by another server"
                ))
            }
        };
        let mut table = WorkspaceRoles {
            roles,
            default_role_id: self.default_role_id.clone(),
        }
        .normalized();
        if table.default_role().is_some() {
            return Ok((table, DefaultRoleRead::Stored));
        }
        let chosen = match fallback_default_role(&table) {
            Some(role) => role.id.clone(),
            None => {
                table
                    .roles
                    .extend(seed_roles().into_iter().filter(|r| r.id == MEMBER_ROLE_ID));
                table = table.normalized();
                MEMBER_ROLE_ID.to_string()
            }
        };
        table.default_role_id = chosen;
        Ok((
            table,
            DefaultRoleRead::Dangling {
                named: self.default_role_id,
            },
        ))
    }
}
