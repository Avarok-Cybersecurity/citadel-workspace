//! Starting the exit `[vpn_exit]` describes, its traffic leaving by the egress it is given.

use super::super::exit_config::ExitRole;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_logging::error;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::{ConnectionFiles, ExitEgress, ThisMachine};
use std::path::Path;

/// The folder in the server's data directory that holds the exit's connection records.
const RECORDS: &str = "vpn-connection-records";

/// Starts serving as `role` to every member who holds `UseVpn`. Fails before anything changes
/// on the machine when `egress` cannot be run. Without a `data_dir` it records nobody.
pub fn start<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    role: ExitRole,
    egress: &dyn ExitEgress,
    data_dir: Option<&Path>,
) -> Result<(), String> {
    let folder = data_dir.map(|dir| dir.join(RECORDS));
    let exit = kernel
        .vpn_exit()
        .start(
            &role,
            Audience::Workspace,
            egress,
            Box::new(ThisMachine),
            Box::new(ConnectionFiles::in_folder(folder)),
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
