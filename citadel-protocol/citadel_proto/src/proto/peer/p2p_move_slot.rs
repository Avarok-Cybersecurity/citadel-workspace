//! What a connection's path cell holds for topology P3b: the stage order the pair agreed at its
//! key exchange (`kex_order`), whether a sideways move between Direct and TURN can be carried
//! out (`link::p2p::moves`), the move the selection driver asked for, a drain of the current
//! route, and whether the next attempt is for media.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::Notify;
use citadel_io::Mutex;
use citadel_types::proto::{DrainReason, StageOrders};

pub(crate) use super::kex_terms::KexTerms;
use super::p2p_move_ipv6::{Ipv6Moves, MoveAsk};
use super::p2p_path::P2pPath;
use crate::proto::link::reattach::v3::p2p::end::LinkEnd;
use crate::proto::peer::kex_auth::PeerKexIdentity;
#[cfg(not(target_family = "wasm"))]
use citadel_types::proto::Family;

#[derive(Default)]
pub(crate) struct MoveSlot {
    kex: Mutex<KexTerms>,
    /// Who the link's key exchange proved the peer to be.
    peer_identity: Mutex<Option<PeerKexIdentity>>,
    orders: Mutex<Option<StageOrders>>,
    movable: AtomicBool,
    asked: Mutex<Option<MoveAsk>>,
    asked_changed: Notify,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    ipv6: Ipv6Moves,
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
    /// Whether a tunnel wants VPN carried, which a route on a third party's relay is made again
    /// for (`vpn_want`).
    vpn: super::vpn_want::VpnWants,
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
        self.ask_for(MoveAsk::To(to));
    }

    /// Asks for a direct route punched over `family` alone (`link::p2p::family_move`).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ask_direct_over(&self, family: Family) {
        self.ask_for(MoveAsk::DirectOver(family));
    }

    /// Asks for the TURN route to be made again on our relays alone (`link::p2p::relay_remake`).
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ask_our_relay(&self) {
        self.ask_for(MoveAsk::OurRelay);
    }

    fn ask_for(&self, ask: MoveAsk) {
        *self.asked.lock() = Some(ask);
        self.asked_changed.notify_one();
    }

    /// Whether `ask` is worth naming to the peer while the route is on `on`: only a `dead` route
    /// is left for another on the path it is on, and a volunteer's for another's that relays VPN
    /// (`link::p2p::relay_remake`), which only some pairs read.
    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn may_ask(&self, ask: MoveAsk, on: P2pPath, dead: bool) -> bool {
        let remade = on == P2pPath::PeerRelay && self.vpn.remake_read();
        dead || remade || ask != MoveAsk::To(on)
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_ask(&self) -> Option<MoveAsk> {
        self.asked.lock().take()
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ipv6(&self) -> &Ipv6Moves {
        &self.ipv6
    }

    pub(crate) fn vpn_wants(&self) -> &super::vpn_want::VpnWants {
        &self.vpn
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
