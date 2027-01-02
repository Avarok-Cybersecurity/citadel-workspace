use custom_debug::Debug;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fmt;
use ts_rs::TS;

// User management structures
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct User {
    pub id: String,
    pub name: String,
    /// Whether the account is banned: a standing, not a role. A banned account holds no role in
    /// any workspace and is refused on join and on admission until it is unbanned.
    pub banned: bool,
    /// Workspace id -> the id of the role this member holds in that workspace's table.
    pub workspace_roles: HashMap<String, String>,
    // Permissions are a map of domain IDs to sets of permissions
    pub permissions: HashMap<String, HashSet<Permission>>,
    pub metadata: HashMap<String, MetadataValue>,
}

impl User {
    /// A new account in good standing, holding no role anywhere yet.
    pub fn new(id: String, name: String) -> Self {
        Self {
            id,
            name,
            banned: false,
            workspace_roles: HashMap::new(),
            permissions: HashMap::new(),
            metadata: HashMap::new(),
        }
    }

    pub fn is_banned(&self) -> bool {
        self.banned
    }

    /// The id of the role this account holds in `workspace_id`, or `None` when it holds none
    /// there (never added, or banned).
    pub fn role_id_in(&self, workspace_id: &str) -> Option<&str> {
        if self.is_banned() {
            return None;
        }
        self.workspace_roles.get(workspace_id).map(String::as_str)
    }

    /// Get permissions for a specific domain
    pub fn get_permissions<T: AsRef<str>>(&self, domain_id: T) -> Option<&HashSet<Permission>> {
        self.permissions.get(domain_id.as_ref())
    }

    /// Check if user is a member of a domain
    pub fn is_member_of_domain<T: AsRef<str>>(&self, domain_id: T) -> bool {
        self.permissions.contains_key(domain_id.as_ref())
    }

    /// Check if user has a specific permission in a domain
    pub fn has_permission<T: AsRef<str>>(&self, domain_id: T, permission: Permission) -> bool {
        if let Some(perms) = self.get_permissions(domain_id) {
            Permission::has_permission(perms, &permission)
        } else {
            false
        }
    }

    /// Check if user has all of the required permissions in a domain
    pub fn has_all_permissions<T: AsRef<str>>(
        &self,
        domain_id: T,
        required: &[Permission],
    ) -> bool {
        if let Some(perms) = self.get_permissions(domain_id) {
            Permission::has_all_permissions(perms, required)
        } else {
            false
        }
    }

    /// Check if user has any of the specified permissions in a domain
    pub fn has_any_permission<T: AsRef<str>>(&self, domain_id: T, required: &[Permission]) -> bool {
        if let Some(perms) = self.get_permissions(domain_id) {
            Permission::has_any_permission(perms, required)
        } else {
            false
        }
    }

    /// Grant a permission to the user for a specific domain
    pub fn grant_permission<T: Into<String>>(&mut self, domain_id: T, permission: Permission) {
        // Use into() which is more efficient for owned strings and only clones when necessary
        self.permissions
            .entry(domain_id.into())
            .or_default()
            .insert(permission);
    }

    /// Add a permission to the user for a specific domain (alias for grant_permission)
    pub fn add_permission<T: Into<String>>(&mut self, domain_id: T, permission: Permission) {
        self.grant_permission(domain_id, permission);
    }

    /// Revoke a permission from the user for a specific domain
    pub fn revoke_permission<T: AsRef<str>>(&mut self, domain_id: T, permission: Permission) {
        if let Some(perms) = self.permissions.get_mut(domain_id.as_ref()) {
            perms.remove(&permission);
        }
    }

