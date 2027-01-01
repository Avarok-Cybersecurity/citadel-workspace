use crate::config::{ServerConfig, WorkspaceStructureConfig};
use citadel_logging::info;
#[cfg(not(target_family = "wasm"))]
use citadel_logging::{setup_log, warn};
use citadel_sdk::prelude::{
    ArgonDefaultServerSettings, BackendType, LinkManagerMode, NetworkError, NodeBuilder, NodeType,
    PlatformOps, ServerMiscSettings, StackedRatchet,
};
#[cfg(not(target_family = "wasm"))]
use citadel_sdk::prelude::{MaxSecurityLevel, SecurityLevel};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use std::net::SocketAddr;
#[cfg(not(target_family = "wasm"))]
use std::path::Path;

#[cfg(not(target_family = "wasm"))]
mod backend_choice;
#[cfg(test)]
mod backend_choice_tests;
pub mod handlers;
mod hosted_kernel;
#[cfg(test)]
mod hosted_kernel_tests;
#[cfg(test)]
mod hosted_kernel_wake_tests;
pub mod kernel;
pub mod listener_advert;
#[cfg(test)]
mod listener_advert_tests;
pub mod network;
#[cfg(test)]
mod network_tests;
pub mod path_policy;
#[cfg(test)]
mod path_policy_tests;
mod platform;
pub mod server_limits;
#[cfg(not(target_family = "wasm"))]
pub mod tls_provider;
#[cfg(all(test, not(target_family = "wasm")))]
mod tls_provider_tests;
pub mod web_listener;
#[cfg(test)]
mod web_listener_tests;
#[cfg(not(target_family = "wasm"))]
pub use backend_choice::select_backend_type;

pub use citadel_workspace_types::WORKSPACE_ROOT_ID;
pub const WORKSPACE_MASTER_PASSWORD_KEY: &str = "workspace_master_password";
/// The root workspace's name when the operator configured none (`ServerConfig::workspace_name`).
pub const DEFAULT_ROOT_WORKSPACE_NAME: &str = "Root Workspace";
/// The longest `workspace_name` a server accepts: the limit the hosted control plane applies to
/// the name a workspace is created with.
pub const MAX_WORKSPACE_NAME_CHARS: usize = 64;
/// The longest workspace description a rename accepts.
pub const MAX_WORKSPACE_DESCRIPTION_CHARS: usize = 500;

pub mod config {
    use citadel_workspace_types::structs::DomainPermissions;
    use serde::Deserialize;

    /// Main server configuration from kernel.toml
    //
    // Debug is implemented manually below to redact
    // `workspace_master_password`. Deriving Debug here would dump the
    // password in plaintext when `info!(?config, ...)` formats the
    // value — and that line runs at the production INFO level on
    // every boot, so the secret would land in `docker compose logs`
    // and any log aggregator the operator wires up.
    #[derive(Deserialize, Clone)]
    #[serde(deny_unknown_fields)]
    pub struct ServerConfig {
        pub bind_addr: String,
        /// `sqlite`, `filesystem` or `in-memory`; required, here or as WORKSPACE_BACKEND
        /// (`select_backend_type`).
        pub backend: Option<String>,
        /// Data directory for the sqlite and filesystem backends; required with them, here or
        /// as WORKSPACE_DATA_DIR.
        pub data_dir: Option<String>,
        /// Workspace master password. Can be overridden by WORKSPACE_MASTER_PASSWORD env var.
        /// Server refuses to start if neither config nor env var provides a non-empty password.
        #[serde(default)]
        pub workspace_master_password: String,
        /// Path to directory containing workspace.json and office/room CONTENT.md files
        /// The directory structure defines offices (subdirs) and rooms (nested subdirs)
        pub content_base_dir: Option<String>,
        /// File transfer configuration
        pub file_transfer: Option<FileTransferConfig>,
        /// Whether the first account to CONNECT becomes the workspace admin.
        ///
        /// Overridden by WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN. Defaults to
        /// false: see `resolve_first_connect_admin` for why the safe value is
        /// the default and why the unsafe one has to be asked for by name.
        pub allow_first_connect_admin: Option<bool>,
        /// The root workspace's name. Seeded into a fresh store, and given to a stored root
        /// workspace still named the default; never written over a name an administrator chose.
        /// Unset keeps `DEFAULT_ROOT_WORKSPACE_NAME`. See `resolve_workspace_name`.
        pub workspace_name: Option<String>,
        /// Whether users must have accepted Avarok's platform terms before diagnostics can be
        /// switched on. True for an Avarok-hosted tenant, whose sign-up showed them; false for a
        /// self-hosted server, whose users never saw them. No default: a server that does not
        /// say refuses to start. See `resolve_require_platform_terms`.
        pub require_platform_terms: Option<bool>,
        /// The Documents relay's limits. No default: a server that does not say refuses to
        /// start. See `resolve_documents_relay`.
        pub documents: Option<crate::kernel::documents::DocumentsConfig>,
        /// Live secure links each member may hold of their own. Required by the native server,
        /// which has no plan to read it from; 0 is allowed. See `resolve_secure_link_quota`.
        /// A hosted tenant's limits come from its plan instead (`LinkQuotaSource`).
        pub secure_links_per_member: Option<u32>,
        /// Live secure links the whole workspace shares beyond each member's own. Required
        /// alongside `secure_links_per_member`; 0 is allowed.
        pub secure_links_pool: Option<u32>,
        /// How many documents shared in chats the whole workspace may hold, counted across every
        /// node. Required by the native server, which has no plan to read it from; 0 is allowed.
        /// See `resolve_chat_document_limit`. A hosted tenant's comes from its plan instead
        /// (`ChatDocumentLimitSource`).
        pub chat_documents_limit: Option<u32>,
        /// The largest file a node's chat keeps on the server, in bytes. Required, native and
        /// hosted alike (a hosted tenant's kernel.toml is written by its control plane): a default
        /// would be a size nobody chose. See `resolve_chat_attachment_limits`.
        pub chat_attachment_max_bytes: Option<u64>,
        /// The most files one node's chat keeps on the server. Required alongside
        /// `chat_attachment_max_bytes`, for the same reason. See `resolve_chat_attachment_limits`.
        pub chat_attachment_max_files_per_node: Option<u32>,
        /// How people sign in: the OPRF seed file, the Argon2id cost and the admission check.
        /// Required by the native server and refused by a hosted one, whose host supplies it.
        /// See `kernel::sign_in::config`.
        pub sign_in: Option<crate::kernel::sign_in::config::NativeSignInConfig>,
        /// Apps' server egress (`net.server`). Absent: the server makes no request for any
        /// app, and every such call is answered unavailable. See `resolve_server_egress`.
        pub app_server_egress: Option<AppServerEgressConfig>,
        /// STUN servers the node learns its NAT mapping from: at least three distinct
        /// `host:port` endpoints. Required by the native server, with no default list; refused
        /// by a hosted one, whose host supplies them. See `crate::network`.
        pub stun_servers: Option<Vec<String>>,
        /// `[path_policy]`: the network paths peer connections may take, in order, with each
        /// one's attempt timeout and traffic classes. Required by the native server, with no
        /// default; refused by a hosted one, whose host supplies it from the tenant's plan.
        /// See `crate::path_policy`.
        pub path_policy: Option<crate::path_policy::PathPolicyConfig>,
        /// `[identity]`: the server's canonical domain, former domains and how clients
        /// discover its key. Required by every server, with no default for any key. See
        /// `kernel::server_identity::config`.
        pub identity: Option<crate::kernel::server_identity::config::IdentityConfig>,
        /// `[mailbox]`: how long the mailbox keeps an item for a member's offline device and
        /// how much it holds. Required by every server, with no default for any key. See
        /// `kernel::mailbox::config`.
        pub mailbox: Option<crate::kernel::mailbox::config::MailboxConfig>,
        /// `[ended_pairs]`: how long, and how many, ended contact pairs the server keeps per
        /// account, so a device can say who removed a contact. Required by every server, with no
        /// default for any key. See `kernel::ended_pairs`.
        pub ended_pairs: Option<crate::kernel::ended_pairs::EndedPairsConfig>,
        /// `[peer_resumes]`: which resumes of a parked peer link the server routes. A file
        /// without it routes the ones the server vouches for. See `kernel::peer_resumes`.
        pub peer_resumes: Option<crate::kernel::peer_resumes::PeerResumesConfig>,
        /// `[peer_exchanges]`: when the server ends an unanswered key exchange between two
        /// members. A file without it ends one after two minutes. See `kernel::peer_exchanges`.
        pub peer_exchanges: Option<crate::kernel::peer_exchanges::PeerExchangesConfig>,
        /// `[wake]`: how long a wake notice's link opens its item. Required by every server, with
        /// no default. See `kernel::wake_notices::config`.
        pub wake: Option<crate::kernel::wake_notices::config::WakeConfig>,
        /// `[web]`: the WebSocket listener a native server opens for browsers and the URL it
        /// advertises. Absent: neither. Refused by a hosted server. See `crate::web_listener`.
        pub web: Option<crate::web_listener::WebConfig>,
        /// `[advertise]`: whether a native server tells its clients the addresses it listens on,
        /// and which. Required by the native server, with no default; refused by a hosted one.
        /// See `crate::listener_advert`.
        pub advertise: Option<crate::listener_advert::AdvertiseConfig>,
        /// `[vpn_exit]`: this server as a VPN exit to members who hold Use VPN
        /// (`kernel::workspace_vpn::exit_config`). Off without it; refused by a build without VPN
        /// and by a hosted server.
        pub vpn_exit: Option<toml::Table>,
    }

