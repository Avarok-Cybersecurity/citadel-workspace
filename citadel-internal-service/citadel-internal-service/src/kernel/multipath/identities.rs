//! Whose identity a mailbox key or a sender is checked under: this account's own (from its
//! standing), and each peer's pinned identity key with the newest revocation list pinned for it.
//! A peer with no pin has no identity here, so nothing is sealed to it or opened from it: the
//! mailbox trusts exactly what the key exchange pinned, never a key the server hands out.

use super::device_crypto::{KnownIdentities, SealRandomness};
use crate::kernel::p2p_kex::pins::PeerKeyPins;
use crate::kernel::p2p_kex::standing::Standing;
use citadel_kem_seal::SEAL_RANDOM_LEN;
use citadel_multipath::Cid;
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_sdk::prelude::AccountSigningKey;
use std::sync::Arc;

pub(crate) type Identity = (Vec<u8>, Option<RevocationList>);

/// This account's identity key and its newest list, as this device's standing holds them. A
/// device that never acted as the root yet is the root, with nothing revoked. A sign-in window
/// has none.
pub(crate) fn own_identity(
    standing: Option<&Standing>,
    signing_key: &AccountSigningKey,
) -> Result<Identity, String> {
    Ok(match standing {
        Some(Standing::Certified(device)) => {
            (device.identity_key.clone(), device.revocations.clone())
        }
        Some(Standing::Identity(root)) => (signing_key.public_key(), root.revocations.clone()),
        None => (signing_key.public_key(), None),
        Some(Standing::SignInWindow(_)) => return Err(NO_WINDOW_MESSENGER.into()),
    })
}

/// Why a sign-in window opens no messenger: it is no device of the account's identity.
pub(crate) const NO_WINDOW_MESSENGER: &str =
    "a sign-in window is no device of the account's identity and opens no messenger";

pub(crate) struct PinnedIdentities {
    pub(crate) me: u64,
    pub(crate) own: Identity,
    pub(crate) pins: Arc<PeerKeyPins>,
}

impl KnownIdentities for PinnedIdentities {
    fn identity(&self, cid: Cid) -> Option<Identity> {
        if cid.0 == self.me {
            return Some(self.own.clone());
        }
        let key = self.pins.pinned(self.me, cid.0)?;
        Some((key, self.pins.revocations(self.me, cid.0)))
    }

    /// A peer's list is kept with its pin, and saved with the book. This account's own is held
    /// for the messenger's life: its standing is changed only by the account's own devices.
    fn observe(&mut self, cid: Cid, list: &RevocationList) {
        if cid.0 == self.me {
            self.own.1 = Some(list.clone());
        } else {
            let _changed = self.pins.observe_revocations(self.me, cid.0, list);
        }
    }
}

/// Seal randomness from the OS. A device with no randomness cannot seal: that is a panic in
/// `seal_random`, never a fixed value.
pub(crate) struct OsSealRandomness;

impl SealRandomness for OsSealRandomness {
    fn seal_random(&mut self) -> [u8; SEAL_RANDOM_LEN] {
        let mut out = [0u8; SEAL_RANDOM_LEN];
        getrandom::fill(&mut out).expect("the OS has no randomness to seal with");
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::kernel::p2p_kex::MemoryPeerKeyStore;
    use citadel_sdk::prelude::PinUpdate;

    #[tokio::test]
    async fn own_account_from_the_standing_peers_only_by_pin() {
        let pins = PeerKeyPins::load(Arc::new(MemoryPeerKeyStore::default()))
            .await
            .unwrap();
        let update = PinUpdate {
            identity_key: b"bob's identity".to_vec(),
            replaces: None,
            revocations: None,
        };
        pins.save(1, 2, &update).await.unwrap();
        pins.save(5, 3, &update).await.unwrap();
        let known = PinnedIdentities {
            me: 1,
            own: (b"mine".to_vec(), None),
            pins,
        };
        assert_eq!(known.identity(Cid(1)), Some((b"mine".to_vec(), None)));
        assert_eq!(
            known.identity(Cid(2)),
            Some((b"bob's identity".to_vec(), None))
        );
        assert_eq!(
            known.identity(Cid(3)),
            None,
            "pinned by another account only"
        );
        assert_eq!(known.identity(Cid(4)), None, "never pinned");
    }
}