    /// Clear all permissions for a specific domain
    pub fn clear_permissions<T: AsRef<str>>(&mut self, domain_id: T) {
        self.permissions.remove(domain_id.as_ref());
    }
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize, PartialEq, Eq, Hash, TS)]
#[ts(export)]
pub enum Permission {
    /// All permissions
    All,
    /// Create a child node (office, room, etc.)
    CreateNode,
    /// Delete a child node
    DeleteNode,
    /// Update a child node
    UpdateNode,
    /// Create a workspace
    CreateWorkspace,
    /// Update a workspace
    UpdateWorkspace,
    /// Delete a workspace
    DeleteWorkspace,
    /// Edit content
    EditContent,
    /// Add users
    AddUsers,
    /// Remove users
    RemoveUsers,
    /// Edit MDX content
    EditMdx,
    /// Edit node configuration
    EditNodeConfig,
    /// Add a node to a parent
    AddNode,
    /// Update node settings
    UpdateNodeSettings,
    /// View content
    ViewContent,
    /// See the other members of a node you have access to: everyone listed on
    /// it, and everyone who reaches it through a level above.
    ViewMembers,
    /// Manage node members
    ManageNodeMembers,
    /// Send messages
    SendMessages,
    /// Read messages
    ReadMessages,
    /// Upload files
    UploadFiles,
    /// Download files
    DownloadFiles,
    /// Manage domains (admin permission)
    ManageDomains,
    /// Configure system (admin permission)
    ConfigureSystem,
    /// Edit workspace configuration
    EditWorkspaceConfig,
    /// Ban a user from a domain
    BanUser,
    /// Edit tree structure (add/remove/rearrange nodes)
    EditTreeStructure,
    /// Manage custom node types
    ManageNodeTypes,
    /// Edit the workspace theme every member sees
    Themes,
    /// Read the workspace's telemetry and its access log
    ViewTelemetry,
    /// Create, edit and delete the workspace's roles, and assign them to members
    ManageRoles,
    /// Make secure links: tokens that open an in-app page for the people the creator names
    ShareSecureLinks,
    /// Wake another member's devices with a notice (docs/plans/wake-notifications.md §4)
    SendWakeNotice,
    /// Install apps for yourself ("Just for me")
    AppInstall,
    /// Install apps for the workspace, a node, a node and everything below it, or named members; also needs `UpdateNodeSettings` on the scope's node
    AppInstallScoped,
    /// Publish apps to this workspace's own registry
    AppPublish,
    /// Uninstall or suspend any install, roll one back, read the apps audit log, and write a document's required-apps header
    AppManage,
    /// Grant an app `nodes.read`
    AppInstallAllowNodeRead,
    /// Grant an app `nodes.write`
    AppInstallAllowNodeWrite,
    /// Grant an app `md.edit`
    AppInstallAllowMdEdit,
    /// Grant an app `files.read` and `files.write`
    AppInstallAllowFiles,
    /// Grant an app `chat.read` and `chat.send`
    AppInstallAllowChat,
    /// Grant an app `members.list`
    AppInstallAllowMembers,
    /// Grant an app its storage backends (`storage.*`)
    AppInstallAllowStorage,
    /// Grant an app `clipboard.read` and `clipboard.write`
    AppInstallAllowClipboard,
    /// Grant an app `notifications`
    AppInstallAllowNotifications,
    /// Grant an app `net.host`: HTTPS from the member's own machine to the hosts it lists
    AppInstallAllowHostNetwork,
    /// Grant an app `net.host.private`: http, and private and loopback addresses, from the member's machine
    AppInstallAllowPrivateNetwork,
    /// Grant an app `net.server`: HTTPS from the workspace server to the hosts it lists
    AppInstallAllowServerNetwork,
    /// Grant an app `ihttp.serve`: serve internal HTTP to other members
    AppInstallAllowInternalServe,
    /// Grant an app `ihttp.call`: call other members' internal HTTP servers
    AppInstallAllowInternalCall,
    /// Grant an app `ihttp.p2p.serve`: serve internal HTTP to other members directly, peer to peer
    AppInstallAllowPeerServe,
    /// Grant an app `ihttp.p2p.call`: call other members' copies of the app directly, peer to peer
    AppInstallAllowPeerCall,
    /// Grant an app `group.topic.subscribe` and `group.topic.publish`: the app's own channels
    AppInstallAllowGroupTopics,
    /// Register, edit, disable and delete the outside apps that may sign members in (pq-oauth),
    /// read their audit log and revoke one member's grant
    ManageExternalApps,
    /// Sign in to outside apps with this workspace account and keep what they were granted;
    /// needed at consent and at every use, so taking it away cuts every grant at once
    UseExternalApps,
    /// Add, edit, disable and delete the workspace's own TURN servers (Workspace settings →
    /// Network) and test them; their credentials are write-only, even to this permission. Also
    /// choose which nodes are advertised to members as VPN servers.
    ManageNetwork,
    /// Be shown the workspace's advertised VPN servers and use them (docs/plans/vpn/03 §3.4)
    UseVpn,
    /// See and save the draft of a space's published page, the one people outside the workspace
    /// read. Publishes nothing
    EditPublishPage,
    /// Publish a space's published page, put an earlier version back, and take it down
    PublishPage,
}

impl Permission {
    /// Every permission variant, in declaration order.
    ///
    /// This is the single source of truth for "what permissions exist": role
    /// definitions derive from it by subtraction, and the server enumerates it
    /// when reporting a user's effective permissions. `exhaustiveness_guard`
    /// below stops compiling when a variant is added to the enum, which is what
    /// keeps this list honest.
    pub const ALL_VARIANTS: [Permission; 59] = [
        Self::All,
        Self::CreateNode,
        Self::DeleteNode,
        Self::UpdateNode,
        Self::CreateWorkspace,
        Self::UpdateWorkspace,
        Self::DeleteWorkspace,
        Self::EditContent,
        Self::AddUsers,
        Self::RemoveUsers,
        Self::EditMdx,
        Self::EditNodeConfig,
        Self::AddNode,
        Self::UpdateNodeSettings,
        Self::ViewContent,
        Self::ViewMembers,
        Self::ManageNodeMembers,
        Self::SendMessages,
        Self::ReadMessages,
        Self::UploadFiles,
        Self::DownloadFiles,
        Self::ManageDomains,
        Self::ConfigureSystem,
        Self::EditWorkspaceConfig,
        Self::BanUser,
        Self::EditTreeStructure,
        Self::ManageNodeTypes,
        Self::Themes,
        Self::ViewTelemetry,
        Self::ManageRoles,
        Self::ShareSecureLinks,
        Self::SendWakeNotice,
        Self::AppInstall,
        Self::AppInstallScoped,
        Self::AppPublish,
        Self::AppManage,
        Self::AppInstallAllowNodeRead,
        Self::AppInstallAllowNodeWrite,
        Self::AppInstallAllowMdEdit,
        Self::AppInstallAllowFiles,
        Self::AppInstallAllowChat,
        Self::AppInstallAllowMembers,
        Self::AppInstallAllowStorage,
        Self::AppInstallAllowClipboard,
        Self::AppInstallAllowNotifications,
        Self::AppInstallAllowHostNetwork,
        Self::AppInstallAllowPrivateNetwork,
        Self::AppInstallAllowServerNetwork,
        Self::AppInstallAllowInternalServe,
        Self::AppInstallAllowInternalCall,
        Self::AppInstallAllowPeerServe,
        Self::AppInstallAllowPeerCall,
        Self::AppInstallAllowGroupTopics,
        Self::ManageExternalApps,
        Self::UseExternalApps,
        Self::ManageNetwork,
        Self::UseVpn,
        Self::EditPublishPage,
        Self::PublishPage,
    ];

