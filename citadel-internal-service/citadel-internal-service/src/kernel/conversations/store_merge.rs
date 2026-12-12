//! A conversation's records as a whole, replaced by the merge of two agents' (merge.rs). The
//! caller holds the conversation's lock.

use super::changes;
use super::kv::{KvResult, Written};
use super::merge::{merge, Records};
use super::store::{scoped, Store};
use super::store_rules::empty_page;

/// How many records are read or written between letting other work run.
const AT_A_TIME: u32 = 64;

/// All one agent has of its conversation with `peer`.
pub(crate) async fn records_of(store: &Store<'_>, peer: u64) -> KvResult<Records> {
    let metadata = store.load_metadata(peer).await?;
    let mut pages = Vec::new();
    for number in 0..metadata.as_ref().map_or(0, |m| m.latest_page + 1) {
        let page = store.load_page(peer, number).await?;
        pages.push(page.unwrap_or_else(|| empty_page(peer, number, 0.0)));
        if number % AT_A_TIME == 0 {
            tokio::task::yield_now().await;
        }
    }
    Ok(Records {
        metadata,
        changes: store.load_changes(peer).await?,
        pages,
    })
}

impl Store<'_> {
    /// Merges `theirs` into this conversation, in one write, and reads what it wrote back. False
    /// when there was nothing in it this agent did not have.
    pub(crate) async fn merge(&self, peer: u64, theirs: Records, now: f64) -> KvResult<bool> {
        let mine = records_of(self, peer).await?;
        let (before, had) = (mine.pages.len() as u32, mine.metadata.clone());
        let old_changes = mine.changes.clone();
        let (merged, changed) = merge(self.own, peer, mine, theirs, now);

        let at = scoped(self.own, peer);
        let mut writes: Vec<Written> = Vec::new();
        for page in &merged.pages {
            if changed.contains(&page.page_number) {
                writes.push(self.page_write(page)?);
            }
        }
        let gone = merged.pages.len() as u32..before;
        writes.extend(gone.map(|number| (format!("{at}_{number}"), None)));
        if merged.changes != old_changes {
            let bytes = changes::encode(&merged.changes)?;
            writes.push((self.changes_key(peer), Some(bytes)));
        }
        if merged.metadata != had {
            writes.push(match &merged.metadata {
                Some(metadata) => self.metadata_write(metadata)?,
                None => (format!("{at}_metadata"), None),
            });
        }
        if writes.is_empty() {
            return Ok(false);
        }
        self.kv.change(writes.clone()).await?;
        for (key, value) in &writes {
            if self.kv.get(key).await? != *value {
                return Err(format!("{key} does not read back as it was written"));
            }
        }
        Ok(true)
    }
}

#[cfg(test)]
#[path = "store_merge_tests.rs"]
mod tests;
