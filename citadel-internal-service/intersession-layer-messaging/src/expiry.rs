//! Enforcing the inbound TTL.
//!
//! An expired inbound row was never delivered and so never acknowledged; it is
//! dropped and the sender, which still holds it, sends it again.
//!
//! There is no outbound TTL (queues.rs): a message the layer above was told is
//! queued stays queued until the peer acknowledges it.

use crate::backend::{QueueKind, Queued};
use crate::local_delivery::LocalDelivery;
use crate::{
    platform_sleep, platform_timestamp_millis, Backend, MessageMetadata,
    UnderlyingSessionTransport, ILM,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::Duration;

/// How often the queues are checked for expired rows while they hold any.
const EXPIRY_SWEEP_EVERY: Duration = Duration::from_millis(250);

fn by_peer<M: MessageMetadata>(
    rows: Vec<Queued<M>>,
    peer_of: impl Fn(&M) -> M::PeerId,
) -> HashMap<M::PeerId, Vec<Queued<M>>> {
    let mut grouped: HashMap<M::PeerId, Vec<Queued<M>>> = HashMap::new();
    for row in rows {
        grouped.entry(peer_of(&row.message)).or_default().push(row);
    }
    grouped
}

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// The sweep loop, for `spawn_background_tasks`. Reads the store only
    /// while the inbound queue may hold something, so an idle session costs
    /// nothing.
    pub(crate) async fn run_expiry_sweeps(&self) {
        while self.can_run() {
            platform_sleep(EXPIRY_SWEEP_EVERY).await;
            let now = platform_timestamp_millis();
            if self.inbound_may_have_work.load(Ordering::Relaxed) {
                self.expire_inbound(now).await;
            }
        }
    }

    pub(crate) async fn expire_inbound(&self, now_ms: u64) {
        let ttl_ms = self.limits.inbound_ttl().as_millis() as u64;
        let rows = match self.backend.get_queued(QueueKind::Inbound).await {
            Ok(rows) => rows,
            Err(e) => {
                log::error!(target: "ism", "[ILM-EXPIRY] could not read the inbound queue: {e:?}");
                return;
            }
        };
        for (peer, rows) in by_peer(rows, |m| m.source_id()) {
            let ids: Vec<M::MessageId> = rows
                .iter()
                .filter(|row| now_ms.saturating_sub(row.queued_at_ms) >= ttl_ms)
                .map(|row| row.message.message_id())
                .collect();
            if ids.is_empty() {
                continue;
            }
            if let Err(e) = self.backend.commit_inbound(peer, &ids, &[]).await {
                log::error!(target: "ism", "[ILM-EXPIRY] could not drop {} expired inbound message(s) from peer {peer}: {e:?}", ids.len());
                continue;
            }
            self.tracker.forget_receipts(peer, &ids);
            log::warn!(target: "ism", "[ILM-EXPIRY] dropped {} undelivered inbound message(s) from peer {peer} older than {ttl_ms}ms; unacknowledged, so the sender may send them again", ids.len());
        }
    }
}
