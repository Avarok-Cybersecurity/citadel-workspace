//! A conversation's whole-record changes: deleting it, expiring old messages,
//! and listing an account's conversations. Ported from message-page-delete.ts,
//! retention.ts and load-all-metadata.ts.

use super::changes::{self, Changes};
use super::engine::{preferences_key, Engine};
use super::kv::{ConversationKv, KvResult, Written};
use super::requeue::{pending_scan_marker, pending_scan_progress, requeue_marker};
use super::store::{own_prefix, scoped, Store};
use super::stored;
use super::unsent::unsent_prefix;
use citadel_sdk::logging::warn;

impl Store<'_> {
    /// Delete this account's conversation with the peer: no copy another agent has of what was
    /// in it by `now` comes back either, nor one the peer sends again, known by its id. False if
    /// this agent has none of it.
    pub(crate) async fn delete(&self, peer: u64, now: f64) -> KvResult<bool> {
        let metadata = self.load_metadata(peer).await?;
        let at = scoped(self.own, peer);
        let pages = metadata.as_ref().map_or(0, |m| m.latest_page + 1);
        let mut writes: Vec<Written> = (0..pages).map(|n| (format!("{at}_{n}"), None)).collect();
        if metadata.is_some() {
            writes.push((format!("{at}_metadata"), None));
        }
        let mut changes = self.changes_to_clear(peer).await?;
        changes.cleared_at = Some(now);
        changes.drop_waiting_contents();
        for number in 0..pages {
            for id in self.ids_on(peer, number).await {
                changes.keep_cleared(id);
            }
        }
        writes.push((self.changes_key(peer), Some(changes::encode(&changes)?)));
        self.kv.change(writes).await?;
        Ok(metadata.is_some())
    }

    /// The changes a clear adds to. A record of them that can't be read is written anew: every
    /// arrival reads it, so the chat would take in nothing for as long as it stayed.
    async fn changes_to_clear(&self, peer: u64) -> KvResult<Changes> {
        let Some(bytes) = self.kv.get(&self.changes_key(peer)).await? else {
            return Ok(Changes::default());
        };
        Ok(changes::decode(&bytes).unwrap_or_else(|e| {
            warn!(target: "citadel", "[CONVERSATIONS] {}: the changes kept with {peer} can't be read and start anew: {e}", self.own);
            Changes::default()
        }))
    }

    /// The ids on one page. A page that can't be read is deleted all the same and gives none.
    async fn ids_on(&self, peer: u64, number: u32) -> Vec<String> {
        match self.load_page(peer, number).await {
            Ok(page) => {
                let messages = page.into_iter().flat_map(|page| page.messages);
                messages.map(|m| m.id).collect()
            }
            Err(e) => {
                warn!(target: "citadel", "[CONVERSATIONS] {}: page {number} with {peer} is deleted unread: {e}", self.own);
                Vec::new()
            }
        }
    }

    /// Remove messages older than `cutoff`; the number removed.
    pub(crate) async fn prune_older_than(
        &self,
        peer: u64,
        cutoff: f64,
        now: f64,
    ) -> KvResult<usize> {
        let Some(mut metadata) = self.load_metadata(peer).await? else {
            return Ok(0);
        };
        if metadata.total_message_count == 0.0
            || (metadata.oldest_message_timestamp > 0.0
                && metadata.oldest_message_timestamp >= cutoff)
        {
            return Ok(0);
        }
        let (mut removed, mut oldest_kept) = (0usize, None::<f64>);
        for number in 0..=metadata.latest_page {
            let Some(mut page) = self.load_page(peer, number).await? else {
                continue;
            };
            let before = page.messages.len();
            page.messages.retain(|m| m.timestamp >= cutoff);
            for m in &page.messages {
                oldest_kept = Some(oldest_kept.map_or(m.timestamp, |o| o.min(m.timestamp)));
            }
            if page.messages.len() == before {
                continue;
            }
            removed += before - page.messages.len();
            page.page_timestamps.min_timestamp = page.messages.first().map_or(0.0, |m| m.timestamp);
            page.page_timestamps.max_timestamp = page.messages.last().map_or(0.0, |m| m.timestamp);
            self.save_page(&page).await?;
        }
        if removed == 0 {
            return Ok(0);
        }
        metadata.total_message_count = (metadata.total_message_count - removed as f64).max(0.0);
        metadata.oldest_message_timestamp = oldest_kept.unwrap_or(0.0);
        metadata.last_updated = now;
        self.save_metadata(&metadata).await?;
        Ok(removed)
    }

    /// Every conversation of this account: the records under its own keys.
    pub(crate) async fn list(
        &self,
    ) -> KvResult<Vec<citadel_internal_service_types::ConversationMetadata>> {
        let mut found = Vec::new();
        let prefix = own_prefix(self.own);
        let keys: Vec<String> = self
            .kv
            .keys()
            .await?
            .into_iter()
            .filter(|k| k.starts_with(&prefix) && k.ends_with("_metadata"))
            .collect();
        for key in keys {
            let Some(bytes) = self.kv.get(&key).await? else {
                continue;
            };
            let Ok(metadata) = stored::decode_metadata(&bytes) else {
                continue;
            };
            if metadata.owner_cid == self.own
                && key == format!("{}_metadata", scoped(self.own, metadata.peer_cid))
            {
                found.push(metadata);
            }
        }
        Ok(found)
    }
}

impl Engine {
    /// [`forget_account`], once nothing still writes the account's conversations: its look-over
    /// is stopped, and each write holding or awaiting one of their locks finishes first. A send
    /// records how it went after its message is announced; one that read its page before the
    /// removal wrote it back after, keeping what the deleted account said on disk.
    pub(crate) async fn forget(&self, kv: &dyn ConversationKv, cid: u64) -> KvResult<()> {
        self.look_overs.end(cid).await;
        let _held = self.hold_every(cid).await;
        forget_account(kv, cid).await
    }
}

/// Everything the account `cid` keeps outside its own record: its conversations, its lists of
/// unsent messages, its hand-back markers and its preferences.
async fn kept_keys(kv: &dyn ConversationKv, cid: u64) -> KvResult<Vec<String>> {
    let prefixes = [own_prefix(cid), unsent_prefix(cid)];
    let named = [
        requeue_marker(cid),
        pending_scan_marker(cid),
        pending_scan_progress(cid),
        preferences_key(cid),
    ];
    let mut keys = kv.keys().await?;
    keys.retain(|key| prefixes.iter().any(|p| key.starts_with(p)) || named.contains(key));
    Ok(keys)
}

pub(crate) async fn keeps_any_of(kv: &dyn ConversationKv, cid: u64) -> KvResult<bool> {
    Ok(!kept_keys(kv, cid).await?.is_empty())
}

/// Removes everything the account `cid`, which is gone, kept outside its own record.
pub(crate) async fn forget_account(kv: &dyn ConversationKv, cid: u64) -> KvResult<()> {
    let keys = kept_keys(kv, cid).await?;
    if keys.is_empty() {
        return Ok(());
    }
    let gone = keys.into_iter().map(|key| (key, None)).collect();
    kv.change(gone).await
}
