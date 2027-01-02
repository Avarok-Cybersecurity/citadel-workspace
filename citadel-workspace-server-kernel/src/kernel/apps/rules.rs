//! Which permission each capability and each apps action takes, and what an install may do now.
//!
//! Pure. The installer's and the acting member's permissions arrive as predicates the handler
//! builds from the role table and node grants, read at the time of the call: a role demotion
//! therefore shrinks what every install that member made can do, at once.

use citadel_workspace_types::apps::{Capability, InstallScope, ScopeKind};
use citadel_workspace_types::apps_install::AppsRefusal;
use citadel_workspace_types::apps_manifest::CapabilityRequest;
use citadel_workspace_types::structs::Permission;
use std::collections::BTreeSet;

/// The workspace permission an installer must hold to grant `cap`, at install and at every call
/// after it.
pub fn required_installer_permission(cap: Capability) -> Permission {
    use Capability::*;
    match cap {
        // Intrinsic: installing at all is enough. `documents` is gated by the publisher key
        // instead (`first_party_only`).
        Canvas | Ui | Events | Navigate | Log | Documents => Permission::AppInstall,
        // They reach nothing of the workspace; whoever installs reads them on the consent screen.
        Random | Clock | UiConversation | UiText => Permission::AppInstall,
        NodesRead => Permission::AppInstallAllowNodeRead,
        NodesWrite => Permission::AppInstallAllowNodeWrite,
        MdEdit => Permission::AppInstallAllowMdEdit,
        FilesRead | FilesWrite | FilesOpened | StorageFiles => Permission::AppInstallAllowFiles,
        ChatRead | ChatSend => Permission::AppInstallAllowChat,
        MembersList | WindowPeople => Permission::AppInstallAllowMembers,
        StorageUser | StorageScope | StorageNode | StorageNodeAuthored | StorageBlob
        | StorageLocal => Permission::AppInstallAllowStorage,
        ClipboardRead | ClipboardWrite => Permission::AppInstallAllowClipboard,
        Notifications => Permission::AppInstallAllowNotifications,
        NetHost => Permission::AppInstallAllowHostNetwork,
        NetHostPrivate => Permission::AppInstallAllowPrivateNetwork,
        NetHostPublic => Permission::AppInstallAllowPublicWeb,
        NetServer => Permission::AppInstallAllowServerNetwork,
        IhttpServe => Permission::AppInstallAllowInternalServe,
        IhttpCall => Permission::AppInstallAllowInternalCall,
        IhttpP2pServe => Permission::AppInstallAllowPeerServe,
        IhttpP2pCall => Permission::AppInstallAllowPeerCall,
        GroupTopicSubscribe | GroupTopicPublish => Permission::AppInstallAllowGroupTopics,
        // The member's agent reaches the named server for the app, as `net.host` reaches a host.
        CitadelSession => Permission::AppInstallAllowHostNetwork,
    }
}

/// What provisioning holds as an install's installer: every permission some capability needs of
/// an installer (`required_installer_permission`), and nothing else. No member made such an
/// install, so no member's role narrows it. Never the public web: a person who may grant that is
/// asked, whoever published the app.
pub fn provisioning_holds(permission: Permission) -> bool {
    Capability::ALL
        .iter()
        .filter(|cap| **cap != Capability::NetHostPublic)
        .any(|cap| required_installer_permission(*cap) == permission)
}

/// Granted only to an app signed by the first-party publisher key.
pub fn first_party_only(cap: Capability) -> bool {
    matches!(cap, Capability::Documents)
}

/// What the acting member must hold on the call's target for `cap` to be usable at all. An
/// operation can need more (`nodes.write` creating takes `CreateNode`, moving takes
/// `EditTreeStructure`; a shared write takes `EditContent`), which the call's own check adds.
pub fn acting_user_requirement(cap: Capability) -> &'static [Permission] {
    use Capability::*;
    match cap {
        Canvas | Ui | Events | Navigate | Log | NodesRead | StorageUser | StorageScope
        | StorageNode | StorageNodeAuthored | StorageBlob | StorageLocal => {
            &[Permission::ViewContent]
        }
        NodesWrite => &[Permission::CreateNode, Permission::EditTreeStructure],
        MdEdit | Documents => &[Permission::EditMdx],
        // `storage.files` is the app's own directory in the server file store: the member must be
        // able to read that store at all; a write adds `UploadFiles` at the call.
        FilesRead | StorageFiles => &[Permission::DownloadFiles],
        FilesWrite => &[Permission::UploadFiles],
        ChatRead => &[Permission::ReadMessages],
        ChatSend => &[Permission::SendMessages],
        MembersList => &[Permission::ViewMembers],
        ClipboardRead | ClipboardWrite | Notifications | NetHost | NetHostPrivate
        | NetHostPublic | NetServer | IhttpServe | IhttpCall | IhttpP2pServe | IhttpP2pCall
        | GroupTopicSubscribe | GroupTopicPublish | CitadelSession | Random | Clock
        | UiConversation | UiText => &[],
        // The page answers: it saves the file to the member's own storage it came from, and says who
        // is in the window as the member sees it. This server is not asked.
        FilesOpened | WindowPeople => &[],
    }
}

/// The permission installing at `scope` takes. Installing for anyone but oneself also needs
/// authority over the scope's node, which the handler checks there.
pub fn install_permission(scope: &InstallScope, installer: &str) -> Permission {
    match scope {
        InstallScope::SelfOnly(user) if user == installer => Permission::AppInstall,
        _ => Permission::AppInstallScoped,
    }
}

