//! An account's ILM stopped and waited for: what removes the account's records goes after it.

use super::registry::{IlmRegistry, ENDS_WITHIN};
use citadel_sdk::logging::warn;

impl IlmRegistry {
    /// Stops `cid`'s ILM and returns once it has let go of the account's store, or once it has had
    /// as long as a stopped ILM takes to finish the write it is in.
    pub(crate) async fn stop_and_let_go(&self, cid: u64) {
        let inbound = self.get(cid).map(|host| host.inbound.clone());
        self.stop(cid);
        let Some(inbound) = inbound else {
            return;
        };
        // Its ILM owns the other end.
        if citadel_io::time::timeout(ENDS_WITHIN, inbound.closed())
            .await
            .is_err()
        {
            warn!(target: "citadel", "[ILM-HOST] {cid}: still running {ENDS_WITHIN:?} after it was stopped");
        }
    }
}
