//! When a browser stops gathering ICE candidates. The page host (`wasm_rtc.rs`) waits on the
//! browser's callbacks; this decides, from what has been found and how long it took, whether it
//! waits on, ends with what it has, or gives up. Pure, so it is tested natively. Only the failure
//! itself is built for every target: a host off the page (the in-page agent's bridge) reports it too.

use std::fmt;
use std::io;
use std::time::Duration;

use crate::proto::peer::p2p_outcome::StageFailure;

/// How long gathering may run once it has something to offer. A relay that never answers keeps a
/// browser gathering for many seconds, and everything that does answer does so well within this.
#[cfg(any(target_family = "wasm", test))]
pub(crate) const GATHER_PATIENCE: Duration = Duration::from_secs(4);
/// The same for ICE started again under a call, which is silent meanwhile.
#[cfg(target_family = "wasm")]
pub(crate) const RESTART_GATHER_PATIENCE: Duration = Duration::from_secs(1);
/// How often a gathering past its patience is looked at again.
#[cfg(any(target_family = "wasm", test))]
pub(crate) const GATHER_POLL: Duration = Duration::from_millis(250);

/// The browser found no ICE candidate before `deadline`: nothing could be offered to the peer, so
/// no direct or relayed path can form. A host reports it as this type (inside an `io::Error`), and
/// the path attempt names it as its stage's failure.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub struct NoIceCandidates {
    pub deadline: Duration,
}

impl fmt::Display for NoIceCandidates {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "no ICE candidate was gathered within {:?}",
            self.deadline
        )
    }
}

impl std::error::Error for NoIceCandidates {}

impl From<NoIceCandidates> for io::Error {
    fn from(err: NoIceCandidates) -> Self {
        io::Error::new(io::ErrorKind::TimedOut, err)
    }
}

impl NoIceCandidates {
    /// Whether `err` is this failure, however many hosts it crossed as an `io::Error`.
    pub fn is(err: &io::Error) -> bool {
        err.get_ref()
            .is_some_and(|inner| inner.downcast_ref::<Self>().is_some())
    }
}

/// The stage failure for a WebRTC exchange that ended in `err`: named when the browser found no
/// candidate, and otherwise a hole punch that found no path.
pub(crate) fn no_path_failure(err: &io::Error) -> StageFailure {
    match NoIceCandidates::is(err) {
        true => StageFailure::NoIceCandidates,
        false => StageFailure::PunchFailed,
    }
}

/// What gathering does next, `elapsed` after it started.
#[cfg(any(target_family = "wasm", test))]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum GatherStep {
    /// Wait this long for the browser to finish, then look again.
    Wait(Duration),
    /// End with the candidates found.
    Finish,
}

/// The next step for a gathering that has not completed: patient (for `patience`) while it has
/// candidates, waiting on for the first one until `deadline`, and failing at `deadline` if none came.
#[cfg(any(target_family = "wasm", test))]
pub(crate) fn next_step(
    elapsed: Duration,
    found_any: bool,
    patience: Duration,
    deadline: Duration,
) -> Result<GatherStep, NoIceCandidates> {
    let patience_left = patience.saturating_sub(elapsed);
    match (found_any, patience_left.is_zero()) {
        (true, true) => Ok(GatherStep::Finish),
        (true, false) => Ok(GatherStep::Wait(patience_left)),
        (false, _) => {
            let deadline_left = deadline.saturating_sub(elapsed);
            if deadline_left.is_zero() {
                return Err(NoIceCandidates { deadline });
            }
            let wait = match patience_left.is_zero() {
                true => GATHER_POLL,
                false => patience_left,
            };
            Ok(GatherStep::Wait(wait.min(deadline_left)))
        }
    }
}

#[cfg(test)]
#[path = "gather_tests.rs"]
mod tests;
