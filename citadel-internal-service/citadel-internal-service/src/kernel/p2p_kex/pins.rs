//! The pin book, shared with the node and kept where the binary says: a private file beside a
//! filesystem backend's accounts, a record beside a browser store's (kernel/browser_records.rs),
//! or memory beside an in-memory backend. There is no default.
//!
//! Reads answer from memory. A first-sight pin is saved before it enters the book, so no exchange
//! is reported verified on a pin a crash could lose; every other change is saved by a writer task
//! after it is made. One save runs at a time, each writing the book as it then stands.

use super::book::{NotAccepted, PinBook};
use async_trait::async_trait;
use citadel_sdk::prelude::device_cert::RevocationList;
use citadel_sdk::prelude::{BackendType, PinUpdate};
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::watch;

#[cfg(test)]
#[path = "pins_tests.rs"]
mod tests;

#[async_trait]
pub trait PeerKeyStore: Send + Sync + 'static {
    /// The saved book, `None` before any peer was pinned.
    async fn load(&self) -> Result<Option<Vec<u8>>, String>;
    async fn save(&self, book: Vec<u8>) -> Result<(), String>;
}

/// Pins held for the process's lifetime, for an agent whose accounts are in memory too.
#[derive(Default)]
pub struct MemoryPeerKeyStore(Mutex<Option<Vec<u8>>>);

#[async_trait]
impl PeerKeyStore for MemoryPeerKeyStore {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.lock().clone())
    }

    async fn save(&self, book: Vec<u8>) -> Result<(), String> {
        *self.0.lock() = Some(book);
        Ok(())
    }
}

/// One private record in a directory: `<dir>/<file>`, 0700 directory and 0600 file, written
/// whole. The pin book is one; the device standings (`standings.rs`) another.
pub struct FsPeerKeyStore {
    dir: PathBuf,
    file: &'static str,
    temp: &'static str,
}

const PINS_FILE: &str = "peer-identity-keys.json";
const PINS_TEMP: &str = "peer-identity-keys.json.tmp";

impl FsPeerKeyStore {
    /// `<dir>/peer-identity-keys.json`: the pin book.
    pub fn new(dir: PathBuf) -> Self {
        Self::named(dir, PINS_FILE, PINS_TEMP)
    }

    pub(crate) fn named(dir: PathBuf, file: &'static str, temp: &'static str) -> Self {
        Self { dir, file, temp }
    }
}

#[async_trait]
impl PeerKeyStore for FsPeerKeyStore {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        crate::kernel::private_file::read(&self.dir, self.file).await
    }

    async fn save(&self, book: Vec<u8>) -> Result<(), String> {
        crate::kernel::private_file::write(&self.dir, self.file, self.temp, book).await
    }
}

/// Where pins are kept: `<data dir>/peer-identity-keys` beside a filesystem backend's accounts,
/// a record beside a browser backend's, memory with an in-memory backend. They persist exactly
/// when the accounts do.
pub fn peer_key_store_for(backend: &BackendType) -> Result<Arc<dyn PeerKeyStore>, String> {
    record_store_for(backend, "peer-identity-keys", PINS_FILE, PINS_TEMP)
}

/// Where device standings are kept (`standings.rs`): `<data dir>/device-standings`, by the same
/// rule as pins.
pub fn device_standing_store_for(backend: &BackendType) -> Result<Arc<dyn PeerKeyStore>, String> {
    record_store_for(
        backend,
        "device-standings",
        "device-standings.json",
        "device-standings.json.tmp",
    )
}

/// Where this device's mailbox key pairs are kept (kernel/mailbox_keys): `<data dir>/mailbox-keys`,
/// by the same rule as pins.
pub fn mailbox_key_store_for(backend: &BackendType) -> Result<Arc<dyn PeerKeyStore>, String> {
    record_store_for(
        backend,
        "mailbox-keys",
        "mailbox-keys.bin",
        "mailbox-keys.bin.tmp",
    )
}

#[cfg_attr(target_family = "wasm", allow(unused_variables))]
pub(crate) fn record_store_for(
    backend: &BackendType,
    subdir: &str,
    file: &'static str,
    temp: &'static str,
) -> Result<Arc<dyn PeerKeyStore>, String> {
    match backend {
        BackendType::InMemory => Ok(Arc::new(MemoryPeerKeyStore::default())),
        #[cfg(not(target_family = "wasm"))]
        BackendType::Filesystem(dir) => Ok(Arc::new(FsPeerKeyStore::named(
            std::path::Path::new(dir).join(subdir),
            file,
            temp,
        ))),
        #[cfg(target_arch = "wasm32")]
        BackendType::Opfs(_) | BackendType::IndexedDb(_) => Ok(Arc::new(
            crate::kernel::browser_records::BrowserRecords::beside(backend)?.record(file),
        )),
        #[allow(unreachable_patterns)]
        _ => Err(format!(
            "{subdir} are kept only beside an in-memory, filesystem or browser backend"
        )),
    }
}