    /// What server egress must know about the deployment it runs in: the host its pages are
    /// served from, which no app's request may reach, whatever its grant.
    #[derive(Deserialize, Debug, Clone)]
    #[serde(deny_unknown_fields)]
    pub struct AppServerEgressConfig {
        /// Lowercase, no scheme or port (`acme.work.example`).
        pub page_origin_host: String,
    }

    impl std::fmt::Debug for ServerConfig {
        fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            // Marker, not the password length, so `{:?}` output gives
            // zero signal about the secret. Distinguish "set" from
            // "empty" because an empty value usually means the env
            // override missed — useful in startup diagnostics — while
            // still never echoing the real string.
            let password_state = if self.workspace_master_password.is_empty() {
                "<empty>"
            } else {
                "<redacted>"
            };
            f.debug_struct("ServerConfig")
                .field("bind_addr", &self.bind_addr)
                .field("backend", &self.backend)
                .field("data_dir", &self.data_dir)
                .field("workspace_master_password", &password_state)
                .field("content_base_dir", &self.content_base_dir)
                .field("file_transfer", &self.file_transfer)
                .field("allow_first_connect_admin", &self.allow_first_connect_admin)
                .field("workspace_name", &self.workspace_name)
                .field("require_platform_terms", &self.require_platform_terms)
                .field("documents", &self.documents)
                .field("secure_links_per_member", &self.secure_links_per_member)
                .field("secure_links_pool", &self.secure_links_pool)
                .field("chat_documents_limit", &self.chat_documents_limit)
                .field("chat_attachment_max_bytes", &self.chat_attachment_max_bytes)
                .field(
                    "chat_attachment_max_files_per_node",
                    &self.chat_attachment_max_files_per_node,
                )
                .field("sign_in", &self.sign_in)
                .field("app_server_egress", &self.app_server_egress)
                .field("stun_servers", &self.stun_servers)
                .field("path_policy", &self.path_policy)
                .field("identity", &self.identity)
                .field("mailbox", &self.mailbox)
                .field("ended_pairs", &self.ended_pairs)
                .field("peer_resumes", &self.peer_resumes)
                .field("peer_exchanges", &self.peer_exchanges)
                .field("wake", &self.wake)
                .field("web", &self.web)
                .field("advertise", &self.advertise)
                .finish()
        }
    }

    /// File transfer configuration section
    #[derive(Deserialize, Debug, Clone)]
    pub struct FileTransferConfig {
        /// Enable server-mediated file transfers
        #[serde(default = "default_true")]
        pub allow_server_file_transfer: bool,
        /// Enable RE-VFS (Remote Encrypted Virtual File System) storage
        #[serde(default = "default_true")]
        pub allow_server_revfs_storage: bool,
        /// Maximum file size for transfers (in megabytes)
        #[serde(default = "default_max_file_size")]
        pub max_file_transfer_size_mb: u64,
        /// RE-VFS storage quota per peer (in megabytes)
        #[serde(default = "default_revfs_quota")]
        pub revfs_storage_quota_mb: u64,
        /// File transfer request TTL (in days)
        #[serde(default = "default_file_ttl")]
        pub file_ttl_days: u32,
    }

    fn default_true() -> bool {
        true
    }
    fn default_max_file_size() -> u64 {
        100
    }
    fn default_revfs_quota() -> u64 {
        100
    }
    fn default_file_ttl() -> u32 {
        7
    }

    impl Default for FileTransferConfig {
        fn default() -> Self {
            Self {
                allow_server_file_transfer: true,
                allow_server_revfs_storage: true,
                max_file_transfer_size_mb: 100,
                revfs_storage_quota_mb: 100,
                file_ttl_days: 7,
            }
        }
    }

    /// Workspace structure configuration from workspaces.json
    #[derive(Deserialize, Debug, Clone)]
    pub struct WorkspaceStructureConfig {
        pub name: String,
        pub description: Option<String>,
        pub offices: Vec<OfficeConfig>,
    }

    /// Office configuration
    #[derive(Deserialize, Debug, Clone)]
    pub struct OfficeConfig {
        pub name: String,
        pub description: Option<String>,
        /// Path to markdown file for the office landing page
        pub markdown_file: Option<String>,
        /// Whether group chat is enabled for this office
        #[serde(default)]
        pub chat_enabled: bool,
        /// Rules displayed to users
        pub rules: Option<String>,
        /// Default permissions for users in this office
        #[serde(default)]
        pub default_permissions: DomainPermissions,
        /// Whether this is the default office for the workspace (navigated to on login)
        #[serde(default)]
        pub is_default: bool,
        /// Nested rooms within this office
        #[serde(default)]
        pub rooms: Vec<RoomConfig>,
    }

    /// Room configuration
    #[derive(Deserialize, Debug, Clone)]
    pub struct RoomConfig {
        pub name: String,
        pub description: Option<String>,
        /// Path to markdown file for the room landing page
        pub markdown_file: Option<String>,
        /// Whether group chat is enabled for this room
        #[serde(default)]
        pub chat_enabled: bool,
        /// Rules displayed to users
        pub rules: Option<String>,
        /// Default permissions for users in this room
        #[serde(default)]
        pub default_permissions: DomainPermissions,
    }

    impl WorkspaceStructureConfig {
        /// Load workspace structure from a directory hierarchy
        ///
        /// The directory must contain:
        /// - workspace.json: Workspace metadata (name, description)
        /// - Subdirectories: Each becomes an office
        /// - Nested subdirectories: Each becomes a room within its parent office
        /// - CONTENT.md files: Required for each office and room
        pub fn from_directory(base_dir: &std::path::Path) -> Result<Self, String> {
            use std::fs;

            // Validate base directory exists
            if !base_dir.is_dir() {
                return Err(format!(
                    "Content base directory does not exist: {:?}",
                    base_dir
                ));
            }

            // Load workspace.json for metadata
            let workspace_json_path = base_dir.join("workspace.json");
            if !workspace_json_path.exists() {
                return Err(format!("workspace.json not found in {:?}", base_dir));
            }

            let workspace_json_content = fs::read_to_string(&workspace_json_path)
                .map_err(|e| format!("Failed to read workspace.json: {}", e))?;

            let workspace_meta: serde_json::Value =
                serde_json::from_str(&workspace_json_content)
                    .map_err(|e| format!("Failed to parse workspace.json: {}", e))?;

            let workspace_name = workspace_meta
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("Workspace")
                .to_string();

            let workspace_description = workspace_meta
                .get("description")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());

            // Scan subdirectories for offices
            let mut offices = Vec::new();
            let mut errors = Vec::new();

            let entries = fs::read_dir(base_dir)
                .map_err(|e| format!("Failed to read directory {:?}: {}", base_dir, e))?;

            for entry in entries {
                let entry = entry.map_err(|e| format!("Failed to read directory entry: {}", e))?;
                let path = entry.path();

                // Skip non-directories and hidden files
                if !path.is_dir() || entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }

                let office_name = entry.file_name().to_string_lossy().to_string();

                // Validate CONTENT.md exists for office
                let office_content_path = path.join("CONTENT.md");
                if !office_content_path.exists() {
                    errors.push(format!("Missing CONTENT.md for space '{}'", office_name));
                    continue;
                }

                // Load office CONTENT.md
                let office_content = fs::read_to_string(&office_content_path).map_err(|e| {
                    format!("Failed to read {}: {}", office_content_path.display(), e)
                })?;

                // Scan for rooms (subdirectories)
                let mut rooms = Vec::new();
                let room_entries = fs::read_dir(&path)
                    .map_err(|e| format!("Failed to read space directory {:?}: {}", path, e))?;

                for room_entry in room_entries {
                    let room_entry =
                        room_entry.map_err(|e| format!("Failed to read space entry: {}", e))?;
                    let room_path = room_entry.path();

                    // Skip non-directories and hidden files
                    if !room_path.is_dir()
                        || room_entry.file_name().to_string_lossy().starts_with('.')
                    {
                        continue;
                    }

                    let room_name = room_entry.file_name().to_string_lossy().to_string();

                    // Validate CONTENT.md exists for room
                    let room_content_path = room_path.join("CONTENT.md");
                    if !room_content_path.exists() {
                        errors.push(format!(
                            "Missing CONTENT.md for space '{}' in space '{}'",
                            room_name, office_name
                        ));
                        continue;
                    }

                    // Load room CONTENT.md
                    let room_content = fs::read_to_string(&room_content_path).map_err(|e| {
                        format!("Failed to read {}: {}", room_content_path.display(), e)
                    })?;

                    // Extract first paragraph as description
                    let room_description = Self::extract_description(&room_content);

                    rooms.push(RoomConfig {
                        name: room_name,
                        description: room_description,
                        markdown_file: Some(room_content_path.to_string_lossy().to_string()),
                        chat_enabled: true, // Default to enabled
                        rules: None,
                        default_permissions: DomainPermissions::default(),
                    });
                }

                // Sort rooms alphabetically
                rooms.sort_by(|a, b| a.name.cmp(&b.name));

                // Extract first paragraph as description
                let office_description = Self::extract_description(&office_content);

                offices.push(OfficeConfig {
                    name: office_name,
                    description: office_description,
                    markdown_file: Some(office_content_path.to_string_lossy().to_string()),
                    chat_enabled: true, // Default to enabled
                    rules: None,
                    default_permissions: DomainPermissions::default(),
                    rooms,
                    is_default: false, // Will be set based on validation in initialize_workspace_structure
                });
            }

            // Sort offices alphabetically
            offices.sort_by(|a, b| a.name.cmp(&b.name));

            // Report any validation errors
            if !errors.is_empty() {
                return Err(format!("Validation errors:\n  - {}", errors.join("\n  - ")));
            }

            if offices.is_empty() {
                return Err(format!(
                    "No spaces found in {:?}. Each subdirectory with a CONTENT.md becomes a space.",
                    base_dir
                ));
            }

            Ok(WorkspaceStructureConfig {
                name: workspace_name,
                description: workspace_description,
                offices,
            })
        }

        /// Extract a description from markdown content (first non-header paragraph)
        fn extract_description(content: &str) -> Option<String> {
            let lines: Vec<&str> = content.lines().collect();
            let mut in_paragraph = false;
            let mut description_lines = Vec::new();

            for line in lines {
                let trimmed = line.trim();

                // Skip headers
                if trimmed.starts_with('#') {
                    in_paragraph = false;
                    description_lines.clear();
                    continue;
                }

                // Skip empty lines at the start
                if trimmed.is_empty() {
                    if in_paragraph {
                        // End of paragraph
                        break;
                    }
                    continue;
                }

                // Skip horizontal rules
                if trimmed.starts_with("---") || trimmed.starts_with("***") {
                    break;
                }

                in_paragraph = true;
                description_lines.push(trimmed);
            }

            if description_lines.is_empty() {
                None
            } else {
                Some(description_lines.join(" "))
            }
        }
    }
}

