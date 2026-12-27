//! The start-up file's tunnel after its workspace presented another key.

use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::Ratchet;

use super::super::{signed_in, store};
use super::choices;
use crate::kernel::conversations::kv::HostKv;
use crate::kernel::CitadelWorkspaceService;

/// Whether the key of the workspace's server lets the start-up file's tunnel be asked for. Said in
/// the log, and one that does ends what stood against it.
pub(super) async fn may_start<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    me: u64,
    first: bool,
) -> bool {
    let account = HostKv::account(this.host_io(), me);
    let changed_before = store::is_key_changed(&account).await;
    let doubt = signed_in::doubt_now(this, me).await;
    let asks = choices::after_key_change(doubt, changed_before, first);
    if let Some(line) = asks.line {
        log::warn!(target: "citadel", "{line}");
    }
    if asks.starts {
        if let Err(why) = store::key_is_known(&account).await {
            log::error!(target: "citadel", "[VPN] unattended: no tunnel is made: that the key is known again is not saved: {why:?}");
            return false;
        }
    }
    asks.starts
}
