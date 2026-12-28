//! The agent's vault: the keys every account's RE-VFS roots are sealed under at rest
//! (keyring.rs). Its current key is drawn once, the first time an account needs one, and kept
//! where the binary says: a private file beside the filesystem backend's accounts (never inside
//! them), or memory for an agent whose accounts are in memory too. There is no default store.
//!
//! The keys are the agent's, not an account's: they leave it only for this device's other agent
//! (kernel/handover), and are never logged.

use super::file_keys::FileKeys;
use super::keyring::{VaultKey, VaultKeys};
use super::seal::VAULT_KEY_LEN;
pub use super::vault_stores::{FsRevfsVault, MemoryRevfsVault};
use async_trait::async_trait;
use citadel_sdk::prelude::BackendType;
use std::sync::Arc;
use zeroize::Zeroizing;

#[async_trait]
pub trait RevfsVaultStore: Send + Sync + 'static {
    /// The stored vault key, `None` before the first account needed one.
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String>;
    /// The vault goes: no account here needs it any more.
    async fn remove(&self) -> Result<(), String>;
    /// The other agent's file keys (file_keys.rs), in a record of their own beside the vault.
    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    async fn save_file_keys(&self, keys: Zeroizing<Vec<u8>>) -> Result<(), String>;
}

/// Where a vault key is kept: beside a filesystem backend's accounts (`<data dir>/revfs-vault`,
/// never inside an account), in memory with an in-memory backend. It persists exactly when the
/// roots sealed under it do.
pub fn vault_for(backend: &BackendType) -> Result<Arc<dyn RevfsVaultStore>, String> {
    match backend {
        BackendType::InMemory => Ok(Arc::new(MemoryRevfsVault::default())),
        #[cfg(not(target_family = "wasm"))]
        BackendType::Filesystem(dir) => Ok(Arc::new(FsRevfsVault::new(
            std::path::Path::new(dir).join("revfs-vault"),
        ))),
        #[cfg(target_arch = "wasm32")]
        BackendType::Opfs(_) | BackendType::IndexedDb(_) => Ok(Arc::new(
            crate::kernel::browser_vault::BrowserVault::beside(backend)?,
        )),
        #[allow(unreachable_patterns)]
        _ => Err(
            "a RE-VFS vault is kept only beside an in-memory, filesystem or browser backend".into(),
        ),
    }
}

fn drawn() -> Result<VaultKey, String> {
    let mut key = Zeroizing::new([0u8; VAULT_KEY_LEN]);
    getrandom::fill(key.as_mut_slice())
        .map_err(|err| format!("no OS randomness for the RE-VFS vault key: {err}"))?;
    Ok(key)
}

/// The vault's keys, loaded or drawn once per process. Serialised, so two first registrations
/// cannot each draw a key and seal roots under the one the other overwrites. Also who is using
/// each account's key (`usage.rs`), which lives exactly as long as the vault.
pub(crate) struct Vault {
    store: Arc<dyn RevfsVaultStore>,
    keys: tokio::sync::Mutex<Option<Arc<VaultKeys>>>,
    /// One change of the file keys at a time.
    file_keys: tokio::sync::Mutex<()>,
    pub(crate) accounts: super::usage::Accounts,
}

impl Vault {
    pub(crate) fn new(store: Arc<dyn RevfsVaultStore>) -> Self {
        Self {
            store,
            keys: tokio::sync::Mutex::new(None),
            file_keys: Default::default(),
            accounts: Default::default(),
        }
    }

    pub(crate) async fn keys(&self) -> Result<Arc<VaultKeys>, String> {
        let mut held = self.keys.lock().await;
        if let Some(keys) = held.as_ref() {
            return Ok(keys.clone());
        }
        let keys = match self.store.load().await? {
            Some(stored) => VaultKeys::decode(&stored)?,
            None => {
                let keys = VaultKeys::of(drawn()?);
                self.store.save(keys.encode()).await?;
                keys
            }
        };
        let keys = Arc::new(keys);
        *held = Some(keys.clone());
        Ok(keys)
    }

