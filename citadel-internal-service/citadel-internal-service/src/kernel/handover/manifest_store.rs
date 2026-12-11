//! Where an agent keeps its handover manifest: beside its other records, chosen per backend as
//! they are (`<data dir>/handover/handover.json`, `agent/handover.json`, or memory).

use async_trait::async_trait;
use citadel_sdk::prelude::BackendType;
use parking_lot::Mutex;
use std::path::PathBuf;
use std::sync::Arc;

#[async_trait]
pub(crate) trait ManifestStore: Send + Sync + 'static {
    async fn load(&self) -> Result<Option<Vec<u8>>, String>;
    async fn save(&self, manifest: Vec<u8>) -> Result<(), String>;
}

#[derive(Default)]
pub(crate) struct MemoryManifest(Mutex<Option<Vec<u8>>>);

#[async_trait]
impl ManifestStore for MemoryManifest {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        Ok(self.0.lock().clone())
    }

    async fn save(&self, manifest: Vec<u8>) -> Result<(), String> {
        *self.0.lock() = Some(manifest);
        Ok(())
    }
}

const FILE_NAME: &str = "handover.json";
const TEMP_NAME: &str = "handover.json.tmp";

/// `<dir>/handover.json`, written whole and renamed into place, private to this user.
pub(crate) struct FsManifest(PathBuf);

#[async_trait]
impl ManifestStore for FsManifest {
    async fn load(&self) -> Result<Option<Vec<u8>>, String> {
        crate::kernel::private_file::read(&self.0, FILE_NAME).await
    }

    async fn save(&self, manifest: Vec<u8>) -> Result<(), String> {
        crate::kernel::private_file::write(&self.0, FILE_NAME, TEMP_NAME, manifest).await
    }
}

pub(crate) fn manifest_store_for(backend: &BackendType) -> Result<Arc<dyn ManifestStore>, String> {
    match backend {
        BackendType::InMemory => Ok(Arc::new(MemoryManifest::default())),
        #[cfg(not(target_family = "wasm"))]
        BackendType::Filesystem(dir) => Ok(Arc::new(FsManifest(
            std::path::Path::new(dir).join("handover"),
        ))),
        #[cfg(target_arch = "wasm32")]
        BackendType::Opfs(_) | BackendType::IndexedDb(_) => Ok(Arc::new(
            crate::kernel::browser_records::BrowserRecords::beside(backend)?.record(FILE_NAME),
        )),
        #[allow(unreachable_patterns)]
        _ => Err(
            "a handover manifest is kept only beside an in-memory, filesystem or browser backend"
                .into(),
        ),
    }
}
