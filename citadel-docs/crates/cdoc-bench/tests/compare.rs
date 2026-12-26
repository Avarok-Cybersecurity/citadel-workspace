//! Head against base: a regression needs both the median and the p75 worse beyond the tolerance;
//! each side keeps its best run; new metrics are listed, not compared; the A/A spread is reported.

use cdoc_bench::compare::{compare, CompareError, Regression};
use cdoc_bench::schema::{Measurement, Report};
use cdoc_bench::stats::TimeSummary;
use std::collections::BTreeMap;

const TOL: Regression = Regression {
    tolerance_bp: 1500,
    floor_ns: 100,
};

fn run(metrics: &[(&str, u64, u64)]) -> Report {
    let mut m = BTreeMap::new();
    for &(name, median_ns, p75_ns) in metrics {
        let t = TimeSummary {
            median_ns,
            p95_ns: p75_ns,
            p75_ns: Some(p75_ns),
            min_ns: median_ns,
            iterations: 9,
            calibration_ns: Some(1),
        };
        m.insert(name.to_owned(), Measurement::Time(t));
    }
    m.insert("size".to_owned(), Measurement::Size { bytes: 1 });
    Report {
        machine: "m".to_owned(),
        commit: "c".to_owned(),
        runner_reference_ns: 1,
        metrics: m,
        competitors: BTreeMap::new(),
        browser: None,
    }
}

fn regressed(base: &[Report], head: &[Report]) -> Vec<String> {
    compare(base, head, &TOL)
        .unwrap()
        .regressed()
        .map(|r| r.metric.clone())
        .collect()
}

#[test]
fn a_2x_slowdown_on_both_statistics_regresses() {
    let base = [run(&[("x", 1000, 1100)]), run(&[("x", 1050, 1150)])];
    let head = [run(&[("x", 2000, 2200)]), run(&[("x", 2100, 2300)])];
    assert_eq!(regressed(&base, &head), ["x"]);
}

#[test]
fn one_statistic_worse_alone_does_not_regress() {
    let base = [run(&[("x", 1000, 1100)]), run(&[("x", 1000, 1100)])];
    let median_only = [run(&[("x", 1300, 1100)]), run(&[("x", 1300, 1100)])];
    let p75_only = [run(&[("x", 1000, 1500)]), run(&[("x", 1000, 1500)])];
    assert_eq!(regressed(&base, &median_only), Vec::<String>::new());
    assert_eq!(regressed(&base, &p75_only), Vec::<String>::new());
}

#[test]
fn within_tolerance_or_floor_does_not_regress() {
    let base = [
        run(&[("x", 1000, 1100), ("tiny", 200, 220)]),
        run(&[("x", 1000, 1100), ("tiny", 200, 220)]),
    ];
    let head = [
        run(&[("x", 1140, 1250), ("tiny", 290, 310)]),
        run(&[("x", 1140, 1250), ("tiny", 290, 310)]),
    ];
    assert_eq!(regressed(&base, &head), Vec::<String>::new());
}

#[test]
fn each_side_keeps_its_best_run() {
    // One slow head run (a noisy neighbour) next to one at the base's speed: not a regression.
    let base = [run(&[("x", 1000, 1100)]), run(&[("x", 1000, 1100)])];
    let head = [run(&[("x", 3000, 3300)]), run(&[("x", 1010, 1110)])];
    assert_eq!(regressed(&base, &head), Vec::<String>::new());
}

#[test]
fn a_metric_the_base_lacks_is_new_not_compared() {
    let base = [run(&[("x", 1000, 1100)]), run(&[("x", 1000, 1100)])];
    let head = [
        run(&[("x", 1000, 1100), ("y", 5, 5)]),
        run(&[("x", 1000, 1100), ("y", 5, 5)]),
    ];
    let c = compare(&base, &head, &TOL).unwrap();
    assert_eq!(c.new, ["y"]);
    assert_eq!(c.rows.len(), 1);
}

#[test]
fn the_aa_spread_names_the_widest_disagreement() {
    let base = [
        run(&[("x", 1000, 1100), ("y", 100, 110)]),
        run(&[("x", 1100, 1200), ("y", 100, 110)]),
    ];
    let head = [
        run(&[("x", 1000, 1100), ("y", 150, 160)]),
        run(&[("x", 1000, 1100), ("y", 100, 110)]),
    ];
    let aa = compare(&base, &head, &TOL).unwrap().aa;
    assert_eq!((aa.worst_bp, aa.worst_metric.as_str()), (5000, "y"));
}

#[test]
fn one_run_a_side_is_refused() {
    let one = [run(&[("x", 1, 1)])];
    let two = [run(&[("x", 1, 1)]), run(&[("x", 1, 1)])];
    assert_eq!(
        compare(&one, &two, &TOL),
        Err(CompareError::TooFewRuns { base: 1, head: 2 })
    );
}

#[test]
fn a_result_without_p75_is_refused() {
    let mut old = run(&[("x", 1, 1)]);
    if let Some(Measurement::Time(t)) = old.metrics.get_mut("x") {
        t.p75_ns = None;
    }
    let two = [run(&[("x", 1, 1)]), run(&[("x", 1, 1)])];
    assert!(matches!(
        compare(&[old.clone(), old], &two, &TOL),
        Err(CompareError::NoP75(_))
    ));
}
