//! # Async Workspace Server Kernel
//!
//! This module provides the async version of WorkspaceServerKernel that uses
//! the BackendTransactionManager for all persistence operations.

use crate::config::{FileTransferConfig, WorkspaceStructureConfig};
use crate::handlers::domain::server_ops::async_domain_server_ops::AsyncDomainServerOperations;
use crate::kernel::cid_attribution::ConnectedAccounts;
use crate::kernel::rate_limiter::{RateLimiter, DEFAULT_RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_REFILL};
use crate::kernel::transaction::BackendTransactionManager;
use crate::WorkspaceProtocolResponse;
use citadel_logging::{debug, error, info, warn};
use citadel_sdk::prelude::{NetworkError, NodeRemote, NodeResult, ObjectTransferStatus, Ratchet};
use citadel_workspace_types::server_feature_refusal::ServerFeatureRefusal;
use parking_lot::RwLock;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::broadcast;

pub use super::schema_version::CURRENT_SCHEMA_VERSION;

/// Reject a path segment supplied by an authenticated client before it
/// is joined onto the content base directory. Without this check, a
/// node/office/room name like `"../../etc/evil"` would let
/// `crate::platform::fs::write` escape the configured content tree and clobber
/// arbitrary files as the server process user.
///
/// Rules: a content segment is rejected if it
///   * is empty,
///   * is exactly `.` or `..` (current/parent dir traversal),
///   * contains a path separator (`/` or `\`) — either form is taken
///     as an attempt to climb the tree even on a Linux host, since
///     `Path::join` interprets a leading slash as an absolute root,
///   * contains a NUL byte (truncates filesystem syscalls), or
///   * starts with `.` (hidden / special directories like `.git`,
///     `.ssh`, `..`).
///
/// All real workspace/office/room names today are user-visible labels
/// that the UI should already prevent from containing these
/// characters — this is a belt-and-suspenders check at the persistence
/// boundary so a compromised or misbehaving client can't reach a
/// `crate::platform::fs::write` outside the content directory.
pub(crate) fn validate_content_segment(segment: &str) -> Result<(), NetworkError> {
    if segment.is_empty() {
        return Err(NetworkError::msg("Content segment cannot be empty"));
    }
    if segment == "." || segment == ".." {
        return Err(NetworkError::msg(format!(
            "Content segment '{segment}' is a directory traversal sentinel"
        )));
    }
    if segment.starts_with('.') {
        return Err(NetworkError::msg(format!(
            "Content segment '{segment}' must not start with '.'"
        )));
    }
    if segment.contains('/') || segment.contains('\\') || segment.contains('\0') {
        return Err(NetworkError::msg(format!(
            "Content segment '{segment}' contains a forbidden character"
        )));
    }
    // Defence in depth, and WINDOWS-ONLY in effect: ask the platform's parser
    // whether this is one ordinary component rather than trusting a character
    // list to be complete.
    //
    // `Path::join` REPLACES the base when handed something carrying a prefix or
    // a root, so a segment does not need a separator to escape. On Windows `C:`
    // has no separator, no NUL and no leading dot, so it passes every check
    // above and then discards the content root.
    //
    // No test on a Unix host can discriminate this line: there, any string
    // without a separator already parses as a single Normal component, which a
    // control confirmed — removing this check failed nothing locally. It is kept
    // because it is correct and free, not because it is covered here.
    let mut components = std::path::Path::new(segment).components();
    match (components.next(), components.next()) {
        (Some(std::path::Component::Normal(only)), None)
            if only == std::ffi::OsStr::new(segment) =>
        {
            Ok(())
        }
        _ => Err(NetworkError::msg(format!(
            "Content segment '{segment}' is not a single ordinary path component"
        ))),
    }
}

/// Who a broadcast is for.
///
/// Group chat used to go to `Everyone`: a message posted in a private room was
/// pushed to every connected session, whatever rooms they belonged to. The
/// audience is carried on the message so the per-connection forwarding loop —
/// the only place that knows which user it is writing to — can drop what that
/// user is not entitled to see.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BroadcastAudience {
    /// Every connected session (workspace-wide structure and status changes).
    Everyone,
    /// Only sessions whose user may view the node owning this chat channel.
    Group(String),
    /// Only sessions whose user may VIEW THIS NODE.
    ///
    /// Node content and node records went out as `Everyone`, so every connected socket
    /// received the full `mdx_content` of any document anyone saved — including a member who
    /// had just been removed, whose socket stays open, and (where one server holds several
    /// workspaces) sessions belonging to a different one. The pull path has always checked
    /// `ViewContent`; the push path never did.
    Node(String),
    /// Only sessions whose user is a MEMBER of this workspace.
    ///
    /// The reasoning written on `Node` above applied word for word to the
    /// workspace-shaped broadcast, and was not carried to it: `UpdateWorkspace`
    /// and `UpdateWorkspaceTheme` both sent the whole `Workspace` record —
    /// name, description, `owner_id` and the FULL MEMBER LIST — as `Everyone`.
    ///
    /// Where one server holds several workspaces, renaming one pushed its
    /// record to every session on the box, including users whose `GetWorkspace`
    /// for it is refused and whose `ListWorkspaces` omits it. A banned member
    /// keeps receiving it too, because nothing closes their socket.
    ///
    /// The pull path checks membership AND `ViewContent`
    /// (`async_domain_server_ops.rs`); this makes the push path check the same.
    Workspace(String),
    /// Only the one session with this CID: a frame the apps relay addresses to it.
    Session(u64),
    /// Only the sessions signed in as this user: an admin's "there is an ask to take" nudge.
    User(String),
}

/// Message for broadcasting workspace updates to connected clients
#[derive(Clone, Debug)]
pub struct BroadcastMessage {
    /// The response to broadcast
    pub response: WorkspaceProtocolResponse,
    /// The CID to exclude from the broadcast (the originator)
    pub exclude_cid: Option<u64>,
    /// Which connections may receive it
    pub audience: BroadcastAudience,
}

/// Async version of WorkspaceServerKernel that uses backend persistence
pub struct AsyncWorkspaceServerKernel<R: Ratchet> {
    /// Network node remote for handling connections
    pub node_remote: Arc<RwLock<Option<NodeRemote<R>>>>,
    /// Async domain operations handler
    pub domain_operations: AsyncDomainServerOperations<R>,
    /// Workspace password (stored temporarily for on_start)
    workspace_password: Option<String>,
    /// Workspace structure config (stored temporarily for on_start)
    workspace_structure: Option<(WorkspaceStructureConfig, Option<PathBuf>)>,
    /// The configured root workspace name (`ServerConfig::workspace_name`), or none for the default
    workspace_name: Option<String>,
    /// Whether telemetry consent needs the Avarok platform terms accepted
    /// (`ServerConfig::require_platform_terms`). `None` until the bootstrap sets it: the
    /// Telemetry Service refuses to answer rather than guess which terms its users were shown.
    platform_terms_required: Option<bool>,
    /// The Documents relay (`ServerConfig::documents`). `None` until the bootstrap sets it: every
    /// documents request is then refused rather than served under limits nobody chose.
    documents: Option<crate::kernel::documents::DocumentsRelay>,
    /// Broadcast channel for sending updates to all connected clients
    broadcast_tx: broadcast::Sender<BroadcastMessage>,
    /// File transfer configuration
    file_transfer_config: FileTransferConfig,
    /// Per-CID token-bucket rate limiter shared across all connection
    /// tasks. The shared map is what makes the limit per-CID rather than
    /// per-connection - opening multiple connections from the same
    /// account no longer multiplies the budget.
    rate_limiter: RateLimiter,
    /// How often read cursors and typing notices pass, shared across clones like the rate limiter.
    pub(crate) group_chat_gates: crate::kernel::group_chat_gates::GroupChatGates,
    /// Which account each live connection belongs to, keyed by session CID.
    /// Shared across clones, like the rate limiter. See `cid_attribution`.
    pub(crate) connected_users: ConnectedAccounts,
    /// Whether the first account to CONNECT is made the Owner.
    ///
    /// False unless the operator asks for it by name. See
    /// `crate::resolve_first_connect_admin` for the reasoning; in short, on a
    /// reachable deployment the promotion handed the workspace to whoever
    /// registered first.
    first_connect_admin: bool,
    /// What mints relay credentials for `GetIceServers`: the host's, or none.
    ice_servers: crate::kernel::ice_servers::IceServerSourceHandle,
    /// Where the workspace's sign-in settings live: the host's store, or none.
    sign_in_settings: crate::kernel::sign_in::SignInSettingsHandle,
    /// What opens the workspace's billing portal: the host's, or none (a self-hosted server).
    billing_portal: crate::kernel::billing::BillingPortalHandle,
    /// This workspace's public addresses: the host's, or none (a self-hosted server).
    deploy_io: crate::kernel::deployment::DeployIoHandle,
    /// Where members' devices register to be woken by push: the host's, or none.
    push_targets: crate::kernel::push_targets::PushTargetHostHandle,
    /// The mailbox, directory and forwarding on members' sessions; none answers them `Unavailable`.
    mailbox: Option<crate::kernel::mailbox::KernelMailbox>,
    /// `[wake]`: how long a notice's link lives and how often notices may be sent, or none, in
    /// which case no notice and no wake link is made.
    wake_policy: Option<crate::kernel::wake_notices::config::WakePolicy>,
    /// Delivers signed wake notices: the host's, or none, which sends none.
    wake_sender: crate::kernel::wake_notices::sender::WakeNoticeSenderHandle,
    /// Where a registration's wake key is checked against: the account store the node keeps.
    published_identities: crate::kernel::push_wake_keys::PublishedIdentitiesHandle,
    /// Told when an admin changes the support grant: the host's mirror of it, or none.
    support_grants: crate::kernel::telemetry::SupportGrantObserverHandle,
    /// Where agents' TURN usage reports go: the host's relay quota, or none, which meters none.
    turn_usage: crate::kernel::telemetry::TurnUsageSinkHandle,
    /// How many secure links members may hold: the host's answer, or none, which makes none.
    link_quota: crate::kernel::secure_links::quota::LinkQuotaSourceHandle,
    /// How many chat documents the workspace may hold: the host's answer, or none, which makes none.
    chat_document_limit: crate::kernel::chat_document_limit::ChatDocumentLimitSourceHandle,
    /// What a node's chat keeps: the host's settings, or none, which keeps no file.
    chat_attachment_limits: Option<crate::kernel::chat_attachments::ChatAttachmentLimits>,
    /// What fetches app artifacts by URL: the host's, or none, which fetches nothing.
    artifact_fetcher: crate::kernel::apps::fetcher::ArtifactFetcherHandle,
    /// Apps' server egress (`net.server`): the host's fetcher, or none, which reaches nothing.
    server_egress: crate::kernel::apps::egress::ServerEgressHandle,
    /// The internal-HTTP relay's advertisements and streams, shared across clones.
    apps_relay: crate::kernel::apps::ihttp_relay::RelayHandle,
    /// Where apps' egress and relay bytes are reported: the host's meter, or none, which meters
    /// none.
    usage_meter: Option<crate::kernel::apps::usage_meter::UsageMeterHandle>,
    /// What app storage reads the tenant's entitlement from: the node's backend, or none, which
    /// refuses every app storage write.
    storage_entitlement: Option<crate::kernel::apps::storage_entitlement::StorageEntitlement>,
    /// The server's `[identity]` and key: none until the bootstrap installs them, and then the
    /// identity challenge is refused and no binding or domain name is accepted.
    server_identity: crate::kernel::server_identity::ServerIdentityHandle,
    /// Each account's last shown "What's new" version, shared across clones.
    new_features: crate::kernel::new_features::NewFeaturesLedger,
    /// What members' `Hello`s say about VPN, and the advertised list sent to them.
    #[cfg(feature = "vpn")]
    vpn_advertiser: crate::kernel::workspace_vpn::issuer::VpnAdvertiser,
    /// The members the server serves as a VPN exit.
    #[cfg(feature = "vpn")]
    vpn_exit: crate::kernel::workspace_vpn::exit::ServerExit,
}

/// Ends a connection's relayed streams and advertisements with its attribution.
///
/// Only when this is its CID's last live connection: a replaced connection
/// ending late, or one device of several signing out, must not close the
/// streams of the connections that remain.
struct SessionRelay {
    attribution: crate::kernel::cid_attribution::CidAttribution,
    apps_relay: crate::kernel::apps::ihttp_relay::RelayHandle,
    cid: u64,
}

impl Drop for SessionRelay {
    fn drop(&mut self) {
        if !self.attribution.is_last() {
            return;
        }
        let closed =
            super::command_processor::apps_ihttp_end::end_session_relay(&self.apps_relay, self.cid);
        if closed > 0 {
            info!(target: "citadel", "[APPS] Session {} ended with {closed} relayed stream(s) open", self.cid);
        }
    }
}

// Placeholder for entities that don't have an owner yet.
// The first user to provide the master password via UpdateWorkspace becomes the owner.
pub const UNASSIGNED_OWNER: &str = "";

impl<R: Ratchet> Clone for AsyncWorkspaceServerKernel<R> {
    fn clone(&self) -> Self {
        Self {
            node_remote: self.node_remote.clone(),
            domain_operations: self.domain_operations.clone(),
            workspace_password: self.workspace_password.clone(),
            workspace_structure: self.workspace_structure.clone(),
            workspace_name: self.workspace_name.clone(),
            platform_terms_required: self.platform_terms_required,
            documents: self.documents.clone(),
            broadcast_tx: self.broadcast_tx.clone(),
            file_transfer_config: self.file_transfer_config.clone(),
            first_connect_admin: self.first_connect_admin,
            ice_servers: self.ice_servers.clone(),
            sign_in_settings: self.sign_in_settings.clone(),
            billing_portal: self.billing_portal.clone(),
            deploy_io: self.deploy_io.clone(),
            push_targets: self.push_targets.clone(),
            mailbox: self.mailbox.clone(),
            wake_policy: self.wake_policy,
            wake_sender: self.wake_sender.clone(),
            published_identities: self.published_identities.clone(),
            support_grants: self.support_grants.clone(),
            turn_usage: self.turn_usage.clone(),
            link_quota: self.link_quota.clone(),
            chat_document_limit: self.chat_document_limit.clone(),
            chat_attachment_limits: self.chat_attachment_limits,
            artifact_fetcher: self.artifact_fetcher.clone(),
            server_egress: self.server_egress.clone(),
            apps_relay: self.apps_relay.clone(),
            usage_meter: self.usage_meter.clone(),
            storage_entitlement: self.storage_entitlement.clone(),
            server_identity: self.server_identity.clone(),
            new_features: self.new_features.clone(),
            #[cfg(feature = "vpn")]
            vpn_advertiser: self.vpn_advertiser.clone(),
            #[cfg(feature = "vpn")]
            vpn_exit: self.vpn_exit.clone(),
            // RateLimiter::Clone shares the same Arc<Mutex<HashMap>>,
            // which is exactly what we want: every clone of the kernel
            // sees the same per-CID buckets.
            rate_limiter: self.rate_limiter.clone(),
            group_chat_gates: self.group_chat_gates.clone(),
            connected_users: self.connected_users.clone(),
        }
    }
}

