//! A running agent's records, for a handover: its node's account files, its live pin book and
//! vault, its identity store, and its signed-in sessions' resume credentials.

use super::accounts_port::{AccountsPort, Unsent};
use super::manifest::{digest, RecordDigest};
use super::manifest_store::manifest_store_for;
use super::ports::{store_error, BoxFuture, MailboxKeysPort, RecordPort, SinglePort, Stored};
use super::roots_port::RootsPort;
use super::side::HandoverSide;
use super::takeover::BehindPort;
use super::{Refusal, THIS_AGENT};
use crate::kernel::kept_sessions::record::KeptSession;
use crate::kernel::kept_sessions::{record, restore_handed_over};
use crate::kernel::resume::wall_clock_ms;
use crate::kernel::CitadelWorkspaceService;
use async_trait::async_trait;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::AccountRecordKey;
use citadel_sdk::prelude::{Ratchet, SessionScope};
use std::collections::BTreeSet;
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
        let roots = Arc::new(RootsPort::new(
            THIS_AGENT,
            self.revfs_vault.clone(),
            Arc::new(manager.get_persistence_handler().clone()),
        ));
        let mut ports: Vec<Arc<dyn RecordPort>> = vec![
            Arc::new(AccountsPort {
                backend: manager.get_persistence_handler().clone(),
                me: THIS_AGENT,
                files: self.files().ok(),
                unsent: Unsent::Kept,
                conversations: Some(self.conversations.clone()),
                roots: roots.clone(),
                unreadable: Default::default(),
                said: Default::default(),
                set_by: Some(self.set_by.clone()),
                known: Some(self.known_accounts.clone()),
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
            ports.push(roots);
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

/// Whether `session`, sent under `cid`, is of the account this agent has under that number.
fn is_filed_right(session: &KeptSession, cid: u64, held: Option<&str>) -> bool {
    session.cid == cid && held.is_none_or(|held| held == session.username)
}

/// Each full session's resume credential, as a kept-session record. A record handed over signs
/// its session in here; a removal leaves a live session to end by itself.
struct LiveSessions<T, R: Ratchet>(CitadelWorkspaceService<T, R>);

impl<T, R: Ratchet> LiveSessions<T, R> {
    fn current(&self, cid: u64) -> Option<Zeroizing<Vec<u8>>> {
        let map = self.0.server_connection_map.read();
        let conn = map.get(&cid)?;
        (conn.sign_in.scope == SessionScope::Full)
            // Without its token hashes, as every agent reads it (`record::handed_over`).
            .then(|| record::record(cid, &conn.username, &conn.reconnect, None))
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

    fn signed_in(&self) -> BTreeSet<u64> {
        self.0
            .server_connection_map
            .read()
            .keys()
            .copied()
            .collect()
    }

    /// One whose credential ran out signs nobody in. It is not taken, so the page is not kept
    /// waiting for it, and the account is not marked signed out on a page's word.
    async fn keeps_own(&self, _key: AccountRecordKey, bytes: &[u8]) -> Option<String> {
        let session = record::read(bytes).ok()?;
        let expired = session.credential.expired_at(wall_clock_ms());
        expired.then(|| "its resume credential has expired".to_string())
    }

    /// Signs the session in when it is not already. It is stamped as the record that was taken
    /// until that sign-in completes: stamped as absent, it would read as signed out, and a restart
    /// before the next copy would turn the browser's away.
    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::KeptSession { cid } = key else {
            return Err(store_error("not a kept-session record"));
        };
        let mut taken = None;
        match bytes.map(Zeroizing::new) {
            Some(bytes) if !self.signed_in().contains(&cid) => {
                let session = record::read(&bytes).map_err(store_error)?;
                let accounts = self.0.remote().account_manager().get_persistence_handler();
                let held = accounts
                    .get_username_by_cid(cid)
                    .await
                    .map_err(store_error)?;
                if !is_filed_right(&session, cid, held.as_deref()) {
                    return Err(store_error("a kept session filed under another account"));
                }
                taken = digest(Some(&bytes));
                restore_handed_over(&self.0, session);
            }
            Some(_signed_in) => {}
            // Removed (the account, or the other agent's removal): no restart brings it back.
            None => self.0.ended_sessions.end(cid),
        }
        Ok(digest(self.current(cid).as_deref().map(Vec::as_slice)).or(taken))
    }

    /// Held in memory alone: one gone that did not end in this process went with a restart.
    fn absent_but_not_removed(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { cid } if self.0.lost_with_a_restart(cid))
    }
}

#[cfg(test)]
#[path = "kernel_side_tests.rs"]
mod tests;