    /// Not called at runtime. Adding a variant to `Permission` fails to compile
    /// here, as a prompt to add it to `ALL_VARIANTS` as well.
    #[allow(dead_code)]
    fn exhaustiveness_guard(permission: &Permission) {
        match permission {
            Self::All => (),
            Self::CreateNode => (),
            Self::DeleteNode => (),
            Self::UpdateNode => (),
            Self::CreateWorkspace => (),
            Self::UpdateWorkspace => (),
            Self::DeleteWorkspace => (),
            Self::EditContent => (),
            Self::AddUsers => (),
            Self::RemoveUsers => (),
            Self::EditMdx => (),
            Self::EditNodeConfig => (),
            Self::AddNode => (),
            Self::UpdateNodeSettings => (),
            Self::ViewContent => (),
            Self::ViewMembers => (),
            Self::ManageNodeMembers => (),
            Self::SendMessages => (),
            Self::ReadMessages => (),
            Self::UploadFiles => (),
            Self::DownloadFiles => (),
            Self::ManageDomains => (),
            Self::ConfigureSystem => (),
            Self::EditWorkspaceConfig => (),
            Self::BanUser => (),
            Self::EditTreeStructure => (),
            Self::ManageNodeTypes => (),
            Self::Themes => (),
            Self::ViewTelemetry => (),
            Self::ManageRoles => (),
            Self::ShareSecureLinks => (),
            Self::SendWakeNotice => (),
            Self::AppInstall => (),
            Self::AppInstallScoped => (),
            Self::AppPublish => (),
            Self::AppManage => (),
            Self::AppInstallAllowNodeRead => (),
            Self::AppInstallAllowNodeWrite => (),
            Self::AppInstallAllowMdEdit => (),
            Self::AppInstallAllowFiles => (),
            Self::AppInstallAllowChat => (),
            Self::AppInstallAllowMembers => (),
            Self::AppInstallAllowStorage => (),
            Self::AppInstallAllowClipboard => (),
            Self::AppInstallAllowNotifications => (),
            Self::AppInstallAllowHostNetwork => (),
            Self::AppInstallAllowPrivateNetwork => (),
            Self::AppInstallAllowServerNetwork => (),
            Self::AppInstallAllowInternalServe => (),
            Self::AppInstallAllowInternalCall => (),
            Self::AppInstallAllowPeerServe => (),
            Self::AppInstallAllowPeerCall => (),
            Self::AppInstallAllowGroupTopics => (),
            Self::ManageExternalApps => (),
            Self::UseExternalApps => (),
            Self::ManageNetwork => (),
            Self::UseVpn => (),
            Self::EditPublishPage => (),
            Self::PublishPage => (),
        }
    }

    /// Check if a permission set has a specific permission
    pub fn has_permission(permissions: &HashSet<Self>, permission: &Self) -> bool {
        permissions.contains(&Self::All) || permissions.contains(permission)
    }

    /// Check if a permission set has all of the specified permissions
    pub fn has_all_permissions(permissions: &HashSet<Self>, required: &[Self]) -> bool {
        if permissions.contains(&Self::All) {
            return true;
        }

        required.iter().all(|p| permissions.contains(p))
    }

    /// Check if a permission set has any of the specified permissions
    pub fn has_any_permission(permissions: &HashSet<Self>, required: &[Self]) -> bool {
        if permissions.contains(&Self::All) {
            return true;
        }

        required.iter().any(|p| permissions.contains(p))
    }
}

/// Default permissions for a domain node.
/// These define what actions are allowed by default for users in that node.
/// Read operations default to `true`, write/admin operations default to `false`.
/// `serde(default)`: a missing field takes the type's default rather than
/// failing the whole read.
///
/// This was already true of `themes` alone, for a reason that applies to every
/// field: `DomainPermissions` is embedded in `DomainNode`, which the backend
/// reads with `serde_json::from_slice`, so a node stored before a field existed
/// takes the entire node map down with `missing field ...`. The same rule bites
/// operator config -- `docker/workspace-server/workspaces.json` was missing ten
/// required fields, and `workspace_structure` is fatal on a load error, so
/// uncommenting it in `kernel.toml` made the server refuse to start.
///
/// Defaulting is the safe direction for a permission: an absent field grants
/// nothing it did not already grant.
///
/// NOT `deny_unknown_fields`, deliberately. That would reject stored records
/// carrying a field this struct has since dropped -- live data on a running
/// deployment. Unknown keys in SHIPPED CONFIG are caught statically instead, by
/// `scripts/check-shipped-config-matches-the-type.mjs`, which is where a
/// renamed key can be caught without risking anyone's data.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash, TS)]
#[serde(default)]
#[ts(export)]
pub struct DomainPermissions {
    // === Read Permissions (default: true) ===
    /// Whether users can view content in this domain
    pub view_content: bool,
    /// Whether users can see the other members of this domain. A read
    /// permission: a stored record without the key takes the struct default,
    /// true, so no existing roster disappears on upgrade.
    ///
    /// On a node's `default_permissions` this is the "Members can see each
    /// other" switch, and the only node default read anywhere: false hides the
    /// roster of this node and every node below it from non-admins
    /// (`SetMembersVisible`, `kernel/roster.rs`).
    pub view_members: bool,
    /// Whether users can read messages in group chat
    pub read_messages: bool,
    /// Whether users can download files
    pub download_files: bool,

