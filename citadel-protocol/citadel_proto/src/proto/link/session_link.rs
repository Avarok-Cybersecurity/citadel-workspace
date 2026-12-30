//! A session's side of the C2S stream swap (`super::swap`): where a server's reattach hands it a
//! new stream, how a client dials one, and the journal both ends resume from.

use super::journal::LinkLedger;
use super::path_record::PathRecord;
use super::reattach::frame::Preface;
use super::reattach::heal::HealDial;
use super::reattach::heal_schedule::HealWakes;
use super::reattach::v3::client::ClientResume;
use super::reattach::v3::zero_rtt::{PendingResume, Unanswered};
use super::server_look::ServerReach;
use super::swap_cut::MigrateHandoff;
use crate::proto::misc::dual_rwlock::DualRwLock;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::packet::HeaderObfuscator;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use citadel_io::tokio::sync::Notify;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;

/// A session's side of the swap: where a server's reattach hands it a new stream, how a client
/// dials one, and the attempt counter every reattach proof binds.
pub(crate) struct SessionLink<R: Ratchet, T: PlatformOps> {
    swaps: UnboundedSender<Swapped<T>>,
    /// Server side: the attempt whose stream was handed over last ([`SessionLink::offer`]).
    offered: citadel_io::Mutex<u64>,
    incoming: DualRwLock<Option<UnboundedReceiver<Swapped<T>>>>,
    attempts: AtomicU64,
    /// Client side: how the server was dialled, to dial it again the same way.
    dial: Option<HealDial>,
    /// Ends the stream the session runs on as though it dropped ([`SessionLink::repath`]).
    pub(super) repath: Notify,
    /// Client side: ends the wait before the next heal attempt (`reattach::heal_schedule`).
    wakes: HealWakes,
    /// Client side: whether the server is reached (`super::server_look`).
    pub(crate) reach: ServerReach,
    /// A managed session's journal and count (`super::journal`); `None` on a legacy node.
    ledger: Option<Arc<LinkLedger>>,
    /// Client side: the session's v3 resumption, once its server issued one (`reattach::v3`).
    resume: citadel_io::Mutex<Option<ClientResume>>,
    /// Client side: a resume written on the stream the session is handed next, its answer still
    /// to be read there (`reattach::v3::zero_rtt`).
    pending: citadel_io::Mutex<Option<PendingResume>>,
    /// Client side: a resume sent ahead that was not answered, for its heal to carry on from.
    unanswered: citadel_io::Mutex<Option<Unanswered>>,
    /// Client side: migrates whose new path was answered, for the running stream to move to.
    handoffs: UnboundedSender<MigrateHandoff<T>>,
    handoffs_rx: DualRwLock<Option<UnboundedReceiver<MigrateHandoff<T>>>>,
    /// Client side: a migrate is under way; server side: one was admitted and its path is on its
    /// way to the session (`super::merge`).
    migrating: Arc<AtomicBool>,
    /// The header obfuscator of the stream the session runs on: a migrated stream continues it.
    obfuscator: citadel_io::Mutex<Option<HeaderObfuscator>>,
    /// The ratchet a Migrate's attempt was answered under, for its cutover (`swap_cut`).
    migrate_ratchet: citadel_io::Mutex<Option<(u64, R)>>,
    /// Where the stream runs now, and how many times the client healed (`path_record`).
    path: PathRecord,
}

/// A stream the session moves to, and what was already read from it, to be read again first.
pub(crate) type Swapped<T> = (<T as citadel_io::ProtocolIO>::Stream, Option<Preface>);

impl<R: Ratchet, T: PlatformOps> SessionLink<R, T> {
    pub(crate) fn new(dial: Option<HealDial>, ledger: Option<LinkLedger>) -> Self {
        let (swaps, incoming) = unbounded_channel();
        let (handoffs, handoffs_rx) = unbounded_channel();
        Self {
            swaps,
            offered: citadel_io::Mutex::new(0),
            incoming: DualRwLock::from(Some(incoming)),
            attempts: AtomicU64::new(0),
            dial,
            repath: Notify::new(),
            wakes: HealWakes::default(),
            reach: ServerReach::default(),
            ledger: ledger.map(Arc::new),
            resume: citadel_io::Mutex::new(None),
            pending: citadel_io::Mutex::new(None),
            unanswered: citadel_io::Mutex::new(None),
            handoffs,
            handoffs_rx: DualRwLock::from(Some(handoffs_rx)),
            migrating: Arc::default(),
            obfuscator: citadel_io::Mutex::new(None),
            migrate_ratchet: citadel_io::Mutex::new(None),
            path: PathRecord::default(),
        }
    }

    /// Holds the ratchet `attempt`'s Migrate was answered under until its cutover takes it: a
    /// lookup by version then could miss, as the session's rekeys go on meanwhile.
    pub(crate) fn hold_migrate_ratchet(&self, attempt: u64, ratchet: R) {
        *self.migrate_ratchet.lock() = Some((attempt, ratchet));
    }

    /// The ratchet held for `attempt`, taken; `None` when none is held for that attempt.
    pub(super) fn take_migrate_ratchet(&self, attempt: u64) -> Option<R> {
        let mut held = self.migrate_ratchet.lock();
        match held.take() {
            Some((at, ratchet)) if at == attempt => Some(ratchet),
            other => {
                *held = other;
                None
            }
        }
    }

    /// Client side: hands the running stream a migrate's answered path. `false` once the session
    /// no longer runs.
    pub(crate) fn hand_off(&self, handoff: MigrateHandoff<T>) -> bool {
        self.handoffs.send(handoff).is_ok()
    }

    pub(super) fn take_handoffs(&self) -> Option<UnboundedReceiver<MigrateHandoff<T>>> {
        inner_mut!(self.handoffs_rx).take()
    }

    /// See the field: shared with the stream's reader.
    pub(crate) fn migrating(&self) -> &Arc<AtomicBool> {
        &self.migrating
    }

    /// The obfuscator a stream starts with: the last stream's, for a migrated one.
    pub(super) fn obfuscator(&self) -> citadel_io::MutexGuard<'_, Option<HeaderObfuscator>> {
        self.obfuscator.lock()
    }

    pub(crate) fn ledger(&self) -> Option<&LinkLedger> {
        self.ledger.as_deref()
    }

    /// The ledger, for a writer that runs on its own task.
    pub(crate) fn ledger_handle(&self) -> Option<Arc<LinkLedger>> {
        self.ledger.clone()
    }

    /// Server side: hands the session the stream its client's resume `attempt` came on, which
    /// first sends every frame after `resend_after` when it is given. `false` once the session no
    /// longer runs, or was handed a later attempt's: the tasks that serve two resumes may finish
    /// in either order, and the client left the earlier path.
    pub(crate) fn offer(
        &self,
        attempt: u64,
        stream: T::Stream,
        preface: Option<Preface>,
        resend_after: Option<u64>,
    ) -> bool {
        let mut offered = self.offered.lock();
        if attempt <= *offered {
            return false;
        }
        *offered = attempt;
        if let (Some(ledger), Some(received)) = (self.ledger.as_ref(), resend_after) {
            ledger.resend_after(received);
        }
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

    pub(crate) fn path(&self) -> &PathRecord {
        &self.path
    }

    pub(crate) fn wakes(&self) -> &HealWakes {
        &self.wakes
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
