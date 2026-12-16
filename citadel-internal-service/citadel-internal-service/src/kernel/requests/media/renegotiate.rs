//! A call on a peer connection that has no UDP channel gets one: the agent re-dials the peer with
//! UDP on, once per call, and the call waits for it as for a path still being looked for.
//!
//! A connection ends up with no UDP channel three ways, and before this none recovered while the
//! connection lasted: it was dialled with UDP off (by an agent or page that predates dialling
//! peers with UDP, or by the register-then-connect chain); every offer it carried was withdrawn;
//! or the channel ended under it while its route stayed up (the peer dropped its half, or a
//! browser closed the data channel). The open answered "reconnect to the peer", which nobody can
//! do. The SDK restores a UDP channel only to a connection that began with one, and only when its
//! route falls back, so the only way to a fresh channel that works with any peer's agent is a
//! fresh connection, dialled by this side, whose mode is the one both ends use.
//!
//! Pure: the caller supplies the clock and records what is decided.

use std::time::Duration;
use web_time::Instant;

/// How long a re-dial may take before a call stops waiting for it. The SDK bounds the dial itself;
/// this bounds the call, inside a window's connect deadline.
pub(crate) const REDIAL_BUDGET: Duration = Duration::from_secs(30);

/// How long after a re-dial a call that still finds no UDP channel is refused outright rather than
/// re-dialling again: one re-dial per call, and a call placed later tries again.
pub(crate) const REDIAL_COOLDOWN: Duration = Duration::from_secs(60);

/// A re-dial a call made: when, and whether it has ended.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) struct Redial {
    pub(crate) at: Instant,
    pub(crate) ended: bool,
}

/// What an open does with a connection that has no UDP channel.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum NoChannel {
    /// Re-dial the peer with UDP on, and record it.
    Redial,
    /// A re-dial is under way: wait for it.
    Wait,
    /// This call's re-dial ended and brought no UDP channel: say why.
    Spent,
    /// A file transfer is moving over the link, and a re-dial would end it: the call is told to
    /// wait for it, and no re-dial is spent.
    TransferMoving,
}

/// The decision for a connection with no UDP channel, given the re-dial a call last made on it
/// and whether a file transfer is moving over the link.
pub(crate) fn on_no_channel(prior: Option<Redial>, now: Instant, transfer: bool) -> NoChannel {
    match prior {
        Some(r) if !r.ended && now.duration_since(r.at) < REDIAL_BUDGET => NoChannel::Wait,
        Some(r) if now.duration_since(r.at) < REDIAL_COOLDOWN => NoChannel::Spent,
        _ if transfer => NoChannel::TransferMoving,
        _ => NoChannel::Redial,
    }
}

/// Whether a re-dial is under way, so an open that finds no connection mid-re-dial waits.
pub(crate) fn redialling(prior: Option<Redial>, now: Instant) -> bool {
    on_no_channel(prior, now, false) == NoChannel::Wait
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_connection_without_udp_is_redialled_once_per_call() {
        let t0 = Instant::now();
        assert_eq!(on_no_channel(None, t0, false), NoChannel::Redial);
        let redial = Redial {
            at: t0,
            ended: false,
        };
        let soon = t0 + Duration::from_secs(2);
        assert_eq!(on_no_channel(Some(redial), soon, false), NoChannel::Wait);
        assert!(redialling(Some(redial), soon));
        let ended = Redial {
            ended: true,
            ..redial
        };
        assert_eq!(on_no_channel(Some(ended), soon, false), NoChannel::Spent);
        assert!(!redialling(Some(ended), soon));
    }

    #[test]
    fn a_redial_that_never_ends_stops_holding_the_call() {
        let t0 = Instant::now();
        let stuck = Redial {
            at: t0,
            ended: false,
        };
        assert_eq!(
            on_no_channel(Some(stuck), t0 + REDIAL_BUDGET, false),
            NoChannel::Spent,
            "a call waited on a re-dial past its budget"
        );
    }

    #[test]
    fn a_later_call_redials_again() {
        let t0 = Instant::now();
        let ended = Redial {
            at: t0,
            ended: true,
        };
        assert_eq!(
            on_no_channel(Some(ended), t0 + REDIAL_COOLDOWN, false),
            NoChannel::Redial
        );
    }

    #[test]
    fn a_link_carrying_a_file_transfer_is_not_redialled() {
        let t0 = Instant::now();
        assert_eq!(
            on_no_channel(None, t0, true),
            NoChannel::TransferMoving,
            "a call's re-dial would have cut a file transfer"
        );
        let ended = Redial {
            at: t0,
            ended: true,
        };
        assert_eq!(
            on_no_channel(Some(ended), t0 + REDIAL_COOLDOWN, true),
            NoChannel::TransferMoving
        );
        // One already under way is waited for, as before.
        let under_way = Redial {
            at: t0,
            ended: false,
        };
        assert_eq!(on_no_channel(Some(under_way), t0, true), NoChannel::Wait);
    }
}
