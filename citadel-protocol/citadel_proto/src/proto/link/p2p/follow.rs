//! Leaving a peer route that no longer carries what this end sends, at once rather than when the
//! route's own idle limit notices (`citadel_wire::quic_liveness`).
//!
//! A route is suspected when the OS would now send its packets from another address
//! (`citadel_wire::foothold`), so a change that concerns another interface costs nothing. A
//! suspected route is then asked, not judged: a QUIC client that moved to the new address, or an
//! old interface that still works, may well carry on. Its peer acknowledges what it receives, so
//! a route whose packets go unacknowledged ([`UNANSWERED`] of them, past the time an answer
//! takes) is dead for what this end sends. The packets are the route's own: a call's media, or
//! on a quiet route its keep-alives.
//!
//! The address stays and the network stops passing the route's packets, as when it begins to
//! block UDP: nothing here is told. So a route under a call is dead, too, once its packets have
//! gone unanswered for [`CALL_PATIENCE`], a pause in the call already heard. Without a call a
//! route is left to its idle limit: a short break costs nobody anything. Where a standby is kept
//! warm the call goes on over it at once: ending the dead route is what promotes it (`standby`).
//!
//! This end stood still, as a computer that slept: what it hears on waking says little. An answer
//! that lay waiting measures a round trip as long as the sleep, and the route's idle limit grows
//! with that estimate, past a minute after half a minute's sleep. So the route is asked then, too,
//! by the round trip known before.
//!
//! A dead route is left by means every managed peer already takes part in, over the server relay:
//! - a direct one by a sideways move to TURN (`moves`), where the pair carries moves;
//! - a TURN one by the same move to another TURN route, where both ends can;
//! - any other TURN one by releasing it on both ends (`release`) and asking for the next route
//!   (`PathControl::upgrade_for`), a call's in media's order.
//!
//! A direct route of a pair that carries no moves waits for its idle limit, as it always did.

use std::net::SocketAddr;
use std::time::Duration;

use citadel_io::time::Instant;
use citadel_types::proto::TrafficClass;
use citadel_wire::exports::Connection;

use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::peer::p2p_rearm::PathControl;

/// How many packets that ask for an acknowledgement go without one before a route is dead.
const UNANSWERED: u64 = 3;
/// What an answer may take beyond its round trips: the peer holds an acknowledgement back for up
/// to 25 ms, and a phone's radio adds its own.
const ANSWER_MARGIN: Duration = Duration::from_millis(100);
/// How long a call's packets go unanswered, over a route nothing else speaks against, before it is
/// dead. A radio that scans or changes its access point is back sooner as a rule.
const CALL_PATIENCE: Duration = Duration::from_millis(700);
/// How often the counters of a route under a call are read, and how often one without a call is
/// looked at for having one.
const READ_CALL_EVERY: Duration = Duration::from_millis(50);
const CALL_LOOKED_FOR_EVERY: Duration = Duration::from_millis(500);
/// How much later than set a timer fires where this end stood still: more than a busy machine's.
const STOOD_STILL: Duration = Duration::from_secs(1);
/// How often a suspected route's counters are read.
const READ_EVERY: Duration = Duration::from_millis(20);

/// What a route's connection is closed with when the peer no longer answers over it.
const NO_ANSWER: u32 = 0;

/// A route's counters, as far as they tell whether what it sends arrives.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Answers {
    /// Packets' frames sent that the peer must acknowledge.
    pub(crate) asked: u64,
    /// The estimate of a round trip. It changes with each acknowledgement of something newer than
    /// all before, and only then. The count of acknowledgement frames would not do: a peer whose
    /// own packets still arrive repeats its last one with them.
    pub(crate) rtt: Duration,
}

impl Answers {
    fn of(conn: &Connection) -> Self {
        let stats = conn.stats();
        let sent = stats.frame_tx;
        Self {
            asked: sent.datagram + sent.stream + sent.ping,
            rtt: stats.path.rtt,
        }
    }
}

/// Follows the route `cell` has just attached, whose packets go to `first_hop` first, until the
/// route ends or is left.
pub(crate) fn spawn(
    cell: P2pPathCell,
    conn: Connection,
    first_hop: Option<SocketAddr>,
    rebinder: &LocalRebinder,
) {
    if cell.get() == P2pPath::Direct {
        cell.move_slot().dead.set_direct(false);
    }
    let Some(first_hop) = first_hop else {
        return;
    };
    let foothold = rebinder.foothold(first_hop);
    spawn!(async move {
        let mut suspected = foothold.watch();
        let epoch = cell.route_epoch();
        let read = || Answers::of(&conn);
        let following = async {
            // `foothold` is held here, so its watch lasts as long as the route.
            while suspected.wait_for(|lost| *lost).await.is_ok() {
                if is_dead(read, read().rtt).await {
                    return true;
                }
                let _ = suspected.changed().await;
            }
            false
        };
        let waking = async { while !is_dead(read, stood_still(read).await).await {} };
        let in_call = || cell.release_slot().is_held();
        let (dead, moved) = citadel_io::tokio::select! {
            dead = following => (dead, true),
            () = waking => (true, true),
            () = fails_a_call(read, in_call) => (true, false),
            _ = conn.closed() => (false, false),
        };
        if dead && cell.route_epoch() == epoch {
            give_up(&cell, moved, || conn.close(NO_ANSWER.into(), b"")).await;
        }
        drop(foothold);
    });
}