    /// The stored keys, without drawing one: what a handover moves (kernel/handover).
    pub(crate) async fn stored(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.store.load().await
    }

    /// Draws a new current key, one that has never left this agent, and keeps every older one: an
    /// account's file is written without waiting for the disk, so a power loss may give back the
    /// form an older key opens. Saved, and read back from the store, before it is returned.
    pub(crate) async fn renew(&self) -> Result<Arc<VaultKeys>, String> {
        let mut held = self.keys.lock().await;
        let mut next = VaultKeys::of(drawn()?);
        if let Some(stored) = self.store.load().await? {
            next = next
                .with(&VaultKeys::decode(&stored)?)
                .ok_or("a drawn vault key was already held")?;
        }
        self.store.save(next.encode()).await?;
        if self.store.load().await?.as_deref() != Some(&*next.encode()) {
            return Err("the RE-VFS vault did not read back as it was written".to_string());
        }
        let next = Arc::new(next);
        *held = Some(next.clone());
        Ok(next)
    }

    /// Lets the vault go, and says so only once the store no longer has it. The next account made
    /// here draws a new one.
    pub(crate) async fn drop_keys(&self) -> Result<(), String> {
        let mut held = self.keys.lock().await;
        self.store.remove().await?;
        *held = None;
        match self.store.load().await? {
            None => Ok(()),
            Some(_) => Err("the RE-VFS vault is still stored after its removal".to_string()),
        }
    }

    pub(crate) async fn file_keys(&self) -> Result<FileKeys, String> {
        match self.store.load_file_keys().await? {
            Some(stored) => FileKeys::decode(&stored),
            None => Ok(FileKeys::default()),
        }
    }

    /// Changes the file keys, and answers what the store holds after: read back from it, so a
    /// write that did not land as it was made is an error.
    pub(crate) async fn change_file_keys(
        &self,
        change: impl FnOnce(&mut FileKeys) + Send,
    ) -> Result<FileKeys, String> {
        let _one = self.file_keys.lock().await;
        let before = self.file_keys().await?;
        let mut next = before.clone();
        change(&mut next);
        if next == before {
            return Ok(next);
        }
        self.store.save_file_keys(next.encode()?).await?;
        match self.file_keys().await? {
            stored if stored == next => Ok(next),
            _ => Err("the file keys did not read back as they were written".to_string()),
        }
    }

    /// Whether `incoming`, another agent's ring, has this agent's current key in it.
    pub(crate) async fn current_is_in(&self, incoming: &[u8]) -> Result<bool, String> {
        let incoming = VaultKeys::decode(incoming)?;
        let Some(own) = self.stored().await? else {
            return Ok(false);
        };
        let own = VaultKeys::decode(&own)?;
        let found = incoming.all().any(|key| *key == *own.current);
        Ok(found)
    }

    /// Adds `incoming`, the keys of this device's other agent, to this agent's: the accounts that
    /// agent hands over are sealed under one of them. This agent's current key stays current; one
    /// that holds no key yet takes the incoming keys as they are. Saved before it takes effect.
    pub(crate) async fn adopt(&self, incoming: &[u8]) -> Result<(), String> {
        let incoming = VaultKeys::decode(incoming)?;
        let mut held = self.keys.lock().await;
        let own = match held.as_ref() {
            Some(keys) => Some(keys.clone()),
            None => match self.store.load().await? {
                Some(stored) => Some(Arc::new(VaultKeys::decode(&stored)?)),
                None => None,
            },
        };
        let next = match own {
            None => incoming,
            Some(own) => match own.with(&incoming) {
                Some(next) => next,
                None => return Ok(()),
            },
        };
        self.store.save(next.encode()).await?;
        *held = Some(Arc::new(next));
        Ok(())
    }
}

#[cfg(test)]
#[path = "vault_tests.rs"]
mod tests;
