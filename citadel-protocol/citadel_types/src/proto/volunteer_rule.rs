//! The owner's rule for volunteer paths (2026-12-20): automatic selection takes
//! [`RankedPath::Volunteer`] only when live measurement shows it is the best path for the traffic
//! class. Its place in [`PathRanking`] alone never wins: a volunteer that is unmeasured, or that
//! measures equal to or worse than any other usable path, loses, so ties go to the path through
//! no one's device. A pin may still choose it; this rule is for automatic selection only.

use super::path_rank::clears_margins;
use super::{Candidate, PathSwitchConfig, RankedPath};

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

#[cfg(test)]
#[path = "volunteer_rule_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "volunteer_rule_upgrade_tests.rs"]
mod upgrade_tests;
