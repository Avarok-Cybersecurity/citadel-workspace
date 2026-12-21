//! An adopted account record replaces the account, but not its peer list. The server is the
//! source of truth for who is paired; a record copied on another agent before a peer was added
//! would otherwise take that peer away here, and a dial looks peers up in this store only.

use crate::client_account::ClientNetworkAccount;
use citadel_crypt::ratchets::Ratchet;

/// Gives `adopted` the peer list of `held`, the account this store had under the same CID. With
/// none held (the first adoption on this device), the record's own list is the seed.
pub(crate) fn keep_held_mutuals<R: Ratchet, Fcm: Ratchet>(
    adopted: &ClientNetworkAccount<R, Fcm>,
    held: Option<&ClientNetworkAccount<R, Fcm>>,
) {
    if let Some(held) = held {
        adopted
            .synchronize_hyperlan_peer_list(held.get_hyperlan_peer_mutuals().unwrap_or_default());
    }
}
