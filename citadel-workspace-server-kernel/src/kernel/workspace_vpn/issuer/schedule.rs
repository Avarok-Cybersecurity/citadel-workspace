//! When the issuer issues besides a policy save: a change waits out [`COALESCE`] for others, and
//! a fresh list goes out every [`REISSUE_EVERY`] before the last expires.

use super::{issue_logged, REISSUE_EVERY};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::advertise::reissue_due;
use citadel_sdk::prelude::Ratchet;
use citadel_workspace_types::WorkspaceProtocolRequest;

/// How long a change waits for others before one list carries them all: a flapping server is
/// signed for and sent once per window, its last state winning.
const COALESCE: std::time::Duration = std::time::Duration::from_secs(1);

/// Whether `command` can change who holds `UseVpn`: a member's role or grants, a member's removal,
/// addition, ban or its lifting, or a role's permissions or existence.
pub fn may_change_use_vpn(command: &WorkspaceProtocolRequest) -> bool {
    use citadel_workspace_types::roles_protocol::RolesRequest;
    use WorkspaceProtocolRequest as Request;
    matches!(
        command,
        Request::AddMember { .. }
            | Request::UpdateMemberRole { .. }
            | Request::UpdateMemberPermissions { .. }
            | Request::RemoveMember { .. }
            | Request::Ban { .. }
            | Request::Unban { .. }
            | Request::DeleteWorkspace { .. }
            | Request::Roles(RolesRequest::Update { .. } | RolesRequest::Delete { .. })
    )
}

/// Whether `command` can change what a computer is told of an account that asked to be confirmed
/// to it (07 §7.10): who holds `UseVpn`, who is in a room, or whose members its owner may see.
pub fn may_change_a_word(command: &WorkspaceProtocolRequest) -> bool {
    use WorkspaceProtocolRequest as Request;
    may_change_use_vpn(command)
        || matches!(
            command,
            Request::DeleteNode { .. }
                | Request::MoveNode { .. }
                | Request::SetMembersVisible { .. }
        )
}

/// Sends every lane a fresh list once [`COALESCE`] has passed: each member's `UseVpn` is read
/// again at that issue.
pub fn reissue_soon<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    issue_soon(kernel);
}

/// Whether the list is old enough to send again. Checked whenever a member connects or speaks,
/// so a host whose timers do not fire while it sleeps still refreshes the list on what does
/// happen.
pub(super) fn refresh_due<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) -> bool {
    let issued = kernel.vpn_advertiser().state.lock().issued_ms;
    crate::kernel::external_apps::now_ms().is_ok_and(|now| reissue_due(issued, now))
}

/// Issues once [`COALESCE`] has passed, for this change and every one that comes meanwhile.
pub(super) fn issue_soon<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) {
    let advertiser = kernel.vpn_advertiser();
    if std::mem::replace(&mut advertiser.state.lock().pending, true) {
        return;
    }
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        crate::platform::sleep(COALESCE).await;
        kernel.vpn_advertiser().state.lock().pending = false;
        issue_logged(&kernel).await;
    }));
}

/// Sends a fresh list every `REISSUE_EVERY`, from the first lane on.
pub(super) fn start_reissuing<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
) {
    let advertiser = kernel.vpn_advertiser();
    if std::mem::replace(&mut advertiser.state.lock().reissuing, true) {
        return;
    }
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        loop {
            crate::platform::sleep(REISSUE_EVERY).await;
            issue_logged(&kernel).await;
        }
    }));
}