/// Resolve the configured workspace structure, or `None` when none is configured.
///
/// Extracted from the boot sequence so the decision is testable: a configured
/// structure that cannot be read must STOP the boot.
///
/// Carrying on is not harmless. The seed-pending marker is armed only when a
/// structure actually loaded — deliberately, so that a later deploy adding a
/// structure cannot inject defaults into a workspace that has been live for
/// weeks. So a first boot that swallowed the error records NEITHER marker; the
/// next boot sees none, takes the "predates the seed markers" back-fill branch,
/// and stamps the workspace seeded. It then has no offices, permanently.
pub fn resolve_workspace_structure(
    config: &ServerConfig,
    config_base_path: Option<&std::path::Path>,
) -> Result<Option<(WorkspaceStructureConfig, Option<std::path::PathBuf>)>, NetworkError> {
    if let Some(content_dir) = &config.content_base_dir {
        // New directory-based configuration
        let full_path = if let Some(base) = config_base_path {
            base.join(content_dir)
        } else {
            std::path::PathBuf::from(content_dir)
        };

        info!(target: "citadel", "Loading workspace structure from directory: {:?}", full_path);
        match WorkspaceStructureConfig::from_directory(&full_path) {
            Ok(structure) => {
                info!(target: "citadel", "Loaded workspace structure: {} with {} offices (directory-based)",
                    structure.name, structure.offices.len());
                for office in &structure.offices {
                    info!(target: "citadel", "  - Office '{}' with {} rooms",
                        office.name, office.rooms.len());
                }
                Ok(Some((structure, Some(full_path))))
            }
            Err(e) => Err(NetworkError::msg(format!(
                "Failed to load workspace structure from directory: {e}"
            ))),
        }
    } else {
        info!(target: "citadel", "No workspace structure configured. Use content_base_dir in kernel.toml");
        Ok(None)
    }
}

