//! What a connection's path cell holds for topology P3b: the stage order the pair agreed at its
//! key exchange (`kex_order`), whether a sideways move between Direct and TURN can be carried
//! out (`link::p2p::moves`), the move the selection driver asked for, a drain of the current
//! route, and whether the next attempt is for media.

use std::sync::atomic::{AtomicBool, Ordering};

use citadel_io::tokio::sync::Notify;
use citadel_io::Mutex;
use citadel_types::proto::{DrainReason, StageOrders};
use citadel_wire::udp_traversal::turn_relay::TurnRelayIdentity;

use super::p2p_move_ipv6::{Ipv6Moves, MoveAsk};
use super::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::link::reattach::v3::p2p::end::LinkEnd;
use crate::proto::link::reattach::v3::p2p::seed::ResumeSeed;
#[cfg(not(target_family = "wasm"))]
use citadel_types::proto::Family;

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
    orders: Mutex<Option<StageOrders>>,
    movable: AtomicBool,
    asked: Mutex<Option<MoveAsk>>,
    asked_changed: Notify,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    ipv6: Ipv6Moves,
    draining: Mutex<Option<(P2pPath, DrainReason)>>,
    media_attempt: AtomicBool,
    /// This end of the link's resumption, once both ends' offers were exchanged.
    resume: Mutex<Option<LinkEnd>>,
    /// Set once the offers' exchange ended, held or not (native: a browser offers nothing).
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    resume_settled: AtomicBool,
    #[cfg_attr(target_family = "wasm", allow(dead_code))]
    resume_settled_changed: Notify,
    /// Whether a tunnel wants VPN carried, which a route on a third party's relay is made again
    /// for (`vpn_want`).
    #[cfg_attr(all(target_family = "wasm", not(feature = "vpn")), expect(dead_code))]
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
    pub(crate) fn set_kex_terms(&self, terms: KexTerms) {
        *self.kex.lock() = terms;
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

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn take_ask(&self) -> Option<MoveAsk> {
        self.asked.lock().take()
    }

    #[cfg(not(target_family = "wasm"))]
    pub(crate) fn ipv6(&self) -> &Ipv6Moves {
        &self.ipv6
    }

    #[cfg_attr(all(target_family = "wasm", not(feature = "vpn")), expect(dead_code))]
    pub(crate) fn vpn_wants(&self) -> &super::vpn_want::VpnWants {
        &self.vpn
    }

    /// Resolves once a move is asked for, leaving it for [`Self::take_ask`].
    #[cfg(not(target_family = "wasm"))]
    pub(crate) async fn asked(&self) {
        loop {
            if self.asked.lock().is_some() {
                return;
            }
            self.asked_changed.notified().await;
        }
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

impl P2pPathCell {
    /// The stage order this connection's two ends agreed at their key exchange, from what each
    /// signed: `None` when either end predates it or either stage was unsigned (the connection
    /// then keeps the server-stamped order and makes no sideways moves).
    pub fn stage_orders(&self) -> Option<StageOrders> {
        self.move_slot().orders()
    }

    /// Whether this connection resumes by proof (reattach v3): both ends signed their key
    /// exchange, are at protocol 0.12.16 (`P2P_RESUME_SINCE`) or later, and exchanged their resumption offers. A new
    /// route then joins the live connection by one signed proof, relayed or direct.
    pub fn resumes_by_proof(&self) -> bool {
        self.move_slot().resume.lock().is_some()
    }

    /// How many new routes the peer has joined to this connection by proof: the index of the
    /// chain this end issued it. `None` when the connection does not resume by proof.
    pub fn routes_joined_by_proof(&self) -> Option<u64> {
        self.move_slot().resume.lock().as_ref()?.issued_current()
    }

    /// Takes the current P2P route out of service while it still works (a relay shutting down,
    /// a cap reached, a policy change): the selection moves each class off it, make-before-break,
    /// when a sideways move can be carried out. A drain of a path the route has already left is
    /// forgotten.
    pub fn drain(&self, reason: DrainReason) {
        let path = self.get();
        if path != P2pPath::ServerRelay {
            *self.move_slot().draining.lock() = Some((path, reason));
            self.select_slot().nudge();
        }
    }

    /// Drains whatever rides `relay`, by the name its application gave it: the current route,
    /// when this end allocated it on that relay ([`Self::drain`]), and the warm standby, which
    /// is then released rather than kept or promoted. `true` when either rode it. A relay this
    /// end did not allocate on is drained by the peer that did.
    pub fn drain_relay(&self, relay: &TurnRelayIdentity, reason: DrainReason) -> bool {
        let current = self.get() == P2pPath::Turn && self.relay().as_ref() == Some(relay);
        if current {
            self.drain(reason);
        }
        let standby = self.standby_slot().drain_if_on(relay, reason);
        current || standby
    }

    /// The path of the warm standby route, kept open and carrying nothing while a call holds
    /// the connection, if one is kept: a lost route is replaced by it at once.
    pub fn warm_standby(&self) -> Option<P2pPath> {
        self.standby_slot().leg()
    }
}
