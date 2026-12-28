//! The node's P2P key-exchange identity (the SDK's `P2pKexIdentity`): each session signs its
//! stage of every P2P key exchange with its identity key, and checks the peer's stage against the
//! key it pinned for that peer.
//!
//! The key is the account's own (the SDK's `AccountManager::p2p_signing_key`): every session
//! holds it for its whole life (`Connection`'s `p2p_kex_signer`, read at Connect whatever the
//! sign-in method), so a password account signs as an identity account does. It is per device:
//! the device holding the account's identity root signs as the identity, and a device the root
//! certified signs as a device of that identity (`standing.rs`), which its peers verify under the
//! identity they pinned; a device the root never certified presents another key, which its peers
//! see as a changed key. The pins are this agent's (`pins.rs`), per account and peer. A peer whose
//! key changed is refused until the person accepts the new key: the windows of the session hear
//! `PeerIdentityKeyChangedNotification`, and only `AcceptPeerIdentityKey` re-pins.

pub(crate) mod account_key;
pub(crate) mod book;
pub(crate) mod pins;
pub(crate) mod standing;
mod standing_book;
mod standing_v1;
pub(crate) mod standings;
pub(crate) mod wake;

pub(crate) use account_key::account_key;

pub(crate) use book::grouped_fingerprint_of;
pub use pins::{
    device_standing_store_for, mailbox_key_store_for, peer_key_store_for, FsPeerKeyStore,
    MemoryPeerKeyStore, PeerKeyStore,
};

/// Where an agent keeps what its key exchanges rest on: the peers' pinned keys, what each of its
/// accounts is on this device, and each account's mailbox key pair (kernel/mailbox_keys). All
/// beside the accounts, by the same rule (`pins.rs`).
pub struct KexStores {
    pub pins: Arc<dyn PeerKeyStore>,
    pub standings: Arc<dyn PeerKeyStore>,
    pub mailbox_keys: Arc<dyn PeerKeyStore>,
}

impl KexStores {
    pub fn for_backend(backend: &citadel_sdk::prelude::BackendType) -> Result<Self, String> {
        Ok(Self {
            pins: peer_key_store_for(backend)?,
            standings: device_standing_store_for(backend)?,
            mailbox_keys: mailbox_key_store_for(backend)?,
        })
    }
}

use crate::kernel::session_route::{Clients, SessionRoute};
use crate::kernel::Connection;
use citadel_internal_service_types::{
    InternalServiceResponse, PeerIdentityKeyChanged, PeerIdentityMark,
};
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_sdk::prelude::{KexAuth, P2pKexIdentity, PeerKexIdentity, PinUpdate, Ratchet};
use citadel_user::device_cert::{DeviceId, FIRST_DEVICE};
use futures::future::BoxFuture;
use parking_lot::RwLock;
use pins::PeerKeyPins;
use std::collections::HashMap;
use std::sync::Arc;

/// The port the node is built with.
pub(crate) struct KexIdentityPort<R: Ratchet> {
    pub(crate) sessions: Arc<RwLock<HashMap<u64, Connection<R>>>>,
    pub(crate) clients: Clients,
    pub(crate) pins: Arc<PeerKeyPins>,
    pub(crate) standings: Arc<standings::DeviceStandings>,
}

impl<R: Ratchet> P2pKexIdentity for KexIdentityPort<R> {
    fn sign(&self, local_cid: u64, body: &[u8]) -> Option<KexAuth> {
        let key = self
            .sessions
            .read()
            .get(&local_cid)?
            .p2p_kex_signer
            .clone()?;
        let standing = self.standings.get(local_cid);
        standing::sign(standing.as_ref(), &key, body)
    }

    fn pinned_key(&self, local_cid: u64, peer_cid: u64) -> Option<Vec<u8>> {
        self.pins.pinned(local_cid, peer_cid)
    }

    fn revocations(&self, local_cid: u64, peer_cid: u64) -> Option<RevocationList> {
        self.pins.revocations(local_cid, peer_cid)
    }

    fn save_pin(
        &self,
        local_cid: u64,
        peer_cid: u64,
        update: &PinUpdate,
    ) -> BoxFuture<'static, Result<(), String>> {
        let (pins, update) = (self.pins.clone(), update.clone());
        if let Some(from) = update.replaces.as_deref() {
            let (from, to) = (
                grouped_fingerprint_of(from),
                grouped_fingerprint_of(&update.identity_key),
            );
            citadel_sdk::logging::info!(target: "citadel", "[P2pKex] {local_cid}: peer {peer_cid}'s pinned device key {from:?} is now certified by its identity {to:?}; the pin moves to the identity");
        }
        Box::pin(async move { pins.save(local_cid, peer_cid, &update).await })
    }

    fn peer_key_changed(&self, local_cid: u64, peer_cid: u64, presented: &[u8]) {
        if !self.pins.record_change(local_cid, peer_cid, presented) {
            return;
        }
        let pinned = self.pins.pinned(local_cid, peer_cid);
        let notification =
            InternalServiceResponse::PeerIdentityKeyChangedNotification(PeerIdentityKeyChanged {
                cid: local_cid,
                peer_cid,
                pinned_fingerprint: pinned
                    .as_deref()
                    .and_then(grouped_fingerprint_of)
                    .unwrap_or_default(),
                presented_fingerprint: grouped_fingerprint_of(presented).unwrap_or_default(),
                request_id: None,
            });
        let subscribers = self
            .sessions
            .read()
            .get(&local_cid)
            .map(|session| session.subscribers.clone());
        let reached = subscribers
            .map(|subs| SessionRoute::new(subs, self.clients.clone()).send(notification))
            .unwrap_or_default();
        citadel_sdk::logging::warn!(target: "citadel", "[P2pKex] {local_cid}: peer {peer_cid} signed with a new identity key; refused until accepted (told {} window(s))", reached.len());
    }
}

/// What a channel's key exchange proved, as the windows show it.
pub(crate) fn mark(identity: Option<&PeerKexIdentity>) -> PeerIdentityMark {
    match identity {
        Some(PeerKexIdentity::Signed { identity_key, .. }) => {
            match grouped_fingerprint_of(identity_key) {
                Some(fingerprint) => PeerIdentityMark::Verified { fingerprint },
                None => PeerIdentityMark::Unverified,
            }
        }
        Some(PeerKexIdentity::Unsigned) | None => PeerIdentityMark::Unverified,
    }
}

/// The identity digest the key exchange proved for the peer (`server_id` of its key): what a
/// workspace's advertised entry names. `None` when nothing was signed.
#[cfg(feature = "vpn")]
pub(crate) fn proved_identity(identity: Option<&PeerKexIdentity>) -> Option<[u8; 32]> {
    match identity {
        Some(PeerKexIdentity::Signed { identity_key, .. }) => {
            let pk = citadel_identity::MlDsa65Pk::from_bytes(identity_key).ok()?;
            Some(citadel_identity::server_id(&pk))
        }
        Some(PeerKexIdentity::Unsigned) | None => None,
    }
}

/// The peer's device a channel reaches: the certified device its key exchange was signed by;
/// the account's first device when the account key signed it itself, or nothing was signed
/// (a peer from before device certificates).
pub(crate) fn link_device(identity: Option<&PeerKexIdentity>) -> DeviceId {
    match identity {
        Some(PeerKexIdentity::Signed {
            device: Some(device),
            ..
        }) => *device,
        _ => FIRST_DEVICE,
    }
}

#[cfg(test)]
#[path = "port_tests.rs"]
mod port_tests;
