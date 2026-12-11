//! Sending to an account: one copy per device stream, the record that ties them together, and
//! keeping both in step with the account's roster (delivery.rs, fanout.rs).
//!
//! The record is written to the store whole on every change (`FANOUTS_KEY`), and every change is
//! made to a copy that replaces the record only once saved, so the store never holds a record the
//! queues contradict for longer than a crash between the two writes. Such a crash leaves at worst
//! a copy queued twice (store.rs dedupes it for display), never a copy missing.

use crate::fanout::{Change, FanoutBook};
use crate::local_delivery::LocalDelivery;
use crate::{
    Backend, BackendError, MessageMetadata, NetworkError, UnderlyingSessionTransport, ILM,
};
use citadel_io::tokio::sync::MutexGuard;
use serde::{Deserialize, Serialize};

const FANOUTS_KEY: &str = "ilm_fanouts";

type Book<'a, M> = MutexGuard<'a, Option<FanoutBook<M>>>;

#[path = "fanout_report.rs"]
mod report;

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    async fn book(&self) -> Result<Book<'_, M>, BackendError<M>> {
        let mut guard = self.fanouts.lock().await;
        if guard.is_none() {
            let stored = self.backend.load_value(FANOUTS_KEY).await?;
            let book = match stored {
                Some(bytes) => bincode2::deserialize(&bytes)
                    .map_err(|e| BackendError::StorageError(format!("the fan-out record: {e}")))?,
                None => FanoutBook::default(),
            };
            *guard = Some(book);
        }
        Ok(guard)
    }

    async fn save(
        &self,
        guard: &mut Book<'_, M>,
        next: FanoutBook<M>,
    ) -> Result<(), BackendError<M>> {
        let bytes = bincode2::serialize(&next)
            .map_err(|e| BackendError::StorageError(format!("the fan-out record: {e}")))?;
        self.backend.store_value(FANOUTS_KEY, &bytes).await?;
        **guard = Some(next);
        Ok(())
    }

    /// Sends `contents` to every device of `account`, and a copy to this node's account's other
    /// devices. Refused as a whole, with nothing queued, when any copy is refused (a cap).
    /// `hint` says what the contents are, so a copy may be compressed (`send_to_with_hint`).
    /// Accepted with no copy queued when the account's roster is not known yet: its devices
    /// receive it as they appear (`JoinPolicy`).
    pub async fn send_to_account(
        &self,
        account: M::AccountId,
        contents: impl Into<M::Contents>,
        hint: Option<crate::CompressionHint>,
    ) -> Result<(), NetworkError<M>> {
        let contents: M::Contents = contents.into();
        let local = self.network.local_id();
        let mut guard = self.book().await.map_err(NetworkError::BackendError)?;
        let mut next = guard.clone().unwrap_or_default();
        let template = M::construct_from_parts(
            local,
            M::PeerId::default(),
            M::MessageId::default(),
            contents.clone(),
        );
        let serial = next.open(account, template, Vec::new());
        let devices: Vec<M::PeerId> = next
            .plan(|a| self.delivery.directory.devices_of(a), local)
            .into_iter()
            .filter_map(|c| match c {
                Change::Join { serial: s, device } if s == serial => Some(device),
                _ => None,
            })
            .collect();
        let mut queued = Vec::new();
        for device in devices {
            match self.enqueue(device, contents.clone(), hint).await {
                Ok(id) => {
                    next.joined(serial, device, id);
                    queued.push((device, id));
                }
                Err(err) => {
                    self.withdraw(&queued).await;
                    return Err(err);
                }
            }
        }
        if let Err(err) = self.save(&mut guard, next).await {
            self.withdraw(&queued).await;
            return Err(NetworkError::BackendError(err));
        }
        Ok(())
    }

    async fn withdraw(&self, copies: &[(M::PeerId, M::MessageId)]) {
        for (device, id) in copies {
            if let Err(e) = self.backend.clear_message_outbound(*device, *id).await {
                log::error!(target: "ism", "[ILM-FANOUT] could not withdraw msg_id={id} for {device}: {e:?}");
            }
            if let Err(e) = self.tracker.release_unused_id(*device, *id).await {
                log::warn!(target: "ism", "[ILM-FANOUT] could not give id {id} back for {device}: {e:?}");
            }
        }
    }

    /// Marks `ids` acknowledged by `device` and reports what that delivered. Returns the ids no
    /// record holds, or `None` when nothing may be let go of yet.
    pub(crate) async fn fanout_acknowledged(
        &self,
        device: M::PeerId,
        ids: &[M::MessageId],
    ) -> Option<Vec<M::MessageId>> {
        let guard = match self.book().await {
            Ok(guard) => guard,
            Err(e) => {
                log::error!(target: "ism", "[ILM-FANOUT] the record could not be read; acknowledged copies kept: {e:?}");
                return None;
            }
        };
        let mut next = guard.clone().unwrap_or_default();
        let unrecorded = next.acknowledge(device, ids);
        if unrecorded.len() == ids.len() {
            return Some(unrecorded);
        }
        self.save_then_report(guard, next)
            .await
            .then_some(unrecorded)
    }

    /// Queues copies for devices that joined an account and withdraws those of devices that left,
    /// then reports and settles what that changed.
    pub(crate) async fn reconcile_devices(&self) {
        let Ok(guard) = self.book().await else {
            return;
        };
        let Some(book) = guard.as_ref().filter(|b| !b.records.is_empty()) else {
            return;
        };
        let local = self.network.local_id();
        let changes = book.plan(|a| self.delivery.directory.devices_of(a), local);
        let unreported = !book.to_report(self.delivery.policy.as_ref()).is_empty();
        if changes.is_empty() && !unreported {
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
                Change::Join { serial, device } => {
                    let Some(record) = next.record(serial) else {
                        continue;
                    };
                    let contents = record.message.contents().clone();
                    match self.enqueue(device, contents, None).await {
                        Ok(id) => next.joined(serial, device, id),
                        Err(e) => {
                            log::warn!(target: "ism", "[ILM-FANOUT] {device} joined; a copy could not be queued for it yet: {e:?}");
                            break;
                        }
                    }
                }
            }
        }
        self.save_then_report(guard, next).await;
    }

    pub(crate) async fn fanout_renumbered(
        &self,
        device: M::PeerId,
        old: M::MessageId,
        new: M::MessageId,
    ) {
        let Ok(mut guard) = self.book().await else {
            log::error!(target: "ism", "[ILM-FANOUT] the record could not be read to follow msg_id={old} to {new} for {device}");
            return;
        };
        let mut next = guard.clone().unwrap_or_default();
        next.renumbered(device, old, new);
        if let Err(e) = self.save(&mut guard, next).await {
            log::error!(target: "ism", "[ILM-FANOUT] could not record msg_id={old} as {new} for {device}: {e:?}");
        }
    }
}
