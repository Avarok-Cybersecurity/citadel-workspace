//! A revocation list a sender verified under a peer's pinned identity, kept with the pin.

use super::PeerKeyPins;
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_sdk::prelude::PinUpdate;

impl PeerKeyPins {
    /// Keeps `list` for the identity pinned for `peer` when it is fresher than the one kept, and
    /// saves the book behind (a failed save is logged by the writer). `false` if there is no pin
    /// or the list is not fresher. The caller has verified `list` under the pinned key.
    pub(crate) fn observe_revocations(&self, local: u64, peer: u64, list: &RevocationList) -> bool {
        let changed = {
            let mut book = self.book.lock();
            let Some(key) = book.pin(local, peer).map(|pin| pin.key.clone()) else {
                return false;
            };
            let update = PinUpdate {
                identity_key: key,
                replaces: None,
                revocations: Some(list.clone()),
            };
            book.save(local, peer, &update)
        };
        if changed {
            self.saved();
        }
        changed
    }
}