impl<R: Ratchet + Send + Sync + 'static> AsyncWorkspaceServerKernel<R> {
    /// Create a new AsyncWorkspaceServerKernel with backend persistence
    pub fn new(node_remote: Option<NodeRemote<R>>) -> Self {
        info!(target: "citadel", "Creating AsyncWorkspaceServerKernel with backend persistence");

        let node_remote_arc = Arc::new(RwLock::new(node_remote));

        // Create BackendTransactionManager
        let backend_tx_manager = Arc::new(BackendTransactionManager::new());

        // Set node remote in backend tx manager if available
        if let Some(nr) = node_remote_arc.read().clone() {
            backend_tx_manager.set_node_remote(nr);
        }

        // Create async domain operations with backend
        let published_identities: crate::kernel::push_wake_keys::PublishedIdentitiesHandle =
            backend_tx_manager.clone();
        let domain_operations =
            AsyncDomainServerOperations::new(backend_tx_manager, node_remote_arc.clone());

        // Create broadcast channel with capacity for 100 messages
        let (broadcast_tx, _) = broadcast::channel(100);

        Self {
            node_remote: node_remote_arc,
            domain_operations,
            workspace_password: None,
            workspace_structure: None,
            workspace_name: None,
            platform_terms_required: None,
            documents: None,
            broadcast_tx,
            file_transfer_config: FileTransferConfig::default(),
            rate_limiter: RateLimiter::new(DEFAULT_RATE_LIMIT_MAX, DEFAULT_RATE_LIMIT_REFILL),
            group_chat_gates: crate::kernel::group_chat_gates::GroupChatGates::default(),
            connected_users: ConnectedAccounts::default(),
            first_connect_admin: false,
            ice_servers: None,
            sign_in_settings: None,
            billing_portal: None,
            deploy_io: None,
            push_targets: None,
            mailbox: None,
            wake_policy: None,
            wake_sender: None,
            published_identities,
            support_grants: None,
            turn_usage: None,
            link_quota: None,
            chat_document_limit: None,
            chat_attachment_limits: None,
            artifact_fetcher: None,
            server_egress: None,
            apps_relay: Default::default(),
            usage_meter: None,
            storage_entitlement: None,
            server_identity: None,
            new_features: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_advertiser: Default::default(),
            #[cfg(feature = "vpn")]
            vpn_exit: Default::default(),
        }
    }

    /// The answer to `ClaimNewFeatures` from session `requester_cid`.
    pub(crate) async fn claim_new_features(
        &self,
        requester_cid: Option<u64>,
    ) -> crate::WorkspaceProtocolResponse {
        crate::kernel::new_features::answer(
            &self.new_features,
            &*self.domain_operations.backend_tx_manager,
            requester_cid,
            citadel_workspace_types::new_features::NEW_FEATURES_VERSION,
        )
        .await
    }

    /// Set by the server bootstrap from the node's backend (`StorageEntitlement::of`).
    pub fn set_storage_entitlement(
        &mut self,
        entitlement: Option<crate::kernel::apps::storage_entitlement::StorageEntitlement>,
    ) {
        self.storage_entitlement = entitlement;
    }

    pub(crate) fn storage_entitlement(
        &self,
    ) -> Option<&crate::kernel::apps::storage_entitlement::StorageEntitlement> {
        self.storage_entitlement.as_ref()
    }

    /// Set by the server bootstrap: the host's usage meter for apps, or none.
    pub fn set_usage_meter(
        &mut self,
        meter: Option<crate::kernel::apps::usage_meter::UsageMeterHandle>,
    ) {
        self.usage_meter = meter;
    }

    pub(crate) fn meter(
        &self,
        cid: Option<u64>,
        usage: crate::kernel::apps::usage_meter::Usage,
        bytes: u64,
    ) {
        if let Some(meter) = &self.usage_meter {
            meter.add(cid, usage, bytes);
        }
    }

    /// Set by the server bootstrap: the host's server egress for apps, or none, in which case
    /// every `net.server` call is answered unavailable.
    pub fn set_server_egress(&mut self, egress: crate::kernel::apps::egress::ServerEgressHandle) {
        self.server_egress = egress;
    }

    pub fn server_egress(&self) -> &crate::kernel::apps::egress::ServerEgressHandle {
        &self.server_egress
    }

    pub(crate) fn apps_relay(&self) -> &crate::kernel::apps::ihttp_relay::RelayHandle {
        &self.apps_relay
    }

    /// Set by the server bootstrap: the host's artifact fetcher, or none, in which case an app
    /// is installed or published only from an artifact the server already holds or was sent.
    pub fn set_artifact_fetcher(
        &mut self,
        fetcher: crate::kernel::apps::fetcher::ArtifactFetcherHandle,
    ) {
        self.artifact_fetcher = fetcher;
    }

    pub fn artifact_fetcher(&self) -> &crate::kernel::apps::fetcher::ArtifactFetcherHandle {
        &self.artifact_fetcher
    }

    /// Set by the server bootstrap from `[wake]`, which every server must have.
    pub fn set_wake_policy(&mut self, policy: crate::kernel::wake_notices::config::WakePolicy) {
        self.wake_policy = Some(policy);
    }

    pub fn wake_policy(&self) -> Option<&crate::kernel::wake_notices::config::WakePolicy> {
        self.wake_policy.as_ref()
    }

    /// Set by a host that delivers wake notices; without one, none is sent.
    pub fn set_wake_sender(
        &mut self,
        sender: crate::kernel::wake_notices::sender::WakeNoticeSenderHandle,
    ) {
        self.wake_sender = sender;
    }

    pub fn wake_sender(&self) -> &crate::kernel::wake_notices::sender::WakeNoticeSenderHandle {
        &self.wake_sender
    }

    /// Set by the server bootstrap: the host's secure-link limits, or none, in which case no
    /// secure link can be made or listed.
    pub fn set_link_quota_source(
        &mut self,
        source: crate::kernel::secure_links::quota::LinkQuotaSourceHandle,
    ) {
        self.link_quota = source;
    }

    pub fn link_quota_source(&self) -> &crate::kernel::secure_links::quota::LinkQuotaSourceHandle {
        &self.link_quota
    }

    /// Set by the server bootstrap: the host's chat-document limit, or none, in which case no
    /// new chat document can be made.
    pub fn set_chat_document_limit_source(
        &mut self,
        source: crate::kernel::chat_document_limit::ChatDocumentLimitSourceHandle,
    ) {
        self.chat_document_limit = source;
    }

    pub fn chat_document_limit_source(
        &self,
    ) -> &crate::kernel::chat_document_limit::ChatDocumentLimitSourceHandle {
        &self.chat_document_limit
    }

    /// Set by the server bootstrap: what a node's chat keeps, or none, in which case no chat file
    /// is kept. There are no default limits.
    pub fn set_chat_attachment_limits(
        &mut self,
        limits: Option<crate::kernel::chat_attachments::ChatAttachmentLimits>,
    ) {
        self.chat_attachment_limits = limits;
    }

    pub fn chat_attachment_limits(
        &self,
    ) -> Option<crate::kernel::chat_attachments::ChatAttachmentLimits> {
        self.chat_attachment_limits
    }

    /// Set by the server bootstrap: what to tell when the support grant changes, or none.
    pub fn set_support_grant_observer(
        &mut self,
        observer: crate::kernel::telemetry::SupportGrantObserverHandle,
    ) {
        self.support_grants = observer;
    }

    pub fn support_grant_observer(&self) -> &crate::kernel::telemetry::SupportGrantObserverHandle {
        &self.support_grants
    }

    /// Set by the server bootstrap: where agents' TURN usage reports go, or none.
    pub fn set_turn_usage_sink(&mut self, sink: crate::kernel::telemetry::TurnUsageSinkHandle) {
        self.turn_usage = sink;
    }

    pub fn turn_usage_sink(&self) -> &crate::kernel::telemetry::TurnUsageSinkHandle {
        &self.turn_usage
    }

    /// Set by the server bootstrap: the host's sign-in settings store, or none, in which case
    /// both sign-in settings requests answer that this server has no such settings.
    pub fn set_sign_in_settings(&mut self, store: crate::kernel::sign_in::SignInSettingsHandle) {
        self.sign_in_settings = store;
    }

    pub fn sign_in_settings(&self) -> &crate::kernel::sign_in::SignInSettingsHandle {
        &self.sign_in_settings
    }

    /// Set by a hosted server's bootstrap: the host that opens the billing portal, or none, in
    /// which case `OpenBillingPortal` answers that this server has none.
    pub fn set_billing_portal(&mut self, host: crate::kernel::billing::BillingPortalHandle) {
        self.billing_portal = host;
    }

    /// Set by a hosted server's bootstrap: the way to this workspace's public addresses, or none,
    /// in which case drafts can be saved and nothing can be published.
    pub fn set_deploy_io(&mut self, io: crate::kernel::deployment::DeployIoHandle) {
        self.deploy_io = io;
    }

    /// Set by a host that can push (a Durable Object); without one, push requests answer
    /// `PushUnavailable`.
    pub fn set_push_targets(&mut self, host: crate::kernel::push_targets::PushTargetHostHandle) {
        self.push_targets = host;
    }

    /// Set by every server that starts (native or hosted), from its required `[mailbox]`.
    pub fn set_mailbox(&mut self, mailbox: crate::kernel::mailbox::KernelMailbox) {
        self.mailbox = Some(mailbox);
    }

    pub fn mailbox(&self) -> Option<&crate::kernel::mailbox::KernelMailbox> {
        self.mailbox.as_ref()
    }

    /// Replaces where push registration reads accounts' published identities (the account store).
    pub fn set_published_identities(
        &mut self,
        source: crate::kernel::push_wake_keys::PublishedIdentitiesHandle,
    ) {
        self.published_identities = source;
    }

    /// Where accounts' published identities are read, for the mailbox's key check.
    pub fn published_identities(&self) -> crate::kernel::push_wake_keys::PublishedIdentitiesHandle {
        self.published_identities.clone()
    }

    /// A push request from `user_id`: answered for a member, through the host's targets. A
    /// registration's wake key must be certified by the account's published identity.
    pub async fn push_for(
        &self,
        user_id: &str,
        request: crate::kernel::push_targets::PushRequest,
    ) -> WorkspaceProtocolResponse {
        use crate::kernel::push_targets::{answer, may_register_push, PushRequest};
        let role = match self.workspace_role_of(user_id).await {
            Ok(role) => role,
            Err(e) => return WorkspaceProtocolResponse::Error(e),
        };
        let published = match &request {
            PushRequest::Register(_) => match self
                .published_identities
                .published(citadel_types::user::username_to_cid(user_id))
                .await
            {
                Ok(published) => published,
                Err(e) => return WorkspaceProtocolResponse::Error(e),
            },
            PushRequest::Key | PushRequest::Unregister { .. } => None,
        };
        let wake_key = self.server_identity.as_ref().map(|identity| {
            citadel_identity::base64url_encode(&identity.wake_key().verifying_key())
        });
        answer(
            &self.push_targets,
            may_register_push(role.as_ref()),
            user_id,
            request,
            published.as_ref(),
            wake_key.as_deref(),
        )
        .await
    }

    /// The account revoked `revoked.devices`: their push targets go, so nobody is woken through a
    /// device the account no longer vouches for. A target the host could not remove is logged.
    async fn forget_revoked_devices(
        &self,
        revoked: citadel_sdk::prelude::DevicesRevoked,
    ) -> Result<(), NetworkError> {
        let Some(remote) = self.node_remote.read().clone() else {
            return Err(NetworkError::msg(
                "a revocation arrived before this server was running, so its account has no name yet",
            ));
        };
        let user_id = remote
            .account_manager()
            .get_username_by_cid(revoked.cid)
            .await?
            .ok_or_else(|| NetworkError::msg(format!("no account has cid {}", revoked.cid)))?;
        let failed = crate::kernel::push_wake_keys::forget_revoked(
            &self.push_targets,
            &user_id,
            &revoked.devices,
        )
        .await;
        for (device, why) in failed {
            citadel_logging::error!(target: "citadel", "the revoked device {device} of {user_id} keeps its push target: {why}");
        }
        Ok(())
    }

    /// Where members' devices register to be woken: the host's, or none.
    pub(crate) fn push_targets(&self) -> &crate::kernel::push_targets::PushTargetHostHandle {
        &self.push_targets
    }

    pub fn billing_portal(&self) -> &crate::kernel::billing::BillingPortalHandle {
        &self.billing_portal
    }

    pub fn deploy_io(&self) -> &crate::kernel::deployment::DeployIoHandle {
        &self.deploy_io
    }

    /// Set by the server bootstrap from `[identity]` and the server key.
    pub fn set_server_identity(
        &mut self,
        identity: crate::kernel::server_identity::ServerIdentityHandle,
    ) {
        self.server_identity = identity;
    }

    pub fn server_identity(&self) -> &crate::kernel::server_identity::ServerIdentityHandle {
        &self.server_identity
    }

    #[cfg(feature = "vpn")]
    pub fn vpn_exit(&self) -> &crate::kernel::workspace_vpn::exit::ServerExit {
        &self.vpn_exit
    }

    #[cfg(feature = "vpn")]
    pub(crate) fn vpn_advertiser(&self) -> &crate::kernel::workspace_vpn::issuer::VpnAdvertiser {
        &self.vpn_advertiser
    }

    /// The node's VPN switch (`NodeBuilder::vpn_policy`), which the workspace admin's "Allow VPN
    /// through Citadel relays" sets: it shapes the path policy clients are sent. Before the node
    /// is built.
    #[cfg(feature = "vpn")]
    pub fn set_vpn_policy(&self, policy: citadel_sdk::prelude::ServerVpnPolicy) {
        self.vpn_advertiser.set_policy(policy);
    }

    /// Set by the server bootstrap: the host's relay-credential minter, or none, in which case
    /// `GetIceServers` answers that no relay is available.
    pub fn set_ice_server_source(
        &mut self,
        source: crate::kernel::ice_servers::IceServerSourceHandle,
    ) {
        self.ice_servers = source;
    }

    /// The host's relay source, or none: also what chooses a member's WebTransport relay.
    pub(crate) fn ice_server_source(&self) -> &crate::kernel::ice_servers::IceServerSourceHandle {
        &self.ice_servers
    }

    /// `GetIceServers` for `user_id`: an enrolled member's servers, from the host's source.
    pub async fn ice_servers_for(&self, user_id: &str) -> WorkspaceProtocolResponse {
        use crate::kernel::ice_servers::{answer, may_have_ice_servers};
        match crate::kernel::workspace_turn::only_ours(self).await {
            Ok(true) => {
                return WorkspaceProtocolResponse::IceServersUnavailable {
                    reason: crate::kernel::ice_servers::ONLY_OURS.to_string(),
                }
            }
            Ok(false) => {}
            Err(e) => return WorkspaceProtocolResponse::Error(e.to_string()),
        }
        match self.workspace_role_of(user_id).await {
            Ok(role) => {
                answer(
                    &self.ice_servers,
                    may_have_ice_servers(role.as_ref()),
                    user_id,
                )
                .await
            }
            Err(e) => WorkspaceProtocolResponse::Error(e),
        }
    }

    /// `user_id`'s role in the root workspace: `None` for a removed account, a non-member, or a
    /// role that no longer exists; `Err` is a storage failure, answered as `Error`.
    pub(crate) async fn workspace_role_of(
        &self,
        user_id: &str,
    ) -> Result<Option<citadel_workspace_types::roles::RoleDefinition>, String> {
        match self.get_user(user_id).await {
            Ok(Some(user)) => self
                .domain_operations
                .role_of(crate::WORKSPACE_ROOT_ID, &user)
                .await
                .map_err(|e| e.to_string()),
            Ok(None) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    /// The root workspace's configured name, applied by `inject_admin_user`.
    pub fn set_workspace_name(&mut self, name: Option<String>) {
        self.workspace_name = name;
    }

    /// Whether this server's users were shown, and so must accept, Avarok's platform terms.
    pub fn set_platform_terms_required(&mut self, required: bool) {
        self.platform_terms_required = Some(required);
    }

    /// `None` when no configuration said.
    pub fn platform_terms_required(&self) -> Option<bool> {
        self.platform_terms_required
    }

    /// The Documents relay's limits, from configuration.
    pub fn set_documents_relay(&mut self, relay: crate::kernel::documents::DocumentsRelay) {
        self.documents = Some(relay);
    }

    /// `None` when no configuration said.
    pub fn documents_relay(&self) -> Option<&crate::kernel::documents::DocumentsRelay> {
        self.documents.as_ref()
    }

    /// Set by the server bootstrap from configuration. Off unless asked for.
    pub fn set_first_connect_admin(&mut self, allowed: bool) {
        self.first_connect_admin = allowed;
    }

    /// Whether the first account to connect is made the Owner.
    pub fn first_connect_admin(&self) -> bool {
        self.first_connect_admin
    }

    /// Create a new kernel with file transfer configuration
    pub fn with_file_transfer_config(
        node_remote: Option<NodeRemote<R>>,
        file_transfer_config: Option<FileTransferConfig>,
    ) -> Self {
        let mut kernel = Self::new(node_remote);
        if let Some(config) = file_transfer_config {
            kernel.file_transfer_config = config;
        }
        kernel
    }

    /// Get the file transfer configuration
    pub fn file_transfer_config(&self) -> &FileTransferConfig {
        &self.file_transfer_config
    }

    /// Why clients cannot transfer files to this server, or `None` when they can: configured on
    /// AND backed by storage the SDK will stream objects into.
    pub fn server_file_transfer_refusal(&self) -> Option<ServerFeatureRefusal> {
        self.streamed_objects_refusal(self.file_transfer_config.allow_server_file_transfer)
    }

    /// `configured`, narrowed to what the backend this node runs on can actually store.
    fn streamed_objects_refusal(&self, configured: bool) -> Option<ServerFeatureRefusal> {
        let node_remote = self.node_remote.read();
        crate::kernel::server_capabilities::streamed_objects_refusal(
            configured,
            node_remote
                .as_ref()
                .map(|nr| nr.account_manager().get_backend_type()),
        )
    }

    /// Which permission a transfer needs, taken from which way the bytes flow.
    ///
    /// No interpretation required: the server receiving is somebody uploading,
    /// the server sending is somebody downloading.
    pub fn permission_for_transfer(
        orientation: &citadel_types::proto::ObjectTransferOrientation,
    ) -> citadel_workspace_types::structs::Permission {
        use citadel_types::proto::ObjectTransferOrientation;
        use citadel_workspace_types::structs::Permission;
        match orientation {
            ObjectTransferOrientation::Receiver { .. } => Permission::UploadFiles,
            ObjectTransferOrientation::Sender => Permission::DownloadFiles,
        }
    }

    /// May `actor` move this file?
    ///
    /// `allow_server_file_transfer` is one global switch, and it used to be the
    /// entire gate: every transfer was auto-accepted. Meanwhile `UploadFiles`
    /// and `DownloadFiles` are granted per role and shown to operators as
    /// toggles in the permission matrix, so the UI reported an access control
    /// the server never consulted.
    ///
    /// The concrete hole is Guest. `Permission::for_role` gives Guest
    /// ViewContent and nothing else -- deliberately; the mapping says so in its
    /// own comment -- yet a Guest could push files into server storage and pull
    /// them back out. The same "a read-only role must not write" fix was made
    /// for group messaging; the file path never received it.
    ///
    /// `None` is refused. An unattributed transfer is one that cannot be
    /// authorised, and auto-accepting those is how this started.
    pub async fn may_transfer(
        &self,
        actor: Option<&str>,
        orientation: &citadel_types::proto::ObjectTransferOrientation,
    ) -> bool {
        use crate::handlers::domain::async_ops::AsyncPermissionOperations;
        let Some(user_id) = actor else {
            return false;
        };
        self.domain_operations
            .check_entity_permission(
                user_id,
                crate::WORKSPACE_ROOT_ID,
                Self::permission_for_transfer(orientation),
            )
            .await
            .unwrap_or(false)
    }

    /// Why this server cannot store RE-VFS files, or `None` when it can: configured on AND backed
    /// by storage the SDK will stream objects into.
    pub fn server_revfs_refusal(&self) -> Option<ServerFeatureRefusal> {
        self.streamed_objects_refusal(self.file_transfer_config.allow_server_revfs_storage)
    }

    /// Health check: returns true if the kernel is operational
    /// Checks that NodeRemote is available and backend is accessible
    pub fn is_healthy(&self) -> bool {
        self.node_remote.read().is_some()
    }

    /// Get a new receiver for broadcast messages
    pub fn subscribe_broadcast(&self) -> broadcast::Receiver<BroadcastMessage> {
        self.broadcast_tx.subscribe()
    }

    /// Broadcast a response to all connected clients (except the excluded CID)
    pub fn broadcast(&self, response: WorkspaceProtocolResponse, exclude_cid: Option<u64>) {
        self.broadcast_to(response, exclude_cid, BroadcastAudience::Everyone)
    }

    /// Broadcast a response only to sessions entitled to VIEW `node_id`.
    pub fn broadcast_to_node(
        &self,
        response: WorkspaceProtocolResponse,
        exclude_cid: Option<u64>,
        node_id: String,
    ) {
        self.broadcast_to(response, exclude_cid, BroadcastAudience::Node(node_id))
    }

    /// Broadcast a response only to sessions belonging to `workspace_id`.
    pub fn broadcast_to_workspace(
        &self,
        response: WorkspaceProtocolResponse,
        exclude_cid: Option<u64>,
        workspace_id: String,
    ) {
        self.broadcast_to(
            response,
            exclude_cid,
            BroadcastAudience::Workspace(workspace_id),
        )
    }

    /// Send a response to the one session `cid`, whoever else is connected.
    pub fn send_to_session(&self, response: WorkspaceProtocolResponse, cid: u64) {
        self.broadcast_to(response, None, BroadcastAudience::Session(cid))
    }

    /// Send a response to every session signed in as `user_id`.
    pub fn broadcast_to_user(&self, response: WorkspaceProtocolResponse, user_id: String) {
        self.broadcast_to(response, None, BroadcastAudience::User(user_id))
    }

    /// Broadcast a response only to sessions entitled to see `group_id`'s chat.
    pub fn broadcast_to_group(
        &self,
        response: WorkspaceProtocolResponse,
        exclude_cid: Option<u64>,
        group_id: String,
    ) {
        self.broadcast_to(response, exclude_cid, BroadcastAudience::Group(group_id))
    }

    fn broadcast_to(
        &self,
        response: WorkspaceProtocolResponse,
        exclude_cid: Option<u64>,
        audience: BroadcastAudience,
    ) {
        let msg = BroadcastMessage {
            response,
            exclude_cid,
            audience,
        };
        if let Err(e) = self.broadcast_tx.send(msg) {
            // Only log when there are active receivers (0 receivers at startup is expected)
            if self.broadcast_tx.receiver_count() > 0 {
                warn!(target: "citadel", "Failed to broadcast workspace update: {}", e);
            }
        }
    }

    /// Create a kernel with admin user for testing
    pub async fn with_workspace_master_password(
        admin_password: &str,
    ) -> Result<Self, NetworkError> {
        Self::with_workspace_master_password_and_structure_and_file_transfer(
            admin_password,
            None,
            None,
        )
        .await
    }

    /// Create a kernel with admin user and optional workspace structure config
    pub async fn with_workspace_master_password_and_structure(
        admin_password: &str,
        workspace_structure: Option<(WorkspaceStructureConfig, Option<PathBuf>)>,
    ) -> Result<Self, NetworkError> {
        Self::with_workspace_master_password_and_structure_and_file_transfer(
            admin_password,
            workspace_structure,
            None,
        )
        .await
    }

    /// Create a kernel with admin user, workspace structure, and file transfer config
    pub async fn with_workspace_master_password_and_structure_and_file_transfer(
        admin_password: &str,
        workspace_structure: Option<(WorkspaceStructureConfig, Option<PathBuf>)>,
        file_transfer_config: Option<FileTransferConfig>,
    ) -> Result<Self, NetworkError> {
        info!(target: "citadel", "Creating AsyncWorkspaceServerKernel with admin user");

        let mut kernel = Self::with_file_transfer_config(None, file_transfer_config);

        // Log file transfer config
        info!(
            target: "citadel",
            "File transfer config: allow_server_file_transfer={}, allow_server_revfs_storage={}, max_size={}MB, quota={}MB",
            kernel.file_transfer_config.allow_server_file_transfer,
            kernel.file_transfer_config.allow_server_revfs_storage,
            kernel.file_transfer_config.max_file_transfer_size_mb,
            kernel.file_transfer_config.revfs_storage_quota_mb,
        );

        // Store the workspace password for later use in on_start
        kernel.workspace_password = Some(admin_password.to_string());
        kernel.workspace_structure = workspace_structure;

        // NOTE: Backend initialization (init()) is deliberately deferred to on_start().
        // At this point in the constructor, NodeRemote is not yet set, so the
        // BackendTransactionManager would check its in-memory test_storage rather than
        // the real backend. See on_start() below for the real init call.
        info!(target: "citadel", "Deferring backend init and admin injection until NodeRemote is available");

        Ok(kernel)
    }

    /// Set the NodeRemote instance
    pub fn set_node_remote(&self, node_remote: NodeRemote<R>) {
        info!(target: "citadel", "Setting NodeRemote in kernel and domain operations");
        *self.node_remote.write() = Some(node_remote.clone());
        self.domain_operations
            .backend_tx_manager
            .set_node_remote(node_remote);
    }

    /// Initialize the root workspace. Note that this does NOT create any admin user.
    /// The first real user to provide the master password via UpdateWorkspace becomes the admin/owner.
    ///
    /// When this call CREATES the root workspace (i.e. the backend held no workspace at all), it
    /// also records a durable "structure seed pending" marker. That marker is what
    /// [`Self::initialize_workspace_structure`] uses to tell a brand-new deployment apart from
    /// an established one, and it is what makes an interrupted first boot recoverable.
    pub async fn inject_admin_user(
        &self,
        workspace_master_password: &str,
    ) -> Result<(), NetworkError> {
        info!(target: "citadel", "Initializing root workspace (no pre-created admin user)");

        // Check if root workspace exists
        let workspace_exists = self.get_domain(crate::WORKSPACE_ROOT_ID).await?.is_some();

        // Seed the master password only on FIRST boot. This used to run
        // unconditionally, before the existence check above, so every start
        // overwrote the stored root credential with whatever the environment
        // currently said. Any drift in `.env` — a lost file, a second checkout,
        // a host restored from an image — silently rotated the root password
        // with no warning and no audit line, locking out whoever held the old
        // one. It also meant restoring a backed-up `server_data` did not
        // restore its password: the next boot overwrote it again.
        //
        // A rotation is a legitimate thing to want, so this warns rather than
        // refusing — but it says so, once, in a line an operator can grep for.
        if !workspace_master_password.is_empty() {
            let stored = self
                .domain_operations
                .backend_tx_manager
                .get_workspace_password(crate::WORKSPACE_ROOT_ID)
                .await?;
            match stored.as_deref() {
                None => {
                    info!(target: "citadel", "Seeding master password for the root workspace (first boot)");
                    self.domain_operations
                        .backend_tx_manager
                        .set_workspace_password(crate::WORKSPACE_ROOT_ID, workspace_master_password)
                        .await?;
                }
                // No caller to authorize: this is the BOOT SEQUENCE, not a request.
                //
                // Everywhere else, comparing the master password before checking who
                // is asking hands out an oracle -- the two distinct errors tell an
                // attacker whether the guess was right. Here there is no attacker and
                // no answer: the comparison is between the operator's configured
                // password and the stored one, to decide whether to warn about a
                // rotation, and nothing is returned to any client.
                //
                // Said out loud because scripts/check-authorization-precedes-the-secret.mjs
                // flags every unexplained ordering of these two, which is how the
                // create_workspace oracle was found.
                Some(existing)
                    if crate::kernel::secret_eq::secrets_match(
                        existing,
                        workspace_master_password,
                    ) =>
                {
                    debug!(target: "citadel", "Master password unchanged");
                }
                Some(_) => {
                    warn!(
                        target: "citadel",
                        "WORKSPACE_MASTER_PASSWORD differs from the password stored for the root \
                         workspace. ROTATING it: anyone holding the previous password loses \
                         access. If this was not intended, stop the server and restore the \
                         previous value before anyone reconnects."
                    );
                    self.domain_operations
                        .backend_tx_manager
                        .set_workspace_password(crate::WORKSPACE_ROOT_ID, workspace_master_password)
                        .await?;
                }
            }
        }

        if workspace_exists {
            self.apply_configured_workspace_name().await?;
        } else {
            info!(target: "citadel", "Creating root workspace with no owner (first user with master password becomes admin)");

            // Record the seed obligation BEFORE any of the durable writes below.
            //
            // ORDER IS THE WHOLE POINT. These are independent backend writes with no transaction
            // around them, so whichever runs first defines the failure mode of the gap between
            // them, and the two orderings are NOT symmetric:
            //
            //   * marker, then workspace - if we die in between, the next boot sees no workspace,
            //     creates it, and (the marker being already set) seeds it. RECOVERABLE.
            //   * workspace, then marker - if we die in between, the next boot sees a workspace
            //     with NEITHER marker. That is indistinguishable from an established pre-marker
            //     store, so the back-fill in `initialize_workspace_structure` stamps it "seeded"
            //     and the workspace is left with no offices FOREVER. UNRECOVERABLE.
            //
            // So the marker goes first. A pending marker with no workspace is a harmless, self-
            // healing state; a workspace with no marker is a permanent one.
            //
            // Armed ONLY when there is actually a structure to seed. `on_start` calls
            // `initialize_workspace_structure` only when a structure is configured, so arming it
            // unconditionally would leave a permanently-pending marker on a server booted without
            // one. A later deploy that ADDED a structure config would then find `pending == true`
            // against a workspace that has been live for weeks, and inject the baked-in defaults
            // into it - an established workspace, which is exactly what this guard exists to
            // prevent. The obligation only exists if something is going to discharge it.
            if self.workspace_structure.is_some() {
                self.domain_operations
                    .backend_tx_manager
                    .mark_structure_seed_pending()
                    .await?;
            }

            // Debug: Check current storage mode
            if self.domain_operations.backend_tx_manager.is_test_mode() {
                warn!(target: "citadel", "Creating workspace in test storage mode!");
            } else {
                info!(target: "citadel", "Creating workspace in backend storage mode");
            }

            // Create root workspace object with no owner - first user with master password claims it
            let root_workspace_obj = citadel_workspace_types::structs::Workspace {
                id: crate::WORKSPACE_ROOT_ID.to_string(),
                name: self
                    .workspace_name
                    .clone()
                    .unwrap_or_else(|| crate::DEFAULT_ROOT_WORKSPACE_NAME.to_string()),
                description: "The main workspace for this instance.".to_string(),
                owner_id: UNASSIGNED_OWNER.to_string(),
                members: vec![],
                offices: vec![],
                metadata: vec![],
                accepted_domains: Vec::new(),
            };

            // Create domain wrapper for the workspace
            let root_domain_enum_variant = citadel_workspace_types::structs::Domain::Workspace {
                workspace: root_workspace_obj.clone(),
            };

            // Insert both workspace and domain
            self.domain_operations
                .backend_tx_manager
                .insert_workspace(crate::WORKSPACE_ROOT_ID.to_string(), root_workspace_obj)
                .await?;

            self.domain_operations
                .backend_tx_manager
                .insert_domain(
                    crate::WORKSPACE_ROOT_ID.to_string(),
                    root_domain_enum_variant,
                )
                .await?;

            info!(target: "citadel", "Setting workspace password for root workspace");
            self.domain_operations
                .backend_tx_manager
                .set_workspace_password(crate::WORKSPACE_ROOT_ID, workspace_master_password)
                .await?;

            info!(target: "citadel", "Root workspace created successfully (awaiting first admin)");
        }

        self.provision_default_app_tabs().await?;
        self.seed_default_external_app(crate::kernel::external_apps::now_s()?)
            .await?;
        self.provision_first_party_apps(
            crate::kernel::apps::first_party_bundles::EMBEDDED,
            crate::kernel::apps::install::trusted_first_party_keys(),
        )
        .await
    }

    /// Gives an existing root workspace the configured name, if it still has the default one.
    ///
    /// This is what names a workspace created before its name was configured -- every hosted
    /// tenant created while the control plane dropped the name. Only the default is replaced: a
    /// name an administrator chose is theirs, and the configuration never takes it back.
    async fn apply_configured_workspace_name(&self) -> Result<(), NetworkError> {
        let Some(name) = self.workspace_name.as_deref() else {
            return Ok(());
        };
        let backend = &self.domain_operations.backend_tx_manager;
        let Some(mut workspace) = backend.get_workspace(crate::WORKSPACE_ROOT_ID).await? else {
            return Ok(());
        };
        if workspace.name != crate::DEFAULT_ROOT_WORKSPACE_NAME || workspace.name == name {
            return Ok(());
        }
        info!(target: "citadel", "Naming the root workspace {name:?} (it had the default name)");
        workspace.name = name.to_string();
        backend
            .insert_workspace(crate::WORKSPACE_ROOT_ID.to_string(), workspace.clone())
            .await?;
        backend
            .insert_domain(
                crate::WORKSPACE_ROOT_ID.to_string(),
                citadel_workspace_types::structs::Domain::Workspace { workspace },
            )
            .await
    }

    /// Get a reference to the async domain operations
    pub fn domain_ops(&self) -> &AsyncDomainServerOperations<R> {
        &self.domain_operations
    }

    /// Get user from domain operations
    pub async fn get_user(
        &self,
        user_id: &str,
    ) -> Result<Option<citadel_workspace_types::structs::User>, NetworkError> {
        self.domain_operations
            .backend_tx_manager
            .get_user(user_id)
            .await
    }

    /// Get domain from domain operations
    pub async fn get_domain(
        &self,
        domain_id: &str,
    ) -> Result<Option<citadel_workspace_types::structs::Domain>, NetworkError> {
        self.domain_operations
            .backend_tx_manager
            .get_domain(domain_id)
            .await
    }

    /// Get the content base path if available
    pub fn get_content_base_path(&self) -> Option<PathBuf> {
        self.workspace_structure
            .as_ref()
            .and_then(|(_, path)| path.clone())
    }

    /// Persist node MDX content to file
    ///
    /// Writes the content to `{content_base_path}/{node_name}/CONTENT.md`.
    /// `node_name` is rejected if it would escape the content base
    /// directory — see `validate_content_segment`.
    /// Where a node's CONTENT.md belongs on disk: its ancestor names, root first.
    ///
    /// The boot loader reads offices from `{base}/{office}/CONTENT.md` and rooms
    /// from `{base}/{office}/{room}/CONTENT.md`, so a room's file needs both
    /// segments. `persist_node_content` used to take a single name, so every
    /// room was written to `{base}/{room}/CONTENT.md` — a path the loader
    /// interprets as an OFFICE. The user's edit went somewhere the room would
    /// never be read from, the room resurrected with its seed content at the
    /// next restart, and a phantom office appeared holding the orphaned text.
    ///
    /// Returns an empty vec when the chain cannot be resolved, which the caller
    /// treats as "do not write" rather than guessing at a path.
    pub async fn content_path_segments(&self, node_id: &str) -> Vec<String> {
        let Ok(nodes) = self
            .domain_operations
            .backend_tx_manager
            .get_all_nodes()
            .await
        else {
            return Vec::new();
        };

        let mut segments: Vec<String> = Vec::new();
        let mut current = Some(node_id.to_string());
        let mut visited: std::collections::HashSet<String> = std::collections::HashSet::new();

        while let Some(id) = current {
            // A cyclic parent chain must not spin here; the tree validator
            // guards mutations, but this reads whatever is on disk.
            if !visited.insert(id.clone()) {
                return Vec::new();
            }
            let Some(node) = nodes.get(&id) else { break };
            segments.push(node.name.clone());
            current = node
                .parent_id
                .clone()
                .filter(|p| p != crate::WORKSPACE_ROOT_ID);
        }

        segments.reverse();
        segments
    }

    /// Persist a node's content at its full ancestor path.
    pub async fn persist_node_content_at(
        &self,
        segments: &[String],
        mdx_content: &str,
    ) -> Result<(), NetworkError> {
        // Checked BEFORE the base-path lookup on purpose. An empty chain means
        // the node could not be resolved at all, which is a data problem worth
        // surfacing whether or not file persistence happens to be configured —
        // and it must never fall through to a guessed path. `content_path_segments`
        // reads the nodes map, not the filesystem, so this is not noisy on a
        // deployment with persistence off.
        if segments.is_empty() {
            return Err(NetworkError::msg(
                "Refusing to persist content: could not resolve the space's path",
            ));
        }
        let Some(base_path) = self.get_content_base_path() else {
            return Ok(());
        };

        let mut content_path = base_path;
        for segment in segments {
            validate_content_segment(segment)?;
            content_path = content_path.join(segment);
        }
        let content_path = content_path.join("CONTENT.md");
        info!(target: "citadel", "[ASYNC_KERNEL] Persisting node content to {:?}", content_path);

        if let Some(parent) = content_path.parent() {
            crate::platform::fs::create_dir_all(parent)
                .await
                .map_err(|e| {
                    NetworkError::msg(format!("Failed to create directory {:?}: {}", parent, e))
                })?;
        }

        crate::platform::fs::write(&content_path, mdx_content)
            .await
            .map_err(|e| {
                NetworkError::msg(format!(
                    "Failed to persist space content to {:?}: {}",
                    content_path, e
                ))
            })
    }

    pub async fn persist_node_content(
        &self,
        node_name: &str,
        mdx_content: &str,
    ) -> Result<(), NetworkError> {
        let Some(base_path) = self.get_content_base_path() else {
            return Ok(());
        };
        validate_content_segment(node_name)?;

        let content_path = base_path.join(node_name).join("CONTENT.md");
        info!(target: "citadel", "[ASYNC_KERNEL] Persisting node content to {:?}", content_path);

        // Ensure parent directory exists
        if let Some(parent) = content_path.parent() {
            crate::platform::fs::create_dir_all(parent)
                .await
                .map_err(|e| {
                    NetworkError::msg(format!("Failed to create directory {:?}: {}", parent, e))
                })?;
        }

        crate::platform::fs::write(&content_path, mdx_content)
            .await
            .map_err(|e| {
                NetworkError::msg(format!(
                    "Failed to persist space content to {:?}: {}",
                    content_path, e
                ))
            })
    }

    /// Persist office MDX content to file
    ///
    /// Writes the content to `{content_base_path}/{office_name}/CONTENT.md`.
    /// `office_name` is sanitised via `validate_content_segment`.
    pub async fn persist_office_content(
        &self,
        office_name: &str,
        mdx_content: &str,
    ) -> Result<(), NetworkError> {
        let Some(base_path) = self.get_content_base_path() else {
            // No content base path configured, skip file persistence
            return Ok(());
        };
        validate_content_segment(office_name)?;

        let office_content_path = base_path.join(office_name).join("CONTENT.md");
        info!(target: "citadel", "[ASYNC_KERNEL] Persisting office content to {:?}", office_content_path);

        crate::platform::fs::write(&office_content_path, mdx_content)
            .await
            .map_err(|e| {
                NetworkError::msg(format!(
                    "Failed to persist space content to {:?}: {}",
                    office_content_path, e
                ))
            })
    }

    /// Persist room MDX content to file
    ///
    /// Writes the content to `{content_base_path}/{office_name}/{room_name}/CONTENT.md`.
    /// Both `office_name` and `room_name` are sanitised via
    /// `validate_content_segment`.
    pub async fn persist_room_content(
        &self,
        office_name: &str,
        room_name: &str,
        mdx_content: &str,
    ) -> Result<(), NetworkError> {
        let Some(base_path) = self.get_content_base_path() else {
            // No content base path configured, skip file persistence
            return Ok(());
        };
        validate_content_segment(office_name)?;
        validate_content_segment(room_name)?;

        let room_content_path = base_path
            .join(office_name)
            .join(room_name)
            .join("CONTENT.md");
        info!(target: "citadel", "[ASYNC_KERNEL] Persisting room content to {:?}", room_content_path);

        crate::platform::fs::write(&room_content_path, mdx_content)
            .await
            .map_err(|e| {
                NetworkError::msg(format!(
                    "Failed to persist space content to {:?}: {}",
                    room_content_path, e
                ))
            })
    }

    /// Clear the seed-pending marker. BEST-EFFORT by design.
    ///
    /// `structure_seeded` is authoritative on every read path, so a leftover `pending` is
    /// cosmetic - it only makes the store harder to reason about. Failing a boot over a cosmetic
    /// write would turn a completed seed into a crash loop, and the next boot would short-circuit
    /// on `seeded` anyway. Every site that discharges the obligation goes through here, so they
    /// cannot drift into treating the same write as fatal in one place and optional in another.
    /// Full-tree integrity check over the persisted node map: single root, no
    /// dangling parents, no cycles, reachability, schema depth/type limits.
    ///
    /// This is the check `tree_validator`'s doc always said to run "on startup
    /// and after migrations" — and which nothing called, so every full-tree
    /// invariant was enforced nowhere. Per-mutation validation only vets the
    /// step being taken; corruption that arrives any other way (a manual
    /// backend edit, a bug in an older binary, a bad migration) was invisible
    /// until some walker tripped over it at request time.
    ///
    /// A `Result` rather than a log so tests can assert on it; `on_start`
    /// logs the Err and continues — see the comment there for why a corrupted
    /// store must not refuse to boot.
    pub async fn validate_stored_tree(&self) -> Result<(), NetworkError> {
        let backend = &self.domain_operations.backend_tx_manager;
        let nodes = backend.get_all_nodes().await?;
        let schema = backend.get_tree_schema_or_default().await?;
        crate::handlers::domain::tree_validator::TreeValidator::validate_tree_with_schema(
            &nodes, &schema,
        )
        .map_err(|e| NetworkError::msg(format!("Stored tree failed integrity validation: {e}")))
    }

    async fn discharge_seed_obligation(&self) {
        if let Err(e) = self
            .domain_operations
            .backend_tx_manager
            .clear_structure_seed_pending()
            .await
        {
            warn!(
                target: "citadel",
                "Could not clear the seed-pending marker: {e}. Harmless - the seeded marker takes \
                 precedence on every later boot."
            );
        }
    }

    /// Initialize workspace structure from configuration
    ///
    /// Creates offices and rooms as defined in the WorkspaceStructureConfig.
    /// Each office/room with chat_enabled=true gets a UUID for its chat channel.
    ///
    /// The configured structure is seeded ONLY into a workspace that has never been seeded. The
    /// decision is driven entirely by durable markers written by [`Self::inject_admin_user`] -
    /// never by the node contents, which cannot distinguish a brand-new workspace from an
    /// established one whose offices were all deleted.
    pub async fn initialize_workspace_structure(
        &self,
        config: &WorkspaceStructureConfig,
        base_path: Option<&std::path::Path>,
    ) -> Result<(), NetworkError> {
        use citadel_workspace_types::structs::{DomainNode, NodeEntityType};
        use uuid::Uuid;

        info!(
            target: "citadel",
            "Initializing workspace structure: {} with {} offices",
            config.name,
            config.offices.len()
        );

        // Validate default office configuration
        let default_count = config.offices.iter().filter(|o| o.is_default).count();
        if default_count > 1 {
            return Err(NetworkError::msg(format!(
                "Multiple default spaces found ({}). Only one space can be marked as default.",
                default_count
            )));
        }
        // If no default is set, the first office will be the default
        let first_office_is_default = default_count == 0;

        // Get the current tree nodes to add office/room nodes
        let mut nodes = self
            .domain_operations
            .backend_tx_manager
            .get_all_nodes()
            .await?;

        // Seed the configured structure ONLY into a fresh workspace.
        //
        // `on_start` calls this on every boot, and the code below mints new UUIDs and
        // *appends*. Against a persistent (filesystem) backend that means every restart
        // deposits another complete copy of every office and room - the tree grows without
        // bound, one extra set per deploy. Dev and CI never caught it because they run the
        // server on the in-memory backend, where every boot legitimately starts empty.
        //
        // Skipping (rather than upserting) is deliberate: the tree is user-mutable after the
        // first boot - offices are created and renamed, MDX content is edited live - so
        // re-applying the baked-in config on each boot would clobber those edits. The config
        // describes the *initial* state of a new workspace, not a desired state to reconcile.
        //
        // The signal is a DURABLE MARKER, not "does the tree currently have root children".
        // Emptiness is not the same fact as never-seeded: an admin who deletes every office
        // leaves a legitimately empty tree, and a contents-based check would then resurrect
        // the baked-in defaults on the next restart - re-applying config over structure the
        // users deliberately removed, which is exactly the contract above.
        // CONCURRENCY: this is a check-then-act, and it is safe because the workspace server is
        // a SINGLE-WRITER process. `on_start` is a once-per-process NetKernel lifecycle hook,
        // and the server is one container owning one TCP listener - a second instance against
        // the same backend cannot even bind. There is deliberately no compare-and-set here:
        // the backend surface is a plain get/put over the SDK's `BackendHandler` (no CAS
        // primitive exists to build on), and the schema-version get/set later in this same
        // `on_start` has exactly the same shape.
        //
        // If multi-process servers over one backend are ever introduced, this marker is NOT the
        // thing to fix first: every node mutation is a load-mutate-save of the single
        // `citadel_workspace.nodes` key with no cross-process locking, so concurrent writers
        // would lose whole subtrees regardless of how this guard is written. That would need a
        // backend-level locking story, not a special case here.
        if self
            .domain_operations
            .backend_tx_manager
            .is_structure_seeded()
            .await?
        {
            info!(
                target: "citadel",
                "Initial workspace structure already seeded; skipping"
            );
            // A leftover `pending` can only exist if an earlier discharge failed (it is
            // best-effort). Clean it up opportunistically so the store does not carry a
            // contradictory pair of flags forever. The READ is best-effort too - `seeded` is
            // authoritative, so nothing on this path may fail a boot.
            if matches!(
                self.domain_operations
                    .backend_tx_manager
                    .is_structure_seed_pending()
                    .await,
                Ok(true)
            ) {
                self.discharge_seed_obligation().await;
            }
            return Ok(());
        }

        // Not seeded. Does this workspace still OWE a seed?
        //
        // `inject_admin_user` writes the pending marker at the moment it creates a brand-new root
        // workspace, so this is true for a fresh install - and, crucially, it STAYS true if that
        // first boot never finished. A crash (or even a transient failure of the node write,
        // which aborts `on_start` and restarts the container) between creating the root workspace
        // and writing the tree would otherwise leave a store that looks exactly like an
        // established pre-marker workspace: no seeded marker, no offices. The back-fill below
        // would then stamp it as seeded and it would be left with NO offices, permanently. The
        // pending marker is what makes that first boot resumable.
        let seed_pending = self
            .domain_operations
            .backend_tx_manager
            .is_structure_seed_pending()
            .await?;

        if !seed_pending {
            // Neither marker is present, so this store predates both: an established workspace
            // from before this logic existed. Back-fill the seeded marker and leave it alone.
            //
            // This must NOT be decided from the node contents. An established workspace whose
            // offices were all deleted by an admin has an empty node map too, and reading that as
            // "fresh" would resurrect the baked-in defaults on upgrade - precisely the
            // deletion-must-survive contract this guard exists to uphold.
            //
            // Crash-safe by construction: it writes ONLY the marker, never nodes, so there is no
            // partial state to unwind. A crash before the write leaves the store exactly as it
            // was and the next boot reaches the same conclusion.
            info!(
                target: "citadel",
                "Established workspace predates the seed markers; recording marker and skipping re-seed"
            );
            self.domain_operations
                .backend_tx_manager
                .mark_structure_seeded()
                .await?;
            return Ok(());
        }

        // A seed is owed, but a tree already exists. That is not a contradiction - it is the
        // signature of a boot that wrote the nodes and then died before it could record that it
        // had (`save_nodes` succeeded, `mark_structure_seeded` did not). Finish that transition.
        //
        // The tree here is necessarily COMPLETE, never half-written: `save_nodes` serialises the
        // entire node map into a single JSON blob and writes it under one key
        // (`citadel_workspace.nodes`), so either all of it lands or none of it does. There is no
        // "some offices written, others not" state to repair.
        //
        // This branch is therefore essential, not merely defensive. Removing it - or firing it
        // only when the pending marker is ABSENT, which is already handled above - would send
        // this exact state down the seeding path and duplicate the whole tree on top of itself:
        // the original bug, reintroduced.
        if nodes
            .values()
            .any(|node| node.parent_id.as_deref() == Some(crate::WORKSPACE_ROOT_ID))
        {
            // A tree exists while a seed is still owed: the previous boot wrote the nodes but died
            // before recording that it had. Finish that transition rather than half-completing it
            // - mark it seeded AND discharge the obligation, so no dangling `pending` is left
            // behind for a future reader to puzzle over.
            warn!(
                target: "citadel",
                "A seed is owed but the workspace already has a tree; recording it as seeded rather than seeding over it"
            );
            self.domain_operations
                .backend_tx_manager
                .mark_structure_seeded()
                .await?;
            self.discharge_seed_obligation().await;
            return Ok(());
        }

        let current_time = crate::platform::SystemTime::now()
            .duration_since(crate::platform::UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_secs();

        // Derive entity type names from the schema (SSOT) instead of hardcoding
        use citadel_workspace_types::structs::TreeSchema;
        let schema = TreeSchema::default();
        let root_child_types = schema.root_child_types();
        let office_entity_type = root_child_types
            .first()
            .expect("schema must define at least one root child type")
            .to_string();
        let office_child_types = schema.get_allowed_children(&office_entity_type);
        let room_entity_type = office_child_types
            .first()
            .cloned()
            .expect("schema must define at least one child type for office-level nodes");

        for (idx, office_config) in config.offices.iter().enumerate() {
            // Determine if this office should be the default
            let is_default = if first_office_is_default {
                idx == 0 // First office becomes default if none specified
            } else {
                office_config.is_default
            };
            // Generate UUID for the office
            let office_id = Uuid::new_v4().to_string();

            // Load markdown content if path is specified
            let mdx_content = if let Some(md_path) = &office_config.markdown_file {
                let full_path = if let Some(base) = base_path {
                    base.join(md_path)
                } else {
                    std::path::PathBuf::from(md_path)
                };

                match std::fs::read_to_string(&full_path) {
                    Ok(content) => {
                        info!(
                            target: "citadel",
                            "Loaded markdown for office '{}': {:?}",
                            office_config.name, full_path
                        );
                        content
                    }
                    Err(e) => {
                        warn!(
                            target: "citadel",
                            "Failed to load markdown for office '{}': {}",
                            office_config.name, e
                        );
                        String::new()
                    }
                }
            } else {
                String::new()
            };

            // Assign chat channel ID if chat is enabled
            let chat_channel_id = if office_config.chat_enabled {
                Some(Uuid::new_v4().to_string())
            } else {
                None
            };

            // Create office DomainNode at depth 1
            let office_node = DomainNode {
                id: office_id.clone(),
                parent_id: Some(crate::WORKSPACE_ROOT_ID.to_string()),
                entity_type: NodeEntityType::Child(office_entity_type.clone()),
                depth: 1,
                name: office_config.name.clone(),
                description: office_config.description.clone().unwrap_or_default(),
                owner_id: UNASSIGNED_OWNER.to_string(),
                members: vec![],
                children: Vec::new(),
                // Seeded content is hashed like any other, so a document that
                // shipped with the workspace is verified on the same terms as
                // one a member wrote.
                mdx_content_hash: citadel_workspace_types::structs::mdx_content_hash(&mdx_content),
                mdx_content,
                rules: office_config.rules.clone(),
                chat_enabled: office_config.chat_enabled,
                chat_channel_id,
                default_permissions: office_config.default_permissions.clone(),
                metadata: Vec::new(),
                allowed_child_types: None, // derived on read from the live schema
                is_default,
                created_at: current_time,
                updated_at: current_time,
            };

            info!(
                target: "citadel",
                "Creating office node '{}' (id: {}, chat_enabled: {}, is_default: {})",
                office_config.name, office_id, office_config.chat_enabled, is_default
            );

            // Add office to workspace's children
            if let Some(workspace_node) = nodes.get_mut(crate::WORKSPACE_ROOT_ID) {
                workspace_node.children.push(office_id.clone());
            }

            // Create room nodes within this office, accumulating children on office_node
            let mut office_node = office_node;
            for room_config in &office_config.rooms {
                let room_id = Uuid::new_v4().to_string();

                // Load room markdown content
                let room_mdx_content = if let Some(md_path) = &room_config.markdown_file {
                    let full_path = if let Some(base) = base_path {
                        base.join(md_path)
                    } else {
                        std::path::PathBuf::from(md_path)
                    };

                    match std::fs::read_to_string(&full_path) {
                        Ok(content) => {
                            info!(
                                target: "citadel",
                                "Loaded markdown for room '{}': {:?}",
                                room_config.name, full_path
                            );
                            content
                        }
                        Err(e) => {
                            warn!(
                                target: "citadel",
                                "Failed to load markdown for room '{}': {}",
                                room_config.name, e
                            );
                            String::new()
                        }
                    }
                } else {
                    String::new()
                };

                // Assign chat channel ID if chat is enabled
                let room_chat_channel_id = if room_config.chat_enabled {
                    Some(Uuid::new_v4().to_string())
                } else {
                    None
                };

                // Create room DomainNode at depth 2
                let room_node = DomainNode {
                    id: room_id.clone(),
                    parent_id: Some(office_id.clone()),
                    entity_type: NodeEntityType::Child(room_entity_type.clone()),
                    depth: 2,
                    name: room_config.name.clone(),
                    description: room_config.description.clone().unwrap_or_default(),
                    owner_id: UNASSIGNED_OWNER.to_string(),
                    members: vec![],
                    children: Vec::new(),
                    mdx_content_hash: citadel_workspace_types::structs::mdx_content_hash(
                        &room_mdx_content,
                    ),
                    mdx_content: room_mdx_content,
                    rules: room_config.rules.clone(),
                    chat_enabled: room_config.chat_enabled,
                    chat_channel_id: room_chat_channel_id,
                    default_permissions: room_config.default_permissions.clone(),
                    metadata: Vec::new(),
                    allowed_child_types: None, // derived on read from the live schema
                    is_default: false,
                    created_at: current_time,
                    updated_at: current_time,
                };

                info!(
                    target: "citadel",
                    "Creating room node '{}' in office '{}' (id: {}, chat_enabled: {})",
                    room_config.name, office_config.name, room_id, room_config.chat_enabled
                );

                // Accumulate room as child of office
                office_node.children.push(room_id.clone());

                // Insert room node
                nodes.insert(room_id, room_node);
            }

            // Insert office node with accumulated children
            nodes.insert(office_id, office_node);
        }

        // Save all nodes back to storage
        self.domain_operations
            .backend_tx_manager
            .save_nodes(&nodes)
            .await?;

        // Record the seed only AFTER the nodes are durably written. If `save_nodes` fails we
        // return early WITHOUT touching either marker, so the store keeps its pending marker and
        // the next boot resumes the seed rather than stamping an empty workspace as done.
        self.domain_operations
            .backend_tx_manager
            .mark_structure_seeded()
            .await?;
        // The debt is paid. `seeded` already takes precedence over `pending` on every later boot,
        // so clearing it is hygiene, not correctness - it keeps the store from carrying a
        // permanently-true flag that a future reader would have to reason about.
        //
        // Deliberately BEST-EFFORT. The tree is durably written and the workspace is durably
        // marked seeded; failing the boot now over a cosmetic write would turn a completed seed
        // into a crash loop, and the next boot would short-circuit on `seeded` anyway.
        self.discharge_seed_obligation().await;

        info!(target: "citadel", "Workspace structure initialization complete");
        Ok(())
    }
}

// Implement NetKernel for AsyncWorkspaceServerKernel
#[async_trait::async_trait]
impl<R: Ratchet + Send + Sync + 'static> citadel_sdk::prelude::NetKernel<R>
    for AsyncWorkspaceServerKernel<R>
{
    fn load_remote(&mut self, server_remote: NodeRemote<R>) -> Result<(), NetworkError> {
        info!(target: "citadel", "Loading NodeRemote into AsyncWorkspaceServerKernel");

        // Set in both places
        *self.node_remote.write() = Some(server_remote.clone());
        self.domain_operations
            .backend_tx_manager
            .set_node_remote(server_remote);

        Ok(())
    }

    async fn on_start(&self) -> Result<(), NetworkError> {
        info!(target: "citadel", "NetKernel started");

        if self.domain_operations.backend_tx_manager.is_test_mode() {
            error!(target: "citadel", "NodeRemote not set after node start!");
        } else {
            // Initialize the backend: refuses a store an earlier server wrote, in
            // every configuration.
            info!(target: "citadel", "NodeRemote is available, running backend init");
            self.domain_operations.backend_tx_manager.init().await?;

            // Re-run admin injection now that NodeRemote is available
            if let Some(workspace_password) = &self.workspace_password {
                info!(target: "citadel", "Injecting admin and workspace");
                // Records the "seed pending" marker if this creates a brand-new workspace.
                self.inject_admin_user(workspace_password).await?;

                // Initialize workspace structure from config if provided
                if let Some((structure, base_path)) = &self.workspace_structure {
                    info!(target: "citadel", "Initializing workspace structure from config");
                    self.initialize_workspace_structure(structure, base_path.as_deref())
                        .await?;
                }
            }
        }

        #[cfg(feature = "vpn")]
        crate::kernel::workspace_vpn::apply_stored_relay_choice(self).await?;

        // Schema version check and migration infrastructure
        if !self.domain_operations.backend_tx_manager.is_test_mode() {
            let backend = &self.domain_operations.backend_tx_manager;
            match backend.get_schema_version().await? {
                None => {
                    // A fresh database: stamp the current version.
                    info!(
                        target: "citadel",
                        "No schema version found, initializing to v{}",
                        CURRENT_SCHEMA_VERSION
                    );
                    backend.set_schema_version(CURRENT_SCHEMA_VERSION).await?;
                }
                Some(version) if version < CURRENT_SCHEMA_VERSION => {
                    super::schema_version::refuse_earlier(version).map_err(NetworkError::msg)?;
                }
                Some(version) if version > CURRENT_SCHEMA_VERSION => {
                    // Refuse to start: a newer-than-expected schema means
                    // either we're booting an older binary against a
                    // forward-migrated store, or the backend has been
                    // tampered with. Proceeding could silently corrupt
                    // data — newer migrations may have rewritten keys
                    // this binary doesn't know how to read. Operators
                    // who legitimately downgrade can set
                    // `WORKSPACE_ALLOW_SCHEMA_DOWNGRADE=1` to bypass.
                    if std::env::var("WORKSPACE_ALLOW_SCHEMA_DOWNGRADE")
                        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
                        .unwrap_or(false)
                    {
                        warn!(
                            target: "citadel",
                            "Backend schema version (v{}) is newer than expected (v{}); \
                             WORKSPACE_ALLOW_SCHEMA_DOWNGRADE is set, proceeding anyway. \
                             Data corruption is possible if the storage format changed.",
                            version,
                            CURRENT_SCHEMA_VERSION
                        );
                    } else {
                        return Err(NetworkError::msg(format!(
                            "Backend schema version (v{}) is newer than this binary expects (v{}). \
                             Refusing to start to prevent silent data corruption. \
                             To override (e.g. an intentional downgrade), set \
                             WORKSPACE_ALLOW_SCHEMA_DOWNGRADE=1.",
                            version, CURRENT_SCHEMA_VERSION,
                        )));
                    }
                }
                Some(version) => {
                    info!(
                        target: "citadel",
                        "Schema version v{} is current, no migration needed",
                        version
                    );
                }
            }
        }

        crate::kernel::registrations::settle_everyone(self).await?;
        crate::kernel::command_processor::app_policy_people::drop_rules_after(self, "").await;

        // Full-tree integrity check, after seeding and migrations have run.
        // Logged, not fatal: refusing to boot on a corrupted store would take
        // down the only tool capable of repairing it (and crash-loop the
        // container against the same store forever). The runtime is defended
        // in depth regardless — every mutation is validated before it applies,
        // and the ancestor walkers are cycle-guarded — so this check's job is
        // to make corruption VISIBLE at a known moment instead of surfacing as
        // an inexplicable request-time failure.
        if let Err(e) = self.validate_stored_tree().await {
            error!(
                target: "citadel",
                "{e} — continuing startup; mutations remain individually validated"
            );
        }

        Ok(())
    }

    async fn on_node_event_received(
        &self,
        event: citadel_sdk::prelude::NodeResult<R>,
    ) -> Result<(), NetworkError> {
        use citadel_logging::{debug, error, info, warn};
        use citadel_workspace_types::WorkspaceProtocolPayload;
        use tokio_stream::StreamExt;

        debug!(target: "citadel", "[ASYNC_KERNEL] NetKernel received event: {event:?}");

        match event {
            NodeResult::ConnectSuccess(connect_success) => {
                let this = self.clone();
                // When this connection's ConnectSuccess was handled: pq-oauth consent is
                // accepted only on a connection newer than its attempt (contract §2.3).
                let connected_at_ms = crate::kernel::external_apps::now_ms()?;
                crate::platform::spawn(async move {
                    let _cid = connect_success.session_cid;
                    let user_cid = connect_success.channel.get_session_cid();
                    // The device this session signed in as: its mailbox is that device's.
                    let device = connect_success.device;

                    // Get account manager from node remote
                    let account_manager = {
                        let node_remote_guard = this.node_remote.read();
                        match node_remote_guard.as_ref() {
                            Some(remote) => remote.account_manager().clone(),
                            None => {
                                error!(target: "citadel", "[ASYNC_KERNEL] NodeRemote not available during ConnectSuccess for CID {}", connect_success.session_cid);
                                return Err(NetworkError::generic(
                                    "NodeRemote not available".to_string(),
                                ));
                            }
                        }
                    };

                    // Get user ID from connection
                    let user_id = account_manager
                        .get_username_by_cid(connect_success.session_cid)
                        .await?
                        .ok_or_else(|| {
                            NetworkError::generic(format!(
                                "User not found for CID {}",
                                connect_success.session_cid
                            ))
                        })?;

                    info!(target: "citadel", "[ASYNC_KERNEL] User {} connected with cid {} ({})", user_id, connect_success.session_cid, user_cid);

                    // Before anything kept about the name is read.
                    crate::kernel::registrations::settle(&this, &user_id).await?;

                    // Check if user is already in workspace domain
                    debug!(target: "citadel", "Checking for root workspace...");

                    // Debug: Check current storage mode
                    if this.domain_operations.backend_tx_manager.is_test_mode() {
                        warn!(target: "citadel", "Checking workspace in test storage mode!");
                    } else {
                        debug!(target: "citadel", "Checking workspace in backend storage mode");
                    }

                    let workspace = match this.get_domain(crate::WORKSPACE_ROOT_ID).await? {
                        Some(domain) => {
                            debug!(target: "citadel", "Root workspace found");
                            domain
                        }
                        None => {
                            error!(target: "citadel", "Root workspace not found for user {}", user_id);

                            // Debug: Let's check what domains exist
                            let all_domains = this
                                .domain_operations
                                .backend_tx_manager
                                .get_all_domains()
                                .await?;
                            debug!(
                                target: "citadel",
                                "Available domains: {:?}",
                                all_domains.keys().collect::<Vec<_>>()
                            );

                            return Err(NetworkError::generic(
                                "Root workspace not found".to_string(),
                            ));
                        }
                    };

                    // The full name the account registered with, kept by the SDK
                    // on the server's account record. A failed read costs only the
                    // display name (the username stands in), so it is logged and
                    // the connection proceeds.
                    let registered_full_name = match account_manager
                        .get_full_name_by_cid(connect_success.session_cid)
                        .await
                    {
                        Ok(name) => name,
                        Err(e) => {
                            warn!(target: "citadel", "[ASYNC_KERNEL] Could not read the registered full name of {}: {:?}", user_id, e);
                            None
                        }
                    };
                    // Before the enrolment block below, which takes the same lock.
                    crate::kernel::display_name::repair_placeholder_name(
                        &this.domain_operations.backend_tx_manager,
                        &user_id,
                        registered_full_name.as_deref(),
                    )
                    .await?;

                    let mut became_owner = false;
                    // Add user to workspace domain if they aren't already a member
                    if !workspace.members().contains(&user_id) {
                        info!(target: "citadel", "[ASYNC_KERNEL] Adding user {} to workspace domain", user_id);

                        // Taken BEFORE the user record is read, not after.
                        //
                        // The get_user -> insert_user below is a read-modify-write
                        // on the same records every other writer takes this lock
                        // for (`write_user_role`, `add_user_to_domain`,
                        // `remove_user_from_domain`), and it ran outside it —
                        // across a real await window, since `insert_user` is a
                        // save plus an index write and `backend_save` retries with
                        // backoff. An admin granting U the Admin role at the moment
                        // U first connects could be silently reverted to Member,
                        // with both callers reporting success.
                        let _workspace_guard = this
                            .domain_operations
                            .backend_tx_manager
                            .lock_workspaces()
                            .await;

                        // First ensure the user exists in the system
                        let existing = this.get_user(&user_id).await?;

                        // A removed member is not a new one.
                        //
                        // This branch runs for anyone absent from
                        // `workspace.members`, and it could not tell "never
                        // joined" from "an administrator removed them" -- so
                        // RemoveMember lasted until the removed account
                        // reconnected, which it does automatically, and
                        // enrolled itself again as a Member. Removal was
                        // undone by the person it was applied to, with nothing
                        // logged.
                        //
                        // `remove_user_from_domain` now bans the account, as
                        // `Ban` does. Re-admission is `Unban` -- an
                        // administrator's decision either way.
                        if crate::connect_enrolment(existing.as_ref())
                            == crate::ConnectEnrolment::RefuseRemoved
                        {
                            info!(
                                target: "citadel",
                                "[ASYNC_KERNEL] {} is banned from the workspace; not \
                                 re-enrolling on connect. An administrator must unban them.",
                                user_id
                            );
                            return Ok(());
                        }

                        // The second gate (identity doc §6 rev b): an account named under a
                        // domain this server does not answer to is not enrolled, the way a
                        // removed one is not. A kernel with no identity accepts no domain.
                        let accepted = this
                            .server_identity()
                            .as_ref()
                            .map(|identity| identity.accepted_domains())
                            .unwrap_or_default();
                        if let Some(reason) =
                            crate::kernel::server_identity::enrolment::enrolment_refusal(
                                &user_id, &accepted,
                            )
                        {
                            warn!(target: "citadel", "[ASYNC_KERNEL] Not enrolling on connect: {reason}");
                            return Ok(());
                        }

                        // The role the table gives new members; see joiner_role.
                        this.domain_operations
                            .give_joiner_the_default_role(
                                &user_id,
                                crate::kernel::display_name::display_name_for(
                                    &user_id,
                                    registered_full_name.as_deref(),
                                ),
                            )
                            .await?;

                        // Add user directly to workspace members (no admin required for initial connection)
                        //
                        // Still under `_workspace_guard`, taken above. A workspace
                        // is stored WHOLE, so this reads the record, decides
                        // `is_first_member` from it, and writes it back — across
                        // two awaits. Two accounts connecting to a fresh workspace
                        // both observed `members == []`, so BOTH were promoted to
                        // Admin, and the second write erased the first's
                        // membership. The promoted-but-unlisted admin then passed
                        // every gate (the role was global and never consulted
                        // membership) while the last-admin guard, which counts
                        // among `workspace.members`, could not see them.
                        //
                        // `lock_workspaces` was built for exactly this and its only
                        // caller was the theme handler. First-run is precisely when
                        // two people are most likely to connect at once.
                        //
                        // This bypasses the permission check since authenticated users should be allowed
                        let mut ws = this
                            .domain_operations
                            .backend_tx_manager
                            .get_workspace(crate::WORKSPACE_ROOT_ID)
                            .await?
                            .ok_or_else(|| NetworkError::msg("Root workspace not found"))?;

                        // The root workspace is seeded at boot from the master password, so
                        // no user ever runs the "initialize workspace" flow that would grant
                        // Admin. Without this, every account stays a Member with no editing
                        // rights and the workspace has no administrator at all.
                        // Gated. Unconditional promotion meant that on a
                        // deployment reachable from anywhere, whoever found the
                        // port and registered first became the administrator of
                        // the workspace -- registration has no invite gate, so
                        // the race is open to any stranger. A local dev stack
                        // still needs it, which is why it survives at all, but
                        // it now has to be asked for by name.
                        let ws_was_empty = ws.members.is_empty();
                        let outcome =
                            crate::first_member_outcome(this.first_connect_admin, ws_was_empty);

                        // A promoted first member also INITIALISES the workspace.
                        //
                        // The frontend shows its "Initialize & Become Admin"
                        // modal whenever the metadata lacks `initialized: true`,
                        // and promotion did not write it -- so the one account
                        // that IS the administrator was asked to become one, and
                        // declining that modal navigates back to the index
                        // rather than into the workspace. The flag exists so
                        // that `tilt up` -> create an account -> have editing
                        // rights works without anyone typing the master
                        // password, and it only half did.
                        //
                        // Written here, before the workspace is persisted below,
                        // so it costs no extra write. Merged, never assigned:
                        // this document is shared with theming and with whatever
                        // is added next. See metadata_merge.
                        if outcome == crate::FirstMemberOutcome::Promote {
                            match crate::handlers::domain::server_ops::metadata_merge::merge_metadata_document(
                                &ws.metadata,
                                br#"{"initialized":true}"#,
                            ) {
                                Ok(merged) => ws.metadata = merged,
                                Err(err) => {
                                    warn!(target: "citadel", "[ASYNC_KERNEL] Could not mark the workspace initialised: {err}");
                                }
                            }
                        }

                        // Announced, not only written. Members already signed in
                        // load the roster once, so a colleague who joined after
                        // them never appeared until a reload. The joiner's own
                        // session is excluded: it has not subscribed yet and
                        // reads the record itself.
                        if !ws.members.contains(&user_id) {
                            ws.members.push(user_id.clone());
                            crate::kernel::command_processor::workspace_record::save_and_announce(
                                &this,
                                crate::WORKSPACE_ROOT_ID,
                                ws,
                                Some(user_cid),
                            )
                            .await?;
                        }

                        // The first member becomes the Owner, as a workspace's creator
                        // does (`create_workspace`): nobody assigns a role at or above
                        // their own, so a first Admin could never appoint a second.
                        if outcome == crate::FirstMemberOutcome::Promote {
                            if let Some(mut user) = this.get_user(&user_id).await? {
                                crate::handlers::domain::server_ops::role_writes::assign_workspace_role(
                                    &mut user,
                                    &citadel_workspace_types::roles::owner_role(),
                                );
                                this.domain_operations
                                    .backend_tx_manager
                                    .insert_user(user_id.clone(), user)
                                    .await?;
                                info!(target: "citadel", "[ASYNC_KERNEL] User {} is the first workspace member; they are its Owner", user_id);
                                became_owner = true;
                            }
                        }

                        info!(target: "citadel", "[ASYNC_KERNEL] User {} added to workspace domain", user_id);
                    }
                    // The rules have a lock of their own, never waited for under the one above.
                    if became_owner {
                        crate::kernel::command_processor::app_policy_people::drop_rules_after(
                            &this, &user_id,
                        )
                        .await;
                    }

                    // Before the split: the lane opens on the whole channel (vpn/03 §3.2).
                    #[cfg_attr(not(feature = "vpn"), allow(unused_mut))]
                    let mut channel = connect_success.channel;
                    #[cfg(feature = "vpn")]
                    crate::kernel::workspace_vpn::issuer::open_lane(
                        &this,
                        &mut channel,
                        crate::kernel::workspace_vpn::confirm::Whose {
                            cid: user_cid,
                            user_id: user_id.clone(),
                            device,
                        },
                    )
                    .await;
                    let (mut tx, mut rx) = channel.split();
                    let current_cid = user_cid;

                    // Attribute this CID to its account for the lifetime of the
                    // connection. `ObjectTransferHandle` events arrive on
                    // another branch of the event loop with nothing but a
                    // session CID, and a transfer that cannot be attributed
                    // cannot be authorised.
                    //
                    // Cleared however this connection ends -- normally, by
                    // error, or by the task being dropped -- so a later
                    // connection reusing the CID cannot inherit the attribution,
                    // and an earlier one ending late cannot erase this one's.
                    let _cid_attribution = SessionRelay {
                        attribution: this.connected_users.attribute(current_cid, user_id.clone()),
                        apps_relay: this.apps_relay.clone(),
                        cid: current_cid,
                    };
                    // The member's VPN ends join the server's exit, while it serves (vpn/07 §7.8).
                    #[cfg(feature = "vpn")]
                    let _vpn_exit = crate::kernel::workspace_vpn::exit::connected(
                        &this,
                        current_cid,
                        &user_id,
                        connect_success.udp_rx_opt,
                    );
                    // What pq-oauth consent checks (contract §2.3): this connection, and when
                    // its ConnectSuccess was handled.
                    let connection = crate::kernel::external_apps::ConnectionFacts {
                        cid: current_cid,
                        generation: _cid_attribution.attribution.generation(),
                        connected_at_ms,
                    };

                    // Subscribe to broadcast channel for this connection
                    let mut broadcast_rx = this.subscribe_broadcast();

                    // Per-CID token-bucket limiter shared across the
                    // kernel. Multiple concurrent connections owned by
                    // the same CID share one bucket - the previous
                    // per-connection variables let a single user open N
                    // connections to multiply their effective limit.
                    let rate_limiter = this.rate_limiter.clone();
                    let mut mailbox = this.mailbox.as_ref().map(|m| {
                        m.open(
                            &user_id,
                            crate::kernel::mailbox::session_device(current_cid, device),
                        )
                    });

                    // Main message processing loop for this connection
                    // Uses select! to handle both incoming messages and broadcasts
                    loop {
                        tokio::select! {
                            // Handle incoming messages from client
                            msg_opt = rx.next() => {
                                let Some(msg) = msg_opt else {
                                    // Connection closed
                                    break;
                                };

                                let within_rate = rate_limiter.try_consume(current_cid, crate::platform::Instant::now());
                                let mut sent = true;
                                let frames = match crate::kernel::mailbox::answer(mailbox.as_ref(), msg.as_ref(), within_rate).await {
                                    Some(frames) => frames,
                                    None => crate::kernel::answer_frames::frames_for(&this, msg.as_ref(), &user_id, connection, within_rate).await,
                                };
                                for frame in frames {
                                    if let Err(e) = tx.send(frame).await {
                                        error!(target: "citadel", "[ASYNC_KERNEL] Failed to send response: {:?}", e);
                                        sent = false;
                                        break;
                                    }
                                }
                                if !sent {
                                    break;
                                }
                            }

                            // An envelope another session forwarded to this device.
                            Some(frame) = crate::kernel::mailbox::SessionMailbox::next_forwarded(&mut mailbox) => {
                                if let Err(e) = tx.send(frame).await {
                                    error!(target: "citadel", "[ASYNC_KERNEL] Failed to send a forwarded envelope: {:?}", e);
                                    break;
                                }
                            }

                            // Handle broadcast messages from other connections
                            broadcast_result = broadcast_rx.recv() => {
                                match broadcast_result {
                                    Ok(broadcast_msg) => {
                                        // Skip if this connection is excluded (the originator)
                                        if broadcast_msg.exclude_cid == Some(current_cid) {
                                            continue;
                                        }

                                        // Scoped by the one place that knows whose socket this is.
                                        if !this.may_receive_at(current_cid, &user_id, &broadcast_msg.audience).await {
                                            continue;
                                        }

                                        // Forward the broadcast to this client
                                        let response_wrapped =
                                            WorkspaceProtocolPayload::Response(Box::new(broadcast_msg.response));
                                        match serde_json::to_vec(&response_wrapped) {
                                            Ok(serialized_response) => {
                                                if let Err(e) = tx.send(serialized_response).await {
                                                    error!(target: "citadel", "[ASYNC_KERNEL] Failed to send broadcast: {:?}", e);
                                                    break;
                                                }
                                            }
                                            Err(e) => {
                                                error!(target: "citadel", "[ASYNC_KERNEL] Failed to serialize broadcast with serde_json: {:?}", e);
                                            }
                                        }
                                    }
                                    Err(broadcast::error::RecvError::Lagged(n)) => {
                                        warn!(target: "citadel", "[ASYNC_KERNEL] Broadcast receiver lagged by {} messages", n);
                                    }
                                    Err(broadcast::error::RecvError::Closed) => {
                                        // Broadcast channel closed, shouldn't happen during normal operation
                                        break;
                                    }
                                }
                            }
                        }
                    }

                    info!(target: "citadel", "[ASYNC_KERNEL] Connection closed for user {}", user_id);
                    Ok::<(), NetworkError>(())
                });
            }

            NodeResult::Disconnect { .. } => {
                debug!(target: "citadel", "[ASYNC_KERNEL] Client disconnected");
            }

            NodeResult::DeRegistration(gone) if gone.success => {
                crate::kernel::registrations::deregistered(self, gone.session_cid).await;
            }

            NodeResult::DevicesRevoked(revoked) => {
                // The SDK already ended these devices' sessions; their boxes go with them.
                if let Some(mailbox) = self.mailbox.as_ref() {
                    if let Err(e) = mailbox.revoke(revoked.cid, &revoked.devices).await {
                        error!(target: "citadel", "[ASYNC_KERNEL] Account {}'s revoked devices' mailboxes were not all removed: {e:?}", revoked.cid);
                    }
                }
                #[cfg(feature = "vpn")]
                crate::kernel::workspace_vpn::issuer::devices_revoked(
                    self,
                    revoked.cid,
                    &revoked.devices,
                );
                self.forget_revoked_devices(revoked).await?
            }

            NodeResult::ObjectTransferHandle(mut object_transfer_handle) => {
                // Handle file transfer events for server storage (RE-VFS)
                info!(target: "citadel", "[ASYNC_KERNEL] Received ObjectTransferHandle event");

                // Check if server file transfers are enabled
                let ft_config = self.file_transfer_config.clone();
                if !ft_config.allow_server_file_transfer {
                    warn!(target: "citadel", "[ASYNC_KERNEL] Server file transfers are disabled, declining transfer");
                    if let Err(e) = object_transfer_handle.handle.decline() {
                        error!(target: "citadel", "[ASYNC_KERNEL] Failed to decline file transfer: {:?}", e);
                    }
                    return Ok(());
                }

                // WHO is transferring, not just whether transfers are on.
                //
                // `allow_server_file_transfer` is one global switch, and it was
                // the entire gate: every transfer was auto-accepted. Meanwhile
                // `Permission::UploadFiles` and `DownloadFiles` are granted per
                // role and shown to operators as toggles in the permission
                // matrix, so the UI reported an access control the server never
                // consulted.
                //
                // The concrete hole is Guest. `Permission::for_role` gives Guest
                // ViewContent and nothing else -- deliberately, the mapping says
                // so -- yet a Guest could push files into server storage and
                // pull them back out. The same "a read-only role must not
                // write" fix was already made for group messaging; the file path
                // never received it.
                //
                // Direction is taken from which way the bytes flow, which needs
                // no interpretation: the server receiving is somebody uploading,
                // the server sending is somebody downloading.
                let transfer_cid = object_transfer_handle.session_cid;
                let actor = self.connected_users.account_of(transfer_cid);
                let orientation = object_transfer_handle.handle.orientation;
                let required = Self::permission_for_transfer(&orientation);
                let permitted = self.may_transfer(actor.as_deref(), &orientation).await;
                if !permitted {
                    warn!(
                        target: "citadel",
                        "[ASYNC_KERNEL] Declining file transfer for cid {transfer_cid} (account {actor:?}): {required:?} required"
                    );
                    if let Err(e) = object_transfer_handle.handle.decline() {
                        error!(target: "citadel", "[ASYNC_KERNEL] Failed to decline file transfer: {:?}", e);
                    }
                    return Ok(());
                }

                crate::platform::spawn(async move {
                    use tokio_stream::StreamExt;

                    let mut handle = object_transfer_handle.handle;
                    let orientation = handle.orientation;

                    info!(target: "citadel", "[ASYNC_KERNEL] File transfer orientation: {:?}", orientation);

                    // Auto-accept incoming transfers for server storage
                    if let Err(e) = handle.accept() {
                        error!(target: "citadel", "[ASYNC_KERNEL] Failed to accept file transfer: {:?}", e);
                        return;
                    }

                    info!(target: "citadel", "[ASYNC_KERNEL] File transfer accepted, processing...");

                    // Process transfer status events
                    while let Some(status) = handle.next().await {
                        match status {
                            ObjectTransferStatus::ReceptionBeginning(file_path, transfer_type) => {
                                info!(target: "citadel", "[ASYNC_KERNEL] File transfer beginning: {:?}, type: {:?}", file_path, transfer_type);
                            }
                            ObjectTransferStatus::ReceptionTick(_cid, _rel_group_id, percent) => {
                                debug!(target: "citadel", "[ASYNC_KERNEL] File transfer progress: {}%", percent);
                            }
                            ObjectTransferStatus::ReceptionComplete => {
                                info!(target: "citadel", "[ASYNC_KERNEL] File transfer reception complete");
                            }
                            ObjectTransferStatus::TransferComplete => {
                                info!(target: "citadel", "[ASYNC_KERNEL] File transfer (send) complete");
                            }
                            ObjectTransferStatus::Fail(err) => {
                                error!(target: "citadel", "[ASYNC_KERNEL] File transfer failed: {}", err);
                            }
                            _ => {
                                debug!(target: "citadel", "[ASYNC_KERNEL] File transfer status: {:?}", status);
                            }
                        }
                    }

                    info!(target: "citadel", "[ASYNC_KERNEL] File transfer handle completed");
                });
            }

            evt => {
                debug!(target: "citadel", "[ASYNC_KERNEL] Unhandled event: {evt:?}");
            }
        }

        Ok(())
    }

    async fn on_stop(&mut self) -> Result<(), NetworkError> {
        info!(target: "citadel", "NetKernel stopping - broadcasting shutdown to connected clients");

        // Inform every connected client via the dedicated ServerShutdown
        // variant. Previously this used WorkspaceProtocolResponse::Error,
        // which caused UIs to render a red error toast on every planned
        // restart - misleading because graceful shutdown is a normal
        // operational event, not a failure.
        const DRAIN_SECONDS: u64 = 2;
        self.broadcast(
            WorkspaceProtocolResponse::ServerShutdown {
                message: "Server is shutting down for a planned restart.".to_string(),
                drain_seconds: DRAIN_SECONDS,
            },
            None,
        );

        // Allow brief drain period for in-flight requests
        info!(target: "citadel", "Allowing {DRAIN_SECONDS}s drain period for in-flight requests");
        crate::platform::sleep(std::time::Duration::from_secs(DRAIN_SECONDS)).await;

        info!(target: "citadel", "NetKernel stopped");
        Ok(())
    }
}

impl<R: Ratchet + Send + Sync + 'static> AsyncWorkspaceServerKernel<R> {
    /// Sets the NodeRemote after the node has been built
    ///
    /// This method provides a way to set the node remote after kernel initialization,
    /// which is useful when the remote is not available during construction.
    pub async fn set_node_remote_async(&self, node_remote: NodeRemote<R>) {
        info!(target: "citadel", "[ASYNC_KERNEL] Setting NodeRemote for AsyncWorkspaceServerKernel");
        *self.node_remote.write() = Some(node_remote.clone());
        self.domain_operations
            .backend_tx_manager
            .set_node_remote(node_remote);
        info!(target: "citadel", "[ASYNC_KERNEL] NodeRemote set for AsyncWorkspaceServerKernel");
    }
}

#[cfg(test)]
mod shutdown_tests {
    //! Tests for the graceful-shutdown broadcast path.
    //!
    //! The behaviour under test is `on_stop`: it must broadcast a
    //! `ServerShutdown` variant (NOT `Error`) to every subscriber so
    //! UIs can tell a planned restart apart from a real failure and
    //! render the appropriate UX (reconnect countdown vs red toast).
    use super::*;
    use citadel_sdk::prelude::{NetKernel, StackedRatchet};

    /// Drives `on_stop` against a fresh kernel and asserts the
    /// resulting broadcast is `ServerShutdown { .. }`.
    ///
    /// We start the broadcast subscriber in a background task and
    /// receive *before* awaiting `on_stop` to completion, so we don't
    /// have to pay the full real-time drain delay - the broadcast is
    /// emitted synchronously at the top of `on_stop`, before its sleep.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn on_stop_broadcasts_server_shutdown_not_error() {
        let mut kernel = AsyncWorkspaceServerKernel::<StackedRatchet>::new(None);
        let mut rx = kernel.subscribe_broadcast();

        let receive = tokio::spawn(async move {
            tokio::time::timeout(std::time::Duration::from_secs(5), rx.recv())
                .await
                .expect("broadcast must arrive before timeout")
                .expect("broadcast channel must not error")
        });

        // `on_stop` from the NetKernel trait. The broadcast is emitted
        // synchronously at the top of the function, then it sleeps for
        // a small drain window. The receiver task above will pick up
        // the broadcast immediately and complete before this returns.
        kernel.on_stop().await.expect("on_stop");

        let msg = receive.await.expect("subscriber task should complete");
        match msg.response {
            WorkspaceProtocolResponse::ServerShutdown { drain_seconds, message } => {
                assert!(drain_seconds >= 1, "drain_seconds should be > 0 ({drain_seconds})");
                assert!(
                    !message.is_empty(),
                    "message should be a human-readable description, got empty"
                );
            }
            other => panic!(
                "expected ServerShutdown, got {other:?}. Regression: a future change must \
                 NOT use Error here - it would render as a red error toast on every planned restart."
            ),
        }
        // exclude_cid is None: the shutdown signal must reach every
        // connected client, including the one that initiated the
        // restart (if any). A future change to set this to Some(_)
        // would silently drop the notification on certain clients.
        assert!(
            msg.exclude_cid.is_none(),
            "shutdown broadcast must not exclude any CID"
        );
    }
}

