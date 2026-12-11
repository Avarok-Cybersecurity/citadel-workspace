//! The side the conversations go to: the installed agent gathers one whole, checks it against its
//! digest, and merges it into its own (kernel/conversations/merge.rs).

use super::{RecordsDigest, CHANGES, METADATA};
use crate::kernel::conversations::merge::Records;
use crate::kernel::conversations::{changes, stored, ConversationIo, Engine};
use citadel_internal_service_types::{KeptConversation, KeptMessagesTaken, KeptRecord};
use tokio::sync::Mutex;

/// The conversation being taken: one at a time, as the page sends them.
pub(crate) type Slot = Mutex<Option<Gathering>>;

/// More than any conversation is: past it the page is not sending one.
const MAX_BYTES: usize = 1024 * 1024 * 1024;

pub(super) const OUT_OF_ORDER: &str =
    "these records do not follow the last ones; send the conversation again";

pub(crate) struct Gathering {
    conversation: KeptConversation,
    records: Vec<KeptRecord>,
    bytes: usize,
}

/// Takes the next `records` of `conversation`, the first of which begin it, again if need be. The
/// last come with the digest of them all.
pub(crate) async fn take(
    slot: &Slot,
    engine: &Engine,
    io: &dyn ConversationIo,
    conversation: KeptConversation,
    from: u32,
    records: Vec<KeptRecord>,
    sha256: Option<Vec<u8>>,
) -> Result<KeptMessagesTaken, String> {
    let mut slot = slot.lock().await;
    let mut gathering = match from {
        0 => Gathering {
            conversation,
            records: Vec::new(),
            bytes: 0,
        },
        _ => slot.take().ok_or(OUT_OF_ORDER)?,
    };
    if gathering.conversation != conversation || gathering.records.len() != from as usize {
        return Err(OUT_OF_ORDER.into());
    }
    gathering.bytes += records.iter().map(|r| r.value.len()).sum::<usize>();
    if gathering.bytes > MAX_BYTES {
        return Err("this is more than a conversation holds".into());
    }
    gathering.records.extend(records);
    let Some(sha256) = sha256 else {
        *slot = Some(gathering);
        return Ok(KeptMessagesTaken::More);
    };
    *slot = None;
    let mut digest = RecordsDigest::default();
    gathering.records.iter().for_each(|r| digest.add(r));
    if digest.finish() != sha256 {
        return Err("the records that came are not the ones that were sent".into());
    }
    let theirs = decoded(conversation, &gathering.records)?;
    let KeptConversation { cid, peer_cid } = conversation;
    engine.take_in(io, cid, peer_cid, theirs).await?;
    Ok(KeptMessagesTaken::Merged { sha256 })
}

fn decoded(of: KeptConversation, records: &[KeptRecord]) -> Result<Records, String> {
    let [metadata, changed, pages @ ..] = records else {
        return Err("this is not a whole conversation".into());
    };
    if metadata.name != METADATA || changed.name != CHANGES {
        return Err("these are not a conversation's records".into());
    }
    let mut read = Records::default();
    if !metadata.value.is_empty() {
        let metadata = stored::decode_metadata(&metadata.value).map_err(|e| e.0)?;
        if (metadata.owner_cid, metadata.peer_cid) != (of.cid, of.peer_cid) {
            return Err("these are the records of another conversation".into());
        }
        read.metadata = Some(metadata);
    }
    if !changed.value.is_empty() {
        read.changes = changes::decode(&changed.value)?;
    }
    for page in pages.iter().filter(|page| !page.value.is_empty()) {
        read.pages
            .push(stored::decode_page(&page.value).map_err(|e| e.0)?);
    }
    Ok(read)
}
