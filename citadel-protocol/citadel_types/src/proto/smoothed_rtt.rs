//! A link's smoothed round-trip time: the exponentially weighted moving average of RFC 6298
//! §2 (`SRTT <- 7/8 SRTT + 1/8 R'`), seeded by the first sample. Pure: the caller measures.

use std::time::Duration;

/// The smoothed round-trip time of one link, `None` until its first sample.
#[derive(Copy, Clone, Debug, Default, PartialEq, Eq)]
pub struct SmoothedRtt {
    srtt_ns: Option<u64>,
}

impl SmoothedRtt {
    /// How much of each new sample enters the average: 1/8 (RFC 6298's alpha).
    pub const GAIN_DENOMINATOR: u64 = 8;

    /// Folds `sample` in and returns the new average.
    pub fn observe(&mut self, sample: Duration) -> Duration {
        let sample_ns = u64::try_from(sample.as_nanos()).unwrap_or(u64::MAX);
        let next = match self.srtt_ns {
            None => sample_ns,
            Some(srtt) => {
                let weighted = u128::from(srtt) * u128::from(Self::GAIN_DENOMINATOR - 1)
                    + u128::from(sample_ns);
                u64::try_from(weighted / u128::from(Self::GAIN_DENOMINATOR)).unwrap_or(u64::MAX)
            }
        };
        self.srtt_ns = Some(next);
        Duration::from_nanos(next)
    }

    /// The average so far; `None` before any sample.
    pub fn get(&self) -> Option<Duration> {
        self.srtt_ns.map(Duration::from_nanos)
    }

    /// The average in whole milliseconds, rounded, saturating at `u32::MAX`.
    pub fn millis(&self) -> Option<u32> {
        self.srtt_ns
            .map(|ns| u32::try_from(ns.saturating_add(500_000) / 1_000_000).unwrap_or(u32::MAX))
    }
}

#[cfg(test)]
mod tests {
    use super::SmoothedRtt;
    use std::time::Duration;

    const MS: fn(u64) -> Duration = Duration::from_millis;

    #[test]
    fn nothing_is_known_before_a_sample_and_the_first_one_is_taken_whole() {
        let mut rtt = SmoothedRtt::default();
        assert_eq!((rtt.get(), rtt.millis()), (None, None));
        assert_eq!(rtt.observe(MS(80)), MS(80));
        assert_eq!(rtt.millis(), Some(80));
    }

    #[test]
    fn a_spike_moves_the_average_by_an_eighth_not_to_the_spike() {
        let mut rtt = SmoothedRtt::default();
        rtt.observe(MS(40));
        assert_eq!(rtt.observe(MS(200)), MS(60));
        // Negative control: an unsmoothed estimator would now read the last sample.
        assert_ne!(rtt.get(), Some(MS(200)));
    }

    #[test]
    fn a_steady_link_converges_on_its_round_trip() {
        let mut rtt = SmoothedRtt::default();
        rtt.observe(MS(300));
        for _ in 0..64 {
            rtt.observe(MS(20));
        }
        assert_eq!(rtt.millis(), Some(20));
    }

    #[test]
    fn extreme_samples_saturate_instead_of_overflowing() {
        let mut rtt = SmoothedRtt::default();
        rtt.observe(Duration::MAX);
        rtt.observe(Duration::MAX);
        assert_eq!(rtt.millis(), Some(u32::MAX));
    }
}
