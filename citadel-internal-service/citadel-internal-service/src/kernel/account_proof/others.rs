//! The numbers a connection has another account of than this agent: by a signature with another
//! key, or by a record it gave that was left out (kernel/handover/other_accounts.rs).

use super::AccountProofs;
use std::collections::BTreeSet;
use uuid::Uuid;

impl AccountProofs {
    pub(crate) fn others(&self, connection: Uuid) -> BTreeSet<u64> {
        let open = self.open.lock();
        let others = open.get(&connection).map(|shown| &shown.others);
        others.into_iter().flatten().copied().collect()
    }

    /// Not of one whose key the connection has shown it holds.
    pub(crate) fn gave_others(&self, connection: Uuid, cids: &BTreeSet<u64>) {
        if let Some(shown) = self.open.lock().get_mut(&connection) {
            let new = cids.iter().filter(|cid| !shown.copies.contains(cid));
            shown.others.extend(new);
        }
    }
}
