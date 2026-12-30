//! # Async Command Processing
//!
//! This module provides the async command processing for AsyncWorkspaceServerKernel

use super::app_policy_people::{drop_rules_after, may_make_an_owner};
use crate::handlers::domain::async_ops::AsyncWorkspaceOperations;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::push_targets::{PushRequest, PushSubscriptionIn};
use crate::kernel::transaction::level_names::with_current_level_names;
use crate::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use citadel_logging::{debug, info, warn};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::structs::{Permission, WorkspaceMetadata};

/// Process a command asynchronously with a specific user context
///
/// The `requester_cid` is used to exclude the requester from broadcast messages
pub async fn process_command_with_user<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    command: &WorkspaceProtocolRequest,
    actor_user_id: &str,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    process_command_with_user_and_cid(kernel, command, actor_user_id, None).await
}

/// Process a command asynchronously with a specific user context and CID for broadcast exclusion
pub async fn process_command_with_user_and_cid<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    command: &WorkspaceProtocolRequest,
    actor_user_id: &str,
    requester_cid: Option<u64>,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let answer = process(kernel, command, actor_user_id, requester_cid).await;
    if may_make_an_owner(command) {
        drop_rules_after(kernel, actor_user_id).await;
    }
    answer
}

async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    command: &WorkspaceProtocolRequest,
    actor_user_id: &str,
    requester_cid: Option<u64>,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    debug!(target: "citadel", "Processing command: {command:?} for user: {actor_user_id}");

    match command {
        // Workspace Commands
        WorkspaceProtocolRequest::GetWorkspace { workspace_id } => {
            let target_id = workspace_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);
            debug!(target: "citadel", "GetWorkspace({}) for user: {}", target_id, actor_user_id);
            match kernel
                .domain_ops()
                .get_workspace(actor_user_id, target_id)
                .await
            {
                Ok(workspace) => {
                    debug!(target: "citadel", "Workspace found: {:?}", workspace.id);
                    Ok(WorkspaceProtocolResponse::Workspace(
                        super::server_identity::with_accepted_domains(kernel, workspace),
                    ))
                }
                Err(e) => {
                    let error_msg = e.to_string();
                    warn!(target: "citadel", "GetWorkspace error: {}", error_msg);
                    let failure = super::workspace_lookup::classify(&error_msg);
                    let response = super::workspace_lookup::response_for(
                        target_id == crate::WORKSPACE_ROOT_ID,
                        failure,
                        &error_msg,
                    );
                    info!(target: "citadel", "GetWorkspace failure {failure:?} -> {response:?}");
                    Ok(response)
                }
            }
        }

        WorkspaceProtocolRequest::ListWorkspaces => {
            debug!(target: "citadel", "ListWorkspaces for user: {}", actor_user_id);
            match kernel.domain_ops().list_workspaces(actor_user_id).await {
                Ok(workspaces) => {
                    debug!(target: "citadel", "Found {} accessible workspaces", workspaces.len());
                    let metadata: Vec<WorkspaceMetadata> =
                        workspaces.iter().map(WorkspaceMetadata::from).collect();
                    Ok(WorkspaceProtocolResponse::Workspaces(metadata))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to list workspaces: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::CreateWorkspace {
            name,
            description,
            metadata,
            workspace_master_password,
        } => {
            match kernel
                .domain_ops()
                .create_workspace(
                    actor_user_id,
                    name,
                    description,
                    metadata.clone(),
                    workspace_master_password.clone(),
                )
                .await
            {
                Ok(workspace) => Ok(WorkspaceProtocolResponse::Workspace(workspace)),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to create workspace: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateWorkspace {
            workspace_id,
            name,
            description,
            metadata,
            workspace_master_password,
        } => {
            let target_id = workspace_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);
            match kernel
                .domain_ops()
                .update_workspace(
                    actor_user_id,
                    target_id,
                    name.as_deref(),
                    description.as_deref(),
                    metadata.clone(),
                    workspace_master_password.clone(),
                )
                .await
            {
                Ok(workspace) => {
                    // Announced, like every other structural change.
                    //
                    // A rename or a description edit reached only the account
                    // that made it; everyone else went on showing the old name
                    // until they reloaded. The receiving half was already
                    // built -- `generated-variant-handlers` turns a `Workspace`
                    // response into `workspace:loaded`, which
                    // `useWorkspaceEventSetup` applies -- so this was a
                    // broadcast nobody sent, not a message nobody could read.
                    // Scoped to this workspace's members. The record carries the
                    // full member list, so sending it to every connected session
                    // discloses the membership of a workspace the recipient
                    // cannot read -- their GetWorkspace for it is refused and
                    // ListWorkspaces omits it.
                    kernel.broadcast_to_workspace(
                        WorkspaceProtocolResponse::Workspace(workspace.clone()),
                        requester_cid,
                        workspace.id.clone(),
                    );
                    Ok(WorkspaceProtocolResponse::Workspace(workspace))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update workspace: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateWorkspaceTheme {
            workspace_id,
            theme,
        } => {
            use citadel_workspace_types::structs::Permission;

            let target_id = workspace_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);

            // Gated on Permission::Themes rather than the master password: this
            // changes how the workspace looks, not what it is, so it must not
            // require the credential that also permits deleting it.
            let allowed = {
                use crate::handlers::domain::async_ops::AsyncPermissionOperations;
                kernel
                    .domain_operations
                    .check_entity_permission(actor_user_id, target_id, Permission::Themes)
                    .await
                    .unwrap_or(false)
            };

            if !allowed {
                return Ok(WorkspaceProtocolResponse::Error(
                    "Permission denied: Themes required".to_string(),
                ));
            }

            // Merge, do not replace: `metadata` is one JSON object that several
            // features share, and assigning over it erased the initialisation
            // marker, so an initialised workspace came back looking
            // unconfigured and the setup modal opened over a working workspace
            // and blocked every click behind its backdrop.
            let value: serde_json::Value = match serde_json::from_slice(theme) {
                Ok(value) => value,
                Err(e) => {
                    return Ok(WorkspaceProtocolResponse::Error(format!(
                        "Theme payload is not valid JSON: {}",
                        e
                    )))
                }
            };
            let patch_bytes = match serde_json::to_vec(&serde_json::json!({ "theme": value })) {
                Ok(bytes) => bytes,
                Err(e) => {
                    return Ok(WorkspaceProtocolResponse::Error(format!(
                        "Failed to encode theme patch: {}",
                        e
                    )))
                }
            };
            // The theme is what EVERY member sees; the shared helper saves both
            // copies and announces it to this workspace's members.
            super::workspace_record::mutate_workspace(
                kernel,
                target_id,
                requester_cid,
                "theme",
                |workspace| {
                    workspace.metadata =
                        crate::handlers::domain::server_ops::metadata_merge::merge_metadata_document(
                            &workspace.metadata,
                            &patch_bytes,
                        )?;
                    Ok(())
                },
            )
            .await
        }

        WorkspaceProtocolRequest::UpdateWorkspaceProfile {
            workspace_id,
            name,
            description,
            logo,
        } => {
            super::workspace_profile::update_workspace_profile(
                kernel,
                actor_user_id,
                requester_cid,
                super::workspace_profile::ProfileChange {
                    workspace_id: workspace_id.as_deref(),
                    name: name.as_deref(),
                    description: description.as_deref(),
                    logo: logo.as_ref(),
                },
            )
            .await
        }

        WorkspaceProtocolRequest::DeleteWorkspace {
            workspace_id,
            workspace_master_password,
        } => {
            let target_id = workspace_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);
            match kernel
                .domain_ops()
                .delete_workspace(actor_user_id, target_id, workspace_master_password.clone())
                .await
            {
                Ok(_) => Ok(WorkspaceProtocolResponse::Success(String::from(
                    "Workspace deleted successfully",
                ))),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to delete workspace: {}",
                    e
                ))),
            }
        }

        // Member Commands
        WorkspaceProtocolRequest::AddMember {
            user_id,
            domain_id,
            role,
            metadata: _,
        } => {
            use crate::handlers::domain::async_ops::AsyncUserManagementOperations;
            let domain_id = domain_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);
            let ops = kernel.domain_ops();
            let added = async {
                ops.ensure_may_add(actor_user_id, user_id, domain_id)
                    .await?;
                // What they are given is the present account's, which may not have connected yet.
                crate::kernel::registrations::settle(kernel, user_id).await?;
                ops.add_user_to_domain(actor_user_id, user_id, domain_id, role.clone())
                    .await
            };
            match added.await {
                Ok(_) => Ok(WorkspaceProtocolResponse::Success(
                    "Member added successfully".to_string(),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to add member: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::GetMember { user_id } => {
            // A `User` carries the role, the FULL per-domain permissions map and
            // the metadata, and this had no check at all — so any authenticated
            // account could enumerate every other account and read the entire
            // enforced permission state of the workspace. `GetUserPermissions`,
            // fifteen lines below, already gates exactly this data correctly;
            // the same rule applies here.
            {
                // ManageRoles: another member's whole record -- role and every
                // grant -- is what managing their role reads.
                let may_read_others = kernel
                    .domain_ops()
                    .holds_workspace_permission(actor_user_id, Permission::ManageRoles)
                    .await
                    .unwrap_or(false);
                if actor_user_id != user_id && !may_read_others {
                    return Ok(WorkspaceProtocolResponse::Error(
                        "Permission denied: Can only view your own member record without ManageRoles"
                            .to_string(),
                    ));
                }
            }

            // Get member returns the user if they exist
            match kernel
                .domain_operations
                .backend_tx_manager
                .get_user(user_id)
                .await
            {
                // Reached by the owner or an admin (checked above). An admin
                // reading someone else's record is still not sent a profile
                // that member hid from non-contacts.
                Ok(Some(user)) => {
                    use crate::kernel::profile_visibility::{hides_profile, user_for_viewer};
                    let contacts = if user.id != actor_user_id && hides_profile(&user) {
                        kernel
                            .domain_operations
                            .backend_tx_manager
                            .contacts_for_redaction(actor_user_id)
                            .await
                    } else {
                        Default::default()
                    };
                    Ok(WorkspaceProtocolResponse::Member(user_for_viewer(
                        user,
                        actor_user_id,
                        true,
                        &contacts,
                    )))
                }
                Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                    "Member not found".to_string(),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get member: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateMemberRole {
            user_id,
            role,
            metadata,
        } => {
            use crate::handlers::domain::async_ops::AsyncUserManagementOperations;
            match kernel
                .domain_ops()
                .update_workspace_member_role(
                    actor_user_id,
                    user_id,
                    role.clone(),
                    metadata.clone(),
                )
                .await
            {
                Ok(_) => {
                    // Broadcast, not just answered.
                    //
                    // Only the acting admin ever received this, and the client's
                    // permission-cache clear is gated on the payload naming the
                    // CURRENT user -- which it never is for the admin doing the
                    // demoting. So a demoted admin kept every gated control
                    // until a full reload, with the server refusing each use as
                    // a raw error toast, and a promoted member saw nothing new.
                    // The whole client-side role-changed pathway could only fire
                    // for an admin editing themselves.
                    //
                    // Built from the stored record, so it names the role the
                    // member now holds rather than the spelling the request used.
                    let notification = match role_update_notice(kernel, user_id).await {
                        Some(notification) => notification,
                        None => {
                            return Ok(WorkspaceProtocolResponse::Error(
                                "Failed to update member role: the member vanished".to_string(),
                            ))
                        }
                    };
                    // Scoped to workspace members. A named user's GLOBAL role went
                    // to every session on the box -- other workspaces included, and
                    // banned members too, since nothing closes their socket.
                    kernel.broadcast_to_workspace(
                        notification.clone(),
                        requester_cid,
                        crate::WORKSPACE_ROOT_ID.to_string(),
                    );
                    Ok(notification)
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update member role: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateMemberPermissions {
            user_id,
            domain_id,
            permissions,
            operation,
        } => {
            use crate::handlers::domain::async_ops::AsyncUserManagementOperations;
            match kernel
                .domain_ops()
                .update_member_permissions(
                    actor_user_id,
                    user_id,
                    domain_id,
                    permissions.clone(),
                    operation.clone(),
                )
                .await
            {
                Ok(_) => {
                    // Same reasoning as UpdateMemberRole above: the person whose
                    // permissions changed has to be told, and only the acting
                    // admin was. `Success` carries no user id, so the broadcast
                    // is the role-shaped notification with the member's CURRENT
                    // role -- what the client needs is "your permissions moved,
                    // drop your cache", and the role is how it identifies whose.
                    if let Some(notification) = role_update_notice(kernel, user_id).await {
                        // Same reasoning as the site above.
                        kernel.broadcast_to_workspace(
                            notification,
                            requester_cid,
                            crate::WORKSPACE_ROOT_ID.to_string(),
                        );
                    }
                    Ok(WorkspaceProtocolResponse::Success(
                        "Member permissions updated successfully".to_string(),
                    ))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update member permissions: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateUserProfile {
            name,
            avatar_data,
            email,
            title,
            show_profile_to_strangers,
            accepts_requests_from_strangers,
            shows_online_status,
            identity_binding,
        } => {
            use crate::handlers::domain::async_ops::AsyncUserManagementOperations;
            let identity_binding =
                match super::server_identity::binding_write(kernel, identity_binding.as_ref()) {
                    Ok(write) => write,
                    Err(e) => {
                        return Ok(WorkspaceProtocolResponse::Error(format!(
                            "Failed to update user profile: {e}"
                        )))
                    }
                };
            let update = crate::kernel::profile_update::ProfileUpdate {
                name: name.clone(),
                avatar_data: avatar_data.clone(),
                email: email.clone(),
                title: title.clone(),
                show_profile_to_strangers: *show_profile_to_strangers,
                accepts_requests_from_strangers: *accepts_requests_from_strangers,
                shows_online_status: *shows_online_status,
                identity_binding,
            };
            match kernel
                .domain_ops()
                .update_user_profile(actor_user_id, update)
                .await
            {
                Ok(user) => Ok(WorkspaceProtocolResponse::UserProfileUpdated(user)),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update user profile: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::RemoveMember { user_id, domain_id } => {
            use crate::handlers::domain::async_ops::AsyncUserManagementOperations;
            let domain_id = domain_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);

            match kernel
                .domain_ops()
                .remove_user_from_domain(actor_user_id, user_id, domain_id)
                .await
            {
                Ok(_) => {
                    if domain_id == crate::WORKSPACE_ROOT_ID {
                        // Out of the workspace, so never woken by it: an office or room removal
                        // leaves the account a member, and its targets with it.
                        crate::kernel::push_targets::forget_member(kernel.push_targets(), user_id)
                            .await;
                        crate::kernel::workspace_turn::advise_rotation(kernel).await?;
                    }
                    Ok(WorkspaceProtocolResponse::Success(
                        "Member removed successfully".to_string(),
                    ))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to remove member: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::Ban { user_id } => {
            super::bans::ban(kernel, actor_user_id, requester_cid, user_id).await
        }

        WorkspaceProtocolRequest::Unban { user_id } => {
            super::bans::unban(kernel, actor_user_id, requester_cid, user_id).await
        }

        WorkspaceProtocolRequest::ListBanned => {
            super::bans::list_banned(kernel, actor_user_id).await
        }

        WorkspaceProtocolRequest::ListMembers { domain_id } => {
            let target_id = domain_id.as_deref().unwrap_or(crate::WORKSPACE_ROOT_ID);

            // `domain_id` comes from the request and was trusted, with no check
            // that the caller belongs to it — so any authenticated account could
            // read the complete roster, roles and permission maps of every
            // office and room, including ones they were never added to.
            // Bound OUTSIDE the guard block: the redaction below needs it too,
            // and recomputing it there would let the two answers drift.
            //
            // ManageRoles: assigning roles and grants needs every roster and
            // every member's grants, so its holders see past membership and the
            // redaction both.
            let is_admin = kernel
                .domain_ops()
                .holds_workspace_permission(actor_user_id, Permission::ManageRoles)
                .await
                .unwrap_or(false);

            {
                use crate::handlers::domain::async_ops::AsyncPermissionOperations;
                // Membership alone was the whole non-admin gate, and membership
                // survives a ban: `update_workspace_member_role` sets the ROLE
                // and never touches `workspace.members`. A banned account went
                // on reading every User record — roles and full permission maps
                // — while `GetUserPermissions` reported it could view nothing.
                // Same propagation the node readers needed: `get_workspace`
                // learned to ask ViewContent and its siblings did not.
                // ViewMembers, not ViewContent: seeing who else is here is its own
                // permission (every role that can access a node holds it; a
                // banned account holds nothing).
                let may_view = kernel
                    .domain_ops()
                    .check_entity_permission(
                        actor_user_id,
                        target_id,
                        citadel_workspace_types::structs::Permission::ViewMembers,
                    )
                    .await
                    .unwrap_or(false);
                let is_member = kernel
                    .domain_ops()
                    .is_member_of_domain(actor_user_id, target_id)
                    .await
                    .unwrap_or(false);
                if !is_admin && !(is_member && may_view) {
                    return Ok(WorkspaceProtocolResponse::Error(
                        "Permission denied: not a member of this domain".to_string(),
                    ));
                }
            }

            // Everyone with access to the target, not only its own list: the
            // node's members, then each level above's (kernel/roster.rs).
            let backend = &kernel.domain_operations.backend_tx_manager;
            let is_workspace = matches!(backend.get_domain(target_id).await, Ok(Some(_)));
            let nodes = match backend.get_all_nodes_shared().await {
                Ok(nodes) => nodes,
                Err(err) => return Ok(WorkspaceProtocolResponse::Error(err.into_string())),
            };
            if !is_workspace && !nodes.contains_key(target_id) {
                return Ok(WorkspaceProtocolResponse::Error(
                    "Domain not found".to_string(),
                ));
            }
            let path: Vec<String> = if is_workspace {
                vec![target_id.to_string()]
            } else {
                crate::handlers::domain::tree_validator::TreeValidator::get_path_to_root(
                    &nodes, target_id,
                )
            };
            // An admin can switch the roster off for a node and everything
            // below it; whoever may switch it still sees it (members_visibility.rs).
            if super::members_visibility::hidden_on_path(&nodes, &path)
                && !kernel
                    .domain_operations
                    .holds_workspace_permission(
                        actor_user_id,
                        super::members_visibility::SWITCHES_ROSTER_VISIBILITY,
                    )
                    .await
                    .unwrap_or(false)
            {
                return Ok(WorkspaceProtocolResponse::MembersHidden {
                    domain_id: target_id.to_string(),
                });
            }
            let mut level_members: std::collections::HashMap<String, Vec<String>> =
                std::collections::HashMap::new();
            for level in &path {
                // A workspace level reads the `Workspace` record: the copy
                // `is_member_of_domain` enforces, so the listed and the enforced
                // rosters are the same list.
                if let Some(node) = nodes.get(level) {
                    level_members.insert(level.clone(), node.members.clone());
                } else if let Ok(Some(workspace)) = backend.get_workspace(level).await {
                    level_members.insert(level.clone(), workspace.members.clone());
                } else if let Ok(Some(domain)) = backend.get_domain(level).await {
                    level_members.insert(level.clone(), domain.members().clone());
                }
            }
            let roster = crate::kernel::roster::effective_roster(&path, |level| {
                level_members.get(level).cloned().unwrap_or_default()
            });

            // A ban sets the role and leaves the account in `workspace.members`,
            // so a listed id is not proof of access. Only people who can view
            // the target are on its roster.
            let mut member_ids: Vec<String> = Vec::new();
            let mut inherited_from: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            // An admin sees booking guests, to find and remove them, wherever they are listed.
            let live_guests = if is_admin {
                backend
                    .live_guest_users(super::telemetry::now_ms()?)
                    .await?
            } else {
                Default::default()
            };
            {
                use crate::handlers::domain::async_ops::AsyncPermissionOperations;
                for entry in roster {
                    let has_access = kernel
                        .domain_ops()
                        .check_entity_permission(
                            &entry.user_id,
                            target_id,
                            citadel_workspace_types::structs::Permission::ViewContent,
                        )
                        .await
                        .unwrap_or(false);
                    if !has_access && !live_guests.contains(&entry.user_id) {
                        continue;
                    }
                    if let Some(via) = entry.via {
                        inherited_from.insert(entry.user_id.clone(), via);
                    }
                    member_ids.push(entry.user_id);
                }
            }

            // Redacted for a non-admin caller.
            //
            // `GetMember`, two hundred lines above, restricts a single `User`
            // to self-or-admin with the reason written out: "a `User` carries
            // the role, the FULL per-domain permissions map and the metadata".
            // This returns the same struct for EVERY member, and its guards --
            // membership, ViewContent, not-banned -- are about who may see the
            // roster, not about how much of each record they may see. So the
            // rule GetMember enforces one record at a time was bypassed by
            // asking for all of them at once.
            //
            // The roster itself is not the secret: names and roles are what a
            // member list is for, and the UI renders both. The permissions map
            // is the enforced authorization state of the whole workspace and
            // does not belong in a list call. Metadata is filtered to the
            // profile a member was told other members can see (avatar, email,
            // job title; `profile_update::MEMBER_VISIBLE_KEYS`), and those three
            // are withheld from non-contacts -- admins included -- of a member
            // who hid them (`profile_visibility`).
            let mut stored = Vec::new();
            for user_id in member_ids {
                if let Ok(Some(user)) = kernel
                    .domain_operations
                    .backend_tx_manager
                    .get_user(&user_id)
                    .await
                {
                    stored.push(user);
                }
            }
            use crate::kernel::profile_visibility::{hides_profile, user_for_viewer};
            let contacts = if stored.iter().any(hides_profile) {
                kernel
                    .domain_operations
                    .backend_tx_manager
                    .contacts_for_redaction(actor_user_id)
                    .await
            } else {
                Default::default()
            };
            let users: Vec<citadel_workspace_types::structs::User> = stored
                .into_iter()
                .map(|user| user_for_viewer(user, actor_user_id, is_admin, &contacts))
                .collect();
            Ok(WorkspaceProtocolResponse::Members {
                // Echoed from the request, resolved the same way the lookup
                // above resolved it, so the answer says what it is about.
                domain_id: target_id.to_string(),
                guests: users
                    .iter()
                    .filter(|u| live_guests.contains(&u.id))
                    .map(|u| u.id.clone())
                    .collect(),
                members: users,
                inherited_from,
            })
        }

        WorkspaceProtocolRequest::GetUserPermissions { user_id, domain_id } => {
            use citadel_workspace_types::structs::Permission;

            // Check if requester has permission to view (must be admin or requesting own permissions)
            // ManageRoles: the permission editor reads another member's set.
            let may_read_others = kernel
                .domain_ops()
                .holds_workspace_permission(actor_user_id, Permission::ManageRoles)
                .await
                .unwrap_or(false);

            if actor_user_id != user_id && !may_read_others {
                return Ok(WorkspaceProtocolResponse::Error(
                    "Permission denied: Can only view own permissions without ManageRoles"
                        .to_string(),
                ));
            }

            // Get the user
            match kernel
                .domain_operations
                .backend_tx_manager
                .get_user(user_id)
                .await
            {
                Ok(Some(user)) => {
                    // Report what enforcement would actually allow, not the raw
                    // map.
                    //
                    // `user.get_permissions(domain_id)` is an EXACT-domain
                    // lookup: empty for any domain the user was never
                    // explicitly added to. `check_entity_permission` — the path
                    // that decides whether an operation is permitted — is
                    // admin short-circuit, then direct grant, then inheritance
                    // up the parent chain, which is the model CLAUDE.md
                    // describes as "Workspace -> Office -> Room".
                    //
                    // The two disagreed, and the UI believes this one. The
                    // workspace creator is added to WORKSPACE_ROOT_ID as Admin
                    // at initialisation, so `check_entity_permission` grants
                    // them EditMdx on every office — while this endpoint
                    // answered "0 permissions" for the same office, and the
                    // Edit button stayed disabled forever. Measured: disabled
                    // at 2s, 10s, 20s, 40s and 60s after load, on a freshly
                    // created workspace.
                    //
                    // Computed THROUGH check_entity_permission rather than by
                    // reimplementing the walk here, so this answer cannot drift
                    // from enforcement or report access that would then be
                    // refused. It widens nothing: every permission listed is
                    // one the server would already have honoured.
                    let permissions: Vec<Permission> = {
                        use crate::handlers::domain::async_ops::AsyncPermissionOperations;
                        // Permission::ALL_VARIANTS is the single source of truth for
                        // which permissions exist; enumerating it here means a new
                        // variant is reported without touching this file.
                        let mut granted = Vec::new();
                        for permission in Permission::ALL_VARIANTS {
                            if kernel
                                .domain_ops()
                                .check_entity_permission(user_id, domain_id, permission)
                                .await
                                .unwrap_or(false)
                            {
                                granted.push(permission);
                            }
                        }
                        granted
                    };

                    Ok(WorkspaceProtocolResponse::UserPermissions {
                        domain_id: domain_id.clone(),
                        user_id: user_id.clone(),
                        role_id: user
                            .role_id_in(crate::WORKSPACE_ROOT_ID)
                            .map(str::to_string),
                        permissions,
                    })
                }
                Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                    "User not found".to_string(),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get user: {}",
                    e
                ))),
            }
        }

        // Message command is not supported by server
        WorkspaceProtocolRequest::Message { .. } => Ok(WorkspaceProtocolResponse::Error(
            "Message command is not supported by server. Only peers may receive this type"
                .to_string(),
        )),

        // ========== Group Messaging Commands ==========
        WorkspaceProtocolRequest::SendGroupMessage {
            group_id,
            message_type,
            content,
            reply_to,
            mentions,
        } => {
            use crate::kernel::group_access::{authorize_group_write, GROUP_ACCESS_DENIED};
            let Some(node_id) = authorize_group_write(kernel, actor_user_id, group_id).await else {
                return Ok(WorkspaceProtocolResponse::Error(
                    GROUP_ACCESS_DENIED.to_string(),
                ));
            };

            if let Some(refusal) = super::group_message_shape::refusal(message_type) {
                return Ok(WorkspaceProtocolResponse::Error(refusal.to_string()));
            }
            use citadel_workspace_types::GroupMessage;
            use uuid::Uuid;
            let message_id = Uuid::new_v4().to_string();
            if let Some(refusal) = super::chat_attachment_shares::claim(
                kernel,
                &node_id,
                actor_user_id,
                message_type,
                &message_id,
            )
            .await?
            {
                return Ok(WorkspaceProtocolResponse::Error(refusal.to_string()));
            }

            // Get sender name from user
            let sender_name = match kernel
                .domain_operations
                .backend_tx_manager
                .get_user(actor_user_id)
                .await
            {
                Ok(Some(user)) => user.name,
                _ => actor_user_id.to_string(),
            };

            // Create the message
            let message = GroupMessage {
                id: message_id,
                group_id: group_id.clone(),
                sender_id: actor_user_id.to_string(),
                sender_name,
                message_type: message_type.clone(),
                content: content.clone(),
                timestamp: crate::platform::SystemTime::now()
                    .duration_since(crate::platform::UNIX_EPOCH)
                    .expect("system clock before unix epoch")
                    .as_millis() as u64,
                reply_to: reply_to.clone(),
                reply_count: 0,
                mentions: mentions.clone().unwrap_or_default(),
                edited_at: None,
                reactions: Vec::new(),
            };

            // Store the message
            match kernel
                .domain_operations
                .backend_tx_manager
                .store_group_message(message.clone())
                .await
            {
                Ok(_) => {
                    // Create the notification and broadcast to all connected clients
                    let notification = WorkspaceProtocolResponse::GroupMessageNotification {
                        group_id: group_id.clone(),
                        message: message.clone(),
                    };
                    // Group-scoped: a message in a private room used to be
                    // pushed to every connected session regardless of membership.
                    kernel.broadcast_to_group(
                        notification.clone(),
                        requester_cid,
                        group_id.clone(),
                    );
                    Ok(notification)
                }
                Err(e) => {
                    super::chat_attachment_shares::unclaim(
                        kernel,
                        &node_id,
                        message_type,
                        &message.id,
                    )
                    .await?;
                    Ok(WorkspaceProtocolResponse::Error(format!(
                        "Failed to send message: {}",
                        e
                    )))
                }
            }
        }

        WorkspaceProtocolRequest::EditGroupMessage {
            group_id,
            message_id,
            new_content,
        } => {
            use crate::kernel::group_access::{authorize_group_write, GROUP_ACCESS_DENIED};
            if authorize_group_write(kernel, actor_user_id, group_id)
                .await
                .is_none()
            {
                return Ok(WorkspaceProtocolResponse::Error(
                    GROUP_ACCESS_DENIED.to_string(),
                ));
            }

            // Get the original message to verify ownership
            match kernel
                .domain_operations
                .backend_tx_manager
                .get_group_message(group_id, message_id)
                .await
            {
                Ok(Some(msg)) => {
                    // The sender, or a moderator: BanUser is the moderation
                    // permission, and acting on someone else's message is
                    // moderating it.
                    let may_moderate = kernel
                        .domain_ops()
                        .holds_workspace_permission(actor_user_id, Permission::BanUser)
                        .await
                        .unwrap_or(false);
                    if !may_moderate
                        && !crate::kernel::registrations::wrote(kernel, actor_user_id, &msg).await?
                    {
                        return Ok(WorkspaceProtocolResponse::Error(
                            "Permission denied: Can only edit own messages".to_string(),
                        ));
                    }

                    let edited_at = crate::platform::SystemTime::now()
                        .duration_since(crate::platform::UNIX_EPOCH)
                        .expect("system clock before unix epoch")
                        .as_millis() as u64;

                    match kernel
                        .domain_operations
                        .backend_tx_manager
                        .update_group_message(group_id, message_id, new_content.clone(), edited_at)
                        .await
                    {
                        Ok(Some(_)) => {
                            let notification = WorkspaceProtocolResponse::GroupMessageEdited {
                                group_id: group_id.clone(),
                                message_id: message_id.clone(),
                                new_content: new_content.clone(),
                                edited_at,
                            };
                            // Group-scoped, like the send path above. The
                            // membership filter was added for SendGroupMessage
                            // and never copied here, so an edit -- which
                            // carries the full new_content -- fanned out to
                            // every connected session regardless of membership.
                            kernel.broadcast_to_group(
                                notification.clone(),
                                requester_cid,
                                group_id.clone(),
                            );
                            Ok(notification)
                        }
                        Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                            "Message not found".to_string(),
                        )),
                        Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                            "Failed to edit message: {}",
                            e
                        ))),
                    }
                }
                Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                    "Message not found".to_string(),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get message: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::DeleteGroupMessage {
            group_id,
            message_id,
        } => {
            use crate::kernel::group_access::{authorize_group_write, GROUP_ACCESS_DENIED};
            let Some(node_id) = authorize_group_write(kernel, actor_user_id, group_id).await else {
                return Ok(WorkspaceProtocolResponse::Error(
                    GROUP_ACCESS_DENIED.to_string(),
                ));
            };

            // Get the original message to verify ownership
            match kernel
                .domain_operations
                .backend_tx_manager
                .get_group_message(group_id, message_id)
                .await
            {
                Ok(Some(msg)) => {
                    // The sender, or a moderator: BanUser is the moderation
                    // permission, and acting on someone else's message is
                    // moderating it.
                    let may_moderate = kernel
                        .domain_ops()
                        .holds_workspace_permission(actor_user_id, Permission::BanUser)
                        .await
                        .unwrap_or(false);
                    if !may_moderate
                        && !crate::kernel::registrations::wrote(kernel, actor_user_id, &msg).await?
                    {
                        return Ok(WorkspaceProtocolResponse::Error(
                            "Permission denied: Can only delete own messages".to_string(),
                        ));
                    }

                    match kernel
                        .domain_operations
                        .backend_tx_manager
                        .delete_group_message(group_id, message_id)
                        .await
                    {
                        Ok(Some(_)) => {
                            super::chat_attachment_shares::release(
                                kernel,
                                &node_id,
                                &msg.message_type,
                                message_id,
                            )
                            .await?;
                            let notification = WorkspaceProtocolResponse::GroupMessageDeleted {
                                group_id: group_id.clone(),
                                message_id: message_id.clone(),
                                deleted_by: actor_user_id.to_string(),
                            };
                            // Group-scoped, like the send path above.
                            kernel.broadcast_to_group(
                                notification.clone(),
                                requester_cid,
                                group_id.clone(),
                            );
                            Ok(notification)
                        }
                        Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                            "Message not found".to_string(),
                        )),
                        Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                            "Failed to delete message: {}",
                            e
                        ))),
                    }
                }
                Ok(None) => Ok(WorkspaceProtocolResponse::Error(
                    "Message not found".to_string(),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get message: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::GetGroupMessages {
            group_id,
            before_timestamp,
            limit,
        } => {
            use crate::kernel::group_access::{authorize_group_read, GROUP_ACCESS_DENIED};
            if authorize_group_read(kernel, actor_user_id, group_id)
                .await
                .is_none()
            {
                return Ok(WorkspaceProtocolResponse::Error(
                    GROUP_ACCESS_DENIED.to_string(),
                ));
            }

            let limit = limit.unwrap_or(50).min(100); // Default 50, max 100

            let backend = &kernel.domain_operations.backend_tx_manager;
            let read = match backend
                .get_group_messages_paginated(group_id, *before_timestamp, limit)
                .await
            {
                Ok(page) => backend
                    .group_read_cursors(group_id)
                    .await
                    .map(|cursors| (page, cursors)),
                Err(e) => Err(e),
            };
            match read {
                Ok(((messages, has_more), read_cursors)) => {
                    Ok(WorkspaceProtocolResponse::GroupMessages {
                        group_id: group_id.clone(),
                        messages,
                        has_more,
                        read_cursors,
                    })
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get messages: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::ReactGroupMessage {
            group_id,
            message_id,
            emoji,
            on,
        } => {
            super::group_reactions::react(
                kernel,
                actor_user_id,
                requester_cid,
                group_id,
                message_id,
                emoji,
                *on,
            )
            .await
        }
        WorkspaceProtocolRequest::MarkGroupRead {
            group_id,
            upto_message_id,
        } => {
            super::group_read_cursors::mark_read(
                kernel,
                actor_user_id,
                requester_cid,
                group_id,
                upto_message_id,
            )
            .await
        }
        WorkspaceProtocolRequest::WithdrawGroupRead { group_id } => {
            super::group_read_cursors::withdraw_read(kernel, actor_user_id, requester_cid, group_id)
                .await
        }
        WorkspaceProtocolRequest::GroupTyping { group_id } => {
            super::group_typing::typing(kernel, actor_user_id, requester_cid, group_id).await
        }

        WorkspaceProtocolRequest::GetThreadMessages {
            group_id,
            parent_message_id,
        } => {
            use crate::kernel::group_access::{authorize_group_read, GROUP_ACCESS_DENIED};
            if authorize_group_read(kernel, actor_user_id, group_id)
                .await
                .is_none()
            {
                return Ok(WorkspaceProtocolResponse::Error(
                    GROUP_ACCESS_DENIED.to_string(),
                ));
            }

            match kernel
                .domain_operations
                .backend_tx_manager
                .get_thread_messages(group_id, parent_message_id)
                .await
            {
                Ok(messages) => Ok(WorkspaceProtocolResponse::GroupMessages {
                    group_id: group_id.clone(),
                    messages,
                    has_more: false, // Thread messages are always returned fully
                    // A thread is a filter of the channel; who has read how far is a fact of the
                    // channel, and a thread view does not show ticks.
                    read_cursors: Vec::new(),
                }),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get thread messages: {}",
                    e
                ))),
            }
        }

        // ========== Server Capabilities ==========
        WorkspaceProtocolRequest::GetServerCapabilities => {
            let config = kernel.file_transfer_config();
            let file_transfer_refusal = kernel.server_file_transfer_refusal();
            let revfs_storage_refusal = kernel.server_revfs_refusal();
            Ok(WorkspaceProtocolResponse::ServerCapabilities {
                allow_server_file_transfer: file_transfer_refusal.is_none(),
                file_transfer_refusal,
                allow_server_revfs_storage: revfs_storage_refusal.is_none(),
                revfs_storage_refusal,
                max_file_transfer_size_mb: config.max_file_transfer_size_mb,
                revfs_storage_quota_mb: config.revfs_storage_quota_mb,
                request_ids: Some(true),
                stores_home_page: Some(true),
                app_policy: Some(true),
            })
        }

        WorkspaceProtocolRequest::GetIceServers => Ok(kernel.ice_servers_for(actor_user_id).await),
        WorkspaceProtocolRequest::GetPushKey => {
            Ok(kernel.push_for(actor_user_id, PushRequest::Key).await)
        }
        WorkspaceProtocolRequest::RegisterPushTarget {
            device_id,
            endpoint,
            p256dh,
            auth,
            wake_key,
            device_certificate,
        } => {
            let sub = PushSubscriptionIn {
                device_id: device_id.clone(),
                endpoint: endpoint.clone(),
                p256dh: p256dh.clone(),
                auth: auth.clone(),
                wake_key: wake_key.clone(),
                device_certificate: device_certificate.clone(),
            };
            Ok(kernel
                .push_for(actor_user_id, PushRequest::Register(sub))
                .await)
        }
        WorkspaceProtocolRequest::UnregisterPushTarget { device_id } => {
            let device_id = device_id.clone();
            Ok(kernel
                .push_for(actor_user_id, PushRequest::Unregister { device_id })
                .await)
        }

        WorkspaceProtocolRequest::ServerIdentityChallenge(challenge) => Ok(
            super::server_identity::challenge(kernel, challenge, requester_cid),
        ),

        WorkspaceProtocolRequest::ClaimNewFeatures => {
            Ok(kernel.claim_new_features(requester_cid).await)
        }

        WorkspaceProtocolRequest::GetSignInSettings => {
            Ok(crate::kernel::sign_in::read(kernel.sign_in_settings()).await)
        }

        WorkspaceProtocolRequest::UpdateSignInSettings { settings } => {
            // EditWorkspaceConfig: who may sign in at all is the workspace's
            // configuration, as SetMembersVisible is.
            let may_configure = kernel
                .domain_operations
                .holds_workspace_permission(actor_user_id, Permission::EditWorkspaceConfig)
                .await?;
            Ok(
                crate::kernel::sign_in::update(kernel.sign_in_settings(), may_configure, *settings)
                    .await,
            )
        }

        WorkspaceProtocolRequest::OpenBillingPortal => {
            // EditWorkspaceConfig, asked of the session's own account: the plan is the
            // workspace's configuration, as its sign-in settings are. Nothing in the request
            // names a caller or a tenant.
            let may_configure = kernel
                .domain_operations
                .holds_workspace_permission(actor_user_id, Permission::EditWorkspaceConfig)
                .await?;
            Ok(crate::kernel::billing::open(kernel.billing_portal(), may_configure).await)
        }

        WorkspaceProtocolRequest::OpenUpgradeCheckout { plan } => {
            // The same admission as the portal: the plan is the workspace's configuration.
            let may_configure = kernel
                .domain_operations
                .holds_workspace_permission(actor_user_id, Permission::EditWorkspaceConfig)
                .await?;
            Ok(crate::kernel::billing::upgrade(
                kernel.billing_portal(),
                may_configure,
                plan.clone(),
            )
            .await)
        }

        // ========== Tree Node Operations (Generalized Hierarchy) ==========
        // These handlers support the generalized workspace tree structure
        // where any node can have child nodes of any type
        WorkspaceProtocolRequest::CreateNode {
            parent_id,
            entity_type,
            name,
            description,
            metadata,
        } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            match kernel
                .domain_ops()
                .create_node(
                    actor_user_id,
                    parent_id.as_deref(),
                    entity_type,
                    name,
                    description,
                    metadata.as_deref(),
                )
                .await
            {
                Ok(node) => {
                    // Everyone else has to learn the tree changed. Only
                    // NodeContentUpdated was ever broadcast, and the client calls
                    // listNodes exactly once, at login — so a room created here
                    // stayed invisible to every other user until they signed in
                    // again. The client handler for this variant already exists;
                    // it just never fired for anyone but the requester.
                    kernel.broadcast_to_node(
                        WorkspaceProtocolResponse::Node(node.clone()),
                        requester_cid,
                        node.id.clone(),
                    );
                    Ok(WorkspaceProtocolResponse::Node(node))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to create space: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::GetNode { node_id } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            match kernel.domain_ops().get_node(actor_user_id, node_id).await {
                Ok(node) => Ok(WorkspaceProtocolResponse::Node(node)),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get space: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateNode {
            node_id,
            name,
            description,
            mdx_content,
            rules,
            chat_enabled,
            is_default,
            metadata,
        } => {
            // The home's page is saved below, as any page is; its tabs are in the workspace record.
            if node_id == crate::WORKSPACE_ROOT_ID && mdx_content.is_none() {
                let other = crate::handlers::domain::node_ops::update_changes_structure(
                    name.as_deref(),
                    description.as_deref(),
                    rules.as_deref(),
                    *chat_enabled,
                    *is_default,
                );
                return super::home_tabs::update_home_tabs(
                    kernel,
                    actor_user_id,
                    requester_cid,
                    other,
                    metadata.as_deref(),
                )
                .await;
            }
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            use crate::platform::{SystemTime, UNIX_EPOCH};
            match kernel
                .domain_ops()
                .update_node(
                    actor_user_id,
                    node_id,
                    name.as_deref(),
                    description.as_deref(),
                    mdx_content.as_deref(),
                    rules.as_deref(),
                    *chat_enabled,
                    *is_default,
                    metadata.as_deref(),
                )
                .await
            {
                Ok(node) => {
                    if let Some(content) = mdx_content {
                        let timestamp = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs();

                        let broadcast_response = WorkspaceProtocolResponse::NodeContentUpdated {
                            node_id: node_id.clone(),
                            mdx_content: content.clone(),
                            // The same hash update_node just stored. Sending the
                            // content without it left every watcher verifying
                            // new content against the hash it already had.
                            mdx_content_hash: node.mdx_content_hash.clone(),
                            updated_by: actor_user_id.to_string(),
                            timestamp,
                        };

                        // Node-scoped: this carries the document body.
                        kernel.broadcast_to_node(
                            broadcast_response,
                            requester_cid,
                            node_id.clone(),
                        );
                        info!(
                            target: "citadel",
                            "[ASYNC_PROCESS_COMMAND] Broadcast NodeContentUpdated for node {}",
                            node_id
                        );

                        // Full ancestor path, not the bare name: a room lives at
                        // {office}/{room}/CONTENT.md, and writing it to
                        // {room}/CONTENT.md put the edit where the loader reads
                        // OFFICES from — losing the edit and inventing an office.
                        // The home has no directory of its own in that layout, so no file.
                        if node_id != crate::WORKSPACE_ROOT_ID {
                            let segments = kernel.content_path_segments(node_id).await;
                            if let Err(e) = kernel.persist_node_content_at(&segments, content).await
                            {
                                warn!(
                                    target: "citadel",
                                    "[ASYNC_PROCESS_COMMAND] Failed to persist node content: {}",
                                    e
                                );
                            }
                        }
                    }

                    // A rename (or any structural edit) is not a content update,
                    // so NodeContentUpdated above does not cover it — other
                    // users kept showing the old name until they signed in again.
                    // The same predicate the permission gate uses. These were
                    // two hand-maintained copies of one list, and `is_default`
                    // reached the gate and never reached here: setting which
                    // room a workspace opens on was written on the server and
                    // announced to nobody.
                    let changes_structure =
                        crate::handlers::domain::node_ops::update_changes_structure(
                            name.as_deref(),
                            description.as_deref(),
                            rules.as_deref(),
                            *chat_enabled,
                            *is_default,
                        );
                    if crate::handlers::domain::node_ops::update_announces_the_node(
                        changes_structure,
                        metadata.is_some(),
                    ) {
                        // Node-scoped, like the content update above: a structural edit
                        // carries the whole DomainNode, name, rules and all.
                        kernel.broadcast_to_node(
                            WorkspaceProtocolResponse::Node(node.clone()),
                            requester_cid,
                            node.id.clone(),
                        );
                    }

                    Ok(WorkspaceProtocolResponse::Node(node))
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update space: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::SetDefaultAppTabs { app_tabs } => {
            super::default_app_tabs::set_default_app_tabs(
                kernel,
                actor_user_id,
                requester_cid,
                app_tabs,
            )
            .await
        }

        WorkspaceProtocolRequest::SetMembersVisible { node_id, visible } => {
            super::members_visibility::set_members_visible(
                kernel,
                actor_user_id,
                requester_cid,
                node_id,
                *visible,
            )
            .await
        }

        WorkspaceProtocolRequest::Telemetry(request) => {
            super::telemetry::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::MessagingTrust(request) => {
            super::messaging_trust::process(kernel, actor_user_id, requester_cid, request).await
        }

        WorkspaceProtocolRequest::AdminRequests(request) => {
            super::admin_requests::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::Roles(request) => {
            super::roles::process(kernel, actor_user_id, requester_cid, request).await
        }

        WorkspaceProtocolRequest::Documents(request) => {
            super::documents::process(kernel, actor_user_id, requester_cid, request).await
        }

        WorkspaceProtocolRequest::ChatDocuments(request) => {
            super::documents::process_chat(kernel, actor_user_id, requester_cid, request).await
        }

        WorkspaceProtocolRequest::ChatAttachments(request) => {
            super::chat_attachments::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::DocumentPictures(request) => {
            super::document_pictures::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::SecureLinks(request) => {
            super::secure_links::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::WakeNotices(request) => {
            super::wake_notices::process(kernel, actor_user_id, requester_cid, request).await
        }

        WorkspaceProtocolRequest::Apps(request) => {
            super::apps::process(kernel, actor_user_id, requester_cid, request).await
        }

        // No connection facts on this path: consent is refused as stale (contract §2.3).
        WorkspaceProtocolRequest::ExternalApps(request) => {
            super::external_apps::process(kernel, actor_user_id, None, request).await
        }

        WorkspaceProtocolRequest::WorkspaceTurn(request) => {
            crate::kernel::workspace_turn::process(kernel, actor_user_id, request).await
        }

        WorkspaceProtocolRequest::Publishing(request) => {
            Ok(crate::kernel::publishing::process(kernel, actor_user_id, request).await)
        }

        WorkspaceProtocolRequest::DeleteNode { node_id, cascade } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            match kernel
                .domain_ops()
                .delete_node(actor_user_id, node_id, *cascade)
                .await
            {
                Ok(deleted_ids) => {
                    let response = WorkspaceProtocolResponse::NodeDeleted {
                        node_id: node_id.clone(),
                        children_deleted: deleted_ids
                            .into_iter()
                            .filter(|id| id != node_id)
                            .collect(),
                    };
                    // Without this, a deleted office stayed in every other
                    // user's sidebar and they kept opening and typing into it.
                    //
                    // Workspace-scoped, not node-scoped: the node is gone, so a
                    // node audience has nothing left to resolve a permission
                    // against. Structural churn still belongs to the members.
                    kernel.broadcast_to_workspace(
                        response.clone(),
                        requester_cid,
                        crate::WORKSPACE_ROOT_ID.to_string(),
                    );
                    Ok(response)
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to delete space: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::MoveNode {
            node_id,
            new_parent_id,
        } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            // Get the old parent before moving
            let old_parent_id = match kernel.domain_ops().get_node(actor_user_id, node_id).await {
                Ok(node) => node.parent_id,
                Err(_) => None,
            };
            match kernel
                .domain_ops()
                .move_node(actor_user_id, node_id, new_parent_id.as_deref())
                .await
            {
                Ok(node) => {
                    let response = WorkspaceProtocolResponse::NodeMoved {
                        node_id: node_id.clone(),
                        old_parent_id,
                        new_parent_id: node.parent_id,
                    };
                    // Workspace-scoped: the node has moved, so neither parent is
                    // a stable audience for it.
                    kernel.broadcast_to_workspace(
                        response.clone(),
                        requester_cid,
                        crate::WORKSPACE_ROOT_ID.to_string(),
                    );
                    Ok(response)
                }
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to move space: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::ListNodes {
            parent_id,
            depth,
            entity_types,
        } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            match kernel
                .domain_ops()
                .list_nodes(
                    actor_user_id,
                    parent_id.as_deref(),
                    *depth,
                    entity_types.as_deref(),
                )
                .await
            {
                Ok(nodes) => Ok(WorkspaceProtocolResponse::Nodes(nodes)),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to list spaces: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::GetTreeStructure { root_id, max_depth } => {
            use crate::handlers::domain::node_ops::AsyncNodeOperations;
            match kernel
                .domain_ops()
                .get_tree_structure(actor_user_id, root_id.as_deref(), *max_depth)
                .await
            {
                Ok(tree) => Ok(WorkspaceProtocolResponse::TreeStructure { root: tree }),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get tree structure: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::GetTreeSchema => {
            // Get the schema from backend, returning default if not set
            match kernel
                .domain_operations
                .backend_tx_manager
                .get_tree_schema_or_default()
                .await
            {
                Ok(schema) => Ok(WorkspaceProtocolResponse::TreeSchema(schema)),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to get tree schema: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::UpdateTreeSchema { schema } => {
            // EditTreeStructure: the schema is the tree's structure rules --
            // which levels exist and what may hold what.
            let may_edit_schema = kernel
                .domain_ops()
                .holds_workspace_permission(actor_user_id, Permission::EditTreeStructure)
                .await
                .unwrap_or(false);
            if !may_edit_schema {
                return Ok(WorkspaceProtocolResponse::Error(
                    "Permission denied: EditTreeStructure is required to update the tree schema"
                        .to_string(),
                ));
            }

            // The same lock CreateNodeType holds. This write is a blind
            // overwrite of a caller-supplied schema, so it does not race itself
            // -- but landing between that handler's read and its save would
            // discard this schema entirely.
            let _schema_guard = kernel
                .domain_operations
                .backend_tx_manager
                .lock_nodes()
                .await;

            match kernel
                .domain_operations
                .backend_tx_manager
                .save_tree_schema(schema)
                .await
            {
                // As the next reader will get it: a client that last read the old names sent them back.
                Ok(_) => Ok(WorkspaceProtocolResponse::TreeSchema(
                    with_current_level_names(schema.clone()),
                )),
                Err(e) => Ok(WorkspaceProtocolResponse::Error(format!(
                    "Failed to update tree schema: {}",
                    e
                ))),
            }
        }

        WorkspaceProtocolRequest::CreateNodeType {
            name,
            display_name,
            icon,
            allowed_parents,
        } => {
            use citadel_workspace_types::structs::CustomNodeType;

            // ManageNodeTypes, which the comment here always named while the
            // check asked for the Admin role instead.
            let may_manage_types = kernel
                .domain_ops()
                .holds_workspace_permission(actor_user_id, Permission::ManageNodeTypes)
                .await
                .unwrap_or(false);
            if !may_manage_types {
                return Ok(WorkspaceProtocolResponse::Error(
                    "Permission denied: ManageNodeTypes is required to create kinds of space"
                        .to_string(),
                ));
            }

            // Create the custom node type
            let node_type = CustomNodeType {
                name: name.clone(),
                display_name: display_name.clone(),
                icon: icon.clone(),
                allowed_parents: allowed_parents.clone(),
            };

            // Held across the read AND the save, like every other
            // read-modify-write in this file. Two CreateNodeType calls both read
            // the same schema, each appended its own nesting rules, and the
            // second save overwrote the first -- the earlier type's rules gone,
            // its caller told it succeeded. UpdateTreeSchema below takes the
            // same lock so a blind overwrite cannot land inside this window
            // either.
            let _schema_guard = kernel
                .domain_operations
                .backend_tx_manager
                .lock_nodes()
                .await;

            // For now, custom node types are stored in the tree schema's rules
            // Update the schema to include this new type
            let mut schema = kernel
                .domain_operations
                .backend_tx_manager
                .get_tree_schema_or_default()
                .await?;

            // Add nesting rules for this new type
            use citadel_workspace_types::structs::NestingRule;
            for parent_type in allowed_parents {
                // Find or create rule for each allowed parent
                if let Some(rule) = schema
                    .rules
                    .iter_mut()
                    .find(|r| &r.parent_type == parent_type)
                {
                    if !rule.allowed_child_types.contains(name) {
                        rule.allowed_child_types.push(name.clone());
                    }
                } else {
                    schema.rules.push(NestingRule {
                        parent_type: parent_type.clone(),
                        allowed_child_types: vec![name.clone()],
                    });
                }
            }

            // Save the updated schema
            kernel
                .domain_operations
                .backend_tx_manager
                .save_tree_schema(&schema)
                .await?;

            // Return the list of node types including the new one
            Ok(WorkspaceProtocolResponse::NodeTypes(vec![node_type]))
        }

        WorkspaceProtocolRequest::ListNodeTypes => {
            // Get the schema to extract node types
            let schema = kernel
                .domain_operations
                .backend_tx_manager
                .get_tree_schema_or_default()
                .await?;

            // Derive node types from the schema (SSOT) instead of hardcoding
            let node_types = schema.to_builtin_node_types();

            Ok(WorkspaceProtocolResponse::NodeTypes(node_types))
        }
    }
}

/// `MemberRoleUpdated` for `user_id` as stored now: the role id they hold, and its legacy enum
/// for clients that predate the table. None when the user no longer exists.
async fn role_update_notice<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Option<WorkspaceProtocolResponse> {
    let user = kernel.get_user(user_id).await.ok().flatten()?;
    Some(WorkspaceProtocolResponse::MemberRoleUpdated {
        user_id: user_id.to_string(),
        role_id: user
            .role_id_in(crate::WORKSPACE_ROOT_ID)
            .map(str::to_string),
    })
}
