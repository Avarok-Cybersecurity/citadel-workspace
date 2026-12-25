//! A seat's life: when to ask for it again, and what each way an edge ends a seat's session
//! means. Pure: callers pass the time.

/// The WebTransport close codes a pair relay ends a seat's session with (deploy/wt-edge
/// `pair_pump::close_code`; the end-to-end test against a real edge holds the two equal).
pub mod edge_close_code {
    /// A newer session took this seat: a renewal, ours or a duplicate.
    pub const REPLACED: u32 = 0x5001;
    /// The partner never came, or left, within the edge's wait.
    pub const ALONE: u32 = 0x5002;
    /// No datagram passed either way within the edge's idle limit.
    pub const IDLE: u32 = 0x5003;
    /// The session reached the edge's longest life (an hour), whatever it carried.
    pub const LIFETIME: u32 = 0x5004;
}

/// Why a seat's session ended.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeatEnded {
    Replaced,
    Alone,
    Idle,
    Lifetime,
    /// Closed by this end, lost, or by a code no edge sends.
    Other,
}

impl SeatEnded {
    pub fn from_close_code(code: Option<u64>) -> Self {
        use edge_close_code::*;
        match code.and_then(|c| u32::try_from(c).ok()) {
            Some(REPLACED) => Self::Replaced,
            Some(ALONE) => Self::Alone,
            Some(IDLE) => Self::Idle,
            Some(LIFETIME) => Self::Lifetime,
            _ => Self::Other,
        }
    }

    /// What the end does when its seat's session ends this way.
    pub fn next_step(self, renewing: bool) -> SeatStep {
        match self {
            // The renewal's new session took the seat; it carries on.
            Self::Replaced if renewing => SeatStep::Nothing,
            // Someone else holds our seat (a stale duplicate of ours): the channel goes back to
            // the connection's other path, and the pair is given up.
            Self::Replaced => SeatStep::GiveUp,
            // The partner is not there: the other path carries on; the pair is given up, since
            // asking again would seat us alone again.
            Self::Alone => SeatStep::GiveUp,
            // Nothing to carry: the other path carries on until there is.
            Self::Idle => SeatStep::GiveUp,
            // The session's hour is over, not the pair: a fresh seat at once.
            Self::Lifetime => SeatStep::RenewNow,
            Self::Other => SeatStep::GiveUp,
        }
    }
}

/// What follows a seat's session ending.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SeatStep {
    /// Nothing: a newer session already holds the seat.
    Nothing,
    /// Ask for the same seat again now, and open a session in it.
    RenewNow,
    /// Leave the pair: the channel falls back to the connection's other path, and the pair is
    /// renegotiated to none.
    GiveUp,
}

/// How far into a token's life a seat is asked for again.
pub const RENEW_AT_PERCENT: u64 = 80;

/// When to ask again (unix seconds) for a seat granted at `granted_at`, whose token admits a
/// session until `expires_at` and must be renewed by `renew_by`: 80% of the way to the expiry,
/// never after `renew_by`, never before the grant.
pub fn renew_at(granted_at: u64, expires_at: u64, renew_by: u64) -> u64 {
    let life = expires_at.saturating_sub(granted_at);
    let at = granted_at.saturating_add(life.saturating_mul(RENEW_AT_PERCENT) / 100);
    at.min(renew_by).max(granted_at)
}

#[cfg(test)]
#[path = "lifetime_tests.rs"]
mod tests;
