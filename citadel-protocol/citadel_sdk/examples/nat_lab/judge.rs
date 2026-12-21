//! What the NAT lab's call between A and C must show, judged from the path statuses A's end of
//! it reports. Pure: the caller feeds statuses and the time since the call began, and does what
//! the verdict says.

use citadel_sdk::prelude::{P2pPath, P2pPathStatus};
use std::time::Duration;

/// Whether B volunteers in this run. Without a volunteer the call must stay on TURN: the
/// negative control for every PeerRelay the volunteer run sees.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Mode {
    Volunteer,
    NoVolunteer,
}

/// The judge's bounds, given by the caller (the lab sets them from its environment).
#[derive(Copy, Clone, Debug)]
pub struct Bounds {
    /// From the call's start, by when it must be on PeerRelay (or, without a volunteer, the
    /// window it must stay off PeerRelay for).
    pub reach: Duration,
    /// How long the call must stay on PeerRelay before the volunteer is asked to stop.
    pub hold: Duration,
    /// From the stop, by when the call must be back on its warm TURN allocation.
    pub fallback: Duration,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Next {
    Wait,
    AskVolunteerToStop,
    Pass(String),
    Fail(String),
}

pub struct Judge {
    mode: Mode,
    bounds: Bounds,
    first_p2p: Option<P2pPath>,
    relayed_since: Option<Duration>,
    stopped_at: Option<Duration>,
    current: Option<P2pPath>,
}

impl Judge {
    pub fn new(mode: Mode, bounds: Bounds) -> Self {
        Self {
            mode,
            bounds,
            first_p2p: None,
            relayed_since: None,
            stopped_at: None,
            current: None,
        }
    }

    /// The caller has asked the volunteer to stop, at `at`, and the volunteer confirmed.
    pub fn volunteer_stopped(&mut self, at: Duration) {
        self.stopped_at = Some(at);
    }

    pub fn see(&mut self, at: Duration, status: P2pPathStatus) -> Next {
        if status.closed {
            return Next::Fail(format!("the call closed at {at:?}"));
        }
        let path = status.path;
        self.current = Some(path);
        if path == P2pPath::Direct {
            return Next::Fail("A and C went direct through two symmetric NATs".into());
        }
        if path != P2pPath::ServerRelay && self.first_p2p.is_none() {
            self.first_p2p = Some(path);
            if path != P2pPath::Turn {
                return Next::Fail(format!("the call attached {path:?} first, not TURN"));
            }
        }
        match (self.mode, path) {
            (Mode::NoVolunteer, P2pPath::PeerRelay) => {
                Next::Fail("the call moved to PeerRelay with no volunteer".into())
            }
            (Mode::Volunteer, P2pPath::PeerRelay) => {
                if self.stopped_at.is_some() {
                    return Next::Fail("the call returned to PeerRelay after the stop".into());
                }
                self.relayed_since.get_or_insert(at);
                self.tick(at)
            }
            (Mode::Volunteer, _) if self.relayed_since.is_some() => self.after_relay(at, path),
            _ => self.tick(at),
        }
    }

    fn after_relay(&mut self, at: Duration, path: P2pPath) -> Next {
        match (self.stopped_at, path) {
            (None, _) => Next::Fail(format!("the call left PeerRelay for {path:?} unasked")),
            (Some(stop), P2pPath::Turn) => {
                Next::Pass(format!("back on TURN {:?} after the stop", at - stop))
            }
            (Some(_), other) => Next::Fail(format!("after the stop the call fell to {other:?}")),
        }
    }

    /// The verdict at `at` with no new status: a deadline may have passed.
    pub fn tick(&mut self, at: Duration) -> Next {
        let bounds = self.bounds;
        match (self.mode, self.relayed_since, self.stopped_at) {
            (Mode::NoVolunteer, _, _) if at >= bounds.reach => match self.current {
                Some(P2pPath::Turn) => Next::Pass(format!("on TURN for {at:?}, never relayed")),
                other => Next::Fail(format!("without a volunteer the call is on {other:?}")),
            },
            (Mode::Volunteer, None, _) if at >= bounds.reach => Next::Fail(format!(
                "not on PeerRelay within {:?} (on {:?})",
                bounds.reach, self.current
            )),
            (Mode::Volunteer, Some(since), None) if at >= since + bounds.hold => {
                Next::AskVolunteerToStop
            }
            (Mode::Volunteer, Some(_), Some(stop)) if at >= stop + bounds.fallback => {
                Next::Fail(format!(
                    "still on {:?} {:?} after the stop",
                    self.current, bounds.fallback
                ))
            }
            _ => Next::Wait,
        }
    }
}

#[cfg(test)]
#[path = "judge_tests.rs"]
mod tests;
