//! The in-page agent's own records, kept in the same browser store as the SDK's accounts
//! (docs/IN-PAGE-AGENT.md, "Storage"): the peer key pins, the RE-VFS vault key, the identity
//! record and the kept sessions. Any further record (`record(name)`) is one file beside them. Natively these are private files beside the accounts (kernel/private_file.rs); here
//! they are files in OPFS, or values in IndexedDB, under `agent/` beside the SDK's own.
//!
//! The store is the one the backend names, so the records persist exactly when the accounts do.

use crate::kernel::identity::IdentityStore;
use crate::kernel::kept_sessions::SessionShelf;
use crate::kernel::p2p_kex::PeerKeyStore;
use crate::kernel::revfs_seed::RevfsVaultStore;
use async_trait::async_trait;
#[cfg(target_arch = "wasm32")]
use citadel_sdk::prelude::BackendType;
#[cfg(target_arch = "wasm32")]
use citadel_user::backend::browser::{IdbFileIO, OpfsFileIO};
use citadel_user::backend::file_io::FileIO;
use std::sync::Arc;
use zeroize::Zeroizing;

/// The agent's directory in the backend's store.
#[derive(Clone)]
pub struct BrowserRecords {
    io: Arc<dyn FileIO>,
    dir: String,
}

impl BrowserRecords {
    /// Beside `backend`'s accounts; refused for a backend that is not a browser store.
    #[cfg(target_arch = "wasm32")]
    pub fn beside(backend: &BackendType) -> Result<Self, String> {
        match backend {
            BackendType::Opfs(dir) => Ok(Self::in_store(
                Arc::new(OpfsFileIO::new()),
                format!("{}/agent", dir.trim_end_matches('/')),
            )),
            BackendType::IndexedDb(name) => Ok(Self::in_store(
                Arc::new(IdbFileIO::new(name.clone())),
                "agent".to_string(),
            )),
            _ => Err("the agent's records are kept beside a browser store only".into()),
        }
    }

    /// The directory `dir` of the store `io` reads and writes.
    pub(crate) fn in_store(io: Arc<dyn FileIO>, dir: String) -> Self {
        Self { io, dir }
    }

    pub fn record(&self, name: &str) -> BrowserRecord {
        BrowserRecord {
            records: self.clone(),
            name: name.to_string(),
        }
    }

    fn path(&self, name: &str) -> String {
        format!("{}/{name}", self.dir)
    }

    /// The names of the files in the directory.
    async fn names(&self) -> Result<Vec<String>, String> {
        let listed = self
            .io
            .read_dir(&self.dir)
            .await
            .map_err(|e| e.into_string())?;
        Ok(listed
            .into_iter()
            .filter(|entry| entry.is_file)
            .filter_map(|entry| entry.path.rsplit('/').next().map(str::to_string))
            .collect())
    }

    async fn load(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        // A store says "absent" in its own words, so presence is read from the listing.
        if !self.names().await?.iter().any(|found| found == name) {
            return Ok(None);
        }
        let path = self.path(name);
        let bytes = self
            .io
            .read_file(&path)
            .await
            .map_err(|e| e.into_string())?;
        // OPFS lists a file from the moment a write opens it, empty until that write's close()
        // swaps the contents in: a first write ended by a reload or a closed tab leaves a
        // zero-length file. No record commits as zero bytes save an empty mailbox key book, which
        // reads the same as none. So an empty file is a write that never landed, and reads as
        // none, as native's never-renamed temp file does (private_file.rs).
        if bytes.is_empty() {
            citadel_sdk::logging::warn!(target: "citadel", "[agent records] {path} is empty: a write that never committed, read as no record");
            return Ok(None);
        }
        Ok(Some(bytes))
    }

    async fn save(&self, name: &str, bytes: &[u8]) -> Result<(), String> {
        self.io
            .create_dir_all(&self.dir)
            .await
            .map_err(|e| e.into_string())?;
        let path = self.path(name);
        self.io
            .write_file(&path, bytes)
            .await
            .map_err(|e| e.into_string())
    }

    async fn remove(&self, name: &str) -> Result<(), String> {
        if !self.names().await?.iter().any(|found| found == name) {
            return Ok(());
        }
        let path = self.path(name);
        self.io
            .remove_file(&path)
            .await
            .map_err(|e| e.into_string())
    }
}

/// One record, written whole.
pub struct BrowserRecord {
    records: BrowserRecords,
    name: String,
}

#[async_trait]
impl PeerKeyStore for BrowserRecord {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        self.records.load(&self.name).await
    }

    async fn save(&self, book: Vec<u8>) -> Result<(), String> {
        self.records.save(&self.name, &book).await
    }
}

#[async_trait]
impl RevfsVaultStore for BrowserRecord {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.records
            .load(&self.name)
            .await
            .map(|key| key.map(Zeroizing::new))
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.records.save(&self.name, &key).await
    }
}

#[async_trait]
impl IdentityStore for BrowserRecord {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        self.records.load(&self.name).await
    }

    async fn save(&self, record: Vec<u8>) -> Result<(), String> {
        self.records.save(&self.name, &record).await
    }
}

#[async_trait]
impl crate::kernel::handover::ManifestStore for BrowserRecord {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        self.records.load(&self.name).await
    }

    async fn save(&self, manifest: Vec<u8>) -> Result<(), String> {
        self.records.save(&self.name, &manifest).await
    }
}

const SESSION_SUFFIX: &str = ".session";

/// Kept sessions, one file per account: `sessions/<cid>.session`.
pub struct BrowserShelf(BrowserRecords);

impl BrowserShelf {
    #[cfg(target_arch = "wasm32")]
    pub fn beside(backend: &BackendType) -> Result<Self, String> {
        Ok(Self::within(BrowserRecords::beside(backend)?))
    }

    /// `sessions/` in the agent's directory `agent`.
    pub(crate) fn within(agent: BrowserRecords) -> Self {
        Self(BrowserRecords {
            io: agent.io,
            dir: format!("{}/sessions", agent.dir),
        })
    }
}

#[async_trait]
impl SessionShelf for BrowserShelf {
    async fn load_all(&self) -> Result<Vec<(u64, Zeroizing<Vec<u8>>)>, String> {
        let mut kept = Vec::new();
        for name in self.0.names().await? {
            let Some(cid) = name
                .strip_suffix(SESSION_SUFFIX)
                .and_then(|cid| cid.parse::<u64>().ok())
            else {
                continue;
            };
            if let Some(record) = self.0.load(&name).await? {
                kept.push((cid, Zeroizing::new(record)));
            }
        }
        Ok(kept)
    }

    async fn put(&self, cid: u64, record: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0
            .save(&format!("{cid}{SESSION_SUFFIX}"), &record)
            .await
    }

    async fn remove(&self, cid: u64) -> Result<(), String> {
        self.0.remove(&format!("{cid}{SESSION_SUFFIX}")).await
    }
}
