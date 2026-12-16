//! What a connection does over time: the layers above a single connection, each opted into by
//! supplying its policy. "None" is the absence of the layer's type, never a default value.
//!
//! The ones that keep a sequence ([`Resumable`], [`Migratable`], [`Durable`]) require the
//! sequence guarantees at the scope they promise, so a layer cannot claim one without having
//! lifted ([`crate::guarantees!`]'s `lift`) what it holds.
//!
//! Policies are pure: every function answers from its arguments and the policy's own values,
//! does no I/O, and has no default body.

use super::markers::{AtMostOnce, Ordered, Reliable};
use super::scope::{Durable as DurableScope, Process};
use core::cmp::Ordering;
use core::time::Duration;

// ---- Layers ---------------------------------------------------------------------------------------

/// The logical connection survives the death of its carrier: the frames are resent on a new
/// one, with no loss, duplicate or reorder (the C2S link journal and reattach, today).
pub trait Resumable: Ordered<Process> + Reliable<Process> + AtMostOnce<Process> {
    type Resume: ResumePolicy;
    fn resume_policy(&self) -> &Self::Resume;
}

/// The connection moves to another route while alive and keeps every sequence guarantee
/// (make-before-break).
pub trait Migratable: Ordered<Process> + Reliable<Process> + AtMostOnce<Process> {
    type Migration: MigrationPolicy;
    fn migration_policy(&self) -> &Self::Migration;
}

/// Chooses among candidate routes.
pub trait RouteSelecting {
    type Routing: RoutePolicy;
    fn route_policy(&self) -> &Self::Routing;
}

/// Failure of the current carrier is detected within a bound the policy states.
pub trait LivenessBounded {
    type Liveness: LivenessPolicy;
    fn liveness_policy(&self) -> &Self::Liveness;
}

/// Delivery across restarts of either end, either of which may be offline: a write-ahead log
/// (ILM). It sits over a [`Process`]-scoped layer, not over a bare connection: ILM > X > T.
pub trait Durable:
    Ordered<DurableScope> + Reliable<DurableScope> + AtMostOnce<DurableScope>
{
    type Delivery: DeliveryPolicy;
    fn delivery_policy(&self) -> &Self::Delivery;
}

/// A sleeping recipient of a [`Durable`] layer can be woken.
pub trait Wakeable: Durable {
    type Wake: WakePolicy;
    fn wake_policy(&self) -> &Self::Wake;
}

// ---- Policies -------------------------------------------------------------------------------------

/// The wait before retry `attempt` (0-based); `None` gives up.
pub trait Backoff {
    fn delay(&self, attempt: u32) -> Option<Duration>;
}

pub trait ResumePolicy {
    /// How long the far end holds a session whose carrier died.
    fn grace(&self) -> Duration;
    /// The most frames kept for a resend. A journal's bound must fit the replay window it
    /// resends into: see [`super::assert_journal_fits`].
    fn journal_frames(&self) -> u64;
    /// The most bytes kept for a resend.
    fn journal_bytes(&self) -> u64;
    type Retry: Backoff;
    fn retry(&self) -> &Self::Retry;
}

/// What a migrating layer does when its route is lost without warning.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UnplannedLoss {
    /// End the connection and report why.
    End,
    /// Carry on over another route.
    Reroute,
}

pub trait MigrationPolicy {
    /// How long the old route is drained after the new one carries traffic.
    fn drain_deadline(&self) -> Duration;
    fn on_unplanned_loss(&self) -> UnplannedLoss;
}

pub trait RoutePolicy {
    /// What is known of one candidate route.
    type Observation;
    /// How `a` ranks against `b`; `Ordering::Greater` prefers `a`.
    fn rank(&self, a: &Self::Observation, b: &Self::Observation) -> Ordering;
    /// Whether to leave `current` for `best`.
    fn should_switch(&self, current: &Self::Observation, best: &Self::Observation) -> bool;
}

pub trait LivenessPolicy {
    fn probe_every(&self) -> Duration;
    /// Silence for this long ends the carrier.
    fn dead_after(&self) -> Duration;
}

/// When a message counts as delivered to a recipient with several devices.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quorum {
    FirstDevice,
    EveryDevice,
}

pub trait DeliveryPolicy {
    fn delivered_when(&self) -> Quorum;
    /// How long an undelivered message is kept; `None` keeps it until delivered.
    fn ttl(&self) -> Option<Duration>;
    /// The most messages queued for one recipient.
    fn max_queued(&self) -> u64;
}

pub trait WakePolicy {
    /// How long a message waits unacknowledged before its recipient is woken.
    fn wake_after(&self) -> Duration;
    /// The most wakes sent for one batch of messages.
    fn wakes_per_batch(&self) -> u32;
}