/// Apps actions that take fixed workspace permissions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AppsAction {
    /// List an app in this workspace's registry.
    Publish,
    /// Uninstall or suspend someone else's install, roll back, read the audit log.
    Manage,
    /// Write a document's required-apps header (with `EditMdx` on that node).
    WriteMdHeader,
}

pub fn action_permissions(action: AppsAction) -> &'static [Permission] {
    match action {
        AppsAction::Publish => &[Permission::AppPublish],
        AppsAction::Manage => &[Permission::AppManage],
        AppsAction::WriteMdHeader => &[Permission::AppManage, Permission::EditMdx],
    }
}

/// Whether `installer` installs a first-party app into a chat they are in, which any member of
/// that chat may do on their own: the chat's members are the install's whole reach, and the
/// release is the workspace's own (`consent_default::is_recorded_first_party`). Such an install
/// grants with what provisioning holds (`provisioning_holds`), when made and on every call, so it
/// works for a member who holds no install permission and keeps working whoever made it.
pub fn chat_first_party(scope: &InstallScope, installer: &str, recorded_first_party: bool) -> bool {
    recorded_first_party
        && matches!(
            scope,
            InstallScope::GroupChat { .. } | InstallScope::PeerChat { .. }
        )
        && scope.named_members().iter().any(|m| m == installer)
}

/// Whether `installer` may install at `scope` an app supporting `supported` scopes. A chat is
/// installed into only by one of its members: the kernel cannot see a peer chat, so the installer
/// being in it is the least it can ask.
pub fn may_install_at(
    scope: &InstallScope,
    supported: &[ScopeKind],
    installer: &str,
    installer_holds: &dyn Fn(Permission) -> bool,
) -> Result<(), AppsRefusal> {
    if !supported.contains(&scope.kind()) || scope.scope_key().is_none() {
        return Err(AppsRefusal::ScopeNotSupported);
    }
    let chat = matches!(
        scope,
        InstallScope::GroupChat { .. } | InstallScope::PeerChat { .. }
    );
    if chat && !scope.named_members().iter().any(|m| m == installer) {
        return Err(AppsRefusal::ScopeNotSupported);
    }
    let needed = install_permission(scope, installer);
    if !installer_holds(needed) {
        return Err(AppsRefusal::PermissionRequired(needed));
    }
    Ok(())
}

/// `check_grant_by`, each capability taking the installer's `AppInstallAllow*`.
pub fn check_grant(
    requests: &[CapabilityRequest],
    granted: &BTreeSet<Capability>,
    installer_holds: &dyn Fn(Permission) -> bool,
    first_party_key: bool,
) -> Result<(), AppsRefusal> {
    let may_grant = |cap| installer_holds(required_installer_permission(cap));
    check_grant_by(requests, granted, &may_grant, first_party_key)
}

/// Whether exactly `granted` may be granted of what `requests` asks: nothing it does not ask,
/// everything it does not mark optional, each as `may_grant` says, first-party capabilities only
/// to the first-party key, and `net.host.private` only beside `net.host`.
pub fn check_grant_by(
    requests: &[CapabilityRequest],
    granted: &BTreeSet<Capability>,
    may_grant: &dyn Fn(Capability) -> bool,
    first_party_key: bool,
) -> Result<(), AppsRefusal> {
    for cap in granted {
        if !requests.iter().any(|r| r.cap == *cap) {
            return Err(AppsRefusal::NotRequested(*cap));
        }
        if first_party_only(*cap) && !first_party_key {
            return Err(AppsRefusal::FirstPartyOnly(*cap));
        }
        if !may_grant(*cap) {
            return Err(AppsRefusal::CapabilityNotGrantable(*cap));
        }
    }
    if let Some(left_out) = requests
        .iter()
        .find(|r| !r.optional && !granted.contains(&r.cap))
    {
        return Err(AppsRefusal::RequiredCapabilityLeftOut(left_out.cap));
    }
    if granted.contains(&Capability::NetHostPrivate) && !granted.contains(&Capability::NetHost) {
        return Err(AppsRefusal::RequiredCapabilityLeftOut(Capability::NetHost));
    }
    Ok(())
}

/// `capabilities_now`, for an install whose installer's permissions say what it may be granted.
pub fn effective_capabilities(
    granted: &BTreeSet<Capability>,
    installer_holds: &dyn Fn(Permission) -> bool,
    acting_user_holds: &dyn Fn(Permission) -> bool,
    within_scope_reach: bool,
) -> BTreeSet<Capability> {
    let grantable = |cap| installer_holds(required_installer_permission(cap));
    capabilities_now(granted, &grantable, acting_user_holds, within_scope_reach)
}

/// What an install may do for this call: what it was granted, that is still grantable, that the acting member's own permissions on the target allow, and nothing at all when
/// the target is outside the install's reach.
pub fn capabilities_now(
    granted: &BTreeSet<Capability>,
    grantable: &dyn Fn(Capability) -> bool,
    acting_user_holds: &dyn Fn(Permission) -> bool,
    within_scope_reach: bool,
) -> BTreeSet<Capability> {
    if !within_scope_reach {
        return BTreeSet::new();
    }
    granted
        .iter()
        .copied()
        .filter(|cap| grantable(*cap))
        .filter(|cap| {
            let needs = acting_user_requirement(*cap);
            needs.is_empty() || needs.iter().any(|p| acting_user_holds(*p))
        })
        .collect()
}

/// `cap` for this call, or the uniform refusal.
pub fn require_capability(
    effective: &BTreeSet<Capability>,
    cap: Capability,
) -> Result<(), AppsRefusal> {
    if effective.contains(&cap) {
        Ok(())
    } else {
        Err(AppsRefusal::Ungranted(cap))
    }
}
