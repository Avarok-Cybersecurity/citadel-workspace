//! What a connection's path cell holds for topology P3b: the stage order the pair agreed at its
//! key exchange (`kex_order`), whether a sideways move between Direct and TURN can be carried
//! out (`link::p2p::moves`), the move the selection driver asked for, a drain of the current
//! route, and whether the next attempt is for media.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::Notify;
use citadel_io::Mutex;
use citadel_types::proto::{DrainReason, StageOrders};

use super::p2p_path::P2pPath;
use crate::proto::link::reattach::v3::p2p::end::LinkEnd;
use crate::proto::link::reattach::v3::p2p::seed::ResumeSeed;
use crate::proto::peer::kex_auth::PeerKexIdentity;

/// What each end proved at the key exchange: whether it signed its own stage, the order the
/// peer's signed stage asked for, and what this end resumes the link as, when both signed and the
/// peer is at reattach v3. Read once, by the launch, which agrees the order and offers resumption.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct KexTerms {
    pub(crate) own_signed: bool,
    pub(crate) peer: Option<StageOrders>,
    pub(crate) resume: Option<ResumeSeed>,
}

#[derive(Default)]
pub(crate) struct MoveSlot {
    kex: Mutex<KexTerms>,
    /// Who the link's key exchange proved the peer to be.
    peer_identity: Mutex<Option<PeerKexIdentity>>,
    orders: Mutex<Option<StageOrders>>,
    movable: AtomicBool,
    asked: Mutex<Option<P2pPath>>,
    asked_changed: Notify,
    /// A spare route was asked for (`link::p2p::moves`).
    #[cfg(not(target_family = "wasm"))]
    spare_asked: AtomicBool,
    draining: Mutex<Option<(P2pPath, DrainReason)>>,
    /// The path the last sideways move could not reach, until one is made.
    unreached: Mutex<Option<P2pPath>>,
    media_attempt: AtomicBool,
    /// Native only: a browser runs no link manager, so it moves no route.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) dead: super::p2p_dead_route::DeadRoute,
    restart: super::webrtc_path::restart_ask::RestartAsk,
    /// This end of the link's resumption, once both ends' offers were exchanged.
    resume: Mutex<Option<LinkEnd>>,
    /// Set once the offers' exchange ended, held or not (native: a browser offers nothing).
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    resume_settled: AtomicBool,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    resume_settled_changed: Notify,
}

// By hand: the browser's `Mutex` has no `Debug`.
impl std::fmt::Debug for MoveSlot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MoveSlot")
            .field("orders", &*self.orders.lock())
            .field("movable", &self.movable.load(Ordering::Acquire))
            .field("asked", &*self.asked.lock())
            .finish()
    }
}

impl MoveSlot {
    /// What asks a WebRTC pair to look for its peer again.
    pub(crate) fn restart(&self) -> &super::webrtc_path::restart_ask::RestartAsk {
        &self.restart
    }

    pub(crate) fn set_kex_terms(&self, terms: KexTerms) {
        *self.kex.lock() = terms;
    }

    pub(crate) fn set_peer_identity(&self, identity: PeerKexIdentity) {
        *self.peer_identity.lock() = Some(identity);
    }

    // Native only: a browser holds no parked link.
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    pub(crate) fn peer_identity(&self) -> Option<PeerKexIdentity> {
        self.peer_identity.lock().clone()
    }

    pub(crate) fn kex_terms(&self) -> KexTerms {
        *self.kex.lock()
    }

    pub(crate) fn set_orders(&self, orders: Option<StageOrders>) {
        *self.orders.lock() = orders;
    }

    pub(crate) fn orders(&self) -> Option<StageOrders> {
        *self.orders.lock()
    }

    /// `f` over this end's resumption, when the link resumes by proof.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn with_resumption<O>(&self, f: impl FnOnce(&mut LinkEnd) -> O) -> Option<O> {
        self.resume.lock().as_mut().map(f)
    }

    /// The offers' exchange ended: a route opened from now on knows whether it joins by proof.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn settle_resumption(&self) {
        self.resume_settled.store(true, Ordering::Release);
        self.resume_settled_changed.notify_waiters();
    }

    /// Waits for [`Self::settle_resumption`] when this end seeded a resumption: both ends seed
    /// alike, so neither joins a route by proof while the other cannot yet answer.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) async fn resumption_settled(&self) {
        if self.kex_terms().resume.is_none() {
            return;
        }
        loop {
            let changed = self.resume_settled_changed.notified();
            if self.resume_settled.load(Ordering::Acquire) {
                return;
            }
            changed.await;
        }
    }

    /// A managed pair's offers were exchanged (`reattach::v3::p2p::offer`).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn hold_resumption(&self, end: LinkEnd) {
        *self.resume.lock() = Some(end);
    }

    /// A managed pair that agreed an order carries moves from now on.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn enable_moves(&self) {
        self.movable.store(true, Ordering::Release);
    }

    /// Whether a relayed route stands in for a direct one that died. A browser finds none dead.
    pub(crate) fn stands_in_for_direct(&self) -> bool {
        #[cfg(not(target_family = "wasm"))]
        return self.dead.direct_died();
        #[cfg(target_family = "wasm")]
        false
    }

    pub(crate) fn can_move(&self) -> bool {
        self.movable.load(Ordering::Acquire)
    }

    /// Asks for the route to move to `to`; a later ask replaces one not yet taken.
    pub(crate) fn ask(&self, to: P2pPath) {
        *self.asked.lock() = Some(to);
        self.asked_changed.notify_one();
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_ask(&self) -> Option<P2pPath> {
        self.asked.lock().take()
    }

    /// Asks for a spare beside the route.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ask_spare(&self) {
        self.spare_asked.store(true, Ordering::Release);
        self.asked_changed.notify_one();
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_spare_ask(&self) -> bool {
        self.spare_asked.swap(false, Ordering::AcqRel)
    }

    /// Resolves once a move or a spare is asked for, leaving it to be taken.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) async fn asked(&self) {
        loop {
            if self.asked.lock().is_some() || self.spare_asked.load(Ordering::Acquire) {
                return;
            }
            self.asked_changed.notified().await;
        }
    }

    /// A sideways move to `to` ended, `moved` or not.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn move_ended(&self, to: P2pPath, moved: bool) {
        *self.unreached.lock() = (!moved).then_some(to);
    }

    /// Whether the last sideways move was to `path` and could not reach it.
    pub(crate) fn could_not_reach(&self, path: P2pPath) -> bool {
        *self.unreached.lock() == Some(path)
    }

    /// Why `path` is being drained, if it is the path a drain was asked for.
    pub(crate) fn draining(&self, path: P2pPath) -> Option<DrainReason> {
        self.draining
            .lock()
            .filter(|(drained, _)| *drained == path)
            .map(|(_, why)| why)
    }

    pub(crate) fn ask_media_attempt(&self) {
        self.media_attempt.store(true, Ordering::Release);
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_media_attempt(&self) -> bool {
        self.media_attempt.swap(false, Ordering::AcqRel)
    }
}

#[path = "p2p_path_moves.rs"]
mod path_moves;
