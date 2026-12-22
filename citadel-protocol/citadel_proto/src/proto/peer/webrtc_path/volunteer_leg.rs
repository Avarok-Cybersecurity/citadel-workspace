//! A proven WebRTC route's part in volunteer relaying, for a pair whose volunteer slot holds a
//! link (both ends at `PEER_RELAY_SINCE`): its datagrams are framed as a QUIC route's are, it
//! becomes the pair's leg while it is the current route, and its probes time it, so the
//! volunteer's directory sees a measured leg. For any other pair nothing here changes a byte: the
//! datagrams pass through untouched. Every pair's current WebRTC route is timed (`timed_cell`).

use std::collections::VecDeque;

use citadel_crypt::ratchets::Ratchet;
use citadel_io::time::{Duration, Instant};

use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::misc::udp_internal_interface::UdpSplittableTypes;
use crate::proto::peer::p2p_path::P2pPathCell;
use crate::proto::peer::volunteer::link::{RtcLeg, RtcWriter, VolunteerLink, RTC_LEG_DATAGRAM};
use crate::proto::session::CitadelSession;

/// Probes whose send time is kept; an answer older than these is not timed.
const KEPT: usize = 16;

/// The pair's link and cell, and whether `route_id` is its current route.
fn pair_of<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    route_id: u64,
) -> Option<(Option<VolunteerLink>, P2pPathCell, bool)> {
    let state = inner_state!(session.state_container);
    let endpoint = state
        .active_virtual_connections
        .get(&peer_cid)?
        .endpoint_container
        .as_ref()?;
    let current = endpoint
        .direct_p2p_remote
        .as_ref()
        .is_some_and(|remote| remote.route_id == route_id);
    let link = endpoint.p2p_path.volunteer_slot().link.lock().clone();
    Some((link, endpoint.p2p_path.clone(), current))
}

/// The datagrams route `route_id` hands the UDP subsystem. Framed whenever the pair holds a link,
/// whatever this end's timing, since the peer decides the same from the same versions; made the
/// pair's leg only while the route is still the current one.
pub(super) fn framed_for_pair<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    route_id: u64,
    datagrams: UdpSplittableTypes,
) -> UdpSplittableTypes {
    let Some((link, cell, current)) = pair_of(session, peer_cid, route_id) else {
        return datagrams;
    };
    leg_for_route(link, &cell, current, route_id, datagrams)
}

/// `datagrams` of route `route_id`, framed onto the pair's `link` if it has one; while the route is
/// the `current` one, its framed channel becomes the pair's leg and `cell` learns the leg's datagram.
pub(crate) fn leg_for_route(
    link: Option<VolunteerLink>,
    cell: &P2pPathCell,
    current: bool,
    route_id: u64,
    datagrams: UdpSplittableTypes,
) -> UdpSplittableTypes {
    let (datagrams, sender) = frame_for(link.as_ref(), datagrams);
    if let (Some(link), Some(sender), true) = (link, sender, current) {
        link.live_rtc(route_id, RtcLeg::spawn(sender));
        cell.observe_datagram(cell.route_epoch(), Some(RTC_LEG_DATAGRAM));
    }
    datagrams
}

/// `datagrams`, framed onto `link` if the pair has one, with the sender its leg rides; untouched,
/// byte for byte, if it has none.
pub(super) fn frame_for(
    link: Option<&VolunteerLink>,
    datagrams: UdpSplittableTypes,
) -> (UdpSplittableTypes, Option<RtcWriter>) {
    match (link, datagrams) {
        (Some(link), UdpSplittableTypes::WebRtc(rtc)) => {
            let (rtc, sender) = rtc.framed(link.frames.clone());
            (UdpSplittableTypes::WebRtc(rtc), Some(sender))
        }
        (_, datagrams) => (datagrams, None),
    }
}

/// When each outstanding probe left.
#[derive(Default)]
pub(super) struct ProbeTimes(VecDeque<(u64, Instant)>);

impl ProbeTimes {
    pub(super) fn sent(&mut self, nonce: u64, at: Instant) {
        if self.0.len() == KEPT {
            let _ = self.0.pop_front();
        }
        self.0.push_back((nonce, at));
    }

    /// The round trip of the probe `nonce` answers; it and every older one are settled.
    pub(super) fn answered(&mut self, nonce: u64, at: Instant) -> Option<Duration> {
        let found = self.0.iter().position(|(sent, _)| *sent == nonce)?;
        let (_, left) = self.0.drain(..=found).next_back()?;
        Some(at.saturating_duration_since(left))
    }
}

/// Folds `rtt` into the pair's estimate, if `route_id` is still its route.
pub(super) fn observe_rtt<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    peer_cid: u64,
    route_id: u64,
    rtt: Duration,
) {
    if let Some(cell) = timed_cell(pair_of(session, peer_cid, route_id)) {
        let _ = cell.observe_rtt(rtt);
    }
}

/// The cell a probe's round trip goes to: the pair's, while the probed route is its current one,
/// with a volunteer link or without. A WebRTC route has no QUIC counters, so its probes are its
/// only measure. Found live: a browser's healthy direct route read "not measured yet", because
/// only a pair holding a volunteer link was timed.
pub(super) fn timed_cell(
    pair: Option<(Option<VolunteerLink>, P2pPathCell, bool)>,
) -> Option<P2pPathCell> {
    pair.and_then(|(_, cell, current)| current.then_some(cell))
}

#[cfg(test)]
#[path = "volunteer_leg_tests.rs"]
mod tests;
