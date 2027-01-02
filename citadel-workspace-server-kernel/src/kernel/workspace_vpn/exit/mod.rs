//! The workspace server as a VPN exit (docs/plans/vpn/07 §7.8, §7.10, §7.12): the SDK's
//! [`ExitHost`], and whom this node serves. A member may use it while it holds `UseVpn`, read as
//! its stream is built and again, for every member connected, after each command that can change
//! who holds it.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::issuer::holds_use_vpn;
use citadel_io::tokio::sync::Mutex;
use citadel_logging::warn;
use citadel_sdk::prelude::Ratchet;
use citadel_sdk::vpn::citadel_vpn::Standing;
use citadel_sdk::vpn::{ExitAdmitted, ExitHost, ExitSink, ExitSource};

mod link;
pub use link::{connected, ExitLink};
#[cfg(not(target_family = "wasm"))]
mod start;
#[cfg(not(target_family = "wasm"))]
pub use start::start;

/// The server's exit: its clients by the user id of their account.
pub type ServerExit = ExitHost<String>;

/// Held while `UseVpn` is read and acted on: of two reads, the later one's answer stands.
static READS: Mutex<()> = Mutex::const_new(());

/// Admits member `user_id`'s VPN ends on session `cid` as it stands now.
pub async fn admit<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    user_id: &str,
    source: ExitSource,
    sink: Box<dyn ExitSink>,
) -> ExitAdmitted<String> {
    let _read = READS.lock().await;
    let standing = stands(kernel, user_id).await;
    let standing = standing.unwrap_or(Standing::CouldNotCheck);
    kernel
        .vpn_exit()
        .admit(cid, user_id.to_string(), standing, source, sink)
}

/// How `user_id` stands with the exit now; `None` when that cannot be read.
async fn stands<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    user_id: &str,
) -> Option<Standing> {
    match holds_use_vpn(kernel, user_id).await {
        Ok(true) => Some(Standing::Served),
        Ok(false) => Some(Standing::NotForYou),
        Err(err) => {
            warn!(target: "citadel", "[WorkspaceVpn] UseVpn of {user_id} is unreadable: {err}");
            None
        }
    }
}

/// Reads `UseVpn` again for every member connected to the exit. A member whose permission cannot
/// be read now stays as it is until a read answers.
pub async fn recheck<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let _read = READS.lock().await;
    let exit = kernel.vpn_exit();
    let mut standings = Vec::new();
    for (cid, user_id, _) in exit.known() {
        if let Some(standing) = stands(kernel, &user_id).await {
            standings.push((cid, standing));
        }
    }
    exit.set(standings).await;
}

/// [`recheck`], off the request's path.
pub fn recheck_soon<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let kernel = kernel.clone();
    drop(crate::platform::spawn(
        async move { recheck(&kernel).await },
    ));
}
