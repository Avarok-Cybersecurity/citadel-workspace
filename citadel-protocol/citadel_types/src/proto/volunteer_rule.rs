//! The owner's rule for volunteer paths (2026-12-20): automatic selection takes
//! [`RankedPath::Volunteer`] only when live measurement shows it is the best path for the traffic
//! class. Its place in [`PathRanking`] alone never wins: a volunteer that is unmeasured, or that
//! measures equal to or worse than any other usable path, loses, so ties go to the path through
//! no one's device. A pin may still choose it; this rule is for automatic selection only.

use super::path_rank::clears_margins;
use std::time::Duration;

use super::{Candidate, PathMeasurement, PathSwitchConfig, RankedPath};

/// Whether `volunteer` may be selected automatically over every one of `others`: it is measured,
/// and against each other path it is better past `cfg`'s margins on round trip and no worse on
/// loss. Another path whose round trip is unmeasured cannot be shown worse, so it keeps the
/// volunteer out.
pub(super) fn volunteer_may_win(
    volunteer: &Candidate,
    others: &[&Candidate],
    cfg: &PathSwitchConfig,
) -> bool {
    let v = &volunteer.quality;
    if v.rtt.is_none() {
        return false;
    }
    others
        .iter()
        .filter(|o| o.class != RankedPath::Volunteer)
        .all(|o| {
            let loss_ok = match (o.quality.loss_pct, v.loss_pct) {
                (None, _) => true,
                (Some(_), None) => false,
                (Some(theirs), Some(ours)) => ours <= theirs,
            };
            loss_ok && clears_margins(&o.quality, v, cfg)
        })
}

/// `candidates` without the volunteer paths that [`volunteer_may_win`] keeps out; `rivals` are
/// further usable paths that are not candidates (the path in use, on an upgrade).
pub(super) fn admissible<'a>(
    candidates: &[&'a Candidate],
    rivals: &[&Candidate],
    cfg: &PathSwitchConfig,
) -> Vec<&'a Candidate> {
    let everyone: Vec<&Candidate> = candidates.iter().chain(rivals).copied().collect();
    candidates
        .iter()
        .copied()
        .filter(|c| c.class != RankedPath::Volunteer || volunteer_may_win(c, &everyone, cfg))
        .collect()
}

/// A lower bound of the server relay's quality from this end's own server link: a relayed packet
/// crosses that link both ways at least, and a path loses at least nothing. Measured against it,
/// a volunteer is never favoured over what the relay may really do.
pub fn relay_floor(c2s_srtt: Duration) -> PathMeasurement {
    PathMeasurement {
        rtt: Some(c2s_srtt),
        loss_pct: Some(0.0),
        ..PathMeasurement::NONE
    }
}

/// Whether to leave the server relay for a volunteer measured as `volunteer`: an established
/// upgrade, as leaving the relay for Direct or TURN is, so it does not wait for opportunistic
/// upgrades. The owner's rule still governs, against the relay's lower bound from `c2s_srtt`: the
/// volunteer must beat it past the margins and lose no more. No server round trip yet, no move.
pub fn volunteer_beats_relay(
    volunteer: &PathMeasurement,
    c2s_srtt: Option<Duration>,
    cfg: &PathSwitchConfig,
) -> bool {
    let Some(srtt) = c2s_srtt else {
        return false;
    };
    let candidate = |class, m: &PathMeasurement| Candidate {
        class,
        quality: m.quality(m.measured_for),
    };
    let relay = candidate(RankedPath::ServerRelay, &relay_floor(srtt));
    volunteer_may_win(&candidate(RankedPath::Volunteer, volunteer), &[&relay], cfg)
}

/// Whether to leave a working TURN route for a volunteer (VOLUNTEER-RELAY.md §2.7: a call starts
/// on TURN and moves to a volunteer that is measurably better). Like leaving the server relay, an
/// established move that does not wait for opportunistic upgrades: the point of volunteering is
/// to spend less of the cloud. The owner's rule governs against the TURN route's own measure: the
/// volunteer must beat it past the margins, held for `sustain`, and lose no more. A TURN route
/// whose round trip is unmeasured cannot be shown worse, so nothing moves.
pub fn volunteer_beats_turn(
    volunteer: &PathMeasurement,
    turn: &PathMeasurement,
    turn_class: RankedPath,
    cfg: &PathSwitchConfig,
) -> bool {
    let candidate = |class, m: &PathMeasurement| Candidate {
        class,
        quality: m.quality(m.measured_for),
    };
    let incumbent = candidate(turn_class, turn);
    volunteer_may_win(
        &candidate(RankedPath::Volunteer, volunteer),
        &[&incumbent],
        cfg,
    )
}

#[cfg(test)]
#[path = "volunteer_rule_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "volunteer_rule_upgrade_tests.rs"]
mod upgrade_tests;

#[cfg(test)]
#[path = "volunteer_rule_relay_tests.rs"]
mod relay_tests;

#[cfg(test)]
#[path = "volunteer_rule_turn_tests.rs"]
mod turn_tests;
