//! What a pin asks of the selection. A pin is a preference:
//! - It never gives up a route that works. Pinned to the server relay, a class keeps the route it
//!   has until that route fails or parks itself as idle.
//! - A pinned path that has not worked for [`PathSwitchConfig::pin_patience`] is left: automatic
//!   selection takes over for the outage ([`Selection::overridden`]), the pin stays recorded, and
//!   the path is asked for again until it works.
//!
//! [`PathSwitchConfig::pin_patience`]: crate::proto::PathSwitchConfig::pin_patience
//! [`Selection::overridden`]: crate::proto::Selection::overridden

use super::{Look, PathSelector, Verdict};
use crate::proto::{PathHealth, PathView, RankedPath, SelectReason, SelectWarning};

impl PathSelector {
    /// Pinned to the server relay while on a route of its own: the route is kept while it works,
    /// and once it must be left the pinned path is where the class goes.
    pub(super) fn parked_later_step(&mut self, look: &Look) -> Verdict {
        let verdict = self.auto_step(look);
        let offered = |v: &PathView| v.path == RankedPath::ServerRelay;
        match verdict.move_to {
            Some(_) if look.others.iter().any(offered) => self.ask_for_pin(RankedPath::ServerRelay),
            _ => verdict,
        }
    }

    fn ask_for_pin(&mut self, pin: RankedPath) -> Verdict {
        self.intent = Some((pin, SelectReason::Pinned));
        Verdict {
            move_to: Some(pin),
            ..Verdict::default()
        }
    }

    pub(super) fn pinned_step(&mut self, pin: RankedPath, look: &Look) -> Verdict {
        let there = look.current.path == pin;
        let seen = match there {
            true => Some(look.current),
            false => look.others.iter().find(|v| v.path == pin),
        };
        let works = seen.is_some_and(|v| v.health == PathHealth::Working);
        self.pin_out_since = (!works).then(|| self.pin_out_since.unwrap_or(look.now));
        let overridden = self
            .pin_out_since
            .is_some_and(|since| look.now - since >= look.cfg.pin_patience);
        let auto = match overridden {
            true => self.auto_step(look).move_to,
            false => None,
        };
        let verdict = match auto {
            Some(to) => Verdict {
                move_to: Some(to),
                ..Verdict::default()
            },
            None if there => {
                self.intent = None;
                Verdict::default()
            }
            None => self.ask_for_pin(pin),
        };
        let below = there && look.below_for >= look.cfg.sustain;
        let warning = match works {
            false => Some(SelectWarning::PinnedPathFailing),
            true => below.then_some(SelectWarning::PinnedPathBelowFloor),
        };
        Verdict {
            warning,
            overridden,
            ..verdict
        }
    }
}
