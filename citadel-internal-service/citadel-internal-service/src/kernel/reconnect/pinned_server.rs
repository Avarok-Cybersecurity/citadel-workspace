//! An account that pinned its server's key comes back only to that server: a sign-in the pinned
//! server did not name itself in is never installed.

use crate::kernel::identity::{challenge::resumes_under_the_pinned_key, pin};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, ServerId};

/// Why the server naming itself `server` is not the one account `cid` pinned, if it is not. An
/// account without a pin, and a server that named none, have nothing to hold to each other.
pub(super) async fn another_server<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    server: Option<ServerId>,
) -> Option<String> {
    let pin = match pin::load(this.remote(), cid).await {
        Ok(pin) => pin?,
        Err(why) => {
            citadel_sdk::logging::warn!(target: super::LOG_TARGET, "[Reconnect] {cid}'s pin is unreadable: {why}");
            return None;
        }
    };
    let key = pin.server_pk.as_ref()?;
    let mismatch = resumes_under_the_pinned_key(&pin, key, server).err()?;
    Some(format!(
        "{} is not the server this account pinned: {}",
        pin.domain, mismatch.why
    ))
}
