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
/// The same once a relay is among what was found, which reaches the peer whatever else does: where
/// UDP does not pass, only the servers asked over it are still waited for.
#[cfg(any(target_family = "wasm", test))]
const PATIENCE_WITH_A_RELAY: Duration = Duration::from_secs(1);
/// How often a gathering is looked at again: a relay may have come meanwhile.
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

/// The best a gathering has found so far.
#[cfg(any(target_family = "wasm", test))]
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Found {
    Nothing,
    /// Addresses that hold only where UDP passes.
    Addresses,
    /// A relay among them.
    Relay,
}

#[cfg(any(target_family = "wasm", test))]
impl Found {
    /// Of the candidate lines `candidates`.
    pub(crate) fn among<'a>(candidates: impl IntoIterator<Item = &'a str>) -> Self {
        let mut found = Self::Nothing;
        for candidate in candidates {
            if candidate.contains(" typ relay") {
                return Self::Relay;
            }
            found = Self::Addresses;
        }
        found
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
/// candidates, less so with a relay among them, waiting on for the first one until `deadline`, and
/// failing at `deadline` if none came.
#[cfg(any(target_family = "wasm", test))]
pub(crate) fn next_step(
    elapsed: Duration,
    found: Found,
    patience: Duration,
    deadline: Duration,
) -> Result<GatherStep, NoIceCandidates> {
    let patience = match found {
        Found::Relay => patience.min(PATIENCE_WITH_A_RELAY),
        Found::Addresses | Found::Nothing => patience,
    };
    let patience_left = patience.saturating_sub(elapsed);
    if found != Found::Nothing {
        return Ok(match patience_left.is_zero() {
            true => GatherStep::Finish,
            false => GatherStep::Wait(patience_left.min(GATHER_POLL)),
        });
    }
    let deadline_left = deadline.saturating_sub(elapsed);
    match deadline_left.is_zero() {
        true => Err(NoIceCandidates { deadline }),
        false => Ok(GatherStep::Wait(GATHER_POLL.min(deadline_left))),
    }
}

#[cfg(test)]
#[path = "gather_tests.rs"]
mod tests;