/// Resolves once this end has stood still, with the route's round trip from before.
pub(crate) async fn stood_still(read: impl Fn() -> Answers) -> Duration {
    loop {
        let (before, at) = (read().rtt, Instant::now());
        citadel_io::time::sleep(CALL_LOOKED_FOR_EVERY).await;
        if at.elapsed() >= CALL_LOOKED_FOR_EVERY + STOOD_STILL {
            return before;
        }
    }
}

/// Whether the route `read` tells of, whose round trip is `rtt`, no longer carries what this end
/// sends.
pub(crate) async fn is_dead(read: impl Fn() -> Answers, rtt: Duration) -> bool {
    let mut answered = read();
    // An answer that comes sooner may be to a packet that left before the change.
    let patience = rtt * 2 + ANSWER_MARGIN;
    let asked_at = Instant::now();
    let mut unanswered_since = None;
    loop {
        citadel_io::time::sleep(READ_EVERY).await;
        let now = read();
        if now.rtt != answered.rtt {
            if asked_at.elapsed() > patience {
                return false;
            }
            answered = now;
            unanswered_since = None;
        } else if now.asked >= answered.asked + UNANSWERED {
            let since = *unanswered_since.get_or_insert_with(Instant::now);
            if since.elapsed() >= patience {
                return true;
            }
        }
    }
}

/// Resolves once a call's packets on the route `read` tells of have gone unanswered too long.
pub(crate) async fn fails_a_call(read: impl Fn() -> Answers, in_call: impl Fn() -> bool) {
    let mut answered = read();
    let mut unanswered_since = None;
    loop {
        if !in_call() {
            citadel_io::time::sleep(CALL_LOOKED_FOR_EVERY).await;
            (answered, unanswered_since) = (read(), None);
            continue;
        }
        citadel_io::time::sleep(READ_CALL_EVERY).await;
        let now = read();
        if now.rtt != answered.rtt {
            (answered, unanswered_since) = (now, None);
        } else if now.asked >= answered.asked + UNANSWERED {
            let since = *unanswered_since.get_or_insert_with(Instant::now);
            if since.elapsed() >= CALL_PATIENCE.max(answered.rtt * 2 + ANSWER_MARGIN) {
                return;
            }
        }
    }
}

/// Gives the connection's dead route up. `end` ends it, which puts its standby in its place.
pub(crate) async fn give_up(cell: &P2pPathCell, moved: bool, end: impl FnOnce()) {
    let (slot, epoch) = (cell.move_slot(), cell.route_epoch());
    slot.dead.found(epoch);
    if cell.get() == P2pPath::Direct {
        slot.dead.set_direct(true);
    }
    // The pair may be opening its next route already: an end that goes elsewhere ends that.
    slot.dead.replaced().await;
    if cell.route_epoch() != epoch {
        return;
    }
    // A standby stands on the network that is gone, where the device left one.
    match cell.warm_standby() {
        Some(standby) if !moved => {
            log::info!(target: "citadel", "The {:?} route no longer answers; going on over its warm {standby:?} standby", cell.get());
            end();
        }
        _ => leave(cell).await,
    }
}

/// Leaves the connection's dead route for the next one.
pub(crate) async fn leave(cell: &P2pPathCell) {
    let path = cell.status().path;
    log::info!(target: "citadel", "The {path:?} route no longer answers; leaving it");
    let slot = cell.move_slot();
    let move_to_turn = || {
        slot.dead.found(cell.route_epoch());
        slot.ask(P2pPath::Turn);
    };
    match path {
        P2pPath::Direct if slot.can_move() => move_to_turn(),
        P2pPath::Turn if slot.can_move() && slot.dead.renews() => move_to_turn(),
        P2pPath::Turn => start_over(cell).await,
        P2pPath::Direct | P2pPath::PeerRelay | P2pPath::ServerRelay => {}
    }
}

/// Releases the TURN route on both ends and asks for the next one, from the server relay.
pub(crate) async fn start_over(cell: &P2pPathCell) {
    let control = PathControl::new(cell.clone());
    control.release();
    let _ = cell
        .subscribe()
        .wait_for(|s| s.closed || s.path != P2pPath::Turn)
        .await;
    let traffic = match cell.release_slot().is_held() {
        true => TrafficClass::Unreliable,
        false => TrafficClass::Reliable,
    };
    if let Err(err) = control.upgrade_for(traffic, true) {
        log::info!(target: "citadel", "No new route after the network changed: {err:?}");
    }
}

#[cfg(test)]
#[path = "follow_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "follow_quic_tests.rs"]
mod quic_tests;
