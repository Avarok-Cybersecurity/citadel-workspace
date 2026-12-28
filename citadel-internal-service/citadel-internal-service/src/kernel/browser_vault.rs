//! The browser's RE-VFS vault and the file keys beside it: two of the agent's records in the
//! browser's store (browser_records.rs).

use crate::kernel::browser_records::BrowserRecords;
use crate::kernel::revfs_seed::{RevfsVaultStore, FILE_KEYS, VAULT};
use async_trait::async_trait;
#[cfg(target_arch = "wasm32")]
use citadel_sdk::prelude::BackendType;
use zeroize::Zeroizing;

pub(crate) struct BrowserVault(BrowserRecords);

impl BrowserVault {
    #[cfg(target_arch = "wasm32")]
    pub(crate) fn beside(backend: &BackendType) -> Result<Self, String> {
        Ok(Self::within(BrowserRecords::beside(backend)?))
    }

    pub(crate) fn within(records: BrowserRecords) -> Self {
        Self(records)
    }

    async fn read(&self, name: &str) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        Ok(self.0.load(name).await?.map(Zeroizing::new))
    }
}

#[async_trait]
impl RevfsVaultStore for BrowserVault {
    async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.read(VAULT).await
    }

    async fn save(&self, key: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0.save(VAULT, &key).await
    }

    async fn remove(&self) -> Result<(), String> {
        self.0.remove(VAULT).await
    }

    async fn load_file_keys(&self) -> Result<Option<Zeroizing<Vec<u8>>>, String> {
        self.read(FILE_KEYS).await
    }

    async fn save_file_keys(&self, keys: Zeroizing<Vec<u8>>) -> Result<(), String> {
        self.0.save(FILE_KEYS, &keys).await
    }
}

#[cfg(test)]
#[path = "browser_vault_tests.rs"]
mod tests;
