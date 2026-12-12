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
//! - Once, under its own marker: a message left "pending" that way by an agent from before
//!   the list, which no list names. The first marker was set by 0.15.14 already, so this
//!   read of every page has a marker of its own. Each conversation read is recorded as it
//!   finishes (`pending_scan_progress`), so a read cut short goes on with the next one.
//!
//! A listed message ILM already holds (the agent ended before recording it) is recorded
//! "sent", which it is.
//!
//! The list and pages are read without the conversation lock, so the reading never holds up
//! a send; each message is handed over under the lock, and only if its row still has the
//! status that was read (a send that finished meanwhile made it "sent", and ILM holds it).
//! A copy the peer already has is recognised by id when it arrives (store.rs).

use super::engine::{store, Change, Engine};
use super::io::ConversationIo;
use super::kv::KvResult;
use super::unsent::{mark_handed, unsent};
use citadel_internal_service_types::{ConversationEventKind, ConversationMessage, MessageStatus};
use citadel_sdk::logging::{info, warn};
use std::collections::HashSet;

pub(crate) fn requeue_marker(own: u64) -> String {
    format!("ilm_requeue_done_{own}")
}

pub(crate) fn pending_scan_marker(own: u64) -> String {
    format!("ilm_pending_scan_done_{own}")
}

/// The peers whose conversations the read for pending rows has finished, until it all has.
pub(crate) fn pending_scan_progress(own: u64) -> String {
    format!("ilm_pending_scan_peers_{own}")
}

async fn scanned_peers(io: &dyn ConversationIo, own: u64) -> KvResult<Vec<u64>> {
    Ok(io
        .kv()
        .get(&pending_scan_progress(own))
        .await?
        .map(|v| {
            String::from_utf8_lossy(&v)
                .split(',')
                .filter_map(|p| p.parse().ok())
                .collect()
        })
        .unwrap_or_default())
}

/// Which kinds the one-time read of every page looks for, if it runs at all.
#[derive(Clone, Copy)]
struct Scan {
    sent: bool,
    pending: bool,
}

/// A message of `own`'s, not a file, the read of every page hands back.
fn found(m: &ConversationMessage, own: u64, scan: Scan) -> bool {
    m.sender_cid == own
        && m.recipient_cid != own
        && m.transfer_id.is_none()
        && ((scan.sent && m.status == MessageStatus::Sent)
            || (scan.pending && m.status == MessageStatus::Pending))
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
        let markers = [requeue_marker(cid), pending_scan_marker(cid)];
        let scan = Scan {
            sent: io.kv().get(&markers[0]).await?.is_none(),
            pending: io.kv().get(&markers[1]).await?.is_none(),
        };
        let upgrade = scan.sent || scan.pending;
        let mut scanned = if scan.pending {
            scanned_peers(io, cid).await?
        } else {
            Vec::new()
        };
        let mut handed = 0;
        for metadata in store(io, cid).list().await? {
            if self.look_overs.stopping(cid) {
                return Ok(handed);
            }
            let peer = metadata.peer_cid;
            let scan = Scan {
                pending: scan.pending && !scanned.contains(&peer),
                ..scan
            };
            handed += self
                .hand_back_to(io, cid, peer, metadata.latest_page, scan, held)
                .await?;
            if scan.pending {
                scanned.push(peer);
                let list: Vec<String> = scanned.iter().map(u64::to_string).collect();
                io.kv()
                    .set(&pending_scan_progress(cid), list.join(",").into_bytes())
                    .await?;
            }
        }
        if upgrade {
            for marker in &markers {
                io.kv().set(marker, b"1".to_vec()).await?;
            }
            io.kv().delete(&pending_scan_progress(cid)).await?;
        }
        if handed > 0 || upgrade {
            info!(target: "citadel", "[CONVERSATIONS] {cid}: handed {handed} undelivered message(s) back to ILM");
        }
        Ok(handed)
    }

    /// One conversation's part of `hand_back`: reads without the lock, hands over under it.
    async fn hand_back_to(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        latest_page: u32,
        scan: Scan,
        held: &HashSet<String>,
    ) -> KvResult<usize> {
        let mut handed = 0;
        {
            let mut due: Vec<(String, MessageStatus)> = Vec::new();
            if scan.sent || scan.pending {
                for number in 0..=latest_page {
                    if let Some(page) = store(io, cid).load_page(peer, number).await? {
                        due.extend(
                            page.messages
                                .into_iter()
                                .filter(|m| found(m, cid, scan))
                                .map(|m| (m.id, m.status)),
                        );
                    }
                }
            }
            for id in unsent(io.kv(), cid, peer).await? {
                if !due.iter().any(|(d, _)| *d == id) {
                    due.push((id, MessageStatus::Pending));
                }
            }
            if due.is_empty() {
                return Ok(0);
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
                    if m.status == MessageStatus::Pending && held.contains(&id) {
                        self.record_sent(io, cid, peer, &id).await?;
                    }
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
        Ok(handed)
    }

    /// `id`, pending, is held by ILM: it was handed over and the agent ended before recording it.
    async fn record_sent(
        &self,
        io: &dyn ConversationIo,
        cid: u64,
        peer: u64,
        id: &str,
    ) -> KvResult<()> {
        let updated = store(io, cid)
            .set_status(peer, id, MessageStatus::Sent, None)
            .await?;
        if let Some(m) = updated {
            self.announce(
                io,
                cid,
                peer,
                Change::message(ConversationEventKind::Updated, m),
            )
            .await;
        }
        Ok(())
    }
}
