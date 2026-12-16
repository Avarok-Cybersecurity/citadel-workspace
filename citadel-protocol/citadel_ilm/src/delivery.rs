//! Who receives a message sent to an account, and when it counts as delivered.
//!
//! A message is addressed to an account, and every device of that account receives it, each over
//! its own per-device stream (ordered, acknowledged, persistent: the rest of this crate). So do
//! the sender's own other devices, as a copy of what was sent. Which devices an account has comes
//! from the layer above ([`DeviceDirectory`]); when a message counts as delivered is the
//! [`DeliveryPolicy`]'s; what a device new to an account receives is the [`JoinPolicy`].

use crate::MessageMetadata;
use std::collections::BTreeSet;
use std::sync::Arc;

/// The devices an account has, as the layer above knows them right now.
///
/// It must be the account's authoritative roster, not the devices this node happens to have
/// seen: a device missing from it never receives what is sent while it is missing (see
/// [`JoinPolicy`]). A device leaves it only when it is gone for good (removed or revoked), never
/// because it is offline: leaving withdraws everything still queued for it.
pub trait DeviceDirectory<M: MessageMetadata>: Send + Sync {
    /// `None` while the roster is not known: nothing is added or withdrawn on it.
    fn devices_of(&self, account: &M::AccountId) -> Option<BTreeSet<M::PeerId>>;
}

/// One device a message was queued for, and whether that device acknowledged it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(bound = "")]
pub struct Target<M: MessageMetadata> {
    pub device: M::PeerId,
    /// Its id in that device's stream.
    pub id: M::MessageId,
    pub acked: bool,
}

/// When a message counts as delivered to its account: the second tick. Judged over the
/// recipient's devices only; the sender's own copies never count.
pub trait DeliveryPolicy<M: MessageMetadata>: Send + Sync {
    fn delivered(&self, recipients: &[Target<M>]) -> bool;
}

/// Delivered once any device of the account has it: the person has the message. The default:
/// waiting for every device would leave a message read on the phone at one tick for as long as a
/// laptop stays shut. The rest of the account's devices still receive it ([`settled`]).
pub struct FirstDevice;

impl<M: MessageMetadata> DeliveryPolicy<M> for FirstDevice {
    fn delivered(&self, recipients: &[Target<M>]) -> bool {
        recipients.iter().any(|t| t.acked)
    }
}

/// Delivered once every device of the account the message was queued for has it.
pub struct EveryDevice;

impl<M: MessageMetadata> DeliveryPolicy<M> for EveryDevice {
    fn delivered(&self, recipients: &[Target<M>]) -> bool {
        !recipients.is_empty() && recipients.iter().all(|t| t.acked)
    }
}

/// Whether nothing is left to send: every device it was queued for has it, and the recipient has
/// at least one. Not a policy: settling earlier would lose a copy, later would keep one for ever.
/// A message with no recipient device yet waits for one.
pub fn settled<M: MessageMetadata>(recipients: &[Target<M>], own: &[Target<M>]) -> bool {
    !recipients.is_empty() && recipients.iter().chain(own).all(|t| t.acked)
}

/// What a device that joins an account's roster receives.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum JoinPolicy {
    /// Every message to the account that is still queued for any of its devices, in the order it
    /// was sent, then everything after. Not messages every device already had: ILM holds a queue,
    /// not a history, and replaying an account's history to a new device is history sync's job.
    /// A device that was offline is not new: its stream kept everything for it.
    PendingOnly,
}

/// The layer above's part in delivery, passed to `ILM::new` with the queues.
#[derive(Clone)]
pub struct Delivery<M: MessageMetadata> {
    pub directory: Arc<dyn DeviceDirectory<M>>,
    pub policy: Arc<dyn DeliveryPolicy<M>>,
    pub join: JoinPolicy,
}

#[cfg(all(test, feature = "testing"))]
mod tests {
    use super::*;
    use crate::testing::TestMessage;

    fn t(device: usize, acked: bool) -> Target<TestMessage> {
        Target {
            device,
            id: 0,
            acked,
        }
    }

    #[test]
    fn first_device_delivers_on_any_ack_every_device_on_all() {
        let some = [t(1, true), t(2, false)];
        assert!(DeliveryPolicy::<TestMessage>::delivered(
            &FirstDevice,
            &some
        ));
        assert!(!DeliveryPolicy::<TestMessage>::delivered(
            &EveryDevice,
            &some
        ));
        let all = [t(1, true), t(2, true)];
        assert!(DeliveryPolicy::<TestMessage>::delivered(&EveryDevice, &all));
        assert!(!DeliveryPolicy::<TestMessage>::delivered(&EveryDevice, &[]));
        assert!(!DeliveryPolicy::<TestMessage>::delivered(&FirstDevice, &[]));
    }

    #[test]
    fn settled_needs_a_recipient_and_every_copy() {
        assert!(!settled::<TestMessage>(&[], &[t(9, true)]));
        assert!(!settled(&[t(1, true)], &[t(9, false)]));
        assert!(settled(&[t(1, true)], &[t(9, true)]));
    }
}
