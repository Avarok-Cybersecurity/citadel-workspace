//! Starting the exit `[vpn_exit]` describes: the SDK's `serve_exit` over the members who join,
//! with the section's `nft` as its firewall. Linux only: the egress is nftables.

use super::super::exit_config::ExitRole;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_logging::error;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Audience;
use citadel_sdk::vpn::os::NftEgress;
use citadel_sdk::vpn::{serve_exit, Recording, ThisMachine};
use std::time::Duration;

/// How often the forwarding switches the exit set are checked; one found reset ends it.
const FORWARDING_CHECK: Duration = Duration::from_secs(5);
/// How often the exit looks for a finished day to write its members' lines.
const RECORDS_CHECK: Duration = Duration::from_secs(60);

/// Starts serving as `role` to every member who holds `UseVpn`. Fails before anything changes
/// on the machine when the section's firewall cannot be run.
pub fn start<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    role: ExitRole,
) -> Result<(), String> {
    let port = NftEgress::new(role.nft.clone())
        .map_err(|why| format!("[vpn_exit] `vpn_exit.nft` {}: {why}", role.nft.display()))?;
    let exit = kernel.vpn_exit().clone();
    let clients = exit.serve(role.offer(Audience::Workspace));
    let setup = role.setup(
        Audience::Workspace,
        FORWARDING_CHECK,
        Recording::to_log(RECORDS_CHECK),
        Box::new(ThisMachine {
            seen_as: std::sync::Arc::new(Vec::new),
        }),
    );
    drop(crate::platform::spawn(async move {
        match serve_exit(setup, port, clients).await {
            Ok(ended) => error!(target: "citadel", "[WorkspaceVpn] the exit ended: {ended:?}"),
            Err(why) => error!(target: "citadel", "[WorkspaceVpn] the exit did not start: {why}"),
        }
        exit.stop();
    }));
    Ok(())
}