/// The book in memory, and a writer that saves it after each change.
pub(crate) struct PeerKeyPins {
    book: Mutex<PinBook>,
    changed: watch::Sender<u64>,
    store: Arc<dyn PeerKeyStore>,
    saving: tokio::sync::Mutex<()>,
}

impl PeerKeyPins {
    /// Loads the saved book and starts its writer. A saved book that does not parse is an
    /// error: pins are never silently dropped.
    pub(crate) async fn load(store: Arc<dyn PeerKeyStore>) -> Result<Arc<Self>, String> {
        let book = match store.load().await? {
            Some(bytes) => PinBook::decode(&bytes)?,
            None => PinBook::default(),
        };
        let (changed, mut seen) = watch::channel(0);
        let pins = Arc::new(Self {
            book: Mutex::new(book),
            changed,
            store,
            saving: tokio::sync::Mutex::new(()),
        });
        let weak = Arc::downgrade(&pins);
        crate::rt::spawn(async move {
            while seen.changed().await.is_ok() {
                let Some(pins) = weak.upgrade() else { break };
                let _one_save = pins.saving.lock().await;
                let bytes = pins.book.lock().encode();
                if let Err(err) = pins.store.save(bytes).await {
                    citadel_sdk::logging::error!(target: "citadel", "[P2pKex] the peer identity keys were not saved: {err}");
                }
            }
        });
        Ok(pins)
    }

    /// The whole book as it is saved: what a handover moves (kernel/handover).
    pub(crate) fn encoded(&self) -> Vec<u8> {
        self.book.lock().encode()
    }

    /// Replaces the whole book with one another agent on this device saved, and saves it. A
    /// book that does not parse is refused and the held one kept.
    pub(crate) fn replace(&self, bytes: &[u8]) -> Result<(), String> {
        let book = PinBook::decode(bytes)?;
        *self.book.lock() = book;
        self.saved();
        Ok(())
    }

    pub(crate) fn forget(&self, local: u64) {
        self.book.lock().forget(local);
        self.saved();
    }

    fn saved(&self) {
        self.changed.send_modify(|version| *version += 1);
    }

    pub(crate) fn pinned(&self, local: u64, peer: u64) -> Option<Vec<u8>> {
        self.book.lock().pin(local, peer).map(|pin| pin.key.clone())
    }

    /// The pinned key and the waiting one, for the person to see.
    pub(crate) fn view(&self, local: u64, peer: u64) -> (Option<Vec<u8>>, Option<Vec<u8>>) {
        match self.book.lock().pin(local, peer) {
            Some(pin) => (Some(pin.key.clone()), pin.pending.clone()),
            None => (None, None),
        }
    }

    /// The freshest revocation list kept for the identity pinned for `peer`.
    pub(crate) fn revocations(&self, local: u64, peer: u64) -> Option<RevocationList> {
        self.book.lock().pin(local, peer)?.revocations.clone()
    }

    /// Keeps `update`, returning once the book holding it is saved; only then is it in the book.
    /// `Err` leaves the book as it was.
    pub(crate) async fn save(
        &self,
        local: u64,
        peer: u64,
        update: &PinUpdate,
    ) -> Result<(), String> {
        let _one_save = self.saving.lock().await;
        let bytes = {
            let mut next = self.book.lock().clone();
            if !next.save(local, peer, update) {
                return Ok(());
            }
            next.encode()
        };
        self.store.save(bytes).await?;
        self.book.lock().save(local, peer, update);
        Ok(())
    }

    /// `true` if the presented key is newly waiting (the person has not been told of it).
    pub(crate) fn record_change(&self, local: u64, peer: u64, presented: &[u8]) -> bool {
        let newly = self.book.lock().record_change(local, peer, presented);
        if newly {
            self.saved();
        }
        newly
    }

    pub(crate) fn accept(&self, local: u64, peer: u64, fp: &str) -> Result<Vec<u8>, NotAccepted> {
        let accepted = self.book.lock().accept(local, peer, fp)?;
        self.saved();
        Ok(accepted)
    }
}

#[path = "pins_revocations.rs"]
mod revocations;
