//! Calibration: a median is judged scaled to the limits' runner by the calibration measured around
//! it, so a contended runner cannot fail a change that is not slower, while a real regression on
//! the same runner still fails. Owner ceilings stay absolute; a timed metric without its
//! calibration fails rather than passing unjudged.

use cdoc_bench::budget::{check, parse, Finding};
use cdoc_bench::runner::{calibration_workload, Runner};
use cdoc_bench::schema::{CompetitorResult, Measurement, Report};
use cdoc_bench::stats::TimeSummary;
use std::collections::BTreeMap;

const BUDGETS: &str = r#"
[runner]
reference_ns = 1000
slow_factor_bp = 12500
floor_ns = 0
calibration_ns = 1000

[regression]
tolerance_bp = 1500
floor_ns = 100

[budget."crdt/10p"]
stat = "median_ns"
limit = 100
tolerance_bp = 2000
ceiling = { stat = "p95_ns", value = 300 }
"#;

fn report(median_ns: u64, p95_ns: u64, calibration_ns: Option<u64>) -> Report {
    let mut metrics = BTreeMap::new();
    let t = TimeSummary {
        median_ns,
        p95_ns,
        p75_ns: None,
        min_ns: median_ns,
        iterations: 9,
        calibration_ns,
    };
    metrics.insert("crdt/10p".to_owned(), Measurement::Time(t));
    Report {
        machine: "m".to_owned(),
        commit: "c".to_owned(),
        runner_reference_ns: 1000,
        metrics,
        competitors: BTreeMap::new(),
        browser: None,
    }
}

fn findings(r: &Report) -> Vec<Finding> {
    check(r, &parse(BUDGETS).unwrap())
}

#[test]
fn a_contended_runner_does_not_fail_an_unchanged_median() {
    // Twice the limit, on a runner whose calibration also took twice the baseline: judged at 100.
    assert_eq!(findings(&report(200, 200, Some(2000))), vec![]);
}

#[test]
fn a_real_regression_fails_on_any_runner() {
    // 2x slower than the limit on a baseline-speed runner, and on a contended one.
    for (median, calibration) in [(200, 1000), (400, 2000)] {
        let f = findings(&report(median, 200, Some(calibration)));
        assert_eq!(
            f,
            vec![Finding::OverBudget {
                metric: "crdt/10p".to_owned(),
                value: 200,
                allowed: 120,
            }],
            "median {median} calibration {calibration}"
        );
    }
}

#[test]
fn a_fast_runner_does_not_hide_a_regression() {
    // A runner twice as fast measures the 2x regression at the limit; calibrated, it is 200.
    assert!(matches!(
        findings(&report(100, 100, Some(500))).as_slice(),
        [Finding::OverBudget { value: 200, .. }]
    ));
}

#[test]
fn owner_ceilings_judge_the_measured_stat() {
    let f = findings(&report(100, 400, Some(4000)));
    assert!(f
        .iter()
        .any(|x| matches!(x, Finding::OverCeiling { value: 400, .. })));
}

#[test]
fn a_timed_metric_without_calibration_fails() {
    assert_eq!(
        findings(&report(10, 10, None)),
        vec![Finding::Uncalibrated("crdt/10p".to_owned())]
    );
}

#[test]
fn calibrated_scales_by_the_baseline_and_ignores_a_zero() {
    let runner = parse(BUDGETS).unwrap().runner;
    assert_eq!(runner.calibrated(300, 1500), 200);
    assert_eq!(runner.calibrated(300, 0), 300);
    assert_eq!(
        Runner {
            calibration_ns: u64::MAX,
            ..runner
        }
        .calibrated(u64::MAX, 1),
        u64::MAX
    );
}

#[test]
fn the_calibration_workload_is_deterministic() {
    assert_eq!(calibration_workload(64), calibration_workload(64));
    assert_ne!(calibration_workload(64), calibration_workload(65));
}

#[test]
fn a_competitor_result_without_calibration_still_parses() {
    let json = r#"{"status":"measured","median_ns":2,"p95_ns":3,"min_ns":1,"iterations":3}"#;
    let parsed: CompetitorResult = serde_json::from_str(json).unwrap();
    assert!(matches!(parsed, CompetitorResult::Measured(t) if t.calibration_ns.is_none()));
}
