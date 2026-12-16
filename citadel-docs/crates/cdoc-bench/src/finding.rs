//! Why the gate is red: every finding [`crate::budget::check`] and the docs rows can report.

use crate::budget::Stat;
use crate::stats::basis_points;
use std::fmt;

/// One reason the gate is red.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Finding {
    /// A metric without a budget.
    NoBudget(String),
    /// A budget for a metric the report does not have.
    UnknownMetric(String),
    /// A budget on a stat the metric does not have (bytes on a timing, or the reverse).
    WrongStat(String),
    /// A timed metric of ours without its calibration, which its budget cannot be judged without.
    Uncalibrated(String),
    /// Over budget.
    OverBudget {
        /// The metric.
        metric: String,
        /// What it measured.
        value: u64,
        /// What it may be.
        allowed: u64,
    },
    /// Over an owner's ceiling.
    OverCeiling {
        /// The metric.
        metric: String,
        /// The stat limited.
        stat: Stat,
        /// What it measured.
        value: u64,
        /// The ceiling.
        ceiling: u64,
    },
    /// Slower than a measured competitor (medians).
    SlowerThan {
        /// The metric.
        metric: String,
        /// The competitor.
        tool: String,
        /// Our median.
        ours_ns: u64,
        /// Theirs.
        theirs_ns: u64,
    },
    /// A browser product ahead of ours on a Docs row (`crate::docs_rows`).
    Behind(crate::docs_rows::Behind),
}

impl fmt::Display for Finding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoBudget(m) => write!(f, "no budget for {m}"),
            Self::UnknownMetric(m) => write!(f, "budget for unknown metric {m}"),
            Self::WrongStat(m) => write!(f, "budget for {m} limits a stat it does not have"),
            Self::Uncalibrated(m) => write!(
                f,
                "{m} carries no calibration, so its budget cannot judge it"
            ),
            Self::OverBudget {
                metric,
                value,
                allowed,
            } => write!(f, "{metric} over budget: {value} > {allowed} allowed"),
            Self::OverCeiling {
                metric,
                stat,
                value,
                ceiling,
            } => write!(
                f,
                "{metric} over the owner's ceiling: {} {value} > {ceiling}",
                stat.label()
            ),
            Self::SlowerThan {
                metric,
                tool,
                ours_ns,
                theirs_ns,
            } => {
                let bp = basis_points(*ours_ns, *theirs_ns).unwrap_or(u64::MAX);
                write!(
                    f,
                    "{metric} slower than {tool}: ours {ours_ns} ns median vs {theirs_ns} ns ({bp} bp)"
                )
            }
            Self::Behind(behind) => write!(f, "{behind}"),
        }
    }
}