/// Whether `config` says its users must have accepted Avarok's platform terms. Unset is a
/// configuration error: a default would block a self-hosted server's users on terms they were
/// never shown, or skip them for a hosted one.
pub fn resolve_require_platform_terms(config: &ServerConfig) -> Result<bool, NetworkError> {
    config.require_platform_terms.ok_or_else(|| {
        NetworkError::msg(
            "require_platform_terms must be set: true when users were shown Avarok's platform \
             terms (an Avarok-hosted tenant), false for a self-hosted server",
        )
    })
}

/// The Documents relay `config` describes. Unset is a configuration error: its bounds depend on
/// where the server runs and what its clients send, so no value is right for every server.
pub fn resolve_documents_relay(
    config: &ServerConfig,
) -> Result<kernel::documents::DocumentsRelay, NetworkError> {
    let documents = config.documents.ok_or_else(|| {
        NetworkError::msg(
            "[documents] must be set: max_updates_per_pull, snapshot_min_updates, \
             max_update_bytes, max_snapshot_bytes, max_awareness_bytes, awareness_per_second, \
             appends_per_second, pulls_per_second, compact_at_pending_bytes, \
             max_pending_log_bytes, retain_covered_updates_seqs, max_clients_per_document and \
             max_request_frame_bytes",
        )
    })?;
    kernel::documents::DocumentsRelay::new(documents).map_err(NetworkError::msg)
}

/// The native server's apps egress, if `[app_server_egress]` configures it: the system
/// resolver and an HTTPS client pinned to the addresses the policy checked.
#[cfg(not(target_family = "wasm"))]
pub fn resolve_server_egress(config: &ServerConfig) -> kernel::apps::egress::ServerEgressHandle {
    let egress = config.app_server_egress.as_ref()?;
    let deployment = citadel_app_net_policy::Deployment {
        page_origin_host: egress.page_origin_host.to_ascii_lowercase(),
    };
    let fetcher = std::sync::Arc::new(kernel::apps::egress_native::NativeEgressFetcher);
    Some(std::sync::Arc::new(
        kernel::apps::egress::ServerEgress::new(fetcher, deployment),
    ))
}

/// The secure-link limits `config` sets. Both keys are required: a native server has no plan to
/// read them from, and a default would be a limit nobody chose.
pub fn resolve_secure_link_quota(
    config: &ServerConfig,
) -> Result<kernel::secure_links::quota::LinkQuota, NetworkError> {
    match (config.secure_links_per_member, config.secure_links_pool) {
        (Some(per_member), Some(pool)) => Ok(kernel::secure_links::quota::LinkQuota::counts(
            per_member, pool,
        )),
        _ => Err(NetworkError::msg(
            "secure_links_per_member and secure_links_pool must both be set in kernel.toml: \
             the live secure links each member may hold, and how many more the workspace shares \
             (0 is allowed for either)",
        )),
    }
}

/// The chat-document limit `config` sets. Required: a native server has no plan to read it from,
/// and a default would be a limit nobody chose.
pub fn resolve_chat_document_limit(config: &ServerConfig) -> Result<u32, NetworkError> {
    config.chat_documents_limit.ok_or_else(|| {
        NetworkError::msg(
            "chat_documents_limit must be set in kernel.toml: how many documents shared in chats \
             the whole workspace may hold (0 is allowed)",
        )
    })
}

/// What `config` lets a node's chat keep: its largest file and how many files. Both required;
/// a size of 0 keeps none.
pub fn resolve_chat_attachment_limits(
    config: &ServerConfig,
) -> Result<kernel::chat_attachments::ChatAttachmentLimits, NetworkError> {
    match (
        config.chat_attachment_max_bytes,
        config.chat_attachment_max_files_per_node,
    ) {
        (Some(max_bytes), Some(max_files_per_node)) => {
            Ok(kernel::chat_attachments::ChatAttachmentLimits {
                max_bytes,
                max_files_per_node,
            })
        }
        _ => Err(NetworkError::msg(
            "chat_attachment_max_bytes and chat_attachment_max_files_per_node must both be set in \
             kernel.toml: the largest file, in bytes, a space's chat keeps on the server (0 keeps \
             none), and how many files one space keeps",
        )),
    }
}

/// The root workspace name `config` asks for, trimmed; `None` when it names none.
///
/// A name that cannot be shown is a configuration error, not something to fall back from: a
/// server that quietly reverted to the default would put back exactly the indistinguishable
/// "Root Workspace" the setting exists to replace.
pub fn resolve_workspace_name(config: &ServerConfig) -> Result<Option<String>, NetworkError> {
    let Some(raw) = config.workspace_name.as_deref() else {
        return Ok(None);
    };
    validate_workspace_name(raw)
        .map(Some)
        .map_err(|e| NetworkError::msg(format!("workspace_name {e}")))
}

/// A workspace name as it will be shown: trimmed, 1 to MAX_WORKSPACE_NAME_CHARS characters, no
/// control characters. The one rule for the configured name and for a rename.
pub fn validate_workspace_name(raw: &str) -> Result<String, String> {
    let name = raw.trim();
    let chars = name.chars().count();
    if chars == 0 || chars > MAX_WORKSPACE_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(format!(
            "must be 1 to {MAX_WORKSPACE_NAME_CHARS} printable characters"
        ));
    }
    Ok(name.to_string())
}

#[cfg(not(target_family = "wasm"))]
pub async fn run_server(config: ServerConfig) -> Result<(), NetworkError> {
    run_server_with_base_path(config, None).await
}

/// Whether the first account to connect becomes the workspace administrator.
///
/// The root workspace is seeded at boot with no owner, and on connect any
/// authenticated account is added to it. If it is the first, it was promoted to
/// Admin unconditionally — so on a deployment bound to a public interface,
/// whoever found the port and registered first became the administrator of the
/// workspace, and everybody after them joined as a Member of a workspace they
/// did not control. Registration has no invite gate, so the race is open to
/// anyone who can reach the port.
///
/// The behaviour still exists, because a local dev stack depends on it: without
/// it every account stays a Member with no editing rights. But it now has to be
/// asked for by name. Unset means OFF — the safe value is the one you get by
/// not thinking about it, and the workspace instead waits for someone to
/// present the master password through the initialization flow, which is the
/// documented and already-implemented alternative.
///
/// A malformed value is an error rather than a falsy default: "yes", "on" and
/// "TRUE " are all things an operator would reasonably write believing they had
/// enabled it, and silently reading them as "off" would leave a dev stack with
/// no administrator and no explanation.
pub fn resolve_first_connect_admin(
    env_value: Option<&str>,
    config_value: Option<bool>,
) -> Result<bool, NetworkError> {
    match env_value.map(str::trim).filter(|v| !v.is_empty()) {
        Some(raw) => match raw.to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" | "on" => Ok(true),
            "0" | "false" | "no" | "off" => Ok(false),
            other => Err(NetworkError::msg(format!(
                "WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN must be one of 1/0, true/false, \
                 yes/no, on/off — got '{other}'"
            ))),
        },
        None => Ok(config_value.unwrap_or(false)),
    }
}

/// What happens to the first account to join an empty workspace.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FirstMemberOutcome {
    /// Make them the Owner. Only ever when the operator asked for it by name.
    Promote,
    /// The workspace is empty and stays without an administrator until someone
    /// runs the initialize flow with the master password.
    AwaitInitialization,
    /// Somebody was already here; this account joins as a Member.
    JoinAsMember,
}