    // === Write Permissions (default: false) ===
    /// Whether users can edit content (documents, etc.)
    pub edit_content: bool,
    /// Whether users can edit MDX content
    pub edit_mdx: bool,
    /// Whether users can send messages in group chat
    pub send_messages: bool,
    /// Whether users can upload files
    pub upload_files: bool,

    // === Node Management (default: false) ===
    /// Whether users can create child nodes
    pub create_node: bool,
    /// Whether users can delete child nodes
    pub delete_node: bool,
    /// Whether users can update child nodes
    pub update_node: bool,
    /// Whether users can add child nodes
    pub add_node: bool,
    /// Whether users can edit node configuration
    pub edit_node_config: bool,
    /// Whether users can update node settings
    pub update_node_settings: bool,
    /// Whether users can manage node members
    pub manage_node_members: bool,

    // === Workspace Management (default: false) ===
    /// Whether users can create workspaces
    pub create_workspace: bool,
    /// Whether users can update workspaces
    pub update_workspace: bool,
    /// Whether users can delete workspaces
    pub delete_workspace: bool,
    /// Whether users can edit workspace configuration
    pub edit_workspace_config: bool,

    // === User Management (default: false) ===
    /// Whether users can add other users to this domain
    pub add_users: bool,
    /// Whether users can remove users from this domain
    pub remove_users: bool,
    /// Whether users can ban users from this domain
    pub ban_user: bool,

    // === System/Admin (default: false) ===
    /// Whether users can manage domains
    pub manage_domains: bool,
    /// Whether users can configure system settings
    pub configure_system: bool,

    // === Tree Structure (default: false) ===
    /// Whether users can edit tree structure (add/remove/rearrange nodes)
    pub edit_tree_structure: bool,
    /// Whether users can manage custom node types
    pub manage_node_types: bool,
    /// Whether users can edit the workspace theme shown to every member.
    ///
    /// `serde(default)` because this field was added after records were already
    /// being persisted. `DomainPermissions` is embedded in `DomainNode`, which
    /// the backend reads with `serde_json::from_slice`, so a stored node written
    /// before this existed has no `themes` key — and without a default the whole
    /// read fails with `missing field themes`, taking the node map with it. An
    /// upgrade would look like data loss rather than a schema change.
    ///
    /// It defaults to false, which is also the right direction for a
    /// permission: an old record grants nothing it did not previously grant.
    #[serde(default)]
    pub themes: bool,
}

impl Default for DomainPermissions {
    fn default() -> Self {
        Self {
            // Read permissions - enabled by default
            view_content: true,
            view_members: true,
            read_messages: true,
            download_files: true,

            // Write permissions - disabled by default
            edit_content: false,
            edit_mdx: false,
            send_messages: false,
            upload_files: false,

            // Node management - disabled by default
            create_node: false,
            delete_node: false,
            update_node: false,
            add_node: false,
            edit_node_config: false,
            update_node_settings: false,
            manage_node_members: false,

            // Workspace management - disabled by default
            create_workspace: false,
            update_workspace: false,
            delete_workspace: false,
            edit_workspace_config: false,

            // User management - disabled by default
            add_users: false,
            remove_users: false,
            ban_user: false,

            // System/Admin - disabled by default
            manage_domains: false,
            configure_system: false,

            // Tree structure - disabled by default
            edit_tree_structure: false,
            manage_node_types: false,
            themes: false,
        }
    }
}

impl DomainPermissions {
    /// Create a new DomainPermissions with default values
    pub fn new() -> Self {
        Self::default()
    }

    /// Create permissions with all read access enabled
    pub fn read_only() -> Self {
        Self::default()
    }

    /// Create permissions with read and basic write access (for members)
    pub fn member_access() -> Self {
        Self {
            edit_content: true,
            edit_mdx: true,
            send_messages: true,
            upload_files: true,
            ..Self::default()
        }
    }

    /// Create permissions with full access (for admins/owners)
    pub fn full_access() -> Self {
        Self {
            view_content: true,
            view_members: true,
            read_messages: true,
            download_files: true,
            edit_content: true,
            edit_mdx: true,
            send_messages: true,
            upload_files: true,
            create_node: true,
            delete_node: true,
            update_node: true,
            add_node: true,
            edit_node_config: true,
            update_node_settings: true,
            manage_node_members: true,
            create_workspace: true,
            update_workspace: true,
            delete_workspace: true,
            edit_workspace_config: true,
            add_users: true,
            remove_users: true,
            ban_user: true,
            manage_domains: true,
            configure_system: true,
            edit_tree_structure: true,
            manage_node_types: true,
            themes: true,
        }
    }

