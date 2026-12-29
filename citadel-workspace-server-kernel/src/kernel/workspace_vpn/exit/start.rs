//! Starting the exit `[vpn_exit]` describes, on the machine's own egress.

use super::super::exit_config::ExitRole;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_logging::error;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{MachineExit, ThisMachine};

/// Starts serving as `role` to every member who holds `UseVpn`. Fails before anything changes
/// on the machine when its egress cannot be run.
pub fn start<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    role: ExitRole,
) -> Result<(), String> {
    let exit = kernel
        .vpn_exit()
        .start(
            &role,
            Audience::Workspace,
            &MachineExit,
            Box::new(ThisMachine),
        )
        .map_err(|why| format!("[vpn_exit] is set, but {why}"))?;
    drop(crate::platform::spawn(async move {
        match exit.await {
            Ok(ended) => error!(target: "citadel", "[WorkspaceVpn] the exit ended: {ended:?}"),
            Err(why) => error!(target: "citadel", "[WorkspaceVpn] the exit did not start: {why}"),
        }
    }));
    Ok(())
}