#[cfg(test)]
mod content_segment_tests {
    //! Boundary tests for `validate_content_segment`. The function is
    //! the only thing standing between user-supplied node names and
    //! `tokio::fs::write` underneath the content directory; if any of
    //! the rejection rules ever loosen, a malicious or malformed name
    //! could escape the content tree.
    use super::validate_content_segment;

    #[test]
    fn accepts_a_normal_name() {
        validate_content_segment("Engineering").expect("normal name must be accepted");
        validate_content_segment("Q4-Planning").expect("dashes are fine");
        validate_content_segment("Office 1").expect("spaces are fine");
        validate_content_segment("café").expect("non-ascii is fine");
    }

    #[test]
    fn rejects_empty() {
        assert!(validate_content_segment("").is_err());
    }

    #[test]
    fn rejects_traversal_sentinels() {
        assert!(validate_content_segment(".").is_err());
        assert!(validate_content_segment("..").is_err());
    }

    #[test]
    fn rejects_path_separators() {
        // `Path::join` interprets a leading slash as an absolute
        // root, which would let a malicious caller redirect the write
        // to /etc/anything; backslash is rejected too because `tokio::fs`
        // on Windows treats it as a separator.
        assert!(validate_content_segment("foo/bar").is_err());
        assert!(validate_content_segment("/etc/passwd").is_err());
        assert!(validate_content_segment("foo\\bar").is_err());
        assert!(validate_content_segment("\\\\server\\share").is_err());
    }

