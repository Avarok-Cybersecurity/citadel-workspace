//! # Command Processor Module
//!
//! This module provides the central command processing engine for the workspace server kernel.
//! It handles all incoming `WorkspaceProtocolRequest` commands and routes them to appropriate
//! domain operations, returning standardized `WorkspaceProtocolResponse` results.
//!
//! ## Architecture Overview
//!
//! ### Command Processing Pipeline
//! The command processor follows a structured pipeline:
//! 1. **Request Validation**: Validate incoming command structure and parameters
//! 2. **Permission Checking**: Verify user has required permissions for the operation
//! 3. **Domain Operation**: Execute the requested operation via domain operations
//! 4. **Response Formatting**: Convert results to standardized protocol responses
//! 5. **Error Handling**: Standardized error handling with logging and user-friendly messages
//!
//! ### Command Categories
//! - **Workspace Commands**: Core workspace lifecycle management (create, read, update, delete)
//! - **Node Commands**: Generic tree node CRUD (offices, rooms, custom types)
//! - **Member Commands**: User management and permission operations across all entity types
//!
//! ## Error Handling Strategy
//! All operations use a consistent error handling pattern that:
//! - Logs detailed error information for debugging
//! - Returns user-friendly error messages in protocol responses
//! - Maintains operation atomicity through proper transaction management
//! - Provides specific error context for different failure scenarios

// ═══════════════════════════════════════════════════════════════════════════════════
// SUBMODULE DECLARATIONS
// ═══════════════════════════════════════════════════════════════════════════════════

/// Async command processor
pub mod async_process_command;

mod chat_attachment_keep;
mod chat_attachment_shares;
mod chat_attachments;
mod document_pictures;
pub mod group_message_shape;
/// ReactGroupMessage: reactions stored on a node channel's messages.
pub mod group_reactions;
/// MarkGroupRead and WithdrawGroupRead: one read cursor per channel member, or none.
pub mod group_read_cursors;
/// GroupTyping: relayed to the channel, never stored.
pub mod group_typing;
mod upload_reservation;

/// What a failed workspace lookup means, decided from facts rather than prose.
pub mod workspace_lookup;

/// ServerIdentityChallenge, GetWorkspace's accepted domains, a binding write's context.
pub mod server_identity;

/// UpdateWorkspaceProfile: name, description and icon.
mod workspace_profile;

/// What a workspace icon may be.
pub mod workspace_logo;

/// The one read-modify-write for a stored workspace record.
pub(crate) mod workspace_record;

/// "Members can see each other": SetMembersVisible, and the rule ListMembers reads.
mod members_visibility;

/// The app tabs every node without a list of its own shows.
mod default_app_tabs;
/// Installing the first-party apps every workspace is provisioned with.
mod first_party_provisioning;
mod home_tabs;
pub use first_party_provisioning::PROVISIONING_INSTALLER;

/// Terms, consent and the Telemetry Service.
mod telemetry;

mod admin_requests;
/// Who connects without asking: the workspace's policy, a member's own, and the check.
mod messaging_trust;

/// The workspace's role table: list, create, edit, delete.
mod roles;

/// Banning and unbanning a member.
mod bans;

/// A document node's update log, snapshot and awareness relay.
mod documents;
/// pq-oauth requests over a member's session.
pub(crate) mod external_apps;
/// Secure links: create, list, delete, regenerate, extend, resolve.
mod secure_links;
mod wake_notices;
mod wake_notices_deliver;

/// A posted link's preview card: what it opens, for a member who may view it; writes nothing.
mod secure_links_preview;
/// Opening a secure link: the grant check and the one-time burn.
mod secure_links_resolve;

/// A secure link's owner listing, deleting, regenerating and extending it.
mod secure_links_owner;

/// `AppsRequest::AppPolicy`: the workspace's rules about apps.
mod app_policy;
mod app_policy_draft;
mod app_policy_editor;
mod app_policy_facts;
mod app_policy_known;
pub(crate) mod app_policy_people;
mod app_policy_read;
mod app_policy_save;
/// Citadel Apps: the registry, installs, their artifacts and the audit log.
mod apps;
/// `Call`: a running app's host call, re-checked, served from storage or server egress.
mod apps_ask_approvers;
mod apps_asks;
mod apps_audit;
pub(crate) mod apps_auto_update;
#[cfg(test)]
mod apps_auto_update_tests;
mod apps_call;
/// `storage.blob`, which `Call` serves.
mod apps_call_blob;
/// The storage backends `Call` serves.
mod apps_call_storage;
mod apps_call_storage_authored;
/// Storage writes, decided and made under `APPS_LOCK`.
mod apps_call_storage_write;
mod apps_consent;
/// The reads the apps decisions need, made before they decide, and what an install may do now.
pub mod apps_gather;
#[cfg(test)]
mod apps_gather_tests;
/// `SetGroupChatMember`: a group's installs follow who is in it.
mod apps_group_chat;
/// The kernel's own writes to a document's required-apps header.
mod apps_header;
/// `HostNetGrant`: what an install may reach from the member's machine.
mod apps_host_net_grant;
/// `AdvertiseService` and `IhttpSend`: internal HTTP relayed between sessions.
mod apps_ihttp;
/// `WithdrawService`, an install's relay state ending with its release or a member's access,
/// and what every relay request settles: audit lines and timed-out streams' cancels.
pub(crate) mod apps_ihttp_end;
/// The checks before a relayed stream opens.
mod apps_ihttp_open;
/// Which install an internal-HTTP request is for.
mod apps_ihttp_target;
/// `Install`.
mod apps_install;
/// `Uninstall` and `Rollback`.
mod apps_lifecycle;
/// The registry: listing, reading, publishing, uploading.
mod apps_listing;
/// What a member reads about the installs that concern them.
mod apps_member;
/// What the other members are told when an apps answer changed what they hold.
mod apps_notice;
/// Where a listing and its artifact come from.
mod apps_offer;
mod apps_peer;
mod apps_peer_topic;
mod apps_reviews;
mod apps_social;
mod apps_surfaces;
/// `Update` and `Consent`.
mod apps_update;
mod apps_updates;
/// `UploadArtifactChunk`.
mod apps_upload;