    /// Check if a specific permission is granted
    pub fn has_permission(&self, permission: &Permission) -> bool {
        match permission {
            Permission::All => {
                self.view_content
                    && self.view_members
                    && self.read_messages
                    && self.download_files
                    && self.edit_content
                    && self.edit_mdx
                    && self.send_messages
                    && self.upload_files
                    && self.create_node
                    && self.delete_node
                    && self.update_node
                    && self.add_node
                    && self.edit_node_config
                    && self.update_node_settings
                    && self.manage_node_members
                    && self.create_workspace
                    && self.update_workspace
                    && self.delete_workspace
                    && self.edit_workspace_config
                    && self.add_users
                    && self.remove_users
                    && self.ban_user
                    && self.manage_domains
                    && self.configure_system
                    && self.edit_tree_structure
                    && self.manage_node_types
                    && self.themes
            }
            Permission::ViewContent => self.view_content,
            Permission::ViewMembers => self.view_members,
            Permission::ReadMessages => self.read_messages,
            Permission::DownloadFiles => self.download_files,
            Permission::EditContent => self.edit_content,
            Permission::EditMdx => self.edit_mdx,
            Permission::SendMessages => self.send_messages,
            Permission::UploadFiles => self.upload_files,
            Permission::CreateNode => self.create_node,
            Permission::DeleteNode => self.delete_node,
            Permission::UpdateNode => self.update_node,
            Permission::AddNode => self.add_node,
            Permission::EditNodeConfig => self.edit_node_config,
            Permission::UpdateNodeSettings => self.update_node_settings,
            Permission::ManageNodeMembers => self.manage_node_members,
            Permission::CreateWorkspace => self.create_workspace,
            Permission::UpdateWorkspace => self.update_workspace,
            Permission::DeleteWorkspace => self.delete_workspace,
            Permission::EditWorkspaceConfig => self.edit_workspace_config,
            Permission::AddUsers => self.add_users,
            Permission::RemoveUsers => self.remove_users,
            Permission::BanUser => self.ban_user,
            Permission::ManageDomains => self.manage_domains,
            Permission::ConfigureSystem => self.configure_system,
            Permission::EditTreeStructure => self.edit_tree_structure,
            Permission::ManageNodeTypes => self.manage_node_types,
            Permission::Themes => self.themes,
            // A workspace-wide administrator's read: no node's defaults can grant it.
            Permission::ViewTelemetry => false,
            // Workspace-wide as well: a node cannot hand out the authority to edit roles.
            Permission::ManageRoles => false,
            // Workspace-wide: making links is a member's standing, not something a node grants.
            Permission::ShareSecureLinks => false,
            // Workspace-wide: waking another member is a member's standing.
            Permission::SendWakeNotice => false,
            // Workspace-wide: which apps a member may install, publish, manage or grant is their
            // standing in the workspace; no node's defaults hand it out.
            Permission::AppInstall
            | Permission::AppInstallScoped
            | Permission::AppPublish
            | Permission::AppManage
            | Permission::AppInstallAllowNodeRead
            | Permission::AppInstallAllowNodeWrite
            | Permission::AppInstallAllowMdEdit
            | Permission::AppInstallAllowFiles
            | Permission::AppInstallAllowChat
            | Permission::AppInstallAllowMembers
            | Permission::AppInstallAllowStorage
            | Permission::AppInstallAllowClipboard
            | Permission::AppInstallAllowNotifications
            | Permission::AppInstallAllowHostNetwork
            | Permission::AppInstallAllowPrivateNetwork
            | Permission::AppInstallAllowServerNetwork
            | Permission::AppInstallAllowInternalServe
            | Permission::AppInstallAllowInternalCall
            | Permission::AppInstallAllowPeerServe
            | Permission::AppInstallAllowPeerCall
            | Permission::AppInstallAllowGroupTopics => false,
            // Workspace-wide: which outside apps exist, and whether a member may sign in to them,
            // are their standing in the workspace; no node's defaults hand either out.
            Permission::ManageExternalApps | Permission::UseExternalApps => false,
            // Workspace-wide: the workspace's relays serve every member, not one node.
            Permission::ManageNetwork => false,
            // Workspace-wide: the advertised list is the workspace's, not one node's.
            Permission::UseVpn => false,
            // What the outside world sees is granted by name, by role or on a node: a node's
            // defaults never hand it to everyone in it.
            Permission::EditPublishPage | Permission::PublishPage => false,
        }
    }
}

// =============================================================================
// GENERALIZED TREE HIERARCHY TYPES
// =============================================================================
// The workspace hierarchy uses an arbitrary-depth tree structure where:
// - Root is always Workspace (depth 0, special case)
// - All children are Child(String) type (e.g., "Office", "Room", "Department")
// - Default tree: Workspace → Child("Office") → Child("Room")
// - Permission inheritance works at any depth

/// Entity type for nodes in the workspace hierarchy tree.
/// Workspace is special (root only), all other nodes are Child types.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash, TS)]
#[ts(export)]
pub enum NodeEntityType {
    /// Root node only - the workspace itself
    Workspace,
    /// Any child node type: "Office", "Room", "Department", "Team", etc.
    Child(String),
}

impl NodeEntityType {
    /// Check if this is the root workspace type
    pub fn is_workspace(&self) -> bool {
        matches!(self, NodeEntityType::Workspace)
    }

    /// Check if this is a child type with the given name
    pub fn is_child_of_type(&self, type_name: &str) -> bool {
        matches!(self, NodeEntityType::Child(name) if name == type_name)
    }

    /// Get the type name as a string
    pub fn type_name(&self) -> &str {
        match self {
            NodeEntityType::Workspace => "Workspace",
            NodeEntityType::Child(name) => name,
        }
    }
}

impl fmt::Display for NodeEntityType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            NodeEntityType::Workspace => write!(f, "Workspace"),
            NodeEntityType::Child(name) => write!(f, "{}", name),
        }
    }
}

