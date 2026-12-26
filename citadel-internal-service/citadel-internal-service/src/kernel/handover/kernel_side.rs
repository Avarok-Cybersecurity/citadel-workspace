//! A running agent's records, for a handover: its node's account files, its live pin book and
//! vault, its identity store, and its signed-in sessions' resume credentials.

use super::manifest::{digest, RecordDigest};
use super::manifest_store::manifest_store_for;
use super::ports::{
    store_error, AccountsPort, BoxFuture, MailboxKeysPort, RecordPort, SinglePort, Stored, Unsent,
};
use super::side::HandoverSide;
use super::takeover::BehindPort;
use super::{Refusal, THIS_AGENT};
use crate::kernel::kept_sessions::{record, restore_handed_over};
use crate::kernel::revfs_seed::Vault;
use crate::kernel::CitadelWorkspaceService;
use async_trait::async_trait;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::AccountRecordKey;
use citadel_sdk::prelude::{Ratchet, SessionScope};
use std::sync::Arc;
use zeroize::Zeroizing;

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    pub(crate) fn handover_side(&self) -> Result<HandoverSide, Refusal> {
        let remote = self
            .remote
            .as_ref()
            .ok_or_else(|| store_error("the agent is not running"))?;
        let manager = remote.account_manager();
        let backend = manager.get_backend_type().clone();
        let mut ports: Vec<Arc<dyn RecordPort>> = vec![
            Arc::new(AccountsPort {
                backend: manager.get_persistence_handler().clone(),
                me: THIS_AGENT,
                files: self.files().ok(),
                unsent: Unsent::Kept,
                conversations: Some(self.conversations.clone()),
                unreadable: Default::default(),
            }),
            Arc::new(BehindPort(manager.get_persistence_handler().clone())),
            Arc::new(super::page_values::PageValuesPort {
                backend: manager.get_persistence_handler().clone(),
            }),
            Arc::new(LiveSessions(self.clone())),
            identity_port(
                crate::kernel::identity::identity_store_for(&backend).map_err(store_error)?,
            ),
        ];
        if let Some(pins) = self.p2p_kex_pins.get().cloned() {
            ports.push(pins_port(pins));
        }
        if let Some(standings) = self.p2p_kex_standings.get().cloned() {
            ports.push(standings_port(standings));
        }
        if let Some(keys) = self.mailbox_keys.get().cloned() {
            ports.push(Arc::new(MailboxKeysPort(keys)));
        }
        if self.revfs_vault.get().is_some() {
            ports.push(vault_port(self.revfs_vault.clone()));
        }
        Ok(HandoverSide {
            me: THIS_AGENT,
            ports,
            manifest: manifest_store_for(&backend).map_err(store_error)?,
        })
    }
}

pub(super) fn identity_port(
    store: Arc<dyn crate::kernel::identity::IdentityStore>,
) -> Arc<dyn RecordPort> {
    let saving = store.clone();
    Arc::new(SinglePort {
        key: AccountRecordKey::Identity,
        load: move || -> BoxFuture<'static, _> {
            let store = store.clone();
            Box::pin(async move { store.load().await.map_err(store_error) })
        },
        save: move |bytes: Vec<u8>| -> BoxFuture<'static, _> {
            let store = saving.clone();
            Box::pin(async move { store.save(bytes).await.map_err(store_error) })
        },
    })
}

fn pins_port(pins: Arc<crate::kernel::p2p_kex::pins::PeerKeyPins>) -> Arc<dyn RecordPort> {
    let saving = pins.clone();
    Arc::new(SinglePort {
        key: AccountRecordKey::PeerPins,
        load: move || -> BoxFuture<'static, _> {
            let book = pins.encoded();
            Box::pin(async move { Ok(Some(book)) })
        },
        save: move |bytes: Vec<u8>| -> BoxFuture<'static, _> {
            let done = saving.replace(&bytes).map_err(store_error);
            Box::pin(async move { done })
        },
    })
}

/// The live standings book: what this agent signs with, adopted whole from the other agent.
pub(super) fn standings_port(
    standings: Arc<crate::kernel::p2p_kex::standings::DeviceStandings>,
) -> Arc<dyn RecordPort> {
    let saving = standings.clone();
    Arc::new(SinglePort {
        key: AccountRecordKey::DeviceStandings,
        load: move || -> BoxFuture<'static, _> {
            let book = standings.encoded().map_err(store_error);
            Box::pin(async move { book.map(Some) })
        },
        save: move |bytes: Vec<u8>| -> BoxFuture<'static, _> {
            let standings = saving.clone();
            Box::pin(async move { standings.adopt(&bytes).await.map_err(store_error) })
        },
    })
}

