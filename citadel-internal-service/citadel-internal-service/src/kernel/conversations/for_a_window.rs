//! A frame only a window can act on: handed to the windows attached now, or kept for the first
//! one that attaches (window_inbox.rs), and in either case taken, so ILM goes on with the frames
//! behind it.

use super::engine::Engine;
use super::io::ConversationIo;
use super::window_inbox::{self, Evicted, Index, Kept, LetGo, WINDOW_INBOX_LIMITS};
use citadel_internal_service_types::{InternalServiceResponse, MessageNotification};
use citadel_sdk::logging::{info, warn};

fn notification(cid: u64, peer: u64, kept: Kept) -> InternalServiceResponse {
    InternalServiceResponse::MessageNotification(MessageNotification {
        message: kept.message,
        cid,
        peer_cid: peer,
        request_id: kept.request_id,
    })
}

fn now(io: &dyn ConversationIo) -> u64 {
    io.now_ms().max(0.0) as u64
}

fn report(cid: u64, evicted: &[Evicted]) {
    for Evicted { entry, why } in evicted {
        let reason = match why {
            LetGo::Expired => "it waited longer than a window may be waited for",
            LetGo::PeerBytes => "this peer's frames waiting for a window were over their size",
            LetGo::PeerFrames => "this peer's frames waiting for a window were over their number",
            LetGo::AccountBytes => "the frames waiting for a window were over their size",
            LetGo::TooLarge => "it is larger than a window may be kept",
        };
        warn!(target: "citadel", "[WINDOW-INBOX] {cid}: a frame from {} ({} bytes) was let go before any window took it: {reason}", entry.peer, entry.bytes);
    }
}

impl Engine {
    /// Hands `n` to the windows of its account, after anything that waited for one; with no
    /// window attached, keeps it. `false` only when the account's records could not be read or
    /// written: ILM then delivers it again.
    pub(crate) async fn for_a_window(
        &self,
        io: &dyn ConversationIo,
        n: MessageNotification,
    ) -> bool {
        let cid = n.cid;
        let _alone = self.inbox.lock().await;
        match self.hand_waiting(io, cid).await {
            Ok(true) => {
                let response = InternalServiceResponse::MessageNotification(n.clone());
                if io.publish(cid, response) > 0 {
                    return true;
                }
            }
            Ok(false) => {}
            Err(e) => {
                warn!(target: "citadel", "[WINDOW-INBOX] {cid}: what waits for a window could not be read: {e}; ILM will deliver it again");
                return false;
            }
        }
        match self.keep_for_a_window(io, n).await {
            Ok(()) => true,
            Err(e) => {
                warn!(target: "citadel", "[WINDOW-INBOX] {cid}: a frame for a window could not be kept: {e}; ILM will deliver it again");
                false
            }
        }
    }

    /// A window has just taken up `cid`: it gets what waited, in the order it came. Read from
    /// the records whatever the agent believes, since a hand-over may have brought some.
    pub(crate) async fn window_attached(&self, io: &dyn ConversationIo, cid: u64) {
        let _alone = self.inbox.lock().await;
        let _ = self.inbox_empty.lock().remove(&cid);
        if let Err(e) = self.hand_waiting(io, cid).await {
            warn!(target: "citadel", "[WINDOW-INBOX] {cid}: what waits for a window could not be handed to it: {e}");
        }
    }

    /// Hands every waiting frame to the windows, oldest first, until none takes one. Whether
    /// nothing waits any more. The caller holds `inbox`.
    async fn hand_waiting(&self, io: &dyn ConversationIo, cid: u64) -> Result<bool, String> {
        if self.inbox_empty.lock().contains(&cid) {
            return Ok(true);
        }
        let kv = io.account_kv(cid);
        let mut index = window_inbox::load_index(kv.as_ref()).await?;
        let expired = index.expire(now(io), &WINDOW_INBOX_LIMITS);
        report(cid, &expired);
        let mut removed: Vec<u64> = expired.iter().map(|e| e.entry.seq).collect();
        let mut handed = 0;
        while let Some(entry) = index.entries.first().copied() {
            match window_inbox::load_frame(kv.as_ref(), entry.seq).await? {
                Some(kept) => {
                    if io.publish(cid, notification(cid, entry.peer, kept)) == 0 {
                        break;
                    }
                    handed += 1;
                }
                None => {
                    warn!(target: "citadel", "[WINDOW-INBOX] {cid}: frame {} from {} is named but not stored; stepped over", entry.seq, entry.peer);
                }
            }
            removed.push(entry.seq);
            let _ = index.entries.remove(0);
        }
        if !removed.is_empty() {
            window_inbox::write(kv.as_ref(), &index, None, &removed).await?;
        }
        if handed > 0 {
            info!(target: "citadel", "[WINDOW-INBOX] {cid}: {handed} frame(s) that waited for a window handed to one");
        }
        let empty = index.entries.is_empty();
        if empty {
            let _ = self.inbox_empty.lock().insert(cid);
        }
        Ok(empty)
    }

    async fn keep_for_a_window(
        &self,
        io: &dyn ConversationIo,
        n: MessageNotification,
    ) -> Result<(), String> {
        let (cid, peer) = (n.cid, n.peer_cid);
        let kv = io.account_kv(cid);
        let mut index: Index = window_inbox::load_index(kv.as_ref()).await?;
        let mut evicted = index.expire(now(io), &WINDOW_INBOX_LIMITS);
        let bytes = n.message.len() as u64;
        let kept = Kept {
            request_id: n.request_id,
            message: n.message,
        };
        let added = match index.admit(peer, bytes, now(io), &WINDOW_INBOX_LIMITS) {
            Ok((seq, more)) => {
                evicted.extend(more);
                Some(seq)
            }
            Err(why) => {
                let entry = window_inbox::Entry {
                    seq: 0,
                    peer,
                    bytes,
                    at_ms: now(io),
                };
                report(cid, &[Evicted { entry, why }]);
                None
            }
        };
        report(cid, &evicted);
        let removed: Vec<u64> = evicted.iter().map(|e| e.entry.seq).collect();
        if added.is_none() && removed.is_empty() {
            return Ok(());
        }
        let _ = self.inbox_empty.lock().remove(&cid);
        let added = added.map(|seq| (seq, &kept));
        window_inbox::write(kv.as_ref(), &index, added, &removed).await?;
        if added.is_some() {
            info!(target: "citadel", "[WINDOW-INBOX] {cid}: a frame from {peer} kept until a window attaches ({} waiting)", index.entries.len());
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "for_a_window_tests.rs"]
mod tests;
