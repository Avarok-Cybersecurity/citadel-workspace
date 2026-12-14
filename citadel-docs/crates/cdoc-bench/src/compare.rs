//! Head against base on the same runner: the regression gate. A runner's CPU model moves our
//! medians by up to 2.5x and a calibration workload cannot cancel that (it differs per metric
//! family), so a change is judged against main's harness measured on the same machine, the two
//! runs interleaved. A metric regresses only when the head is worse than the base beyond the
//! tolerance on BOTH its median and its p75, so one noisy sample cannot fail it. Each side keeps
//! its best (lowest) median and p75 over its runs: noise on a shared runner only ever slows, and a
//! whole process can land in a slow mode, so the workflow runs three processes a side.
//!
//! The A/A spread (base against base, head against head) is how far the same code disagrees with
//! itself on this runner; it is reported with every comparison so the tolerance can be watched.

use crate::schema::{Measurement, Report};
use serde::Deserialize;

/// `[regression]` in `bench/budgets.toml`. No defaults: each number is written out with its reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Regression {
    /// How much worse than the base the head may be, basis points (1500 = 15 %).
    pub tolerance_bp: u64,
    /// The least slack, nanoseconds, so a sub-microsecond median cannot fail on a few ns.
    pub floor_ns: u64,
}

impl Regression {
    /// Whether `head` is worse than `base` beyond the tolerance and the floor.
    #[must_use]
    pub fn worse(&self, head: u64, base: u64) -> bool {
        let slack = (u128::from(base) * u128::from(self.tolerance_bp) / 10_000)
            .max(u128::from(self.floor_ns));
        u128::from(head) > u128::from(base) + slack
    }
}

/// One side's best median and p75 over its runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Best {
    /// The lowest median.
    pub median_ns: u64,
    /// The lowest p75.
    pub p75_ns: u64,
}

/// One metric, both sides.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    /// The metric.
    pub metric: String,
    /// main's harness.
    pub base: Best,
    /// This change's harness.
    pub head: Best,
    /// Worse beyond the tolerance on both statistics.
    pub regressed: bool,
}

/// How far the same code disagreed with itself, over every timed metric of both sides.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spread {
    /// The median disagreement of two runs' medians, basis points (500 = 5 %).
    pub median_bp: u64,
    /// The largest.
    pub worst_bp: u64,
    /// Where the largest was.
    pub worst_metric: String,
}

/// The comparison.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Comparison {
    /// Every metric both sides measured.
    pub rows: Vec<Row>,
    /// Timed metrics of the head that the base does not have: new, so not compared.
    pub new: Vec<String>,
    /// The A/A spread.
    pub aa: Spread,
}

impl Comparison {
    /// The metrics that regressed.
    pub fn regressed(&self) -> impl Iterator<Item = &Row> {
        self.rows.iter().filter(|r| r.regressed)
    }
}

/// Why two sides cannot be compared.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CompareError {
    /// The A/A spread needs two runs of each side.
    #[error("need at least two runs of each side, got {base} base and {head} head")]
    TooFewRuns {
        /// Base runs.
        base: usize,
        /// Head runs.
        head: usize,
    },
    /// A timed result without a p75 (written by a harness older than the comparison).
    #[error("{0} has no p75")]
    NoP75(String),
}

fn timed(r: &Report, metric: &str) -> Option<(u64, Option<u64>)> {
    match r.metrics.get(metric) {
        Some(Measurement::Time(t)) => Some((t.median_ns, t.p75_ns)),
        _ => None,
    }
}

fn best(runs: &[Report], metric: &str) -> Result<Option<Best>, CompareError> {
    let mut out: Option<Best> = None;
    for r in runs {
        let Some((median_ns, p75)) = timed(r, metric) else {
            return Ok(None);
        };
        let p75_ns = p75.ok_or_else(|| CompareError::NoP75(metric.to_owned()))?;
        out = Some(out.map_or(Best { median_ns, p75_ns }, |b| Best {
            median_ns: b.median_ns.min(median_ns),
            p75_ns: b.p75_ns.min(p75_ns),
        }));
    }
    Ok(out)
}

fn disagreement_bp(a: u64, b: u64) -> u64 {
    let (lo, hi) = (a.min(b).max(1), a.max(b));
    u64::try_from(u128::from(hi - lo.min(hi)) * 10_000 / u128::from(lo)).unwrap_or(u64::MAX)
}

/// Compares `head` runs against `base` runs taken on the same runner.
pub fn compare(
    base: &[Report],
    head: &[Report],
    tolerance: &Regression,
) -> Result<Comparison, CompareError> {
    if base.len() < 2 || head.len() < 2 {
        return Err(CompareError::TooFewRuns {
            base: base.len(),
            head: head.len(),
        });
    }
    let (mut rows, mut new, mut aa) = (Vec::new(), Vec::new(), Vec::new());
    for metric in head[0].metrics.keys() {
        let Some(h) = best(head, metric)? else {
            continue;
        };
        for side in [base, head] {
            if let (Some((a, _)), Some((b, _))) = (timed(&side[0], metric), timed(&side[1], metric))
            {
                aa.push((disagreement_bp(a, b), metric.clone()));
            }
        }
        match best(base, metric)? {
            None => new.push(metric.clone()),
            Some(b) => rows.push(Row {
                metric: metric.clone(),
                regressed: tolerance.worse(h.median_ns, b.median_ns)
                    && tolerance.worse(h.p75_ns, b.p75_ns),
                base: b,
                head: h,
            }),
        }
    }
    aa.sort();
    let (worst_bp, worst_metric) = aa.last().cloned().unwrap_or_default();
    let median_bp = aa.get(aa.len().saturating_sub(1) / 2).map_or(0, |x| x.0);
    Ok(Comparison {
        rows,
        new,
        aa: Spread {
            median_bp,
            worst_bp,
            worst_metric,
        },
    })
}

fn pct(bp: u64) -> String {
    format!("{}.{} %", bp / 100, (bp % 100) / 10)
}

impl Comparison {
    /// The job-summary section: the verdict, the A/A spread, every regression, then every row.
    #[must_use]
    pub fn markdown(&self, tolerance: &Regression) -> String {
        use std::fmt::Write as _;
        let regressed: Vec<&Row> = self.regressed().collect();
        let mut s = String::from("### Head against base, same runner\n\n");
        let _ = writeln!(
            s,
            "{} of {} timed metrics worse than main beyond {} (floor {} ns) on both median and p75. \
             A/A spread (the same code against itself on this runner): median {}, worst {} (`{}`).\n",
            regressed.len(),
            self.rows.len(),
            pct(tolerance.tolerance_bp),
            tolerance.floor_ns,
            pct(self.aa.median_bp),
            pct(self.aa.worst_bp),
            self.aa.worst_metric,
        );
        s.push_str("| metric | base median | head median | base p75 | head p75 | |\n|---|---|---|---|---|---|\n");
        for r in regressed
            .iter()
            .copied()
            .chain(self.rows.iter().filter(|r| !r.regressed))
        {
            let _ = writeln!(
                s,
                "| `{}` | {} | {} | {} | {} | {} |",
                r.metric,
                r.base.median_ns,
                r.head.median_ns,
                r.base.p75_ns,
                r.head.p75_ns,
                if r.regressed { "REGRESSED" } else { "ok" },
            );
        }
        if !self.new.is_empty() {
            let _ = writeln!(s, "\nNew, not compared: {}", self.new.join(", "));
        }
        s
    }
}