    #[test]
    fn rejects_traversal_via_relative_segments() {
        assert!(validate_content_segment("../../etc/evil").is_err());
        assert!(validate_content_segment("..\\..\\windows").is_err());
    }

    #[test]
    fn rejects_hidden_dot_prefixes() {
        // Blocks `.git`, `.ssh`, `.well-known`, etc. — these aren't
        // legitimate workspace names and a name like `.config` could
        // shadow operationally-sensitive directories if the content
        // root happened to be a user home directory.
        assert!(validate_content_segment(".git").is_err());
        assert!(validate_content_segment(".env").is_err());
        assert!(validate_content_segment(".hiddenfile").is_err());
    }

    #[test]
    fn rejects_nul_byte() {
        assert!(validate_content_segment("foo\0bar").is_err());
    }
}

#[cfg(test)]
mod structure_seed_idempotency_tests {
    //! Regression tests for the seed-once guard in `initialize_workspace_structure`.
    //!
    //! `on_start` invokes that function on EVERY boot. Before the guard, it minted fresh UUIDs
    //! and appended, so a server on a persistent (filesystem) backend gained a complete duplicate
    //! of every office and room on each restart - and `deploy.sh` restarts the server on every
    //! deploy, so a live workspace would visibly corrupt itself over time. Reproduced on real
    //! hardware: boot 1 created 3 offices / 8 rooms, boot 2 against the same volume took it to
    //! 6 / 16.
    //!
    //! Nothing caught this because dev and CI run the server on the in-memory backend, where
    //! every boot legitimately starts from an empty store.
    //!
    //! These tests drive the REAL boot sequence - `inject_admin_user` followed by
    //! `initialize_workspace_structure`, exactly as `on_start` does - rather than hand-feeding the
    //! seed decision. That matters: the decision now lives in durable markers written by
    //! `inject_admin_user`, so a mistake in ITS workspace-exists detection would break production
    //! while leaving a hand-fed test green.
    use super::*;
    use crate::config::{OfficeConfig, RoomConfig};
    use citadel_sdk::prelude::StackedRatchet;
    use citadel_workspace_types::structs::{DomainNode, DomainPermissions};

