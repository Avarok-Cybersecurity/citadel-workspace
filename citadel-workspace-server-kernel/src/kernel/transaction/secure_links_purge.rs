//! The secure-link store's purge: expired links, oldest bucket first, with their listings. Split
//! from `secure_links_store` (which it uses) to keep each file short; the caller holds
//! `LINKS_LOCK` as there.

use super::BackendTransactionManager;
use crate::kernel::secure_links::records::{hour_of, record_key, ExpiryEntry};
use citadel_sdk::prelude::{NetworkError, Ratchet};
use std::collections::{BTreeMap, BTreeSet};

impl<R: Ratchet + Send + Sync + 'static> BackendTransactionManager<R> {
    /// Remove up to `max_entries` links expired at `now_ms`, oldest bucket first. Returns how many
    /// expired links remain for a later pass. A booking guest's access ended at expiry already
    /// (it is read from the live record); this reclaims the record and its listing.
    pub(crate) async fn purge_expired_links(
        &self,
        now_ms: u64,
        max_entries: u32,
    ) -> Result<u32, NetworkError> {
        let mut budget = max_entries as usize;
        let mut remaining = 0usize;
        let mut purged: Vec<ExpiryEntry> = Vec::new();
        let past: Vec<u64> = self
            .link_hours()
            .await?
            .into_iter()
            .take_while(|hour| *hour <= hour_of(now_ms))
            .collect();
        for hour in past {
            let mut bucket = self.link_bucket(hour).await?;
            let expired: Vec<ExpiryEntry> = bucket
                .iter()
                .take_while(|entry| entry.expires_ms <= now_ms)
                .cloned()
                .collect();
            let taken = expired.len().min(budget);
            remaining += expired.len() - taken;
            if taken == 0 {
                continue;
            }
            budget -= taken;
            for entry in &expired[..taken] {
                self.backend_delete(&record_key(&entry.digest)).await?;
                bucket.remove(entry);
            }
            self.save_link_bucket(hour, &bucket).await?;
            purged.extend_from_slice(&expired[..taken]);
        }
        let mut by_owner: BTreeMap<&str, BTreeSet<&str>> = BTreeMap::new();
        for entry in &purged {
            by_owner
                .entry(&entry.owner)
                .or_default()
                .insert(&entry.digest);
        }
        self.forget_booking_links(purged.iter().map(|entry| entry.digest.as_str()))
            .await?;
        for (owner, digests) in &by_owner {
            let mut index = self.link_index(owner).await?;
            let before = index.len();
            index.retain(|entry| !digests.contains(entry.digest.as_str()));
            // A wake link is in no index, so its owner's may be unchanged: not written again.
            if index.len() != before {
                self.save_link_index(owner, &index).await?;
            }
        }
        let mut pool = self.link_pool().await?;
        let before = pool.len();
        pool.retain(|entry| entry.expires_ms > now_ms);
        if pool.len() != before {
            self.save_link_pool(&pool).await?;
        }
        u32::try_from(remaining).map_err(|_| NetworkError::msg("More expired links than a u32"))
    }
}
