//! What the selection driver reads of the warm standby (topology P3c): whether it is measured
//! ([`probe_need`]), and its figure and drain on the candidate that names its path
//! ([`with_standby`]). The figure never moves a working route by itself: `should_switch` reads a
//! candidate's quality only for a switch already needed, or for an opportunistic upgrade.

use std::time::Duration;

use citadel_types::proto::{
    DrainReason, PathHealth, PathMeasurement, PathSwitchConfig, PathView, RankedPath, TrafficClass,
};

use super::p2p_path::{P2pPath, P2pPathCell};
use super::p2p_standby::{probe_wanted, ProbeNeed};

/// The standby as a candidate sees it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct StandbyView {
    pub(crate) leg: P2pPath,
    pub(crate) measurement: PathMeasurement,
    pub(crate) drained: Option<DrainReason>,
}

impl StandbyView {
    /// The standby `cell` keeps, if any, with its measurement while it is wanted.
    pub(crate) fn of(cell: &P2pPathCell) -> Option<Self> {
        let slot = cell.standby_slot();
        Some(Self {
            leg: slot.leg()?,
            measurement: slot.measurement(),
            drained: slot.drained(),
        })
    }
}

/// Whether the standby is worth measuring at this step: `current` is the governing class's
/// view of the live route.
pub(crate) fn probe_need(
    standby: bool,
    governing: TrafficClass,
    current: &PathView,
    cfg: &PathSwitchConfig,
) -> ProbeNeed {
    let floor = cfg.floors.of(governing);
    let below = floor.breached_by(&current.measurement.quality(Duration::ZERO));
    ProbeNeed {
        standby,
        call_held: governing == TrafficClass::Unreliable,
        opportunistic: cfg.opportunistic_upgrade,
        switch_needed: current.health != PathHealth::Working || below,
    }
}

/// Sets whether `cell`'s standby is measured at this step (`current` is the governing class's
/// view of the live route), and returns the standby as candidates see it.
pub(crate) fn observe_standby(
    cell: &P2pPathCell,
    governing: TrafficClass,
    current: &PathView,
    cfg: &PathSwitchConfig,
) -> Option<StandbyView> {
    let slot = cell.standby_slot();
    let need = probe_need(slot.leg().is_some(), governing, current, cfg);
    slot.set_wanted(probe_wanted(need));
    StandbyView::of(cell)
}

pub(super) fn leg_of(path: RankedPath) -> Option<P2pPath> {
    match path {
        RankedPath::Direct => Some(P2pPath::Direct),
        RankedPath::OwnedRelay | RankedPath::CloudflareTurn => Some(P2pPath::Turn),
        RankedPath::Volunteer | RankedPath::ServerRelay => None,
    }
}

/// `views` with the standby's figure on the candidate naming its path, and a drained standby's
/// candidate marked draining, so it is never chosen.
pub(crate) fn with_standby(
    mut views: Vec<PathView>,
    standby: Option<StandbyView>,
) -> Vec<PathView> {
    let Some(standby) = standby else {
        return views;
    };
    for view in views
        .iter_mut()
        .filter(|v| leg_of(v.path) == Some(standby.leg))
    {
        view.measurement = standby.measurement;
        if let Some(why) = standby.drained {
            view.health = PathHealth::Draining(why);
        }
    }
    views
}

#[cfg(test)]
#[path = "p2p_select_standby_tests.rs"]
mod tests;
