//! The account's messages to one peer that are saved and not yet handed to ILM, in the order
//! they were sent. `send` and `resend` add an id before the row turns pending, `transmit`
//! removes it once it has recorded how the hand-over went, all under the conversation lock.
//! An id still here at a start was cut off between the two (requeue.rs), so a start reads
//! one small value per conversation instead of every page.

use super::kv::{ConversationKv, KvResult};

pub(crate) fn unsent_key(own: u64, peer: u64) -> String {
    format!("{}{peer}", unsent_prefix(own))
}

/// What every one of `own`'s lists of unsent messages is kept under.
pub(crate) fn unsent_prefix(own: u64) -> String {
    format!("ilm_unsent_{own}_")
}

pub(crate) async fn unsent(kv: &dyn ConversationKv, own: u64, peer: u64) -> KvResult<Vec<String>> {
    Ok(kv
        .get(&unsent_key(own, peer))
        .await?
        .map(|v| {
            String::from_utf8_lossy(&v)
                .split('\n')
                .filter(|id| !id.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default())
}

async fn write(kv: &dyn ConversationKv, own: u64, peer: u64, ids: &[String]) -> KvResult<()> {
    let key = unsent_key(own, peer);
    if ids.is_empty() {
        kv.delete(&key).await
    } else {
        kv.set(&key, ids.join("\n").into_bytes()).await
    }
}

pub(crate) async fn mark_unsent(
    kv: &dyn ConversationKv,
    own: u64,
    peer: u64,
    id: &str,
) -> KvResult<()> {
    let mut ids = unsent(kv, own, peer).await?;
    if ids.iter().any(|i| i == id) {
        return Ok(());
    }
    ids.push(id.to_string());
    write(kv, own, peer, &ids).await
}

pub(crate) async fn mark_handed(
    kv: &dyn ConversationKv,
    own: u64,
    peer: u64,
    id: &str,
) -> KvResult<()> {
    let ids = unsent(kv, own, peer).await?;
    if !ids.iter().any(|i| i == id) {
        return Ok(());
    }
    let left: Vec<String> = ids.into_iter().filter(|i| i != id).collect();
    write(kv, own, peer, &left).await
}
