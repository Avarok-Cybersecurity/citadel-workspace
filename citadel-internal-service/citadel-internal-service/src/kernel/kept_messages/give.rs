//! The side the conversations leave: the in-page agent's standby lists, reads and removes them.

use super::{RecordsDigest, CHANGES, METADATA};
use crate::kernel::conversations::kv::{ConversationKv, KvResult, Written};
use crate::kernel::conversations::store::scoped;
use crate::kernel::conversations::stored;
use crate::kernel::kept_files::accounts::Accounts;
use crate::kernel::store_keys::conversation_parties;
use citadel_internal_service_types::{
    KeptConversation, KeptMessagesAnswer, KeptMessagesStep, KeptRecord,
};
use std::collections::BTreeSet;

/// The bucket of the agent's own values, where conversations are.
pub(crate) const AGENT: u64 = 0;

/// The most one answer holds, and then only if it is a single record.
const MAX_BYTES: usize = 1024 * 1024;

/// Does `step`, one of those the conversations' present holder answers.
pub(crate) async fn give(
    accounts: &dyn Accounts,
    step: KeptMessagesStep,
) -> Result<KeptMessagesAnswer, String> {
    let kv = accounts.ledger(AGENT);
    match step {
        KeptMessagesStep::List => {
            let own: BTreeSet<u64> = accounts.own().await?.into_iter().collect();
            let keys = kv.keys().await?;
            let found = keys.iter().filter_map(|key| conversation_parties(key));
            let kept: BTreeSet<(u64, u64)> = found.filter(|(cid, _)| own.contains(cid)).collect();
            let kept = kept
                .into_iter()
                .map(|(cid, peer_cid)| KeptConversation { cid, peer_cid });
            Ok(KeptMessagesAnswer::Conversations(kept.collect()))
        }
        KeptMessagesStep::Read { conversation, from } => {
            read(kv.as_ref(), conversation, from).await
        }
        KeptMessagesStep::Remove {
            conversation,
            sha256,
        } => remove(kv.as_ref(), conversation, &sha256).await,
        KeptMessagesStep::Take { .. } => {
            Err("conversations are moved to the installed agent, not to this one".into())
        }
    }
}

/// The names of the conversation's records, in order.
async fn names(kv: &dyn ConversationKv, at: &str) -> KvResult<Vec<String>> {
    let metadata = kv.get(&format!("{at}_{METADATA}")).await?;
    let pages = match metadata {
        Some(bytes) => {
            let metadata = stored::decode_metadata(&bytes).map_err(|e| e.0)?;
            metadata.latest_page + 1
        }
        None => 0,
    };
    let fixed = [METADATA.to_string(), CHANGES.to_string()];
    let pages = (0..pages).map(|number| number.to_string());
    Ok(fixed.into_iter().chain(pages).collect())
}

async fn record(kv: &dyn ConversationKv, at: &str, name: &str) -> KvResult<KeptRecord> {
    let value = kv.get(&format!("{at}_{name}")).await?;
    Ok(KeptRecord {
        name: name.to_string(),
        value: value.unwrap_or_default(),
    })
}

async fn digest(kv: &dyn ConversationKv, at: &str, names: &[String]) -> KvResult<Vec<u8>> {
    let mut digest = RecordsDigest::default();
    for name in names {
        digest.add(&record(kv, at, name).await?);
    }
    Ok(digest.finish())
}

async fn read(
    kv: &dyn ConversationKv,
    KeptConversation { cid, peer_cid }: KeptConversation,
    from: u32,
) -> Result<KeptMessagesAnswer, String> {
    let at = scoped(cid, peer_cid);
    let names = names(kv, &at).await?;
    let from = from as usize;
    if from >= names.len() {
        return Err("this conversation has no such record".into());
    }
    let (mut records, mut bytes) = (Vec::new(), 0);
    for name in &names[from..] {
        let next = record(kv, &at, name).await?;
        bytes += next.value.len();
        if bytes > MAX_BYTES && !records.is_empty() {
            break;
        }
        records.push(next);
    }
    let sha256 = match from + records.len() == names.len() {
        true => Some(digest(kv, &at, &names).await?),
        false => None,
    };
    Ok(KeptMessagesAnswer::Records { records, sha256 })
}

/// Removes the conversation, if it is still what the other agent took.
async fn remove(
    kv: &dyn ConversationKv,
    KeptConversation { cid, peer_cid }: KeptConversation,
    sha256: &[u8],
) -> Result<KeptMessagesAnswer, String> {
    let at = scoped(cid, peer_cid);
    let names = names(kv, &at).await?;
    if digest(kv, &at, &names).await? != sha256 {
        return Err("the conversation changed since it was taken, so it stays".into());
    }
    let gone: Vec<Written> = names
        .iter()
        .map(|name| (format!("{at}_{name}"), None))
        .collect();
    kv.change(gone).await?;
    Ok(KeptMessagesAnswer::Removed)
}
