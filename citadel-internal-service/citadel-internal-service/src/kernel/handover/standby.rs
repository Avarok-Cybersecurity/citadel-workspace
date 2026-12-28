//! The in-page agent's standby: it holds the browser store while the installed agent is the
//! writer, starts no node, and answers only the handover requests, so the installed agent's
//! mirror lands in the same records the in-page agent signs in from if it has to take over.

use super::accounts_port::{AccountsPort, Unsent};
use super::kernel_side::identity_port;
use super::manifest::{digest, RecordDigest};
use super::manifest_store::{manifest_store_for, ManifestStore};
use super::ports::{store_error, BoxFuture, MailboxKeysPort, RecordPort, SinglePort, Stored};
use super::reach::Reach;
use super::removals::RemovedAccounts;
use super::roots_port::{HeldVault, RootsPort};
use super::side::HandoverSide;
use super::Refusal;
use crate::kernel::account_proof;
use crate::kernel::files::store::StoreFiles;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::kept_files::{self, Keep};
use crate::kernel::kept_messages::{self, give::give};
use crate::kernel::kept_sessions::{record, SessionShelf};
use crate::kernel::mailbox_keys::MailboxKeys;
use crate::kernel::p2p_kex::standing::StandingBook;
use crate::kernel::p2p_kex::PeerKeyStore;
use crate::kernel::requests::file::transfer_root::BrowserTransferRoot;
use crate::kernel::revfs_seed::{vault_for, Vault};
use async_trait::async_trait;
use citadel_internal_service_types::{
    AccountRecordKey, HandoverRefusal, InternalServiceRequest, InternalServiceResponse, LeaseHolder,
};
use citadel_sdk::prelude::{AccountManager, BackendType, PersistenceHandler, StackedRatchet};
use std::path::PathBuf;
use std::sync::Arc;
use zeroize::Zeroizing;

/// The page's own agent, as every standby is.
const ME: LeaseHolder = LeaseHolder::InPageAgent;

pub struct Standby {
    ports: Vec<Arc<dyn RecordPort>>,
    manifest: Arc<dyn ManifestStore>,
    removals: RemovedAccounts,
    /// The accounts' files; `None` for a store that keeps none.
    keep: Option<Keep>,
    /// The accounts, whose conversations are given from their store.
    accounts: Arc<dyn Accounts>,
    /// The accounts, whose keys sign that this browser has them (kernel/account_proof).
    signers: PersistenceHandler<StackedRatchet, StackedRatchet>,
}

impl Standby {
    /// Opens `backend`'s records and `shelf`'s kept sessions. The caller holds the store's Web
    /// Lock, as for the active agent: one writer per store either way.
    pub async fn open(backend: BackendType, shelf: Arc<dyn SessionShelf>) -> Result<Self, String> {
        type Kept = AccountManager<StackedRatchet, StackedRatchet>;
        let accounts = Kept::new(backend.clone(), None, None, None)
            .await
            .map_err(|err| err.into_string())?;
        let handler = accounts.get_persistence_handler().clone();
        let held: Arc<dyn Accounts> = Arc::new(handler.clone());
        let keep = backend.file_store().map(|store| Keep {
            accounts: held.clone(),
            // A standby stages nothing, so where uploads go is not used.
            files: Arc::new(StoreFiles::new(
                store.clone(),
                BrowserTransferRoot::at(PathBuf::new()),
            )),
            store,
        });
        let vault: HeldVault = Arc::new(std::sync::OnceLock::new());
        let _first = vault.set(Vault::new(vault_for(&backend)?));
        let removals = RemovedAccounts::default();
        removals.open(&backend)?;
        let roots = Arc::new(RootsPort::new(ME, vault, Arc::new(handler.clone())));
        Ok(Self {
            ports: vec![
                Arc::new(AccountsPort {
                    backend: handler,
                    me: ME,
                    files: keep.as_ref().map(|keep| keep.files.clone()),
                    unsent: Unsent::Replaced,
                    conversations: None,
                    roots: roots.clone(),
                    unreadable: Default::default(),
                    said: Default::default(),
                    set_by: None,
                    known: None,
                }),
                Arc::new(Shelf(shelf)),
                identity_port(crate::kernel::identity::identity_store_for(&backend)?),
                Arc::new(super::takeover::BehindPort(
                    accounts.get_persistence_handler().clone(),
                )),
                Arc::new(super::history_port::HistoryPort(held.clone())),
                Arc::new(super::page_values::PageValuesPort {
                    backend: accounts.get_persistence_handler().clone(),
                }),
                store_port(
                    AccountRecordKey::PeerPins,
                    crate::kernel::p2p_kex::peer_key_store_for(&backend)?,
                    |_| Ok(()),
                ),
                store_port(
                    AccountRecordKey::DeviceStandings,
                    crate::kernel::p2p_kex::device_standing_store_for(&backend)?,
                    |bytes| StandingBook::decode(bytes).map(drop),
                ),
                Arc::new(MailboxKeysPort(
                    MailboxKeys::load(crate::kernel::p2p_kex::mailbox_key_store_for(&backend)?)
                        .await?,
                )),
                roots,
            ],
            manifest: manifest_store_for(&backend)?,
            removals,
            keep,
            accounts: held,
            signers: accounts.get_persistence_handler().clone(),
        })
    }

