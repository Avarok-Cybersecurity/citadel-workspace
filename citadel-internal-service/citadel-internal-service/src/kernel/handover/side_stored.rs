//! The manifest as this agent's store has it, which version 0.15.39 reads too: with that version's
//! names alone, and in a browser that is not the writer with its digest of the page values. That
//! version refuses what a browser gives when a stamp is not of what it reads.

use super::manifest::{Manifest, RecordDigest};
use super::ports::{store_error, Digests};
use super::side::HandoverSide;
use super::Refusal;
use citadel_internal_service_types::{AccountRecordKey, LeaseHolder};
use citadel_sdk::logging::warn;

/// Two versions' digests of the same stored page values: a stamp of `from` is one of `to`.
fn restamp(manifest: &mut Manifest, from: RecordDigest, to: RecordDigest) {
    let key = AccountRecordKey::PageValues;
    if let Some(stamp) = manifest.stamps().get(&key).filter(|s| s.digest == from) {
        manifest.written(key, stamp.generation, to);
    }
}

impl HandoverSide {
    pub(super) async fn manifest(&self) -> Result<Manifest, Refusal> {
        let Some(bytes) = self.manifest.load().await.map_err(store_error)? else {
            return Ok(Manifest::default());
        };
        let mut manifest: Manifest = serde_json::from_slice(&bytes).map_err(store_error)?;
        for digests in self.page_value_digests(&manifest).await {
            restamp(&mut manifest, digests.in_0_15_39, digests.here);
        }
        Ok(manifest)
    }

    /// File keys are only ever added, so no stamp of them is kept (`note_file_keys`).
    pub(super) async fn save(&self, manifest: &Manifest) -> Result<(), Refusal> {
        let mut kept = manifest.clone();
        kept.forget(AccountRecordKey::FileKeys);
        for digests in self.page_value_digests(manifest).await {
            restamp(&mut kept, digests.here, digests.in_0_15_39);
        }
        let bytes = serde_json::to_vec(&kept).map_err(store_error)?;
        self.manifest.save(bytes).await.map_err(store_error)
    }

    /// Of a browser that is not the writer, whose delivery adds no note meanwhile. Values that do
    /// not read leave the stamp as it is: what else is given does not wait for them.
    async fn page_value_digests(&self, manifest: &Manifest) -> Vec<Digests> {
        let follows = manifest.lease.is_some_and(|held| held.holder != self.me);
        let mut all = Vec::new();
        for port in &self.ports {
            if self.me == LeaseHolder::InPageAgent && follows {
                match port.page_value_digests().await {
                    Ok(digests) => all.extend(digests),
                    Err((_, why)) => warn!(target: "citadel", "[Handover] page values: {why}"),
                }
            }
        }
        all
    }
}