    const MASTER_PASSWORD: &str = "test-master-password";

    type Kernel = AsyncWorkspaceServerKernel<StackedRatchet>;

    /// A kernel wired the way a real server is: it HAS a structure configured, so
    /// `inject_admin_user` takes on a seed obligation when it creates a fresh workspace. Setting
    /// the field directly (rather than going through the async constructor) keeps the tests off
    /// the filesystem while still exercising the production wiring.
    fn kernel() -> Kernel {
        let mut k = AsyncWorkspaceServerKernel::<StackedRatchet>::new(None);
        k.workspace_structure = Some((one_office_one_room(), None));
        k
    }

    /// A kernel with NO structure configured, as a server whose kernel.toml sets no content
    /// directory would be.
    fn kernel_without_structure() -> Kernel {
        AsyncWorkspaceServerKernel::<StackedRatchet>::new(None)
    }

    fn one_office_one_room() -> WorkspaceStructureConfig {
        WorkspaceStructureConfig {
            name: "Test Workspace".to_string(),
            description: None,
            offices: vec![OfficeConfig {
                name: "General".to_string(),
                description: None,
                // No markdown_file: keeps the test off the filesystem entirely.
                markdown_file: None,
                chat_enabled: true,
                rules: None,
                default_permissions: DomainPermissions::default(),
                is_default: true,
                rooms: vec![RoomConfig {
                    name: "Random".to_string(),
                    description: None,
                    markdown_file: None,
                    chat_enabled: true,
                    rules: None,
                    default_permissions: DomainPermissions::default(),
                }],
            }],
        }
    }

