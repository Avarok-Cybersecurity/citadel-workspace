//! The IPv6 upgrade of a managed pair and its way back (plan 18.4). `PeerIpv6Upgrade` decides,
//! every `sample_every`, which direct move to ask for: onto IPv6 from a direct route over IPv4 or
//! a relay, punched over IPv6 alone; back onto IPv4, punched over IPv4 alone, when the route on
//! IPv6 measures worse than the IPv4 one it left; and off a relay over IPv4 while IPv6 is held.
//! This is the loop that feeds it through [`PairPorts`], so it is tested on paused time against
//! an in-memory pair. It publishes the hold each tick: the punches and the selection read it.
//!
//! The asks are legs an end from before cannot read, so only a pair whose other end is at
//! `PEER_IPV6_MOVE_SINCE` asks ([`read_by_both`]). A breach of the floor on IPv6 is the
//! selection's: it tries direct over IPv4 before a relay (`p2p_select_driver`), and reports the
//! breach here, where it earns the hold.

use std::sync::Arc;

use citadel_crypt::ratchets::Ratchet;
use citadel_link::{Clock, Family, FamilyPolicy, PeerIpv6Upgrade, PeerOn, PeerRoute};
use citadel_types::proto::RankedPath;

use super::context::P2pLinkContext;
use crate::constants::{protocol_version_at_least, PEER_IPV6_MOVE_SINCE};
use crate::macros::ContextRequirements;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::peer::p2p_path::{P2pPath, P2pPathCell};
use crate::proto::session::CitadelSession;

/// What the upgrade reads from its pair and does through it.
pub(crate) trait PairPorts: ContextRequirements {
    /// `true` once the connection ended: the loop stops.
    fn closed(&self) -> bool;
    fn route(&self) -> PeerRoute;
    /// Asks for a direct route punched over `family` alone.
    fn ask(&self, family: Family);
    /// Tells the punches and the selection whether IPv6 is held.
    fn publish_hold(&self, held: bool);
}

/// Records at launch whether the pair's other end, at `peer_version`, reads the ask.
pub(crate) fn read_by_both(cell: &P2pPathCell, peer_version: Option<u32>) {
    let both = protocol_version_at_least(peer_version, PEER_IPV6_MOVE_SINCE);
    cell.move_slot().ipv6().set_both_read(both);
}

/// Runs the upgrade of the pair behind `ports` until its connection ends.
pub(crate) async fn run_pair_upgrade<P: PairPorts>(
    ports: P,
    policy: FamilyPolicy,
    clock: Arc<dyn Clock>,
) {
    let mut pair = PeerIpv6Upgrade::new(policy);
    loop {
        clock
            .sleep_until(clock.now().after(policy.sample_every))
            .await;
        if ports.closed() {
            return;
        }
        let now = clock.now();
        let ask = pair.step(ports.route(), now);
        ports.publish_hold(pair.ipv6_held(now));
        if let Some(family) = ask {
            log::info!(target: "citadel", "[PathSelect] Asking for a direct route over {family:?} alone");
            ports.ask(family);
        }
    }
}

/// Carries the upgrade of `ctx`'s pair on a managed node; returns once the connection ends. It
/// runs beside the pair's moves, which end when it does, so without a session it waits forever.
pub(crate) async fn carry<R: Ratchet, T: PlatformOps>(ctx: Arc<P2pLinkContext<R, T>>) {
    let Some(links) = CitadelSession::upgrade_weak(&ctx.session)
        .and_then(|session| session.session_manager.link_mode().managed().cloned())
    else {
        return std::future::pending().await;
    };
    let cell = ctx.cell.clone();
    run_pair_upgrade(
        CellPorts { cell },
        links.policy().family,
        links.clock().clone(),
    )
    .await
}

struct CellPorts {
    cell: P2pPathCell,
}

impl PairPorts for CellPorts {
    fn closed(&self) -> bool {
        self.cell.is_closed()
    }

    fn route(&self) -> PeerRoute {
        let slot = self.cell.move_slot();
        let ipv6 = slot.ipv6();
        let on = match self.cell.get() {
            P2pPath::Direct => ipv6.direct_family().map_or(PeerOn::Other, PeerOn::Direct),
            P2pPath::Turn => PeerOn::Relay,
            P2pPath::ServerRelay | P2pPath::PeerRelay => PeerOn::Other,
        };
        let pins = self.cell.select_slot().pins();
        let measured = self.cell.measurement();
        PeerRoute {
            on,
            movable: slot.can_move() && ipv6.both_read(),
            call_holds: self.cell.release_slot().is_held(),
            relay_may_leave: ipv6.direct_planned()
                && pins.reliable.is_none_or(|pin| pin == RankedPath::Direct),
            ipv6_on_both: ipv6.ipv6_on_both(),
            rtt: measured.rtt,
            loss_permille: measured.loss_pct.map(permille),
            breached: ipv6.take_breach(),
        }
    }

    fn ask(&self, family: Family) {
        self.cell.move_slot().ask_direct_over(family);
    }

    fn publish_hold(&self, held: bool) {
        self.cell.move_slot().ipv6().publish_hold(held);
    }
}

/// A loss percentage, per thousand.
fn permille(loss_pct: f64) -> u16 {
    (loss_pct * 10.0).round().clamp(0.0, 1000.0) as u16
}

#[cfg(test)]
#[path = "family_move_tests.rs"]
mod tests;
