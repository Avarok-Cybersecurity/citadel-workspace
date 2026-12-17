//! The worst quality a working path may show before it must be left (owner refinement,
//! 2026-12-16: "if it works, don't fix it"). A path at or above its traffic class's floor is
//! kept, however much better another path has become, unless opportunistic upgrades are on.

use std::time::Duration;

use super::{MeasuredQuality, TrafficClass};

/// The acceptable limits for one traffic class. A measured path breaches the floor when ANY
/// measured figure exceeds its limit; an unmeasured figure never does.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct QualityFloor {
    /// The longest acceptable smoothed round trip.
    pub max_rtt: Duration,
    /// The highest acceptable packet loss, in percent (0.0 to 100.0).
    pub max_loss_pct: f64,
    /// The highest acceptable jitter (variation of the round trip).
    pub max_jitter: Duration,
}

impl QualityFloor {
    /// Whether any measured figure of `q` is past this floor; an unmeasured one never is.
    pub fn breached_by(&self, q: &MeasuredQuality) -> bool {
        q.rtt.is_some_and(|rtt| rtt > self.max_rtt)
            || q.loss_pct.is_some_and(|loss| loss > self.max_loss_pct)
            || q.jitter.is_some_and(|jitter| jitter > self.max_jitter)
    }

    /// Messaging, control and files. These retransmit, so they tolerate loss and jitter far
    /// better than media, and only a grossly sick path should be left:
    /// - 400 ms round trip: beyond it a chat or control exchange reads as stalled (ITU-T G.114
    ///   puts one-way delay above 400 ms as unacceptable even for non-interactive use).
    /// - 5 % loss: loss-based congestion control (QUIC's NewReno/CUBIC) collapses throughput well
    ///   before that; above it a file transfer crawls.
    /// - 200 ms jitter: retransmission absorbs ordinary jitter; this much means a failing link.
    pub const RELIABLE: Self = Self {
        max_rtt: Duration::from_millis(400),
        max_loss_pct: 5.0,
        max_jitter: Duration::from_millis(200),
    };

    /// Streaming media and datagrams, which nothing retransmits. Tighter on loss and jitter:
    /// - 300 ms round trip: about 150 ms one way, ITU-T G.114's limit for good interactive voice.
    /// - 2 % loss: what Opus in-band FEC and video error concealment hide; above 2–3 % the
    ///   artefacts are audible and visible.
    /// - 30 ms jitter: typical adaptive jitter buffers run 20–60 ms; past 30 ms they either add
    ///   delay beyond the round-trip budget or drop late frames.
    pub const UNRELIABLE: Self = Self {
        max_rtt: Duration::from_millis(300),
        max_loss_pct: 2.0,
        max_jitter: Duration::from_millis(30),
    };
}

/// A [`QualityFloor`] for each [`TrafficClass`].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct QualityFloors {
    pub reliable: QualityFloor,
    pub unreliable: QualityFloor,
}

impl QualityFloors {
    /// [`QualityFloor::RELIABLE`] and [`QualityFloor::UNRELIABLE`].
    pub const OWNER_DEFAULT: Self = Self {
        reliable: QualityFloor::RELIABLE,
        unreliable: QualityFloor::UNRELIABLE,
    };

    /// The floor for `traffic`.
    pub fn of(&self, traffic: TrafficClass) -> &QualityFloor {
        match traffic {
            TrafficClass::Reliable => &self.reliable,
            TrafficClass::Unreliable => &self.unreliable,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{QualityFloor, QualityFloors};
    use crate::proto::TrafficClass;
    use std::time::Duration;

    #[test]
    fn media_floors_are_tighter_on_loss_jitter_and_round_trip() {
        let floors = QualityFloors::OWNER_DEFAULT;
        let (r, u) = (
            floors.of(TrafficClass::Reliable),
            floors.of(TrafficClass::Unreliable),
        );
        assert_eq!(*r, QualityFloor::RELIABLE);
        assert_eq!(*u, QualityFloor::UNRELIABLE);
        assert!(u.max_loss_pct < r.max_loss_pct);
        assert!(u.max_jitter < r.max_jitter);
        assert!(u.max_rtt < r.max_rtt);
        assert_eq!(u.max_jitter, Duration::from_millis(30));
        assert_eq!(r.max_rtt, Duration::from_millis(400));
    }
}
