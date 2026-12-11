//! The queues and delivery a test gets unless it is about them.

use super::TEST_LIMITS;
use crate::delivery::{Delivery, DeviceDirectory, FirstDevice, JoinPolicy};
use crate::queues::{AckReport, Queues};
use crate::{MessageMetadata, Numbering};
use async_trait::async_trait;
use std::collections::BTreeSet;
use std::sync::Arc;

/// Logs every acknowledgement. A test about them passes its own sink instead.
struct LogAcks;

#[async_trait]
impl<M: MessageMetadata> AckReport<M> for LogAcks {
    async fn delivered(&self, account: M::AccountId, messages: &[M]) -> Result<(), String> {
        log::debug!(target: "ism", "[TEST] {} message(s) delivered to account {account}", messages.len());
        Ok(())
    }
}

/// No account's roster is known: only direct sends (`send_to`) are made. A test
/// about accounts brings its own `Roster`.
struct NoRoster;

impl<M: MessageMetadata> DeviceDirectory<M> for NoRoster {
    fn devices_of(&self, _: &M::AccountId) -> Option<BTreeSet<M::PeerId>> {
        None
    }
}

/// Delivery to `directory`'s devices, the default policies.
pub fn delivery_to<M: MessageMetadata>(directory: Arc<dyn DeviceDirectory<M>>) -> Delivery<M> {
    Delivery {
        directory,
        policy: Arc::new(FirstDevice),
        join: JoinPolicy::PendingOnly,
    }
}

/// `TEST_LIMITS` with deliveries logged and no roster.
pub fn test_queues<M: MessageMetadata>() -> Queues<M> {
    Queues {
        limits: TEST_LIMITS,
        on_acknowledged: Arc::new(LogAcks),
        delivery: delivery_to(Arc::new(NoRoster)),
        numbering: Numbering::default(),
    }
}
