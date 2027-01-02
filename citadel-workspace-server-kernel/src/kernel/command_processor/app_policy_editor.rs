//! Who edits the rules about apps: a holder of `ManageRoles`, below them on the roles' ladder
//! (`kernel::app_policy::authority`), read now.

use super::app_policy::Stop;
use super::app_policy_facts::person;
use crate::handlers::domain::async_ops::AsyncPermissionOperations;
use crate::kernel::app_policy::authority::Editor;
use crate::kernel::app_policy::effects::Person;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::WORKSPACE_ROOT_ID;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::app_policy::PolicySubject;
use citadel_workspace_types::app_policy_answers::PolicyRefusal;
use citadel_workspace_types::roles::RoleDefinition;
use citadel_workspace_types::structs::Permission;
use std::collections::BTreeMap;

/// `username`'s role, if they may edit rules at all.
pub(super) async fn editing_role<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
) -> Result<RoleDefinition, Stop> {
    let ops = &kernel.domain_operations;
    let edits = ops
        .check_entity_permission(username, WORKSPACE_ROOT_ID, Permission::ManageRoles)
        .await?;
    if !edits {
        return Err(PolicyRefusal::NotAnEditor.into());
    }
    Ok(ops.actor_role(username).await?)
}

/// Whether `username` may change `other`'s rules.
pub(super) async fn may_edit_for<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &str,
    other: &str,
) -> Result<bool, NetworkError> {
    let role = match editing_role(kernel, username).await {
        Ok(role) => role,
        Err(Stop::Refused(_)) => return Ok(false),
        Err(Stop::Failed(e)) => return Err(e),
    };
    let people = [person(kernel, other).await?];
    let editor = editor(kernel, username, &role, &people).await?;
    Ok(editor
        .may_edit(&PolicySubject::Member(other.to_string()))
        .is_ok())
}

/// The editor `username` is, over the roles and `people` as they are now.
pub(super) async fn editor<'a, R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    username: &'a str,
    role: &'a RoleDefinition,
    people: &[Person],
) -> Result<Editor<'a>, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let table = backend.get_roles(WORKSPACE_ROOT_ID).await?;
    let roles: BTreeMap<String, u16> = table
        .roles
        .iter()
        .map(|role| (role.id.clone(), role.position))
        .collect();
    let position = |person: &Person| {
        let held = person.role.as_ref().and_then(|id| roles.get(id));
        held.copied().unwrap_or(0)
    };
    let members = people.iter().map(|p| (p.username.clone(), position(p)));
    Ok(Editor {
        username,
        role,
        members: members.collect(),
        roles,
    })
}