/// Whether the account now connecting becomes the workspace administrator.
///
/// Extracted so the decision can be tested. It lived inline in a match arm of
/// the connection handler -- reachable only by standing up a kernel, a backend
/// and a live Citadel session -- so nothing covered it, and reverting the line
/// to `let is_first_member = ws_was_empty;` reinstated the vulnerability with
/// every test still green. The integration suite could not have caught it
/// either: it runs with WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN=1, which makes the
/// gated and ungated versions behave identically.
///
/// The vulnerability: registration has no invite gate, so on a deployment
/// reachable from anywhere, whoever finds the port and registers first becomes
/// the administrator. A local dev stack genuinely needs the promotion, which is
/// why it survives at all -- but it has to be asked for.
pub fn first_member_outcome(
    first_connect_admin_enabled: bool,
    workspace_was_empty: bool,
) -> FirstMemberOutcome {
    if !workspace_was_empty {
        return FirstMemberOutcome::JoinAsMember;
    }
    if first_connect_admin_enabled {
        FirstMemberOutcome::Promote
    } else {
        FirstMemberOutcome::AwaitInitialization
    }
}

/// What the connection handler does with an account that is not in the member
/// list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectEnrolment {
    /// Never joined. Enrol them, subject to `first_member_outcome`.
    Enrol,
    /// An administrator removed or banned them. Leave them out; only `Unban`
    /// can bring them back.
    RefuseRemoved,
}

/// Whether an account absent from `workspace.members` should be enrolled on
/// connect.
///
/// Extracted for the same reason as `first_member_outcome`: the decision lived
/// inline in the connection handler, reachable only with a kernel, a backend
/// and a live Citadel session, so nothing covered it.
///
/// What it was missing: the handler enrolled anyone absent from the member
/// list, and could not tell "never joined" from "an administrator removed
/// them". `RemoveMember` therefore lasted until the removed account's next
/// reconnect -- which happens by itself -- whereupon it enrolled itself again
/// as a Member, with nothing logged. Removal was undone by the person it was
/// applied to.
///
/// `remove_user_from_domain` records the removal by banning the account, as
/// `Ban` does. Re-admission is `Unban`.
pub fn connect_enrolment(
    existing: Option<&citadel_workspace_types::structs::User>,
) -> ConnectEnrolment {
    match existing {
        Some(user) if user.is_banned() => ConnectEnrolment::RefuseRemoved,
        _ => ConnectEnrolment::Enrol,
    }
}

/// The workspace kernel both entry points serve: the configured structure, master password, file
/// transfer policy, first-connect decision and the host's relay-credential minter. One
/// constructor, so a hosted server cannot drift from the native one in what it seeds or whom it
/// promotes.
#[allow(clippy::too_many_arguments)]
async fn workspace_kernel(
    config: &ServerConfig,
    workspace_structure: Option<(WorkspaceStructureConfig, Option<std::path::PathBuf>)>,
    first_connect_admin: bool,
    ice_servers: kernel::ice_servers::IceServerSourceHandle,
    sign_in_settings: kernel::sign_in::SignInSettingsHandle,
    link_quota: kernel::secure_links::quota::LinkQuotaSourceHandle,
    chat_document_limit: kernel::chat_document_limit::ChatDocumentLimitSourceHandle,
    artifact_fetcher: kernel::apps::fetcher::ArtifactFetcherHandle,
    server_egress: kernel::apps::egress::ServerEgressHandle,
    storage: kernel::apps::storage_entitlement::StorageEntitlement,
    usage_meter: kernel::apps::usage_meter::UsageMeterHandle,
    server_identity: std::sync::Arc<kernel::server_identity::ServerIdentity>,
) -> Result<kernel::async_kernel::AsyncWorkspaceServerKernel<StackedRatchet>, NetworkError> {
    if first_connect_admin {
        citadel_logging::warn!(target: "citadel", "⚠️  WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN is on: the first account to connect becomes the workspace administrator. Intended for local development. On a reachable deployment this hands ownership to whoever registers first.");
    } else {
        info!(target: "citadel", "First-connect admin promotion is off. The workspace awaits initialization with the master password.");
    }

    // Log file transfer config
    if let Some(ref ft_config) = config.file_transfer {
        info!(target: "citadel", "File transfer config: server_transfer={}, revfs_storage={}, max_size={}MB, quota={}MB",
            ft_config.allow_server_file_transfer,
            ft_config.allow_server_revfs_storage,
            ft_config.max_file_transfer_size_mb,
            ft_config.revfs_storage_quota_mb);
    } else {
        info!(target: "citadel", "No file transfer config specified, using defaults");
    }

    // Create AsyncWorkspaceServerKernel with admin user from config
    let mut kernel = kernel::async_kernel::AsyncWorkspaceServerKernel::<StackedRatchet>::with_workspace_master_password_and_structure_and_file_transfer(
        &config.workspace_master_password,
        workspace_structure,
        config.file_transfer.clone(),
    ).await?;
    kernel.set_first_connect_admin(first_connect_admin);
    kernel.set_workspace_name(resolve_workspace_name(config)?);
    kernel.set_platform_terms_required(resolve_require_platform_terms(config)?);
    kernel.set_documents_relay(resolve_documents_relay(config)?);
    if ice_servers.is_none() {
        info!(target: "citadel", "No relay-credential source: GetIceServers answers that no relay is available.");
    }
    kernel.set_ice_server_source(ice_servers);
    kernel.set_sign_in_settings(sign_in_settings);
    kernel.set_link_quota_source(link_quota);
    kernel.set_chat_document_limit_source(chat_document_limit);
    kernel.set_chat_attachment_limits(Some(resolve_chat_attachment_limits(config)?));
    if artifact_fetcher.is_none() {
        info!(target: "citadel", "No artifact fetcher: apps install only from artifacts uploaded to this server.");
    }
    kernel.set_artifact_fetcher(artifact_fetcher);
    if server_egress.is_none() {
        info!(target: "citadel", "No server egress: apps' net.server calls are answered unavailable.");
    }
    kernel.set_server_egress(server_egress);
    kernel.set_usage_meter(Some(usage_meter));
    kernel.set_storage_entitlement(Some(storage));
    kernel.set_server_identity(Some(server_identity));
    Ok(kernel)
}

/// The admission check a server's node runs: the name rules of its `[identity]` over its own
/// account store, then the host's check (`admission`), the same for a native and a hosted server.
fn name_policy(
    kernel: &kernel::async_kernel::AsyncWorkspaceServerKernel<StackedRatchet>,
    admission: Option<std::sync::Arc<dyn kernel::sign_in::AdmissionPolicy>>,
) -> Result<std::sync::Arc<dyn kernel::sign_in::AdmissionPolicy>, NetworkError> {
    let identity = kernel
        .server_identity()
        .clone()
        .ok_or_else(|| NetworkError::msg("the kernel was built without its [identity]"))?;
    Ok(std::sync::Arc::new(
        kernel::sign_in::name_policy::NamePolicy::new(
            identity.plan().clone(),
            kernel.domain_operations.backend_tx_manager.clone(),
            admission,
        ),
    ))
}