/// A unified node in the workspace hierarchy tree.
/// Replaces the separate Workspace/Office/Room structs with a single generalized type.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DomainNode {
    /// Unique identifier for this node
    pub id: String,
    /// Parent node ID. None = this is the workspace root
    pub parent_id: Option<String>,
    /// Type of this node (Workspace or Child("Office"), Child("Room"), etc.)
    pub entity_type: NodeEntityType,
    /// Depth in the tree (0=workspace root, 1=office-level, 2=room-level, etc.)
    pub depth: u32,

    // Core properties
    pub name: String,
    pub description: String,
    pub owner_id: String,
    pub members: Vec<String>,
    /// IDs of child nodes
    pub children: Vec<String>,

    // Content
    #[debug(with = citadel_internal_service_types::bytes_debug_fmt)]
    pub mdx_content: String,
    /// SHA-256 of `mdx_content`, hex-encoded, computed by the SERVER on every
    /// write.
    ///
    /// Rendering a document means executing it: the client compiles the MDX and
    /// runs the result, so the bytes that reach the renderer must be the bytes
    /// the server stored. The client re-hashes before it executes and refuses
    /// on a mismatch.
    ///
    /// What this catches is tampering BETWEEN the server and the renderer — a
    /// corrupted IndexedDB cache, a store-layer bug, another tab writing over
    /// the content. It is not a defence against an attacker who already has
    /// script execution in the page, who could patch the check itself; and it
    /// says nothing about whether the document was hostile when it was written.
    ///
    /// Always the hash of `mdx_content` (`mdx_content_hash`), empty content included.
    pub mdx_content_hash: String,
    /// Rules displayed to users
    pub rules: Option<String>,
    /// Whether group chat is enabled for this node
    pub chat_enabled: bool,
    /// UUID for the group chat channel (assigned when chat_enabled is true)
    pub chat_channel_id: Option<String>,
    /// Default permissions for users in this node
    pub default_permissions: DomainPermissions,
    /// Flexible metadata for frontend use
    #[debug(with = citadel_internal_service_types::bytes_debug_fmt)]
    #[ts(type = "Uint8Array")]
    #[serde(with = "citadel_internal_service_types::wire_bytes")]
    pub metadata: Vec<u8>,

    // Schema constraints
    /// If set, only these child types are allowed under this node
    pub allowed_child_types: Option<Vec<String>>,
    /// Whether this is the default node at its level (navigated to on login)
    pub is_default: bool,

    pub created_at: u64,
    pub updated_at: u64,
}

impl DomainNode {
    /// Check if this node is the workspace root
    pub fn is_root(&self) -> bool {
        self.parent_id.is_none() && self.entity_type.is_workspace()
    }
}

/// Recursive tree structure for representing the full hierarchy
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TreeNode {
    pub node: DomainNode,
    pub children: Vec<TreeNode>,
}

/// Rule defining what child types are allowed under a parent type
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NestingRule {
    /// Parent node type (use "Workspace" for root, or child type names)
    pub parent_type: String,
    /// Allowed child type names under this parent
    pub allowed_child_types: Vec<String>,
}

/// Display configuration for an entity type (icon, labels, placeholders).
/// Sent as part of TreeSchema so the frontend can derive all display metadata
/// from a single source of truth.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EntityTypeConfig {
    /// Entity type name (e.g., "Workspace", "Office", "Room")
    pub type_name: String,
    /// Lucide icon name in kebab-case (e.g., "building-2", "briefcase", "message-square")
    pub icon: String,
    /// Singular display label (e.g., "Office")
    pub label: String,
    /// Plural display label (e.g., "Offices")
    pub plural_label: String,
    /// Name field placeholder (e.g., "e.g., Engineering, Marketing, HR")
    pub name_placeholder: String,
    /// Description field placeholder
    pub description_placeholder: String,
}

/// Schema defining the structure rules for a workspace tree
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TreeSchema {
    pub id: String,
    pub name: String,
    /// Nesting rules defining valid parent-child relationships
    pub rules: Vec<NestingRule>,
    /// Maximum allowed depth (None = unlimited)
    pub max_depth: Option<u32>,
    /// Display configs for each entity type (icons, labels, placeholders)
    #[serde(default)]
    pub entity_type_configs: Vec<EntityTypeConfig>,
}

impl Default for TreeSchema {
    /// Default schema: Workspace → [Office], Office → [Room, Office], Room → [Room], any depth.
    ///
    /// Room comes first under Office: callers that take the first allowed type (seeding, a
    /// single-type "Add Child") still create rooms there.
    ///
    /// "Office" and "Room" are ids: stored in every node, and never read by a person. What people
    /// read is the label, and both levels are called a space.
    fn default() -> Self {
        Self {
            id: "default".to_string(),
            name: "Default Schema".to_string(),
            rules: vec![
                NestingRule {
                    parent_type: "Workspace".to_string(),
                    allowed_child_types: vec!["Office".to_string()],
                },
                NestingRule {
                    parent_type: "Office".to_string(),
                    allowed_child_types: vec!["Room".to_string(), "Office".to_string()],
                },
                NestingRule {
                    parent_type: "Room".to_string(),
                    allowed_child_types: vec!["Room".to_string()],
                },
            ],
            max_depth: None,
            entity_type_configs: vec![
                EntityTypeConfig {
                    type_name: "Workspace".to_string(),
                    icon: "building-2".to_string(),
                    label: "Workspace".to_string(),
                    plural_label: "Workspaces".to_string(),
                    name_placeholder: "e.g., Avarok Cybersecurity".to_string(),
                    description_placeholder: "Describe the purpose of this workspace..."
                        .to_string(),
                },
                EntityTypeConfig {
                    type_name: "Office".to_string(),
                    icon: "briefcase".to_string(),
                    label: "Space".to_string(),
                    plural_label: "Spaces".to_string(),
                    name_placeholder: "e.g., Engineering, Marketing, HR".to_string(),
                    description_placeholder: "Describe the purpose of this space...".to_string(),
                },
                EntityTypeConfig {
                    type_name: "Room".to_string(),
                    icon: "message-square".to_string(),
                    label: "Space".to_string(),
                    plural_label: "Spaces".to_string(),
                    name_placeholder: "e.g., General, Design Reviews, Standups".to_string(),
                    description_placeholder: "Describe the purpose of this space...".to_string(),
                },
            ],
        }
    }
}

