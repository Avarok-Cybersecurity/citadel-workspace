//! What a [`PathSelector`](super::PathSelector) observes and reports.

use super::{DrainReason, PathHealth, PathMeasurement, RankedPath, SwitchReason};

/// What the shell knows of one path at one moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PathView {
    pub path: RankedPath,
    pub health: PathHealth,
    pub measurement: PathMeasurement,
}

/// Why the selection is what it is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SelectReason {
    Initial,
    Failed,
    BelowFloor,
    Drained(DrainReason),
    Upgrade,
    Pinned,
    Unpinned,
}

/// Something the user should be told about the selection.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SelectWarning {
    PinnedPathFailing,
    PinnedPathBelowFloor,
    NoWorkingAlternative,
    /// This end wants the route through a volunteer and the peer has not agreed yet: the
    /// connection stays on its path until it does.
    WaitingForPeer,
}

/// The path a class takes, as the user is shown it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Selection {
    /// The path carrying the class now.
    pub path: RankedPath,
    /// Whether the class is pinned (to `path`, or to a path it cannot reach: see `warning`).
    pub pinned: bool,
    pub reason: SelectReason,
    pub warning: Option<SelectWarning>,
}

/// One step's result.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Step {
    pub selection: Selection,
    /// Whether `selection` differs from the previous step's.
    pub changed: bool,
    /// The path the shell should move the class to, if any.
    pub move_to: Option<RankedPath>,
}

impl From<SwitchReason> for SelectReason {
    fn from(reason: SwitchReason) -> Self {
        match reason {
            SwitchReason::Failed => SelectReason::Failed,
            SwitchReason::BelowFloor => SelectReason::BelowFloor,
            SwitchReason::Demanded(why) => SelectReason::Drained(why),
            SwitchReason::Upgrade => SelectReason::Upgrade,
        }
    }
}