/// Serve the workspace from a listener the host feeds, on any transport.
///
/// This is the entry for a server that does not own a socket: a Workers Durable Object accepts
/// each WebSocket itself and hands it to the node through the listener (`WasmListener::injected`).
/// Nothing is read from the environment and nothing is chosen by default — the host names the
/// backend and the Argon2 cost, because both depend on where it runs (a Worker has a fraction of
/// the memory and CPU the release Argon2 defaults assume). `config.bind_addr` is recorded as the
/// node's address and never bound. `ice_servers` is the host's relay-credential minter
/// (`GetIceServers`), or `None` for a host that has none. `sign_in` is what the host gives
/// sign-in: the post-quantum settings and the workspace's sign-in settings store. `telemetry` is
/// the host's support-grant mirror, its TURN and app usage meters, and the callback that
/// receives the built kernel (`hosted_kernel`).
/// `link_quota` is the host's secure-link limits (its plan), `chat_document_limit` its limit on
/// chat documents (the plan's too); the host also runs the purge
/// (`purge_expired_links`), through the kernel `telemetry.kernel_ready` hands it.
/// `artifact_fetcher` fetches app artifacts by URL (`kernel::apps::fetcher`), or `None` for a
/// host that has none, whose installs then take uploaded artifacts only. `server_egress` makes
/// apps' `net.server` requests (`kernel::apps::egress`), or `None` for a host that has none.
/// `network` is what the host says about the network: its STUN servers (`crate::network`).
/// `billing_portal` opens the tenant's billing portal for an admitted `OpenBillingPortal`
/// (`kernel::billing`), or `None` for a host that has none. `push` keeps members' devices' push
/// subscriptions and delivers wake notices to them (`kernel::push_targets::HostedPush`), each
/// `None` for a host that cannot.
/// `mailbox` keeps what waits for members' offline devices and wakes them (`kernel::mailbox`).
/// `deploy_io` puts published pages at the tenant's public addresses (`kernel::deployment`), or
/// `None` for a host that has none.
#[allow(clippy::too_many_arguments)]
pub async fn run_server_on<T: PlatformOps>(
    config: ServerConfig,
    listener: T::Listener,
    backend: BackendType,
    server_argon_settings: ArgonDefaultServerSettings,
    ice_servers: kernel::ice_servers::IceServerSourceHandle,
    sign_in: kernel::sign_in::HostedSignIn,
    telemetry: kernel::telemetry::HostedTelemetry<StackedRatchet>,
    link_quota: kernel::secure_links::quota::LinkQuotaSourceHandle,
    chat_document_limit: kernel::chat_document_limit::ChatDocumentLimitSourceHandle,
    artifact_fetcher: kernel::apps::fetcher::ArtifactFetcherHandle,
    server_egress: kernel::apps::egress::ServerEgressHandle,
    network: network::HostedNetwork,
    server_identity: std::sync::Arc<kernel::server_identity::ServerIdentity>,
    billing_portal: kernel::billing::BillingPortalHandle,
    push: kernel::push_targets::HostedPush,
    mailbox: std::sync::Arc<dyn kernel::mailbox::MailboxHost>,
    deploy_io: kernel::deployment::DeployIoHandle,
) -> Result<(), NetworkError> {
    info!(target: "citadel", "Starting Citadel Workspace Server Kernel on an injected listener...");
    let server_id = server_identity.resume_id();
    if kernel::server_identity::config::plan(config.identity.as_ref()).map_err(NetworkError::msg)?
        != *server_identity.plan()
    {
        return Err(NetworkError::msg(
            "the host's server identity was not built from this kernel.toml's [identity]",
        ));
    }
    network::refuse_configured_stun_servers(config.stun_servers.as_deref())?;
    path_policy::refuse_configured_path_policy(config.path_policy.as_ref())?;
    web_listener::refuse_configured_web(config.web.as_ref())?;
    listener_advert::refuse_configured_advertise(config.advertise.as_ref())?;
    if config.sign_in.is_some() {
        return Err(NetworkError::msg(
            "[sign_in] is a native server's; a hosted server's host supplies its sign-in",
        ));
    }
    let bind_address: SocketAddr = config.bind_addr.parse().map_err(|e| {
        NetworkError::msg(format!(
            "Invalid bind address '{}': {}",
            config.bind_addr, e
        ))
    })?;
    let kernel = hosted_kernel::hosted_kernel(
        &config,
        &backend,
        ice_servers,
        sign_in.settings,
        telemetry,
        link_quota,
        chat_document_limit,
        artifact_fetcher,
        server_egress,
        server_identity,
        billing_portal,
        push,
        mailbox,
        deploy_io,
    )
    .await?;
    let admission = name_policy(&kernel, sign_in.admission)?;
    // A hosted server is never a VPN exit: a `[vpn_exit]` in its config is refused.
    let _ = kernel::workspace_vpn::exit_config::resolve(config.vpn_exit.as_ref(), true)
        .map_err(NetworkError::msg)?;

    let node_type =
        NodeType::server(bind_address).map_err(|e| NetworkError::generic(e.to_string()))?;
    let mut builder = NodeBuilder::<StackedRatchet, T>::default();
    // The admin's switch reaches the policy a hosted node's clients are sent too.
    #[cfg(feature = "vpn")]
    kernel.set_vpn_policy(builder.vpn_policy());
    builder
        .with_node_type(node_type)
        .with_stun_servers(network::builder_list(&network.stun_servers))
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_path_policy(network.path_policy)
        .with_max_security_level(network.max_security_level)
        .with_link_manager(LinkManagerMode::production()?)
        .with_server_id(server_id)
        .with_backend(backend)
        .with_server_argon_settings(server_argon_settings)
        // The same refusal of password-less transient accounts as the native server: a
        // hosted tenant has open registration too. Post-quantum sign-in as the host names it.
        .with_server_misc_settings(ServerMiscSettings {
            pq_sign_in: sign_in.pq_sign_in,
            admission: Some(admission),
            ended_pairs: Some(kernel::ended_pairs::resolve(config.ended_pairs.as_ref())?),
            held_resumes: Some(kernel::peer_resumes::resolve(config.peer_resumes.as_ref())),
            unanswered_exchanges: kernel::peer_exchanges::resolve(config.peer_exchanges.as_ref()),
            ..production_server_misc_settings()
        })
        .with_server_limits(server_limits::production_server_limits())
        .with_injected_listener(listener)
        .build(kernel)
        .map_err(|e| NetworkError::generic(e.to_string()))?
        .await?;
    Ok(())
}

/// The Citadel settings this server runs with.
///
/// Transient connections are refused. The SDK allows them by default: an account
/// with no password, deleted when its session ends. Nothing in the workspace
/// uses one -- the agent authenticates only with `AuthenticationRequest::
/// credentialed` -- and on a server with open registration they are a cheaper
/// way in than a real account: no password to hash, and an identity that
/// vanishes with the session. The credential rules stay the SDK's defaults,
/// which is what registration and profile updates both enforce.
pub fn production_server_misc_settings() -> ServerMiscSettings {
    ServerMiscSettings {
        allow_transient_connections: false,
        credential_requirements: kernel::server_identity::credential_requirements(),
        ..Default::default()
    }
}

/// Run the workspace server with the given configuration and base path.
#[cfg(not(target_family = "wasm"))]
pub async fn run_server_with_base_path(
    config: ServerConfig,
    config_base_path: Option<&Path>,
) -> Result<(), NetworkError> {
    let site_verify = kernel::sign_in::native::siteverify::CloudflareSiteVerify::new()
        .map_err(NetworkError::msg)?;
    let exit = kernel::workspace_vpn::exit_config::this_machine();
    run_server_with_site_verify(
        config,
        config_base_path,
        std::sync::Arc::new(site_verify),
        exit,
    )
    .await
}