impl TreeSchema {
    /// What people call `type_name`: its display label, or the type's own name where the schema
    /// gives none (a custom type is created with a name only).
    pub fn label_for<'a>(&'a self, type_name: &'a str) -> &'a str {
        self.entity_type_configs
            .iter()
            .find(|c| c.type_name == type_name)
            .map_or(type_name, |c| c.label.as_str())
    }

    /// Whether a child type may be created under the given parent type.
    ///
    /// A schema with no rules at all constrains nothing -- that is what "no
    /// schema configured" means, and it is the state a workspace boots in.
    ///
    /// A schema that HAS rules but none for this parent used to allow every
    /// child type, which made an unruled parent a hole in an otherwise enforced
    /// schema: anything created under it was unconstrained. Its sibling
    /// `get_allowed_children` already answered "nothing" for the same case, so
    /// the UI never offered those children while the validator accepted them.
    /// The two now agree, and they agree on the closed answer.
    pub fn is_child_allowed(&self, parent_type: &str, child_type: &str) -> bool {
        if self.rules.is_empty() {
            return true;
        }

        self.rules
            .iter()
            .find(|r| r.parent_type == parent_type)
            .map(|r| r.allowed_child_types.contains(&child_type.to_string()))
            .unwrap_or(false)
    }

    /// Get allowed child types for a parent type
    pub fn get_allowed_children(&self, parent_type: &str) -> Vec<String> {
        self.rules
            .iter()
            .find(|r| r.parent_type == parent_type)
            .map(|r| r.allowed_child_types.clone())
            .unwrap_or_default()
    }

    /// Get types that are direct children of the root in the hierarchy.
    /// The root type is the one that appears as a parent but never as a child.
    /// In the default schema, this returns ["Office"].
    pub fn root_child_types(&self) -> Vec<&str> {
        let all_child_types: std::collections::HashSet<&str> = self
            .rules
            .iter()
            .flat_map(|r| r.allowed_child_types.iter().map(|s| s.as_str()))
            .collect();

        for rule in &self.rules {
            if !all_child_types.contains(rule.parent_type.as_str()) {
                // This is the root type — return its allowed children
                return rule
                    .allowed_child_types
                    .iter()
                    .map(|s| s.as_str())
                    .collect();
            }
        }
        Vec::new()
    }

    /// Get all leaf types — types that have no allowed children.
    pub fn leaf_types(&self) -> Vec<&str> {
        self.rules
            .iter()
            .filter(|r| r.allowed_child_types.is_empty())
            .map(|r| r.parent_type.as_str())
            .collect()
    }

    /// Check if a type is a leaf type (has no allowed children in the schema).
    pub fn is_leaf_type(&self, type_name: &str) -> bool {
        self.rules
            .iter()
            .find(|r| r.parent_type == type_name)
            .map(|r| r.allowed_child_types.is_empty())
            .unwrap_or(false)
    }

    /// Get all entity type names defined in this schema (from rules).
    pub fn all_entity_types(&self) -> Vec<&str> {
        let mut types = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for rule in &self.rules {
            if seen.insert(rule.parent_type.as_str()) {
                types.push(rule.parent_type.as_str());
            }
            for child in &rule.allowed_child_types {
                if seen.insert(child.as_str()) {
                    types.push(child.as_str());
                }
            }
        }
        types
    }

    /// Derive `CustomNodeType` entries from the schema rules and entity_type_configs.
    /// This is the SSOT for built-in node types — callers should use this instead of
    /// hardcoding entity type names.
    pub fn to_builtin_node_types(&self) -> Vec<CustomNodeType> {
        let mut types = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for rule in &self.rules {
            // Add the parent type
            if seen.insert(rule.parent_type.clone()) {
                let config = self
                    .entity_type_configs
                    .iter()
                    .find(|c| c.type_name == rule.parent_type);
                let display_name = self.label_for(&rule.parent_type).to_string();
                let icon = config.map(|c| c.icon.clone());

                // Determine allowed parents by scanning other rules
                let allowed_parents: Vec<String> = self
                    .rules
                    .iter()
                    .filter(|r| r.allowed_child_types.contains(&rule.parent_type))
                    .map(|r| r.parent_type.clone())
                    .collect();

                types.push(CustomNodeType {
                    name: rule.parent_type.clone(),
                    display_name,
                    icon,
                    allowed_parents,
                });
            }

            // Add child types
            for child_type in &rule.allowed_child_types {
                if seen.insert(child_type.clone()) {
                    let config = self
                        .entity_type_configs
                        .iter()
                        .find(|c| c.type_name == *child_type);
                    let display_name = self.label_for(child_type).to_string();
                    let icon = config.map(|c| c.icon.clone());

                    let allowed_parents: Vec<String> = self
                        .rules
                        .iter()
                        .filter(|r| r.allowed_child_types.contains(child_type))
                        .map(|r| r.parent_type.clone())
                        .collect();

                    types.push(CustomNodeType {
                        name: child_type.clone(),
                        display_name,
                        icon,
                        allowed_parents,
                    });
                }
            }
        }
        types
    }
}

/// Custom node type definition for user-created types
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CustomNodeType {
    /// Internal name (e.g., "Department", "Team")
    pub name: String,
    /// Display name shown in UI
    pub display_name: String,
    /// Optional icon identifier
    pub icon: Option<String>,
    /// Which parent types can contain this type
    pub allowed_parents: Vec<String>,
}

// =============================================================================
// END GENERALIZED TREE HIERARCHY TYPES
// =============================================================================

/// Metadata field for storing flexible data used by the frontend
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct MetadataField {
    pub key: String,
    pub value: MetadataValue,
}