/// The vault once the node has it; the handover is answered only after the node is up.
pub(super) type HeldVault = Arc<std::sync::OnceLock<Vault>>;

fn held(vault: &HeldVault) -> Result<&Vault, Refusal> {
    vault
        .get()
        .ok_or_else(|| store_error("the agent's RE-VFS vault is not set up"))
}

/// The vault, merged rather than replaced: the importing agent keeps its own key current and adds
/// the other's (`Vault::adopt`). So the import reports the digest of what was SENT, not of the ring
/// it stored: the keys it added are its own change, stamped and sent back with its next export.
/// Reporting the stored ring stamped it as the other agent's write, and it never went back: an
/// account this agent then sealed again under its own key reached the other one unopenable. A
/// merge only ever adds keys, so the two rings settle after one exchange each way.
struct VaultPort(HeldVault);

pub(super) fn vault_port(vault: HeldVault) -> Arc<dyn RecordPort> {
    Arc::new(VaultPort(vault))
}

#[async_trait]
impl RecordPort for VaultPort {
    fn owns(&self, key: AccountRecordKey) -> bool {
        key == AccountRecordKey::RevfsVault
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let stored = held(&self.0)?.stored().await.map_err(store_error)?;
        Ok(stored
            .map(|ring: Zeroizing<Vec<u8>>| (AccountRecordKey::RevfsVault, ring.to_vec()))
            .into_iter()
            .collect())
    }

    /// An agent-wide record is replaced, never removed: an agent that held one keeps it.
    async fn write(
        &self,
        _key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let vault = held(&self.0)?;
        let Some(ring) = bytes.map(Zeroizing::new) else {
            let kept = vault.stored().await.map_err(store_error)?;
            return Ok(digest(kept.as_deref().map(Vec::as_slice)));
        };
        vault.adopt(&ring).await.map_err(store_error)?;
        Ok(digest(Some(ring.as_slice())))
    }
}

/// Each full session's resume credential, as a kept-session record. A record handed over signs
/// its session in here; a removal leaves a live session to end by itself.
struct LiveSessions<T, R: Ratchet>(CitadelWorkspaceService<T, R>);

impl<T, R: Ratchet> LiveSessions<T, R> {
    fn current(&self, cid: u64) -> Option<Zeroizing<Vec<u8>>> {
        let map = self.0.server_connection_map.read();
        let conn = map.get(&cid)?;
        (conn.sign_in.scope == SessionScope::Full)
            .then(|| record::record(cid, &conn.username, &conn.reconnect))
            .flatten()
    }
}

#[async_trait]
impl<T: IOInterface + Sync, R: Ratchet> RecordPort for LiveSessions<T, R> {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { .. })
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let cids: Vec<u64> = self
            .0
            .server_connection_map
            .read()
            .keys()
            .copied()
            .collect();
        Ok(cids
            .into_iter()
            .filter_map(|cid| {
                let record = self.current(cid)?;
                Some((AccountRecordKey::KeptSession { cid }, record.to_vec()))
            })
            .collect())
    }

    /// Signs the session in when it is not already; what is stored is the live session's own
    /// record, which exists once that sign-in completes.
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::KeptSession { cid } = key else {
            return Err(store_error("not a kept-session record"));
        };
        match bytes.map(Zeroizing::new) {
            Some(bytes) if self.current(cid).is_none() => {
                let session = record::read(&bytes).map_err(store_error)?;
                restore_handed_over(&self.0, session);
            }
            Some(_signed_in) => {}
            // Removed (the account, or the other agent's removal): no restart brings it back.
            None => self.0.ended_sessions.end(cid),
        }
        Ok(digest(self.current(cid).as_deref().map(Vec::as_slice)))
    }

    /// Held in memory alone: one gone that did not end in this process went with a restart.
    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { cid } if self.0.lost_with_a_restart(cid))
    }
}

#[cfg(test)]
#[path = "vault_ring_tests.rs"]
mod vault_ring_tests;