/// `run_server_with_base_path`, asking `site_verify` for each Turnstile verdict and serving
/// `[vpn_exit]` on `exit_egress`.
#[cfg(not(target_family = "wasm"))]
pub async fn run_server_with_site_verify(
    config: ServerConfig,
    config_base_path: Option<&Path>,
    site_verify: std::sync::Arc<dyn kernel::sign_in::turnstile::SiteVerify>,
    exit_egress: kernel::workspace_vpn::exit_config::Egress,
) -> Result<(), NetworkError> {
    setup_log();
    info!(target: "citadel", "Starting Citadel Workspace Server Kernel...");

    // Allow the bind address to be overridden via env so the same baked-in
    // kernel.toml (0.0.0.0 for dev bridge networking) can be pinned to
    // loopback in production under host networking (WORKSPACE_BIND_ADDR=
    // 127.0.0.1:12349), keeping the Citadel listener off public interfaces.
    let bind_address_str = std::env::var("WORKSPACE_BIND_ADDR")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| config.bind_addr.clone());
    let bind_address: SocketAddr = bind_address_str.parse().map_err(|e| {
        NetworkError::msg(format!(
            "Invalid bind address '{}': {}",
            bind_address_str, e
        ))
    })?;

    let workspace_structure = resolve_workspace_structure(&config, config_base_path)?;

    let first_connect_admin = resolve_first_connect_admin(
        std::env::var("WORKSPACE_ALLOW_FIRST_CONNECT_ADMIN")
            .ok()
            .as_deref(),
        config.allow_first_connect_admin,
    )?;
    // Select backend type from env-var override (preferred) or config file.
    let backend_type_for_node_builder = select_backend_type(
        std::env::var("WORKSPACE_BACKEND").ok().as_deref(),
        std::env::var("WORKSPACE_DATA_DIR").ok().as_deref(),
        config.backend.as_deref(),
        config.data_dir.as_deref(),
    )?;

    // The native server has no relay-credential minter: nothing here holds a TURN provider's
    // key, so GetIceServers answers "unavailable" rather than inventing a list. Its secure-link
    // limits and its sign-in are kernel.toml's, and required. With `admission = "none"` its
    // sign-in settings cannot require a human check: a switch nothing enforces would claim a
    // protection that is not there.
    let link_quota = resolve_secure_link_quota(&config)?;
    let chat_document_limit = resolve_chat_document_limit(&config)?;
    let sign_in = kernel::sign_in::native::native_sign_in(
        config.sign_in.as_ref(),
        &|name| std::env::var(name).ok(),
        site_verify,
    )
    .map_err(NetworkError::msg)?;
    let issued_at_s = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| NetworkError::msg(format!("the server clock is before 1970: {e}")))?
        .as_secs();
    let server_identity =
        kernel::server_identity::key_file::native_identity(config.identity.as_ref(), issued_at_s)
            .map_err(NetworkError::msg)?;
    let server_identity = std::sync::Arc::new(server_identity);
    let mailbox_identity = server_identity.clone();
    let server_id = server_identity.resume_id();
    let mut kernel = workspace_kernel(
        &config,
        workspace_structure,
        first_connect_admin,
        None,
        sign_in.settings,
        Some(std::sync::Arc::new(
            kernel::secure_links::quota::FixedLinkQuota(link_quota),
        )),
        Some(std::sync::Arc::new(
            kernel::chat_document_limit::FixedChatDocumentLimit(chat_document_limit),
        )),
        Some(std::sync::Arc::new(
            kernel::apps::fetcher_native::NativeArtifactFetcher::new(
                kernel::apps::fetcher_native::artifact_client().map_err(NetworkError::msg)?,
            ),
        )),
        resolve_server_egress(&config),
        kernel::apps::storage_entitlement::StorageEntitlement::of(&backend_type_for_node_builder),
        // Counted and logged, never billed: a native server has no plan to bill app usage to.
        std::sync::Arc::new(kernel::apps::usage_meter::CountingMeter::default()),
        server_identity,
    )
    .await?;
    let admission = name_policy(&kernel, sign_in.admission)?;

    // `NodeType::server` and `NodeBuilder::build` now return `anyhow::Error`
    // (newer citadel_sdk); map into this fn's `NetworkError`, which no longer
    // implements `From<anyhow::Error>`.
    let node_type =
        NodeType::server(bind_address).map_err(|e| NetworkError::generic(e.to_string()))?;

    let stun_servers = network::native_stun_servers(config.stun_servers.as_deref())?;
    let path_policy = path_policy::native_path_policy(config.path_policy.as_ref())?;
    // After every other required section, so a config missing one of those is refused with its
    // name. Kept in the backend chosen above, so a stored backend keeps it across a restart.
    let mailbox = kernel::mailbox::config::resolve(config.mailbox.as_ref())?;
    kernel.set_wake_policy(kernel::wake_notices::config::resolve(config.wake.as_ref())?);
    // Last of the required sections, for the same reason.
    let advertised_listeners =
        listener_advert::native_advertised_listeners(config.advertise.as_ref())?;
    let rows = kernel.domain_operations.backend_tx_manager.clone();
    let keys = kernel::mailbox::verifier::CertifiedKeys::new(kernel.published_identities());
    kernel.set_mailbox(kernel::mailbox::KernelMailbox::native(
        rows,
        mailbox,
        keys,
        mailbox_identity,
    ));
    spawn_purges(kernel.clone());
    let mut builder = NodeBuilder::<StackedRatchet>::default();
    builder
        .with_node_type(node_type)
        .with_stun_servers(network::builder_list(&stun_servers))
        .with_direct_path(citadel_sdk::prelude::PRODUCTION_DIRECT_PATH_POLICY)
        .with_path_policy(path_policy)
        // The owner's production maximum for the workspace server (2026-11-18), the agent's
        // too; the SDK has no default.
        .with_max_security_level(
            MaxSecurityLevel::new(SecurityLevel::Custom(10))
                .map_err(|e| NetworkError::msg(e.to_string()))?,
        )
        .with_link_manager(LinkManagerMode::production()?)
        .with_server_id(server_id)
        .with_backend(backend_type_for_node_builder)
        .with_server_misc_settings(ServerMiscSettings {
            pq_sign_in: sign_in.pq_sign_in,
            admission: Some(admission),
            ended_pairs: Some(kernel::ended_pairs::resolve(config.ended_pairs.as_ref())?),
            advertised_listeners,
            held_resumes: Some(kernel::peer_resumes::resolve(config.peer_resumes.as_ref())),
            unanswered_exchanges: kernel::peer_exchanges::resolve(config.peer_exchanges.as_ref()),
            ..production_server_misc_settings()
        })
        .with_server_limits(server_limits::production_server_limits());
    let web = web_listener::native_web_listener(
        std::env::var(web_listener::WEB_BIND_ENV).ok().as_deref(),
        std::env::var(web_listener::WEB_ENDPOINT_ENV)
            .ok()
            .as_deref(),
        config.web.as_ref(),
    )?;
    web_listener::apply(&mut builder, web);

    // A planned restart must reach the clients, not just the process.
    //
    // `on_stop` broadcasts `ServerShutdown` and holds a short drain window, and
    // the UI has a handler for it — but nothing was triggering any of it. The
    // executor only reaches `on_stop` when its own select completes, and
    // SIGTERM had no handler here, in the SDK, or as a `stop_grace_period` in
    // compose. So `docker compose restart` killed the process outright: the
    // broadcast never went out, the drain never happened, and every client saw
    // a dropped connection instead of the planned-restart notice that variant
    // exists to give them. The mechanism was built and never connected to
    // anything that fires it.
    let shutdown_kernel = kernel.clone();
    tokio::spawn(async move {
        if await_termination_signal().await {
            info!(target: "citadel", "Termination signal received; requesting a clean shutdown");
            let remote = shutdown_kernel.node_remote.read().clone();
            match remote {
                Some(remote) => {
                    if let Err(err) = remote.shutdown().await {
                        warn!(target: "citadel", "Clean shutdown request failed: {err:?}");
                    }
                }
                // Before `set_node_remote` runs there is nothing to ask, and no
                // clients to tell either.
                None => info!(target: "citadel", "No node remote yet; exiting without a drain"),
            }
        }
    });

    #[cfg(feature = "vpn")]
    kernel.set_vpn_policy(builder.vpn_policy());
    let vpn_exit = kernel::workspace_vpn::exit_config::resolve(config.vpn_exit.as_ref(), false)
        .map_err(NetworkError::msg)?;
    if let Some(role) = vpn_exit {
        let env_dir = std::env::var(backend_choice::DATA_DIR_ENV).ok();
        let data_dir = backend_choice::data_dir(env_dir.as_deref(), config.data_dir.as_deref());
        let data_dir = data_dir.map(Path::new);
        kernel::workspace_vpn::exit_config::start(&kernel, role, &exit_egress, data_dir)
            .map_err(NetworkError::msg)?;
    }

    // Build and await server execution
    builder
        .build(kernel)
        .map_err(|e| NetworkError::generic(e.to_string()))?
        .await?;

    Ok(())
}