    /// One server boot, in the same order `on_start` performs it.
    async fn boot(kernel: &Kernel, config: &WorkspaceStructureConfig) {
        kernel
            .inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject_admin_user");
        kernel
            .initialize_workspace_structure(config, None)
            .await
            .expect("initialize_workspace_structure");
    }

    async fn nodes(kernel: &Kernel) -> std::collections::HashMap<String, DomainNode> {
        kernel
            .domain_operations
            .backend_tx_manager
            .get_all_nodes()
            .await
            .expect("read nodes")
    }

    /// A store established BEFORE either seed marker existed: it has a root workspace, but no
    /// `structure_seeded` and no `structure_seed_pending`. This is what an upgraded deployment
    /// looks like, and it must never be re-seeded.
    async fn establish_pre_marker_workspace(kernel: &Kernel) {
        let workspace = citadel_workspace_types::structs::Workspace {
            id: crate::WORKSPACE_ROOT_ID.to_string(),
            name: crate::DEFAULT_ROOT_WORKSPACE_NAME.to_string(),
            description: "An existing deployment".to_string(),
            owner_id: UNASSIGNED_OWNER.to_string(),
            members: vec![],
            offices: vec![],
            metadata: vec![],
            accepted_domains: Vec::new(),
        };
        let backend = &kernel.domain_operations.backend_tx_manager;
        backend
            .insert_workspace(crate::WORKSPACE_ROOT_ID.to_string(), workspace.clone())
            .await
            .expect("insert legacy workspace");
        backend
            .insert_domain(
                crate::WORKSPACE_ROOT_ID.to_string(),
                citadel_workspace_types::structs::Domain::Workspace { workspace },
            )
            .await
            .expect("insert legacy domain");
    }

