//! Telling the layer above what a change to the fan-out record delivered, with the record
//! released: the layer above may send while it takes a report, or wait on a lock of its own that
//! one of its sends holds while waiting on the record. Held across the report, either waited for
//! good (the account's ILM stopped, and the conversation with it).

use super::Book;
use crate::fanout::FanoutBook;
use crate::local_delivery::LocalDelivery;
use crate::{Backend, MessageMetadata, UnderlyingSessionTransport, ILM};
use serde::{Deserialize, Serialize};

impl<M, B, L, N> ILM<M, B, L, N>
where
    M: MessageMetadata + Clone + Send + Sync + Serialize + for<'de> Deserialize<'de> + 'static,
    B: Backend<M> + Send + Sync + 'static,
    L: LocalDelivery<M> + Send + Sync + 'static,
    N: UnderlyingSessionTransport<Message = M> + Send + Sync + 'static,
{
    /// Saves `next`, then reports every record it shows delivered, then marks those reported and
    /// drops the settled ones. A crash or a failed report between the two saves leaves a record
    /// delivered and unreported, which the next cycle's `reconcile_devices` reports. A record
    /// already being reported is left to that report (`reporting`). False when the first save
    /// failed.
    pub(super) async fn save_then_report(
        &self,
        mut guard: Book<'_, M>,
        mut next: FanoutBook<M>,
    ) -> bool {
        let to_report: Vec<_> = {
            let mut reporting = self.reporting.lock().unwrap_or_else(|e| e.into_inner());
            next.to_report(self.delivery.policy.as_ref())
                .into_iter()
                .filter(|(serial, ..)| reporting.insert(*serial))
                .collect()
        };
        let serials: Vec<u64> = to_report.iter().map(|(serial, ..)| *serial).collect();
        next.drop_settled();
        let saved = self.save(&mut guard, next).await;
        drop(guard);
        if let Err(e) = saved {
            self.no_longer_reporting(&serials);
            log::error!(target: "ism", "[ILM-FANOUT] the record could not be saved; done again next cycle: {e:?}");
            return false;
        }
        let mut reported = Vec::new();
        for (serial, account, message) in to_report {
            match self
                .on_acknowledged
                .delivered(account, std::slice::from_ref(&message))
                .await
            {
                Ok(()) => reported.push(serial),
                Err(e) => {
                    log::error!(target: "ism", "[ILM-FANOUT] could not report a delivery to account {account}; reported again next cycle: {e}")
                }
            }
        }
        self.mark_reported(&reported).await;
        self.no_longer_reporting(&serials);
        true
    }

    async fn mark_reported(&self, reported: &[u64]) {
        if reported.is_empty() {
            return;
        }
        let Ok(mut guard) = self.book().await else {
            log::error!(target: "ism", "[ILM-FANOUT] the record could not be read to mark reports; reported again next cycle");
            return;
        };
        let mut after = guard.clone().unwrap_or_default();
        reported.iter().for_each(|serial| after.reported(*serial));
        after.drop_settled();
        if let Err(e) = self.save(&mut guard, after).await {
            log::error!(target: "ism", "[ILM-FANOUT] reports could not be marked; reported again next cycle: {e:?}");
        }
    }

    /// `serials` are no longer being reported: a later cycle reports any still unreported.
    fn no_longer_reporting(&self, serials: &[u64]) {
        let mut reporting = self.reporting.lock().unwrap_or_else(|e| e.into_inner());
        for serial in serials {
            reporting.remove(serial);
        }
    }
}