#[cfg(not(target_family = "wasm"))]
type NativeKernel = kernel::async_kernel::AsyncWorkspaceServerKernel<StackedRatchet>;

/// The native server's timed purges, for as long as the process runs: expired secure links
/// (`purge_expired_links`) and node chat files nobody needs (`sweep_chat_attachments`), the
/// work a hosted tenant's Durable Object alarm does.
#[cfg(not(target_family = "wasm"))]
fn spawn_purges(kernel: NativeKernel) {
    use kernel::chat_attachment_sweep::{SWEEP_BATCH, SWEEP_INTERVAL_MS};
    use kernel::secure_links::{PURGE_BATCH, PURGE_INTERVAL_MS};
    spawn_bounded_purge(
        kernel.clone(),
        PURGE_INTERVAL_MS,
        "Secure-link purge",
        |kernel, now_ms| async move { kernel.purge_expired_links(now_ms, PURGE_BATCH).await },
    );
    spawn_bounded_purge(
        kernel,
        SWEEP_INTERVAL_MS,
        "Chat-file sweep",
        |kernel, now_ms| async move { kernel.sweep_chat_attachments(now_ms, SWEEP_BATCH).await },
    );
}

/// Runs `pass` every `interval_ms`. A pass answers how much it left for another, and one that
/// leaves some is followed by another straight away, each bounded by the pass itself. Nothing
/// runs before the node has started: until then the kernel's backend is not the server's storage.
#[cfg(not(target_family = "wasm"))]
fn spawn_bounded_purge<Pass, Done>(
    kernel: NativeKernel,
    interval_ms: u64,
    what: &'static str,
    pass: Pass,
) where
    Pass: Fn(NativeKernel, u64) -> Done + Send + 'static,
    Done: std::future::Future<Output = Result<u32, NetworkError>> + Send,
{
    tokio::spawn(async move {
        let mut every = tokio::time::interval(std::time::Duration::from_millis(interval_ms));
        loop {
            every.tick().await;
            if kernel.node_remote.read().is_none() {
                continue;
            }
            loop {
                let now_ms = match std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                {
                    Ok(elapsed) => elapsed.as_millis() as u64,
                    Err(e) => {
                        warn!(target: "citadel", "{what} skipped: the clock is before the epoch: {e}");
                        break;
                    }
                };
                match pass(kernel.clone(), now_ms).await {
                    Ok(0) => break,
                    Ok(remaining) => {
                        info!(target: "citadel", "{what}: {remaining} left for the next pass");
                    }
                    Err(e) => {
                        warn!(target: "citadel", "{what} failed: {e:?}");
                        break;
                    }
                }
            }
        }
    });
}

/// Resolves when the process is asked to terminate.
///
/// SIGTERM is what a container runtime sends; SIGINT is what an operator sends
/// from a terminal. Returns false only if the handlers cannot be installed, in
/// which case the default behaviour (immediate termination) stands and saying
/// so is more useful than pretending a drain will happen.
#[cfg(all(unix, not(target_family = "wasm")))]
pub async fn await_termination_signal() -> bool {
    use tokio::signal::unix::{signal, SignalKind};
    let (mut term, mut interrupt) = match (
        signal(SignalKind::terminate()),
        signal(SignalKind::interrupt()),
    ) {
        (Ok(term), Ok(interrupt)) => (term, interrupt),
        _ => {
            warn!(target: "citadel", "Could not install termination handlers; shutdown will not drain");
            return false;
        }
    };
    tokio::select! {
        _ = term.recv() => {}
        _ = interrupt.recv() => {}
    }
    true
}

#[cfg(not(any(unix, target_family = "wasm")))]
pub async fn await_termination_signal() -> bool {
    tokio::signal::ctrl_c().await.is_ok()
}

#[cfg(test)]
mod server_config_debug_tests {
    //! Pin the secret-redaction contract for `ServerConfig`'s Debug
    //! impl. `main.rs` logs the full config at INFO on every boot, so
    //! a regression here ships the master password into operator log
    //! pipelines. If someone re-adds `#[derive(Debug)]` or forgets a
    //! field in the manual impl, these tests fail loudly.
    use super::config::{FileTransferConfig, ServerConfig};

    fn cfg(password: &str) -> ServerConfig {
        ServerConfig {
            bind_addr: "0.0.0.0:12349".to_string(),
            backend: Some("filesystem".to_string()),
            data_dir: Some("/srv/data".to_string()),
            workspace_master_password: password.to_string(),
            content_base_dir: Some("/srv/content".to_string()),
            file_transfer: Some(FileTransferConfig::default()),
            allow_first_connect_admin: None,
            workspace_name: Some("Admin Lab".to_string()),
            require_platform_terms: Some(false),
            documents: None,
            secure_links_per_member: Some(5),
            secure_links_pool: Some(0),
            chat_documents_limit: Some(0),
            chat_attachment_max_bytes: Some(0),
            chat_attachment_max_files_per_node: Some(0),
            sign_in: None,
            identity: None,
            app_server_egress: None,
            stun_servers: None,
            path_policy: None,
            mailbox: None,
            ended_pairs: None,
            peer_resumes: None,
            peer_exchanges: None,
            wake: None,
            web: None,
            advertise: None,
            vpn_exit: None,
        }
    }

    #[test]
    fn debug_never_emits_the_password_substring() {
        let secret = "hunter2-extremely-distinctive-string";
        let formatted = format!("{:?}", cfg(secret));
        assert!(
            !formatted.contains(secret),
            "Debug output leaked the master password: {formatted}"
        );
    }

    #[test]
    fn debug_marks_set_passwords_as_redacted() {
        let formatted = format!("{:?}", cfg("anything-non-empty"));
        assert!(
            formatted.contains("<redacted>"),
            "expected <redacted> marker in {formatted}"
        );
    }

    #[test]
    fn debug_marks_empty_passwords_as_empty() {
        let formatted = format!("{:?}", cfg(""));
        assert!(
            formatted.contains("<empty>"),
            "expected <empty> marker in {formatted}"
        );
        assert!(
            !formatted.contains("<redacted>"),
            "should not mark empty as <redacted>: {formatted}"
        );
    }
}