    fn office_node(id: &str, name: &str) -> DomainNode {
        DomainNode {
            id: id.to_string(),
            parent_id: Some(crate::WORKSPACE_ROOT_ID.to_string()),
            entity_type: citadel_workspace_types::structs::NodeEntityType::Child(
                "office".to_string(),
            ),
            depth: 1,
            name: name.to_string(),
            description: String::new(),
            owner_id: UNASSIGNED_OWNER.to_string(),
            members: vec![],
            children: Vec::new(),
            mdx_content: String::new(),
            mdx_content_hash: citadel_workspace_types::structs::mdx_content_hash(""),
            rules: None,
            chat_enabled: true,
            chat_channel_id: None,
            default_permissions: DomainPermissions::default(),
            metadata: Vec::new(),
            allowed_child_types: None,
            is_default: true,
            created_at: 0,
            updated_at: 0,
        }
    }

    /// The original bug: a restart must not deposit a second copy of the tree.
    #[tokio::test]
    async fn second_boot_does_not_duplicate_the_tree() {
        let k = kernel();
        let config = one_office_one_room();

        boot(&k, &config).await;
        let after_first = nodes(&k).await;

        boot(&k, &config).await; // the restart
        let after_second = nodes(&k).await;

        // Prove the test is not vacuous by NAME, not by a hardcoded count: if seeding silently
        // produced nothing, the comparison below would be 0 == 0 and pass while testing nothing.
        assert!(
            after_first.values().any(|n| n.name == "General"),
            "first boot did not create the configured office; the test would be vacuous"
        );
        assert!(
            after_first.values().any(|n| n.name == "Random"),
            "first boot did not create the configured room; the test would be vacuous"
        );

        assert_eq!(
            after_second.len(),
            after_first.len(),
            "restart duplicated the tree ({} nodes -> {} nodes). On a filesystem backend this \
             grows an extra copy of every office and room on every single deploy.",
            after_first.len(),
            after_second.len()
        );

        // Cardinality alone is not enough - a re-seed that also wiped the old tree would keep the
        // count equal while silently rotating every UUID, dangling every stored reference.
        let mut first: Vec<_> = after_first.keys().cloned().collect();
        let mut second: Vec<_> = after_second.keys().cloned().collect();
        first.sort();
        second.sort();
        assert_eq!(
            first, second,
            "node IDs changed across a restart; existing references would dangle"
        );
    }

