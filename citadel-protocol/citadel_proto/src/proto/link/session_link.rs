//! A session's side of the C2S stream swap (`super::swap`): where a server's reattach hands it a
//! new stream, how a client dials one, and the journal both ends resume from.

use super::journal::LinkLedger;
use super::reattach::frame::Preface;
use super::reattach::heal::HealDial;
use super::reattach::v3::client::ClientResume;
use super::reattach::v3::zero_rtt::{PendingResume, Unanswered};
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use citadel_io::tokio::sync::Notify;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

/// A session's side of the swap: where a server's reattach hands it a new stream, how a client
/// dials one, and the attempt counter every reattach proof binds.
pub(crate) struct SessionLink<T: PlatformOps> {
    swaps: UnboundedSender<Swapped<T>>,
    incoming: DualRwLock<Option<UnboundedReceiver<Swapped<T>>>>,
    attempts: AtomicU64,
    /// Client side: how the server was dialled, to dial it again the same way.
    dial: Option<HealDial>,
    /// Ends the stream the session runs on as though it dropped ([`SessionLink::repath`]).
    pub(super) repath: Notify,
    /// A managed session's journal and count (`super::journal`); `None` on a legacy node.
    ledger: Option<Arc<LinkLedger>>,
    /// Client side: the session's v3 resumption, once its server issued one (`reattach::v3`).
    resume: citadel_io::Mutex<Option<ClientResume>>,
    /// Client side: a resume written on the stream the session is handed next, its answer still
    /// to be read there (`reattach::v3::zero_rtt`).
    pending: citadel_io::Mutex<Option<PendingResume>>,
    /// Client side: a resume sent ahead that was not answered, for its heal to carry on from.
    unanswered: citadel_io::Mutex<Option<Unanswered>>,
}

/// A stream the session moves to, and what was already read from it, to be read again first.
pub(crate) type Swapped<T> = (<T as citadel_io::ProtocolIO>::Stream, Option<Preface>);

impl<T: PlatformOps> SessionLink<T> {
    pub(crate) fn new(dial: Option<HealDial>, ledger: Option<LinkLedger>) -> Self {
        let (swaps, incoming) = unbounded_channel();
        Self {
            swaps,
            incoming: DualRwLock::from(Some(incoming)),
            attempts: AtomicU64::new(0),
            dial,
            repath: Notify::new(),
            ledger: ledger.map(Arc::new),
            resume: citadel_io::Mutex::new(None),
            pending: citadel_io::Mutex::new(None),
            unanswered: citadel_io::Mutex::new(None),
        }
    }

    pub(crate) fn ledger(&self) -> Option<&LinkLedger> {
        self.ledger.as_deref()
    }

    /// The ledger, for a writer that runs on its own task.
    pub(crate) fn ledger_handle(&self) -> Option<Arc<LinkLedger>> {
        self.ledger.clone()
    }

    /// Server side: hands the session the stream its client reattached over. `false` once the
    /// session no longer runs.
    pub(crate) fn offer(&self, stream: T::Stream, preface: Option<Preface>) -> bool {
        self.swaps.send((stream, preface)).is_ok()
    }

    /// Client side: a resume sent ahead whose answer failed, for the next heal to carry on from.
    pub(crate) fn unanswered(&self) -> citadel_io::MutexGuard<'_, Option<Unanswered>> {
        self.unanswered.lock()
    }

    /// Client side: the resume whose answer the next stream reads first.
    pub(crate) fn pending(&self) -> citadel_io::MutexGuard<'_, Option<PendingResume>> {
        self.pending.lock()
    }

    /// The next attempt number a reattach proof binds: strictly increasing for the session.
    pub(crate) fn next_attempt(&self) -> u64 {
        self.attempts.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Ends the stream the session runs on now, as a dropped one ends: for a path found dead that
    /// neither end has heard end. A session between streams (healing) has none to end.
    pub(crate) fn repath(&self) {
        self.repath.notify_waiters();
    }

    pub(crate) fn dial(&self) -> Option<&HealDial> {
        self.dial.as_ref()
    }

    /// The session's v3 resumption, to resume by or to advance.
    pub(crate) fn resume(&self) -> citadel_io::MutexGuard<'_, Option<ClientResume>> {
        self.resume.lock()
    }

    pub(super) fn take_incoming(&self) -> Option<UnboundedReceiver<Swapped<T>>> {
        inner_mut!(self.incoming).take()
    }
}
