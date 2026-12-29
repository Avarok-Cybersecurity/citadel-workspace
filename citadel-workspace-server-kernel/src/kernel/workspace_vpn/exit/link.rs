//! A member's session joining the exit: its UDP channel's VPN ends become one client of the
//! exit, admitted with whether the member holds `UseVpn` now. The channel and the admission live
//! as long as the connection's [`ExitLink`]; a server that serves nobody leaves the channel alone.

use super::admit;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use citadel_io::tokio::sync::oneshot;
use citadel_logging::debug;
use citadel_sdk::prelude::{Ratchet, UdpChannel};
use citadel_sdk::vpn::get_vpn_packets;
use parking_lot::Mutex;
use std::sync::Arc;

type Kept = Arc<Mutex<Option<Box<dyn Send>>>>;

/// Held by the connection's task; dropping it lets the member's UDP channel go.
pub struct ExitLink {
    kept: Kept,
}

impl Drop for ExitLink {
    fn drop(&mut self) {
        drop(self.kept.lock().take());
    }
}

/// Joins session `cid` of `user_id` to the exit once its UDP channel arrives. `None` when the
/// server serves nobody or the session has no UDP channel.
pub fn connected<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    user_id: &str,
    udp: Option<oneshot::Receiver<UdpChannel<R>>>,
) -> Option<ExitLink> {
    let _serves = kernel.vpn_exit().offer()?;
    let udp = udp?;
    let kept = Kept::default();
    let link = ExitLink { kept: kept.clone() };
    let kernel = kernel.clone();
    let user_id = user_id.to_string();
    drop(crate::platform::spawn(async move {
        join(&kernel, cid, &user_id, udp, kept).await;
    }));
    Some(link)
}

async fn join<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    user_id: &str,
    udp: oneshot::Receiver<UdpChannel<R>>,
    kept: Kept,
) {
    let Ok(mut udp) = udp.await else {
        debug!(target: "citadel", "[WorkspaceVpn] {user_id}: no UDP channel; not an exit client");
        return;
    };
    let Some((source, sink)) = get_vpn_packets(&mut udp) else {
        return;
    };
    let admitted = admit(kernel, cid, user_id, Box::new(source), Box::new(sink)).await;
    let mut slot = kept.lock();
    // One owner left: the connection ended while the channel was on its way.
    if Arc::strong_count(&kept) > 1 {
        *slot = Some(Box::new((udp, admitted)));
    }
}