    /// Deleting every office is a deliberate act and must survive a restart.
    #[tokio::test]
    async fn deleting_every_office_does_not_resurrect_the_defaults() {
        let k = kernel();
        let config = one_office_one_room();

        boot(&k, &config).await;
        assert!(
            !nodes(&k).await.is_empty(),
            "precondition: first boot seeds"
        );

        // The admin deletes everything.
        k.domain_operations
            .backend_tx_manager
            .save_nodes(&std::collections::HashMap::new())
            .await
            .expect("delete every node");

        boot(&k, &config).await;

        let after = nodes(&k).await;
        assert!(
            after.is_empty(),
            "the defaults were resurrected into a workspace the admin had emptied ({} nodes \
             reappeared). Config describes the INITIAL state of a new workspace.",
            after.len()
        );
    }

    /// An ESTABLISHED workspace that predates the markers AND was emptied by an admin must not be
    /// re-seeded on upgrade. This is the case a contents-based check gets wrong: it has no marker
    /// and no offices, so "is the tree empty?" reads it as brand new.
    #[tokio::test]
    async fn emptied_pre_marker_workspace_is_not_reseeded_on_upgrade() {
        let k = kernel();
        establish_pre_marker_workspace(&k).await;

        boot(&k, &one_office_one_room()).await;

        let after = nodes(&k).await;
        assert!(
            after.is_empty(),
            "the defaults were resurrected into an established workspace that an admin had \
             emptied ({} nodes reappeared). An empty tree is not the same fact as a NEW workspace.",
            after.len()
        );
        assert!(
            k.domain_operations
                .backend_tx_manager
                .is_structure_seeded()
                .await
                .expect("read marker"),
            "the seeded marker must be back-filled so later boots take the cheap path"
        );
    }

    /// A populated pre-marker store must be recognised as established, not duplicated.
    #[tokio::test]
    async fn populated_pre_marker_workspace_is_backfilled_not_reseeded() {
        let k = kernel();
        establish_pre_marker_workspace(&k).await;

        let mut existing = std::collections::HashMap::new();
        existing.insert(
            "legacy-office".to_string(),
            office_node("legacy-office", "Engineering"),
        );
        k.domain_operations
            .backend_tx_manager
            .save_nodes(&existing)
            .await
            .expect("save legacy tree");

        boot(&k, &one_office_one_room()).await;

        let after = nodes(&k).await;
        assert_eq!(
            after.len(),
            1,
            "a pre-marker workspace was re-seeded and now has {} nodes",
            after.len()
        );
        assert!(
            after.contains_key("legacy-office"),
            "the existing office must survive untouched"
        );
    }

    /// A first boot that dies before the tree is written must be RESUMED, not abandoned.
    ///
    /// The root workspace exists but no structure was ever saved. Without the pending marker that
    /// store is indistinguishable from an established pre-marker workspace, so the back-fill would
    /// stamp it "seeded" and it would be left with no offices forever. Note this needs no crash to
    /// trigger: a transient failure of the node write aborts `on_start`, and the container simply
    /// restarts into exactly this state.
    #[tokio::test]
    async fn interrupted_first_boot_is_resumed_not_abandoned() {
        let k = kernel();
        let config = one_office_one_room();

        // Boot 1 creates the root workspace, then dies before seeding the structure.
        k.inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject_admin_user");
        assert!(
            k.domain_operations
                .backend_tx_manager
                .is_structure_seed_pending()
                .await
                .expect("read pending"),
            "creating a fresh workspace must record that it still owes a seed"
        );
        assert!(
            nodes(&k).await.is_empty(),
            "precondition: nothing seeded yet"
        );

        // Boot 2: the process comes back up against the same store.
        boot(&k, &config).await;

        let after = nodes(&k).await;
        assert!(
            after.values().any(|n| n.name == "General"),
            "an interrupted first boot was abandoned: the workspace was left with no offices \
             ({} nodes). The seed obligation must survive the interruption.",
            after.len()
        );
        assert!(
            !k.domain_operations
                .backend_tx_manager
                .is_structure_seed_pending()
                .await
                .expect("read pending"),
            "the pending marker must be cleared once the debt is paid"
        );
    }

    /// The seed obligation must be recorded BEFORE the root workspace is persisted.
    ///
    /// The two writes are independent (no transaction spans them), so the gap between them has a
    /// failure mode - and the orderings are not symmetric. Marker-then-workspace leaves a store
    /// with a marker and no workspace, which self-heals: the next boot creates the workspace and
    /// seeds it. Workspace-then-marker leaves a store with a workspace and NO marker, which is
    /// indistinguishable from an established pre-marker store, so the back-fill stamps it "seeded"
    /// and it is left with no offices forever.
    ///
    /// This test pins the recoverable ordering by reproducing the interrupted state directly: the
    /// marker is set, the workspace was never created, and a subsequent boot must still produce a
    /// fully seeded workspace.
    #[tokio::test]
    async fn seed_obligation_is_recorded_before_the_workspace_is_persisted() {
        let k = kernel();
        let backend = &k.domain_operations.backend_tx_manager;

        // Reproduce a first boot that died between the two writes, in the SAFE order: the
        // obligation was recorded, the workspace never made it.
        backend
            .mark_structure_seed_pending()
            .await
            .expect("mark pending");
        assert!(
            k.get_domain(crate::WORKSPACE_ROOT_ID)
                .await
                .expect("read domain")
                .is_none(),
            "precondition: the workspace was never persisted"
        );

        // The next boot must finish the job rather than give up.
        boot(&k, &one_office_one_room()).await;

        let after = nodes(&k).await;
        assert!(
            after.values().any(|n| n.name == "General"),
            "a first boot interrupted between recording the obligation and persisting the \
             workspace was not recovered: the workspace has {} nodes. Recording the obligation \
             first is what makes that gap self-healing.",
            after.len()
        );
        assert!(
            backend.is_structure_seeded().await.unwrap(),
            "the workspace should now be marked seeded"
        );
    }

    /// A boot that wrote the tree but died before recording it must FINALISE, not re-seed.
    ///
    /// `save_nodes` succeeded, `mark_structure_seeded` did not - so the next boot finds a seed
    /// still owed AND a tree already present. The tree is necessarily complete (`save_nodes`
    /// writes the whole node map as one blob under one key, so it is all-or-nothing), and the
    /// only correct move is to record it as seeded. Seeding again would deposit a second copy of
    /// the entire tree on top of the first - the original bug.
    #[tokio::test]
    async fn tree_written_but_seed_unrecorded_is_finalised_not_duplicated() {
        let k = kernel();
        let backend = &k.domain_operations.backend_tx_manager;

        // Reproduce the state left by that interrupted boot: workspace created, obligation still
        // owed, tree fully written, `seeded` never recorded.
        k.inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject_admin_user");
        let mut written = std::collections::HashMap::new();
        written.insert(
            "already-written-office".to_string(),
            office_node("already-written-office", "General"),
        );
        backend
            .save_nodes(&written)
            .await
            .expect("simulate the completed save_nodes");
        assert!(
            backend.is_structure_seed_pending().await.unwrap(),
            "precondition: the seed is still owed"
        );
        assert!(
            !backend.is_structure_seeded().await.unwrap(),
            "precondition: the boot died before recording the seed"
        );

        // The next boot.
        boot(&k, &one_office_one_room()).await;

        let after = nodes(&k).await;
        assert_eq!(
            after.len(),
            1,
            "the existing tree was seeded over rather than recorded: {} nodes now exist. A tree \
             present while a seed is owed means the previous boot wrote it and died before \
             recording it - it must be finalised, never duplicated.",
            after.len()
        );
        assert!(
            after.contains_key("already-written-office"),
            "the tree written by the interrupted boot must survive untouched"
        );
        assert!(
            backend.is_structure_seeded().await.unwrap(),
            "the interrupted transition must be completed: the workspace is now seeded"
        );
        assert!(
            !backend.is_structure_seed_pending().await.unwrap(),
            "and the obligation discharged"
        );
    }

    /// A server booted with NO structure configured must not arm a seed obligation.
    ///
    /// `on_start` only calls `initialize_workspace_structure` when a structure is configured, so
    /// an obligation armed on such a boot would never be discharged - it would sit there while the
    /// workspace ran and accumulated real content, and the first deploy that ADDED a structure
    /// config would find `pending == true` and inject the baked-in defaults into an established
    /// workspace. The obligation may only be taken on if something is going to discharge it.
    #[tokio::test]
    async fn no_structure_config_means_no_seed_obligation() {
        let k = kernel_without_structure();
        assert!(
            k.workspace_structure.is_none(),
            "precondition: this kernel has no structure configured"
        );

        k.inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject_admin_user");

        assert!(
            !k.domain_operations
                .backend_tx_manager
                .is_structure_seed_pending()
                .await
                .expect("read pending"),
            "a seed obligation was armed on a server with nothing to seed. It would never be \
             discharged, and a later deploy that added a structure config would inject the \
             defaults into this by-then-established workspace."
        );
    }

    /// The boot-time decision itself: `inject_admin_user` must record the seed obligation on a
    /// fresh store and must NOT resurrect it on any later boot. This is the wiring the rest of the
    /// guard depends on, so it is pinned directly rather than assumed.
    #[tokio::test]
    async fn inject_admin_user_records_the_seed_obligation_exactly_once() {
        let k = kernel();
        let backend = &k.domain_operations.backend_tx_manager;

        assert!(
            !backend.is_structure_seed_pending().await.unwrap(),
            "a virgin store owes nothing yet"
        );

        // First boot: creates the workspace and takes on the seed obligation.
        k.inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject 1");
        assert!(
            backend.is_structure_seed_pending().await.unwrap(),
            "creating the root workspace must record the seed obligation"
        );

        k.initialize_workspace_structure(&one_office_one_room(), None)
            .await
            .expect("seed");
        assert!(backend.is_structure_seeded().await.unwrap());
        assert!(
            !backend.is_structure_seed_pending().await.unwrap(),
            "the obligation must be discharged once the tree is written"
        );

        // Second boot: the workspace already exists, so no new obligation may be taken on -
        // otherwise every restart would re-enter the seeding path.
        k.inject_admin_user(MASTER_PASSWORD)
            .await
            .expect("inject 2");
        assert!(
            !backend.is_structure_seed_pending().await.unwrap(),
            "a restart must not re-arm the seed obligation"
        );
    }
}
