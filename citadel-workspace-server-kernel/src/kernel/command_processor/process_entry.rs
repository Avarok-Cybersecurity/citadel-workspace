//! The one way a member's command reaches the kernel, with what follows every command of a kind.

use super::async_process_command::dispatch;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};

/// Processes `command` for `actor_user_id`; `requester_cid` is excluded from its broadcasts.
/// After one that can change who holds `UseVpn`, the signed VPN list is sent again, so a member
/// who lost it hears no servers and one who gained it is sent them, and the server's exit ends
/// the stream of each member it serves that lost it. After that, or one that can change who is in
/// a room, each computer a member asked to be confirmed to is told (kernel::workspace_vpn).
pub async fn process_command_with_user_and_cid<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    command: &WorkspaceProtocolRequest,
    actor_user_id: &str,
    requester_cid: Option<u64>,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let answer = dispatch(kernel, command, actor_user_id, requester_cid).await;
    #[cfg(feature = "vpn")]
    if crate::kernel::workspace_vpn::issuer::may_change_use_vpn(command) {
        crate::kernel::workspace_vpn::issuer::reissue_soon(kernel);
        crate::kernel::workspace_vpn::exit::recheck_soon(kernel);
    }
    #[cfg(feature = "vpn")]
    if crate::kernel::workspace_vpn::issuer::may_change_a_word(command) {
        crate::kernel::workspace_vpn::issuer::tell_all_soon(kernel);
    }
    answer
}
