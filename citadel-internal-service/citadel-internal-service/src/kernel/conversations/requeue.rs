//! At each start of an account's ILM: the account's messages ILM should hold and does not.
//!
//! Two kinds, handed over in one pass per conversation, in the conversation's order, so the
//! peer hears them in that order, each once:
//! - Once, on upgrade: a message an older agent's ILM let go of without delivering it (it
//!   dropped one it could not deliver within a day, and one whose peer's frontier ran past it)
//!   and the conversation kept showing "sent". The current ILM never lets go of a message
//!   before the peer acknowledges it; the marker makes this part, and its read of every
//!   page, once.
//! - Every start: a message on the unsent list (unsent.rs), saved and never handed over
//!   because the agent ended between the two -- a reload of the in-page agent, a crash, an
//!   update. Sent or failed is then recorded.
//!
//! The list and pages are read without the conversation lock, so the reading never holds up
//! a send; each message is handed over under the lock, and only if its row still has the
//! status that was read (a send that finished meanwhile made it "sent", and ILM holds it).
//! A copy the peer already has is recognised by id when it arrives (store.rs).

use super::engine::{store, Engine};
use super::io::ConversationIo;
use super::kv::KvResult;
use super::unsent::{mark_handed, unsent};
use citadel_internal_service_types::{ConversationMessage, MessageStatus};
use citadel_sdk::logging::{info, warn};
use std::collections::HashSet;

pub(crate) fn requeue_marker(own: u64) -> String {
    format!("ilm_requeue_done_{own}")
}

/// A message of `own`'s, not a file, that ILM was handed and that is still marked "sent".
fn let_go(m: &ConversationMessage, own: u64) -> bool {
    m.sender_cid == own
        && m.recipient_cid != own
        && m.transfer_id.is_none()
        && m.status == MessageStatus::Sent
}

impl Engine {
    /// Hands ILM each message of `cid`'s due (above) and not in `held`, the chat ids ILM
    /// queues for the account. Returns how many.
    pub(crate) async fn hand_back(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        held: &HashSet<String>,
    ) -> KvResult<usize> {
        let marker = requeue_marker(cid);
        let upgrade = io.kv().get(&marker).await?.is_none();
        let mut handed = 0;
        for metadata in store(io, cid).list().await? {
            let peer = metadata.peer_cid;
            let mut due: Vec<(String, MessageStatus)> = Vec::new();
            if upgrade {
                for number in 0..=metadata.latest_page {
                    if let Some(page) = store(io, cid).load_page(peer, number).await? {
                        due.extend(
                            page.messages
                                .into_iter()
                                .filter(|m| let_go(m, cid))
                                .map(|m| (m.id, m.status)),
                        );
                    }
                }
            }
            for id in unsent(io.kv(), cid, peer).await? {
                due.push((id, MessageStatus::Pending));
            }
            if due.is_empty() {
                continue;
            }
            let _held = self.lock(cid, peer).await;
            for (id, status) in due {
                let row = store(io, cid).find(peer, &id).await?;
                let m = match row {
                    Some((_, page, index)) => page.messages[index].clone(),
                    None => {
                        mark_handed(io.kv(), cid, peer, &id).await?;
                        continue;
                    }
                };
                if m.status != status || held.contains(&id) {
                    if status == MessageStatus::Pending {
                        mark_handed(io.kv(), cid, peer, &id).await?;
                    }
                    continue;
                }
                if let Err(e) = self.transmit(io, cid, peer, &m).await {
                    warn!(target: "citadel", "[CONVERSATIONS] {cid}: {id} could not be handed to ILM again: {e}");
                }
                handed += 1;
            }
        }
        if upgrade {
            io.kv().set(&marker, b"1".to_vec()).await?;
        }
        if handed > 0 || upgrade {
            info!(target: "citadel", "[CONVERSATIONS] {cid}: handed {handed} undelivered message(s) back to ILM");
        }
        Ok(handed)
    }
}
