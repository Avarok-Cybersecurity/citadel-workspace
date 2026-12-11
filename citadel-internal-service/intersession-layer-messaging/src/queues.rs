//! How much the two queues may hold, how long an undelivered inbound row may
//! wait, and where an acknowledged outbound message is reported.
//!
//! An outbound message has no lifetime. It stays queued until the peer's ILM
//! acknowledges it: there was a TTL, and a message that outlived it was
//! dropped and the peer told to skip it, which a person saw as a message shown
//! sent that never arrived. The bound on the outbound queue is its caps, which
//! refuse a send at the door (`NetworkError::QueueFull`) where the caller can
//! say so, never a removal later where nobody is told.
//!
//! There is no `Default` here, on purpose, exactly as for `IlmOptions`: a cap
//! or a lifetime picked by this crate would be a silent decision about every
//! deployment. Each construction site states its values.

use crate::MessageMetadata;
use std::sync::Arc;
use std::time::Duration;

/// The bounds on both queues. Construct with [`QueueLimits::new`], which
/// refuses values that would make the queues unusable.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct QueueLimits {
    max_pending_per_peer: usize,
    max_pending_total: usize,
    inbound_ttl: Duration,
}

/// Why a [`QueueLimits`] was refused.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum QueueLimitsError {
    /// A cap of zero refuses every message.
    ZeroCap,
    /// The per-peer cap can never be reached past a smaller total.
    PerPeerAboveTotal,
    /// A zero lifetime drops every inbound row the moment it is queued.
    ZeroTtl,
}

impl QueueLimits {
    /// * `max_pending_per_peer` -- unacknowledged outbound messages one peer may
    ///   have queued before sends to it are refused.
    /// * `max_pending_total` -- the same across ALL peers, applied to the
    ///   outbound queue on send and to the inbound queue on arrival.
    /// * `inbound_ttl` -- how long an arrived row may wait undelivered. It is
    ///   unacknowledged, so the sender, which still holds it, sends it again.
    pub const fn new(
        max_pending_per_peer: usize,
        max_pending_total: usize,
        inbound_ttl: Duration,
    ) -> Result<Self, QueueLimitsError> {
        if max_pending_per_peer == 0 || max_pending_total == 0 {
            return Err(QueueLimitsError::ZeroCap);
        }
        if max_pending_per_peer > max_pending_total {
            return Err(QueueLimitsError::PerPeerAboveTotal);
        }
        if inbound_ttl.is_zero() {
            return Err(QueueLimitsError::ZeroTtl);
        }
        Ok(Self {
            max_pending_per_peer,
            max_pending_total,
            inbound_ttl,
        })
    }

    pub const fn max_pending_per_peer(&self) -> usize {
        self.max_pending_per_peer
    }

    pub const fn max_pending_total(&self) -> usize {
        self.max_pending_total
    }

    pub const fn inbound_ttl(&self) -> Duration {
        self.inbound_ttl
    }
}

/// Which cap refused a message.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum QueueLimitKind {
    PerPeer,
    Total,
}

/// Where delivered messages are reported: the only way the layer above learns
/// that a message reached its account (the second tick).
///
/// Called once per message, when the `DeliveryPolicy` first says it is
/// delivered, and BEFORE anything that depends on it is let go of. An `Err`
/// keeps it, and it is reported again on a later cycle, so a report that could
/// not be recorded is never lost. An implementation must therefore be
/// idempotent. A message sent to one device directly (`send_to`) is reported
/// when that device acknowledges it.
#[async_trait::async_trait]
pub trait AckReport<M: MessageMetadata>: Send + Sync {
    async fn delivered(&self, account: M::AccountId, messages: &[M]) -> Result<(), String>;
}

#[async_trait::async_trait]
impl<M: MessageMetadata + Clone> AckReport<M>
    for citadel_io::tokio::sync::mpsc::UnboundedSender<(M::AccountId, Vec<M>)>
{
    async fn delivered(&self, account: M::AccountId, messages: &[M]) -> Result<(), String> {
        self.send((account, messages.to_vec()))
            .map_err(|_| "nobody is listening for deliveries".to_string())
    }
}

/// The queue bounds, the delivery sink, who receives what and who numbers it,
/// passed together to `ILM::new`.
#[derive(Clone)]
pub struct Queues<M: MessageMetadata> {
    pub limits: QueueLimits,
    pub on_acknowledged: Arc<dyn AckReport<M>>,
    pub delivery: crate::delivery::Delivery<M>,
    /// The same one for every instance over one store.
    pub numbering: crate::Numbering,
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: Duration = Duration::from_secs(3600);

    #[test]
    fn sensible_limits_are_accepted() {
        let limits = QueueLimits::new(4, 16, HOUR).expect("valid");
        assert_eq!(limits.max_pending_per_peer(), 4);
        assert_eq!(limits.max_pending_total(), 16);
    }

    #[test]
    fn unusable_limits_are_refused() {
        assert_eq!(
            QueueLimits::new(0, 16, HOUR),
            Err(QueueLimitsError::ZeroCap)
        );
        assert_eq!(
            QueueLimits::new(32, 16, HOUR),
            Err(QueueLimitsError::PerPeerAboveTotal)
        );
        assert_eq!(
            QueueLimits::new(4, 16, Duration::ZERO),
            Err(QueueLimitsError::ZeroTtl)
        );
    }
}
