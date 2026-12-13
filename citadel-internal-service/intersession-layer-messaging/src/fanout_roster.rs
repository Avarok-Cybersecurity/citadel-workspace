//! Keeping an account's copies in step with its roster: a device that joined gets what is still
//! waiting for the account, one that left has its copies withdrawn (fanout_ilm.rs).

use crate::fanout::Change;
use crate::local_delivery::LocalDelivery;
use crate::{
    Backend, MessageMetadata, NetworkError, QueueLimitKind, UnderlyingSessionTransport, ILM,
};
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Queues copies for devices that joined an account and withdraws those of devices that left,
    /// then reports and settles what that changed.
    pub(crate) async fn reconcile_devices(&self) {
        let Ok(guard) = self.book().await else {
            return;
        };
        let Some(book) = guard
            .as_ref()
            .filter(|b| !b.records.is_empty() || !b.behind.devices.is_empty())
        else {
            return;
        };
        let local = self.network.local_id();
        let changes = book.plan(|a| self.delivery.directory.devices_of(a), local);
        let unreported = !book.to_report(self.delivery.policy.as_ref()).is_empty();
        if changes.is_empty() && !unreported && book.behind.devices.is_empty() {
            return;
        }
        let mut next = book.clone();
        for change in changes {
            match change {
                Change::Leave { serial, device, id } => {
                    if let Err(e) = self.backend.clear_message_outbound(device, id).await {
                        log::error!(target: "ism", "[ILM-FANOUT] {device} left; its copy msg_id={id} could not be withdrawn: {e:?}");
                        continue;
                    }
                    log::info!(target: "ism", "[ILM-FANOUT] {device} left its account's roster; its copy msg_id={id} is withdrawn");
                    next.left(serial, device);
                }
                // A device that is behind is owed what it missed (behind.rs), never joined to it.
                Change::Join { device, .. } if next.behind.is_behind(&device) => {}
                Change::Join { serial, device } => {
                    let Some(record) = next.record(serial) else {
                        continue;
                    };
                    let contents = record.message.contents().clone();
                    match self.enqueue(device, contents, None).await {
                        Ok(id) => next.joined(serial, device, id),
                        Err(NetworkError::QueueFull {
                            limit: QueueLimitKind::PerPeer,
                            ..
                        }) => {
                            log::warn!(target: "ism", "[ILM-FANOUT] {device} joined at its cap; it is behind and owed message #{serial}");
                            next.behind
                                .missed(device, serial, self.limits.max_pending_per_peer());
                        }
                        Err(e) => {
                            log::warn!(target: "ism", "[ILM-FANOUT] {device} joined; a copy could not be queued for it yet: {e:?}");
                            break;
                        }
                    }
                }
            }
        }
        // After the changes, which were planned while the device was behind: one caught up here
        // must not be joined again to what it was just repaid.
        self.catch_up(&mut next).await;
        self.save_then_report(guard, next).await;
    }
}
