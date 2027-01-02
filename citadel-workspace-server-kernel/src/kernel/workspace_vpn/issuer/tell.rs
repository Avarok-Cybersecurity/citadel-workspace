//! Sending: a `Hello` to one connection, and to each computer with something new to hear about
//! the accounts that asked to be confirmed to it. No line here names an account and a computer
//! together.

use super::answer::hello_to;
use super::words::words;
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::workspace_vpn::confirm::LinkId;
use citadel_io::time::Instant;
use citadel_logging::{debug, warn};
use citadel_sdk::prelude::device_cert::DeviceId;
use citadel_sdk::prelude::Ratchet;
use std::collections::BTreeSet;

/// Why a connection is sent the server's `Hello`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Why {
    /// The list or the server's offer changed, or the connection spoke and is answered.
    News,
    /// A word on an account may have changed: sent only when one did.
    Words,
}

/// Sends connection `link` the server's `Hello` as it is now.
pub(super) async fn say<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    link: LinkId,
    why: Why,
) {
    let state = &kernel.vpn_advertiser().state;
    let Some(lane) = state.lock().lanes.get(&link).cloned() else {
        return;
    };
    let mut told = lane.told.lock().await;
    let tell = state.lock().confirmations.to_tell(link);
    let says = match tell {
        Some(tell) => Some(words(kernel, tell).await),
        None => None,
    };
    if why == Why::Words && *told == says {
        return;
    }
    let hello = hello_to(kernel, &lane.whose.user_id, says.clone()).await;
    if let Err(err) = lane.lane.resend(hello) {
        debug!(target: "citadel", "[WorkspaceVpn] nothing sent to {}: {err}", lane.whose.user_id);
        return;
    }
    if let Some(says) = &says {
        state.lock().confirmations.told(link, &says.confirmed);
    }
    *told = says;
}

/// Tells each of `computers` what is known now of the accounts that asked.
pub(super) async fn tell<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    computers: BTreeSet<u64>,
) {
    for computer in computers {
        let links = {
            let state = kernel.vpn_advertiser().state.lock();
            state.confirmations.offering(computer)
        };
        for link in links {
            say(kernel, link, Why::Words).await;
        }
    }
    let over = {
        let mut state = kernel.vpn_advertiser().state.lock();
        state.confirmations.over_to_say(Instant::now())
    };
    if let Some(over) = over {
        warn!(target: "citadel", "[WorkspaceVpn] {over}");
    }
}

/// [`tell`], off the path of whoever caused it.
pub(super) fn tell_soon<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    computers: BTreeSet<u64>,
) {
    let kernel = kernel.clone();
    drop(crate::platform::spawn(async move {
        tell(&kernel, computers).await;
    }));
}

/// A member's permission or a room may have changed: every computer that hears of accounts is
/// told what changed for it.
pub fn tell_all_soon<R: Ratchet + Send + Sync + 'static>(kernel: &AsyncWorkspaceServerKernel<R>) {
    let computers = kernel
        .vpn_advertiser()
        .state
        .lock()
        .confirmations
        .computers();
    tell_soon(kernel, computers);
}

/// Account `cid` signed `devices` out for good: what they asked for is withdrawn at once.
pub fn devices_revoked<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    cid: u64,
    devices: &[DeviceId],
) {
    let news = {
        let mut state = kernel.vpn_advertiser().state.lock();
        let revoked = |whose: &super::Whose| whose.cid == cid && devices.contains(&whose.device);
        state
            .confirmations
            .end_where(|link| revoked(&link.whose), Instant::now())
    };
    tell_soon(kernel, news);
}
