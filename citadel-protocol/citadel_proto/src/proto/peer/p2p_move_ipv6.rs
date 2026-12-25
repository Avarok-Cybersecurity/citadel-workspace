//! What a connection's move slot holds for the IPv6 upgrade of a pair and its way back
//! (`link::p2p::family_move`, plan 18.4): whether both ends read the moves, the family of the
//! direct route carrying the connection, and the IPv6 hold the selection and the punches read.

use std::sync::atomic::AtomicBool;

use citadel_io::Mutex;
use citadel_types::proto::Family;

use super::p2p_path::P2pPath;

/// What a sideways move was asked for. A browser carries no moves, so it never reads one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(target_family = "wasm", allow(dead_code))]
pub(crate) enum MoveAsk {
    /// Onto this path.
    To(P2pPath),
    /// Onto a direct route punched over this family alone; asked only of a pair that
    /// `Ipv6Moves::both_read`.
    DirectOver(Family),
    /// Onto a TURN route made again on our relays alone, from one on a third party's
    /// (`link::p2p::relay_remake`); asked only of a pair both of whose ends say whose relays a
    /// route crosses.
    OurRelay,
}

/// A browser carries no moves: nothing reads or writes this there.
#[derive(Default)]
#[cfg_attr(target_family = "wasm", allow(dead_code))]
pub(crate) struct Ipv6Moves {
    both_read: AtomicBool,
    /// The pair's plan has a direct step.
    direct_planned: AtomicBool,
    /// It has one and both ends found an external IPv6 address.
    ipv6_on_both: AtomicBool,
    /// It has one and its IPv4 NATs can be punched: a stamped plan keeps
    /// its direct step whatever the NAT verdict, so the step alone does not say so.
    ipv4_punchable: AtomicBool,
    direct_family: Mutex<Option<Family>>,
    /// Published by the upgrade loop at each tick.
    ipv6_held: AtomicBool,
    /// The selection found the direct route over IPv6 below its floor; the loop takes it.
    breached: AtomicBool,
}

#[cfg(not(target_family = "wasm"))]
use std::sync::atomic::Ordering::{AcqRel, Acquire, Release};

#[cfg(not(target_family = "wasm"))]
impl Ipv6Moves {
    /// Set at launch: both ends are at `PEER_IPV6_MOVE_SINCE`.
    pub(crate) fn set_both_read(&self, both: bool) {
        self.both_read.store(both, Release);
    }

    pub(crate) fn both_read(&self) -> bool {
        self.both_read.load(Acquire)
    }

    /// Set when the pair's manager starts, from its plan and NAT verdict.
    pub(crate) fn set_plan(&self, direct_planned: bool, ipv4_punchable: bool, ipv6_on_both: bool) {
        self.direct_planned.store(direct_planned, Release);
        self.ipv4_punchable.store(ipv4_punchable, Release);
        self.ipv6_on_both.store(ipv6_on_both, Release);
    }

    pub(crate) fn ipv6_on_both(&self) -> bool {
        self.ipv6_on_both.load(Acquire)
    }

    pub(crate) fn direct_planned(&self) -> bool {
        self.direct_planned.load(Acquire)
    }

    pub(crate) fn ipv4_punchable(&self) -> bool {
        self.ipv4_punchable.load(Acquire)
    }

    /// A route became the connection's: `Some(family)` for a direct one, `None` otherwise.
    pub(crate) fn carried(&self, direct_family: Option<Family>) {
        *self.direct_family.lock() = direct_family;
    }

    /// The family of the direct route last made the connection's, if the last route was direct.
    pub(crate) fn direct_family(&self) -> Option<Family> {
        *self.direct_family.lock()
    }

    pub(crate) fn publish_hold(&self, held: bool) {
        self.ipv6_held.store(held, Release);
    }

    /// Whether the pair holds IPv6 back: every direct punch of it uses IPv4 alone.
    pub(crate) fn ipv6_held(&self) -> bool {
        self.ipv6_held.load(Acquire)
    }

    /// The selection is moving a direct route over IPv6 below its floor. `true` the first time
    /// since the loop last looked, with IPv6 not held: the route may try IPv4 before a relay.
    pub(crate) fn breach(&self) -> bool {
        !self.breached.swap(true, AcqRel) && !self.ipv6_held()
    }

    /// Takes the breach the selection reported, if any.
    pub(crate) fn take_breach(&self) -> bool {
        self.breached.swap(false, AcqRel)
    }
}

/// The selection moves the route on `from` to a relay. A direct route over IPv6 breached its
/// floor: the breach is reported for the hold, and the first time, with IPv6 not held, the pair
/// tries direct over IPv4 alone instead where its plan can punch IPv4 (plan 18.4). `true` when it
/// asked for that; a failure leaves the route where it is, and the next breach goes to the relay.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn ipv4_before_relay(slot: &super::p2p_move_slot::MoveSlot, from: P2pPath) -> bool {
    let ipv6 = slot.ipv6();
    if from != P2pPath::Direct || ipv6.direct_family() != Some(Family::V6) {
        return false;
    }
    if !(ipv6.breach() && ipv6.both_read() && ipv6.ipv4_punchable()) {
        return false;
    }
    log::info!(target: "citadel", "[PathSelect] The route on IPv6 breached its floor; trying direct over IPv4 before a relay");
    slot.ask_direct_over(Family::V4);
    true
}

#[cfg(all(test, not(target_family = "wasm")))]
#[path = "p2p_move_ipv6_tests.rs"]
mod tests;
