//! The runner's own speed, so a slow shared runner cannot fail a PR that changed nothing. Before
//! the metrics, `cdoc-bench run` times a fixed pure-CPU workload that no code of ours touches
//! ([`reference_workload`]); `bench/budgets.toml` records its median on a normal runner. When a
//! run's reference is slower than that by more than `slow_factor_bp`, every budget overrun in the
//! run is reported as "slow runner, not gated": visible in the table and the log, never silent.
//! Everything measured against the same machine in the same run stays gated: the competitor
//! comparisons (the release gate), the owner's ceilings, and missing or unknown budgets.
//!
//! Calibration. A shared runner's speed is not one number: the same tree measured 15.4 us and
//! 32.6 us on one metric on the same day (one CPU model 66 % apart), while the pure-CPU reference
//! moved 21 %; memory and allocator contention from neighbours move our metrics and not it. So
//! every metric of ours is bracketed by a calibration workload with the same mix (allocation,
//! pointer chasing, ordered-map work, integer hashing), timed just before and just after it, and
//! the gate judges the median scaled to the runner the limits were measured on:
//! `median * calibration_ns / this metric's calibration median` ([`Runner::calibrated`]).
//!
//! The noise floor (`floor_ns`) is the least slack a timed budget allows, so a sub-microsecond
//! median cannot fail on tens of nanoseconds; above `floor_ns / tolerance` it changes nothing.

use crate::budget::Finding;
use crate::prng::SplitMix64;
use crate::stats::{sample, Clock, Iterations, StatsError};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::hint::black_box;

/// The plan key of the reference workload.
pub const REFERENCE: &str = "runner_reference";
/// Rounds of the reference workload: a few milliseconds on the runner.
pub const REFERENCE_ROUNDS: u32 = 1_000_000;

/// The reference workload: `SplitMix64` folded with the FNV-1a multiply, `rounds` times. Integer
/// arithmetic only, no memory traffic, nothing of ours: it moves only when the CPU does.
#[must_use]
pub fn reference_workload(rounds: u32) -> u64 {
    let mut rng = SplitMix64::new(black_box(0x5245_4645_5245_4e43));
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for _ in 0..rounds {
        h = (h ^ rng.next_u64()).wrapping_mul(0x0100_0000_01b3);
    }
    black_box(h)
}

/// The plan key of the calibration workload.
pub const CALIBRATION: &str = "runner_calibration";
/// Nodes of the calibration workload: a few hundred microseconds on the runner.
pub const CALIBRATION_NODES: usize = 8192;

/// The calibration workload: `nodes` small heap allocations, an ordered map over them, then
/// random reads and writes back through the allocations. Deterministic, nothing of ours.
#[must_use]
pub fn calibration_workload(nodes: usize) -> u64 {
    let mut rng = SplitMix64::new(black_box(0x4341_4c49_4252_4154));
    let mut cells: Vec<Box<[u64; 4]>> = (0..nodes)
        .map(|_| Box::new([rng.next_u64(), rng.next_u64(), 0, 0]))
        .collect();
    let mut map = BTreeMap::new();
    for (i, c) in cells.iter().enumerate() {
        map.insert(c[0], i);
    }
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for (&k, &i) in &map {
        h = (h ^ k ^ cells[i][1]).wrapping_mul(0x0100_0000_01b3);
    }
    let len = u64::try_from(nodes.max(1)).unwrap_or(u64::MAX);
    for _ in 0..nodes {
        let i = usize::try_from(rng.next_u64() % len).unwrap_or(0);
        cells[i][2] ^= h;
        h = h.wrapping_add(cells[i][3]).rotate_left(7);
    }
    black_box(h)
}

/// The calibration workload's median under the plan entry [`CALIBRATION`].
pub fn calibration_median(clock: &dyn Clock, plan: Iterations) -> Result<u64, StatsError> {
    let t = sample(clock, plan, || {
        black_box(calibration_workload(CALIBRATION_NODES));
        Ok::<(), StatsError>(())
    })?;
    Ok(t.median_ns)
}

/// `[runner]` in `bench/budgets.toml`. No defaults: each number is written out with its reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Runner {
    /// The reference workload's median on a normal runner, nanoseconds.
    pub reference_ns: u64,
    /// How much slower (basis points of `reference_ns`; 12500 = 1.25 x) a run's reference may be
    /// before its budgets stop gating.
    pub slow_factor_bp: u64,
    /// The least slack of a timed budget, nanoseconds.
    pub floor_ns: u64,
    /// The calibration workload's median on the runner the limits were measured on, nanoseconds.
    pub calibration_ns: u64,
}

/// Whether this run's budgets gate.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    /// The runner is within `slow_factor_bp` of the baseline.
    Gated {
        /// The run's reference median.
        measured_ns: u64,
    },
    /// The runner is slower than allowed: budget overruns are reported, not gated.
    SlowRunner {
        /// The run's reference median.
        measured_ns: u64,
    },
}

impl Runner {
    /// `median_ns` scaled to the limits' runner: `median_ns * calibration_ns / run_calibration_ns`.
    /// A zero calibration (a clock that did not move) leaves the median as measured.
    #[must_use]
    pub fn calibrated(&self, median_ns: u64, run_calibration_ns: u64) -> u64 {
        if run_calibration_ns == 0 {
            return median_ns;
        }
        let v = u128::from(median_ns) * u128::from(self.calibration_ns)
            / u128::from(run_calibration_ns);
        u64::try_from(v).unwrap_or(u64::MAX)
    }

    /// The verdict for a run whose reference took `measured_ns`.
    #[must_use]
    pub fn verdict(&self, measured_ns: u64) -> Verdict {
        let limit = u128::from(self.reference_ns) * u128::from(self.slow_factor_bp) / 10_000;
        if u128::from(measured_ns) > limit {
            Verdict::SlowRunner { measured_ns }
        } else {
            Verdict::Gated { measured_ns }
        }
    }
}

/// The gate's outcome: what fails the run, and what a slow runner waived.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Gate {
    /// The run's verdict.
    pub verdict: Verdict,
    /// Findings that fail the run.
    pub red: Vec<Finding>,
    /// Budget overruns reported but not gated (slow runner only).
    pub waived: Vec<Finding>,
}

impl Gate {
    /// Splits `findings` by `verdict`: on a slow runner only budget overruns are waived.
    #[must_use]
    pub fn new(verdict: Verdict, findings: Vec<Finding>) -> Self {
        let (waived, red) = match verdict {
            Verdict::Gated { .. } => (Vec::new(), findings),
            Verdict::SlowRunner { .. } => findings
                .into_iter()
                .partition(|f| matches!(f, Finding::OverBudget { .. })),
        };
        Self {
            verdict,
            red,
            waived,
        }
    }

    /// Green: nothing fails the run.
    #[must_use]
    pub fn is_green(&self) -> bool {
        self.red.is_empty()
    }
}
