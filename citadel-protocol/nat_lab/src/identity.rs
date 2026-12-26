//! Each lab node's identity key and its pins of peers' keys, in memory: the port the agent
//! supplies. With it the lab's P2P key exchanges are signed as production's are; without it a
//! pair agrees no stage order and makes no sideways moves (`P2pPathCell::stage_orders`), which the
//! volunteer run needs to move the call between TURN and a volunteer.

use citadel_sdk::prelude::{KexAuth, P2pKexIdentities, P2pKexIdentity, PinUpdate, RevocationList};
use citadel_user::account_signing_key::AccountSigningKey;
use futures::future::BoxFuture;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

struct LabIdentity {
    key: AccountSigningKey,
    /// Trust on first use, as a person's first verified exchange with a contact pins its key.
    pins: Mutex<HashMap<u64, Vec<u8>>>,
}

/// This process's identity: one key for every node it builds, so its pins hold across them.
pub fn port() -> P2pKexIdentities {
    static PORT: OnceLock<P2pKexIdentities> = OnceLock::new();
    PORT.get_or_init(|| {
        Arc::new(LabIdentity {
            key: AccountSigningKey::generate(),
            pins: Mutex::default(),
        })
    })
    .clone()
}

impl P2pKexIdentity for LabIdentity {
    fn sign(&self, _local_cid: u64, body: &[u8]) -> Option<KexAuth> {
        Some(KexAuth::sign_with(&self.key, None, body))
    }

    fn pinned_key(&self, _local_cid: u64, peer_cid: u64) -> Option<Vec<u8>> {
        self.pins.lock().ok()?.get(&peer_cid).cloned()
    }

    fn revocations(&self, _local_cid: u64, _peer_cid: u64) -> Option<RevocationList> {
        None
    }

    fn save_pin(
        &self,
        _local_cid: u64,
        peer_cid: u64,
        update: &PinUpdate,
    ) -> BoxFuture<'static, Result<(), String>> {
        let saved = self
            .pins
            .lock()
            .map(|mut pins| pins.insert(peer_cid, update.identity_key.clone()))
            .map(drop)
            .map_err(|_| "the lab's pins are poisoned".to_owned());
        Box::pin(async move { saved })
    }

    fn peer_key_changed(&self, _local_cid: u64, peer_cid: u64, _presented: &[u8]) {
        println!("[nat-lab] peer {peer_cid} presented a key other than its pin");
    }
}
