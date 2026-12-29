//! What an exit makes of a client before it asks (docs/plans/vpn/07-exit.md §7.10): the host's
//! check of the offer's audience against the authenticated sender.

use crate::frame::{CloseReason, RefuseReason};

/// Where a client stands with an exit now.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Hash)]
pub enum Standing {
    /// In the offer's audience, and may use VPN.
    Served,
    /// The offer is not for it, or it may not use VPN.
    NotForYou,
    /// Whether it may could not be learned: no yes, and no no either.
    CouldNotCheck,
}

impl Standing {
    /// What its `ask` is refused with; `None` for one that is served.
    pub fn refusal(self) -> Option<RefuseReason> {
        match self {
            Self::Served => None,
            Self::NotForYou => Some(RefuseReason::NotForYou),
            Self::CouldNotCheck => Some(RefuseReason::CouldNotCheck),
        }
    }

    /// What a client served until it stood here is told; `None` for one that is served on.
    pub fn close(self) -> Option<CloseReason> {
        match self {
            Self::Served => None,
            Self::NotForYou => Some(CloseReason::NotForYou),
            Self::CouldNotCheck => Some(CloseReason::CouldNotCheck),
        }
    }
}
