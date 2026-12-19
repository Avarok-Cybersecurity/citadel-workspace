//! Why a P2P connection was closed on purpose.
//!
//! A deliberate drop and a lost link used to reach the peer identically, so the peer could only
//! redial. The reason travels two ways:
//!
//! - in `PeerSignal::Disconnect.reason`. The server does not relay a peer's `Disconnect` as
//!   bytes: it decodes it, builds the signals it sends from its fields, and copies the reason
//!   across, unless only a server may set it ([`from_peer`]).
//! - on the connection's own negotiation lane, end to end, before the `Disconnect` is sent: the
//!   peer's SDK records it against the connection ([`PeerClosing`]) and acknowledges it, and
//!   only then does the closing side disconnect. Whatever the server rebuilt, the peer reports
//!   the `Disconnect` that follows with the reason it recorded.

use citadel_io::Mutex;
use std::sync::Arc;

pub use citadel_link::DisconnectReason;

/// The reason the peer gave, over the lane, for closing one connection. Written by the lane's
/// receive task and read by every path that reports that connection's end.
#[derive(Clone, Default)]
pub struct PeerClosing {
    reason: Arc<Mutex<Option<DisconnectReason>>>,
}

impl std::fmt::Debug for PeerClosing {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("PeerClosing").field(&self.reason()).finish()
    }
}

impl PeerClosing {
    /// Records what the peer gave on the lane; a reason only a server sets is not the peer's to
    /// give, and is not recorded.
    pub(crate) fn record(&self, reason: DisconnectReason) {
        if let Some(reason) = from_peer(Some(reason)) {
            *self.reason.lock() = Some(reason);
        } else {
            log::warn!(target: "citadel", "negotiation lane: the peer closed with a reason only a server sets ({reason:?}); ignored");
        }
    }

    /// The reason the peer gave for closing this connection, if it gave one.
    pub fn reason(&self) -> Option<DisconnectReason> {
        *self.reason.lock()
    }
}

/// The reason to report for a connection's end: the one its `Disconnect` carried, or else the
/// one the peer gave on the lane (a server that rebuilt the signal without it).
pub(crate) fn reported_reason(
    carried: Option<DisconnectReason>,
    closing: Option<&PeerClosing>,
) -> Option<DisconnectReason> {
    carried.or_else(|| closing.and_then(PeerClosing::reason))
}

/// `reason` as a peer may give it: a reason only a server sets is dropped, so what the peer sent
/// is a plain disconnect. Applied wherever a reason comes from a peer: the server rebuilding a
/// peer's `Disconnect`, and the lane.
pub(crate) fn from_peer(reason: Option<DisconnectReason>) -> Option<DisconnectReason> {
    reason.filter(|reason| !reason.is_server_only())
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_negotiation::{RenegotiationReason, SettingId};

    const RENEGOTIATION: DisconnectReason = DisconnectReason::Renegotiation {
        setting: SettingId::KEY_PROFILE,
        reason: RenegotiationReason::PeerLegacy,
    };

    #[test]
    fn the_carried_reason_wins_and_the_lane_fills_a_missing_one() {
        let closing = PeerClosing::default();
        assert_eq!(reported_reason(None, Some(&closing)), None);
        closing.record(RENEGOTIATION);
        assert_eq!(reported_reason(None, Some(&closing)), Some(RENEGOTIATION));
        let other = DisconnectReason::Renegotiation {
            setting: SettingId::MEDIA_TRANSPORT,
            reason: RenegotiationReason::Desync,
        };
        assert_eq!(reported_reason(Some(other), Some(&closing)), Some(other));
        assert_eq!(reported_reason(None, None), None);
    }

    /// Control: drop the filter in `from_peer`, and a peer's park mark is carried and recorded.
    #[test]
    fn a_reason_only_a_server_sets_is_never_taken_from_a_peer() {
        assert_eq!(from_peer(Some(DisconnectReason::SessionParked)), None);
        assert_eq!(from_peer(Some(RENEGOTIATION)), Some(RENEGOTIATION));
        assert_eq!(from_peer(None), None);
        let closing = PeerClosing::default();
        closing.record(DisconnectReason::SessionParked);
        assert_eq!(closing.reason(), None);
        closing.record(RENEGOTIATION);
        closing.record(DisconnectReason::SessionParked);
        assert_eq!(closing.reason(), Some(RENEGOTIATION));
    }
}