    fn side(&self) -> HandoverSide {
        HandoverSide {
            me: ME,
            ports: self.ports.clone(),
            manifest: self.manifest.clone(),
        }
    }

    /// The answer to a handover request, `None` for any other: a standby does nothing else.
    pub async fn answer(
        &self,
        mut request: InternalServiceRequest,
    ) -> Option<InternalServiceResponse> {
        if let InternalServiceRequest::KeptFiles { request_id, step } = request {
            let one_apart = self.removals.keeps_one_apart(&self.signers).await;
            let done = match (&self.keep, one_apart) {
                (Some(keep), Ok(one_apart)) => keep.give(step, one_apart).await,
                (Some(_), Err(why)) => Err(why),
                (None, _) => Err("this browser window keeps no files".to_string()),
            };
            let answer = kept_files::answer(request_id, done);
            return Some(InternalServiceResponse::KeptFiles(answer));
        }
        if let InternalServiceRequest::AccountProof { request_id, step } = request {
            let done = account_proof::signs(&self.signers, step).await;
            return Some(account_proof::answer(request_id, done));
        }
        if let InternalServiceRequest::KeptMessages { request_id, step } = request {
            let done = give(self.accounts.as_ref(), step).await;
            let answer = kept_messages::answer(request_id, done);
            return Some(InternalServiceResponse::KeptMessages(answer));
        }
        let now = crate::kernel::resume::wall_clock_ms();
        let unsent = self.removals.hears(&self.signers, &mut request).await;
        let mut answer = super::respond(Ok(self.side()), request, now, &Reach::Every).await?;
        self.removals.tells(&mut answer, now).await;
        if let InternalServiceResponse::AccountRecordsImported(taken) = &mut answer {
            taken.unsent_apart = Some(unsent);
        }
        Some(answer)
    }

    /// The in-page agent becomes the writer: refused while the installed agent's lease is
    /// unexpired. Called before the active agent starts over this store.
    pub async fn claim_lease(&self, ttl_ms: u64) -> Result<(), ClaimRefused> {
        let now = crate::kernel::resume::wall_clock_ms();
        match self.side().claim(now, ttl_ms).await {
            Ok(_lease) => Ok(()),
            Err((HandoverRefusal::LeaseHeld, why)) => Err(ClaimRefused::Held(why)),
            Err((_, why)) => Err(ClaimRefused::Store(why)),
        }
    }
}

/// Why the in-page agent may not start as the writer.
#[derive(Debug)]
pub enum ClaimRefused {
    /// The installed agent holds an unexpired lease: the page reaches it instead.
    Held(String),
    /// The store could not be read or written.
    Store(String),
}

/// A book as saved (the pins, the device standings): a standby runs no key exchange, so nothing
/// holds it in memory. `reads` refuses bytes the active agent could not load later.
fn store_port(
    key: AccountRecordKey,
    store: Arc<dyn PeerKeyStore>,
    reads: fn(&[u8]) -> Result<(), String>,
) -> Arc<dyn RecordPort> {
    let saving = store.clone();
    Arc::new(SinglePort {
        key,
        load: move || -> BoxFuture<'static, _> {
            let store = store.clone();
            Box::pin(async move { store.load().await.map_err(store_error) })
        },
        save: move |bytes: Vec<u8>| -> BoxFuture<'static, _> {
            let store = saving.clone();
            Box::pin(async move {
                reads(&bytes).map_err(store_error)?;
                store.save(bytes).await.map_err(store_error)
            })
        },
    })
}

/// Kept sessions as the shelf holds them: what the in-page agent signs in from at its start.
pub(super) struct Shelf(pub(super) Arc<dyn SessionShelf>);

#[async_trait]
impl RecordPort for Shelf {
    fn owns(&self, key: AccountRecordKey) -> bool {
        matches!(key, AccountRecordKey::KeptSession { .. })
    }

    async fn stored(&self) -> Result<Stored, Refusal> {
        let kept = self.0.load_all().await.map_err(store_error)?;
        Ok(kept
            .into_iter()
            .map(|(cid, kept)| {
                let key = AccountRecordKey::KeptSession { cid };
                (key, record::handed_over(&kept).to_vec())
            })
            .collect())
    }

    async fn write(
        &self,
        key: AccountRecordKey,
        bytes: Option<Vec<u8>>,
    ) -> Result<RecordDigest, Refusal> {
        let AccountRecordKey::KeptSession { cid } = key else {
            return Err(store_error("not a kept-session record"));
        };
        let stored = digest(bytes.as_deref());
        match bytes {
            Some(bytes) => self.0.put(cid, Zeroizing::new(bytes)).await,
            None => self.0.remove(cid).await,
        }
        .map_err(store_error)?;
        Ok(stored)
    }
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "standby_tests.rs"]
mod tests;
