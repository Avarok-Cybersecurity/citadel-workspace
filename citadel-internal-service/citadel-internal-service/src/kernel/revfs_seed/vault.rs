//! The agent's vault: the keys every account's RE-VFS roots are sealed under at rest
//! (keyring.rs). Its current key is drawn once, the first time an account needs one, and kept
//! where the binary says: a private file beside the filesystem backend's accounts (never inside
//! them), or memory for an agent whose accounts are in memory too. There is no default store.
//!
//! The keys are the agent's, not an account's: they leave it only for this device's other agent
//! (kernel/handover), and are never logged.

use super::keyring::VaultKeys;
use super::seal::VAULT_KEY_LEN;
use async_trait::async_trait;
use citadel_sdk::prelude::BackendType;
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::Arc;
use zeroize::Zeroizing;

#[async_trait]
pub trait RevfsVaultStore: Send + Sync + 'static {
    /// The stored vault key, `None` before the first account needed one.
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String>;
    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String>;
}

/// A vault key held for the process's lifetime, for an agent whose accounts are in memory too.
#[derive(Default)]
pub struct MemoryRevfsVault(Mutex<Option<Zeroizing<Vec<u8>>>>);

#[async_trait]
impl RevfsVaultStore for MemoryRevfsVault {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.0.lock().clone())
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        *self.0.lock() = Some(key);
        Ok(())
    }
}

const FILE_NAME: &str = "revfs-vault.key";
const TEMP_NAME: &str = "revfs-vault.key.tmp";

/// `<dir>/revfs-vault.key`, private (0700 directory, 0600 file), written whole.
pub struct FsRevfsVault {
    dir: PathBuf,
}

impl FsRevfsVault {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }
}

#[async_trait]
impl RevfsVaultStore for FsRevfsVault {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        crate::kernel::private_file::read(&self.dir, FILE_NAME)
            .await
            .map(|key| key.map(Zeroizing::new))
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        crate::kernel::private_file::write(&self.dir, FILE_NAME, TEMP_NAME, key.to_vec()).await
    }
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
            crate::kernel::browser_records::BrowserRecords::beside(backend)?.record(FILE_NAME),
        )),
        #[allow(unreachable_patterns)]
        _ => Err(
            "a RE-VFS vault is kept only beside an in-memory, filesystem or browser backend".into(),
        ),
    }
}

/// The vault's keys, loaded or drawn once per process. Serialised, so two first registrations
/// cannot each draw a key and seal roots under the one the other overwrites. Also who is using
/// each account's key (`usage.rs`), which lives exactly as long as the vault.
pub(crate) struct Vault {
    store: Arc<dyn RevfsVaultStore>,
    keys: tokio::sync::Mutex<Option<Arc<VaultKeys>>>,
    pub(crate) accounts: super::usage::Accounts,
}

impl Vault {
    pub(crate) fn new(store: Arc<dyn RevfsVaultStore>) -> Self {
        Self {
            store,
            keys: tokio::sync::Mutex::new(None),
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
                let mut key = Zeroizing::new([0u8; VAULT_KEY_LEN]);
                getrandom::fill(key.as_mut_slice())
                    .map_err(|err| format!("no OS randomness for the RE-VFS vault key: {err}"))?;
                let keys = VaultKeys::of(key);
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
mod tests {
    use super::*;

    #[tokio::test]
    async fn the_key_is_drawn_once_and_then_reloaded() {
        let store: Arc<dyn RevfsVaultStore> = Arc::new(MemoryRevfsVault::default());
        let first = Vault::new(store.clone()).keys().await.unwrap();
        let again = Vault::new(store).keys().await.unwrap();
        assert_eq!(
            *first.current, *again.current,
            "a restarted agent must open the roots it sealed"
        );
    }

    #[tokio::test]
    async fn the_file_vault_is_private_and_survives_a_restart() {
        let dir = std::env::temp_dir().join(format!("revfs-vault-{}", uuid::Uuid::new_v4()));
        let first = Vault::new(Arc::new(FsRevfsVault::new(dir.clone())))
            .keys()
            .await
            .unwrap();
        let again = Vault::new(Arc::new(FsRevfsVault::new(dir.clone())))
            .keys()
            .await
            .unwrap();
        assert_eq!(*first.current, *again.current);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.join(FILE_NAME))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(
                mode & 0o077,
                0,
                "the vault key is readable by others: {mode:o}"
            );
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn a_stored_key_of_the_wrong_length_is_refused() {
        let store = Arc::new(MemoryRevfsVault::default());
        store.save(Zeroizing::new(vec![1; 16])).await.unwrap();
        assert!(Vault::new(store).keys().await.is_err());
    }

    // Control: make `adopt` keep this agent's keys when they differ (a no-op, or the old
    // refusal) → the other agent's key is not held, and its accounts' roots would not open.
    #[tokio::test]
    async fn adopting_another_agents_keys_adds_them_after_this_agents_own() {
        let store: Arc<dyn RevfsVaultStore> = Arc::new(MemoryRevfsVault::default());
        let vault = Vault::new(store.clone());
        let own = vault.keys().await.unwrap();
        let theirs = VaultKeys::of(Zeroizing::new([9; VAULT_KEY_LEN]));
        vault.adopt(&theirs.encode()).await.unwrap();
        let held = vault.keys().await.unwrap();
        assert_eq!(
            *held.current, *own.current,
            "this agent's current key stays current"
        );
        assert!(held.all().any(|key| *key == [9; VAULT_KEY_LEN]));
        let reloaded = Vault::new(store).keys().await.unwrap();
        assert_eq!(
            reloaded.encode().to_vec(),
            held.encode().to_vec(),
            "the union is stored"
        );
    }

    #[tokio::test]
    async fn an_agent_with_no_key_takes_the_incoming_keys_as_they_are() {
        let vault = Vault::new(Arc::new(MemoryRevfsVault::default()));
        let theirs = VaultKeys::of(Zeroizing::new([9; VAULT_KEY_LEN]));
        vault.adopt(&theirs.encode()).await.unwrap();
        assert_eq!(*vault.keys().await.unwrap().current, [9; VAULT_KEY_LEN]);
        assert!(vault.adopt(&[1; 16]).await.is_err(), "not whole keys");
    }
}
