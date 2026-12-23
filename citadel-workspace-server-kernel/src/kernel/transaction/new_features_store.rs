//! Each account's last shown "What's new" version (`kernel::new_features`), one record per CID
//! in the server's backend.

use super::BackendTransactionManager;
use crate::kernel::new_features::SeenNewFeatures;
use citadel_sdk::prelude::Ratchet;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
struct SeenRecord {
    version: u32,
}

fn key(cid: u64) -> String {
    format!("new_features_seen/{cid}")
}

#[async_trait::async_trait]
impl<R: Ratchet + Send + Sync + 'static> SeenNewFeatures for BackendTransactionManager<R> {
    async fn seen(&self, cid: u64) -> Result<Option<u32>, String> {
        let record: Option<SeenRecord> = self
            .get_record(&key(cid))
            .await
            .map_err(|e| e.into_string())?;
        Ok(record.map(|r| r.version))
    }

    async fn record(&self, cid: u64, version: u32) -> Result<(), String> {
        self.save_record(&key(cid), &SeenRecord { version })
            .await
            .map_err(|e| e.into_string())
    }
}