/// Value types for metadata fields
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
#[serde(tag = "type", content = "content")]
pub enum MetadataValue {
    String(String),
    Number(f64),
    Boolean(bool),
    Array(Vec<MetadataValue>),
    Object(HashMap<String, MetadataValue>),
    Null,
}

/// A workspace is a container for offices
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub description: String,
    pub owner_id: String,
    pub members: Vec<String>,
    pub offices: Vec<String>,
    #[debug(with = citadel_internal_service_types::bytes_debug_fmt)]
    #[ts(type = "Uint8Array")]
    #[serde(with = "citadel_internal_service_types::wire_bytes")]
    pub metadata: Vec<u8>,
    /// The server's domains, canonical first then its former ones: a member named
    /// `handle@<one of these>` is shown as the bare handle. Filled from the server's `[identity]`
    /// on every `GetWorkspace` answer; a stored record carries none.
    pub accepted_domains: Vec<String>,
}

impl Workspace {
    // ...
}

/// A change to the workspace icon, carried by `UpdateWorkspaceProfile`.
///
/// Stored under the workspace metadata's `logo` key: a small raster image as a
/// data URL (WebP, PNG or JPEG; never SVG, which can carry script), or `null`
/// once cleared.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub enum WorkspaceLogoChange {
    Set { data_url: String },
    Clear,
}

/// By length: every request is debug-logged, and the image is tens of kilobytes of base64.
impl std::fmt::Debug for WorkspaceLogoChange {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Set { data_url } => write!(f, "Set {{ data_url: <{} bytes> }}", data_url.len()),
            Self::Clear => write!(f, "Clear"),
        }
    }
}

/// Lightweight workspace metadata for listing multiple workspaces.
/// Excludes large fields like office lists to reduce payload size.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, TS)]
#[ts(export)]
pub struct WorkspaceMetadata {
    pub id: String,
    pub name: String,
    pub description: String,
    pub owner_id: String,
    /// Whether this is the default (sentinel) workspace
    pub is_default: bool,
    pub member_count: u32,
}

impl From<&Workspace> for WorkspaceMetadata {
    fn from(ws: &Workspace) -> Self {
        Self {
            id: ws.id.clone(),
            name: ws.name.clone(),
            description: ws.description.clone(),
            owner_id: ws.owner_id.clone(),
            is_default: ws.id == "workspace-root",
            member_count: ws.members.len() as u32,
        }
    }
}

/// Domain storage for workspace-level entities.
/// Office and Room entities are now stored as DomainNodes in the tree hierarchy.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum Domain {
    Workspace { workspace: Workspace },
}

impl Domain {
    pub fn id(&self) -> &str {
        match self {
            Domain::Workspace { workspace } => &workspace.id,
        }
    }

    pub fn name(&self) -> &str {
        match self {
            Domain::Workspace { workspace } => &workspace.name,
        }
    }

    pub fn description(&self) -> &str {
        match self {
            Domain::Workspace { workspace } => &workspace.description,
        }
    }

    pub fn owner_id(&self) -> &str {
        match self {
            Domain::Workspace { workspace } => &workspace.owner_id,
        }
    }

    pub fn members(&self) -> &Vec<String> {
        match self {
            Domain::Workspace { workspace } => &workspace.members,
        }
    }

    pub fn update_name(&mut self, name: String) {
        match self {
            Domain::Workspace { workspace } => workspace.name = name,
        }
    }

    pub fn update_description(&mut self, description: String) {
        match self {
            Domain::Workspace { workspace } => workspace.description = description,
        }
    }

    pub fn set_members(&mut self, members: Vec<String>) {
        match self {
            Domain::Workspace { workspace } => workspace.members = members,
        }
    }

    pub fn as_workspace(&self) -> Option<&Workspace> {
        match self {
            Domain::Workspace { workspace } => Some(workspace),
        }
    }

    pub fn as_workspace_mut(&mut self) -> Option<&mut Workspace> {
        match self {
            Domain::Workspace { workspace } => Some(workspace),
        }
    }
}

/// The canonical document-integrity hash.
///
/// One function, used by the server when it stores a document and mirrored by
/// the client before it executes one. Hex-encoded SHA-256 of the UTF-8 bytes,
/// with no normalisation of any kind: normalising here and not there — or
/// differently there — would make correct documents refuse to render, which is
/// a worse failure than the one this prevents.
pub fn mdx_content_hash(content: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hex::encode(hasher.finalize())
}

#[cfg(test)]
mod mdx_content_hash_tests {
    use super::mdx_content_hash;

    #[test]
    fn is_stable_for_the_same_content() {
        assert_eq!(mdx_content_hash("# Hello"), mdx_content_hash("# Hello"));
    }

    #[test]
    fn differs_for_different_content() {
        assert_ne!(mdx_content_hash("# Hello"), mdx_content_hash("# Hello "));
    }

    #[test]
    fn is_the_known_sha256_of_the_empty_string() {
        // Pinned against the published constant rather than against our own
        // output: a test that only compares this function to itself would pass
        // just as happily if the algorithm were swapped for something weaker.
        assert_eq!(
            mdx_content_hash(""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn is_the_known_sha256_of_abc() {
        assert_eq!(
            mdx_content_hash("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn does_not_normalise_unicode() {
        // é as one codepoint vs e + combining acute. They render identically and
        // hash differently, deliberately: the client must apply the same rule,
        // and "no normalisation" is the only rule both ends can implement
        // without a shared library.
        assert_ne!(
            mdx_content_hash("caf\u{00e9}"),
            mdx_content_hash("cafe\u{0301}")
        );
    }
}
