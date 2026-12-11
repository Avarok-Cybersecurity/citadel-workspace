//! Once, on upgrade: messages an older agent's ILM let go of without delivering them.
//!
//! An older ILM dropped a message it could not deliver within a day, and one whose peer's
//! frontier ran past it, and the conversation kept showing it "sent". The current ILM never
//! lets go of a message before the peer acknowledges it, so this runs once per account: every
//! message of the account's still "sent" that its ILM no longer holds is handed to ILM again,
//! under its own id, and from then on ILM owns it. The marker makes it once; it is not a
//! resend loop. A copy the peer already has is recognised by id when it arrives (store.rs).

use super::engine::{store, to_peer, Engine};
use super::envelope::wire_bytes;
use super::io::ConversationIo;
use super::kv::KvResult;
use citadel_internal_service_types::{ConversationMessage, MessageStatus};
use citadel_sdk::logging::{info, warn};
use std::collections::HashSet;

pub(crate) fn requeue_marker(own: u64) -> String {
    format!("ilm_requeue_done_{own}")
}

/// A message of `own`'s that ILM was handed and whose delivery was never recorded.
pub(crate) fn awaits_delivery(m: &ConversationMessage, own: u64) -> bool {
    m.sender_cid == own
        && m.recipient_cid != own
        && m.status == MessageStatus::Sent
        && m.transfer_id.is_none()
}

impl Engine {
    /// Hands ILM again every message of `cid`'s awaiting delivery that is not in `held` (the
    /// chat ids ILM still queues for the account), unless this already ran. Returns how many.
    pub(crate) async fn requeue_once(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        held: &HashSet<String>,
    ) -> KvResult<usize> {
        let marker = requeue_marker(cid);
        if io.kv().get(&marker).await?.is_some() {
            return Ok(0);
        }
        let mut requeued = 0;
        for metadata in store(io, cid).list().await? {
            let peer = metadata.peer_cid;
            let _held = self.lock(cid, peer).await;
            for number in 0..=metadata.latest_page {
                let Some(page) = store(io, cid).load_page(peer, number).await? else {
                    continue;
                };
                for m in page.messages.iter().filter(|m| awaits_delivery(m, cid)) {
                    if held.contains(&m.id) {
                        continue;
                    }
                    match to_peer(io, cid, peer, wire_bytes(m)).await {
                        Ok(()) => requeued += 1,
                        Err(e) => {
                            warn!(target: "citadel", "[CONVERSATIONS] {cid}: {} could not be handed to ILM again: {e}", m.id);
                            store(io, cid)
                                .set_status(peer, &m.id, MessageStatus::Failed, Some(e))
                                .await?;
                        }
                    }
                }
            }
        }
        io.kv().set(&marker, b"1".to_vec()).await?;
        info!(target: "citadel", "[CONVERSATIONS] {cid}: handed {requeued} undelivered message(s) back to ILM");
        Ok(requeued)
    }

    /// At every start: hands ILM each message of `cid`'s still `Pending` that ILM does not hold
    /// (`held`, to which each is added). It was saved, and the agent ended -- a reload of the in-page agent, a crash, an
    /// update -- before handing it over (outbound.rs `send`: append, then transmit). Sent or
    /// failed is then recorded, so the sender never keeps a message nobody will send. A copy the
    /// peer already has is recognised by id when it arrives.
    pub(crate) async fn resume_pending(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        held: &mut HashSet<String>,
    ) -> KvResult<usize> {
        let mut resumed = 0;
        for metadata in store(io, cid).list().await? {
            let peer = metadata.peer_cid;
            let _held = self.lock(cid, peer).await;
            for number in 0..=metadata.latest_page {
                let Some(page) = store(io, cid).load_page(peer, number).await? else {
                    continue;
                };
                let left: Vec<ConversationMessage> = page
                    .messages
                    .into_iter()
                    .filter(|m| never_handed(m, cid) && !held.contains(&m.id))
                    .collect();
                for m in left {
                    held.insert(m.id.clone());
                    if let Err(e) = self.transmit(io, cid, peer, &m).await {
                        warn!(target: "citadel", "[CONVERSATIONS] {cid}: {} was saved but never sent, and could not be sent now: {e}", m.id);
                    }
                    resumed += 1;
                }
            }
        }
        if resumed > 0 {
            info!(target: "citadel", "[CONVERSATIONS] {cid}: sent {resumed} message(s) saved before the agent last ended");
        }
        Ok(resumed)
    }
}

/// A message of `own`'s saved but not yet handed to ILM.
fn never_handed(m: &ConversationMessage, own: u64) -> bool {
    m.sender_cid == own
        && m.recipient_cid != own
        && m.status == MessageStatus::Pending
        && m.transfer_id.is_none()
}
