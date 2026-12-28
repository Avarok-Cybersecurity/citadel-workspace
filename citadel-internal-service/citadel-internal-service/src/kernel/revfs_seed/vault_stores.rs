//! Where the vault and the file keys beside it are kept: two private files, or memory.

use super::vault::RevfsVaultStore;
use crate::kernel::private_file;
use async_trait::async_trait;
use parking_lot::Mutex;
use std::path::PathBuf;
use zeroize::Zeroizing;

type Record = Mutex<Option<Zeroizing<Vec<u8>>>>;

/// Held for the process's lifetime, for an agent whose accounts are in memory too.
#[derive(Default)]
pub struct MemoryRevfsVault {
    vault: Record,
    file_keys: Record,
}

#[async_trait]
impl RevfsVaultStore for MemoryRevfsVault {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.vault.lock().clone())
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        *self.vault.lock() = Some(key);
        Ok(())
    }

    async fn remove(&self) -> Result<(), String> {
        *self.vault.lock() = None;
        Ok(())
    }

    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.file_keys.lock().clone())
    }

    async fn save_file_keys(&self, keys: Zeroizing<Vec<u8>>) -> Result<(), String> {
        *self.file_keys.lock() = Some(keys);
        Ok(())
    }
}

pub(crate) const VAULT: &str = "revfs-vault.key";
const VAULT_TEMP: &str = "revfs-vault.key.tmp";
pub(crate) const FILE_KEYS: &str = "revfs-file-keys";
const FILE_KEYS_TEMP: &str = "revfs-file-keys.tmp";

/// `<dir>/revfs-vault.key` and `<dir>/revfs-file-keys`, private (0700 directory, 0600 files),
/// each written whole.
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
        let read = private_file::read(&self.dir, VAULT).await?;
        Ok(read.map(Zeroizing::new))
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        private_file::write(&self.dir, VAULT, VAULT_TEMP, key.to_vec()).await
    }

    async fn remove(&self) -> Result<(), String> {
        private_file::remove(&self.dir, VAULT).await
    }

    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        let read = private_file::read(&self.dir, FILE_KEYS).await?;
        Ok(read.map(Zeroizing::new))
    }

    async fn save_file_keys(&self, keys: Zeroizing<Vec<u8>>) -> Result<(), String> {
        private_file::write(&self.dir, FILE_KEYS, FILE_KEYS_TEMP, keys.to_vec()).await
    }
}
