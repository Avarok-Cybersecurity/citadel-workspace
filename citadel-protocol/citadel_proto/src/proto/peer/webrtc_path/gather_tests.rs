use super::*;

const DEADLINE: Duration = Duration::from_secs(10);

fn s(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

/// Runs a gathering whose first candidate arrives at `first` (never, if `None`) and whose browser
/// never reports completion, as the page host's loop does. Returns how it ended and when.
fn run(first: Option<Duration>) -> (Result<GatherStep, NoIceCandidates>, Duration) {
    let mut elapsed = Duration::ZERO;
    loop {
        let found_any = first.is_some_and(|at| at <= elapsed);
        match next_step(elapsed, found_any, GATHER_PATIENCE, DEADLINE) {
            Ok(GatherStep::Wait(wait)) => {
                assert!(!wait.is_zero(), "a zero wait would spin at {elapsed:?}");
                elapsed += wait;
            }
            ended => return (ended, elapsed),
        }
    }
}

#[test]
fn a_gathering_that_never_finds_a_candidate_fails_at_its_deadline() {
    let (ended, at) = run(None);
    assert_eq!(ended, Err(NoIceCandidates { deadline: DEADLINE }));
    assert_eq!(at, DEADLINE);
}

#[test]
fn a_gathering_with_candidates_ends_at_its_patience() {
    let (ended, at) = run(Some(s(1)));
    assert_eq!(ended, Ok(GatherStep::Finish));
    assert_eq!(at, GATHER_PATIENCE);
}

#[test]
fn a_late_first_candidate_before_the_deadline_still_ends_the_gathering() {
    let (ended, at) = run(Some(s(7)));
    assert_eq!(ended, Ok(GatherStep::Finish));
    assert!(at >= s(7) && at < DEADLINE, "ended at {at:?}");
}

#[test]
fn the_deadline_bounds_the_patience_when_it_is_shorter() {
    let short = Duration::from_secs(1);
    assert_eq!(
        next_step(Duration::ZERO, false, GATHER_PATIENCE, short),
        Ok(GatherStep::Wait(short))
    );
    assert_eq!(
        next_step(short, false, GATHER_PATIENCE, short),
        Err(NoIceCandidates { deadline: short })
    );
}

#[test]
fn the_failure_survives_the_io_error_a_host_carries_it_in() {
    let err: io::Error = NoIceCandidates { deadline: DEADLINE }.into();
    assert!(NoIceCandidates::is(&err));
    assert_eq!(err.kind(), io::ErrorKind::TimedOut);
    assert!(err.to_string().contains("no ICE candidate"));
    assert!(!NoIceCandidates::is(&io::Error::new(
        io::ErrorKind::TimedOut,
        "no ICE candidate was gathered within 10s"
    )));
}

#[test]
fn an_exchange_that_gathered_nothing_names_its_stage_failure() {
    let none: io::Error = NoIceCandidates { deadline: DEADLINE }.into();
    assert_eq!(no_path_failure(&none), StageFailure::NoIceCandidates);
    let other = io::Error::new(
        io::ErrorKind::TimedOut,
        "the data channel failed before it opened",
    );
    assert_eq!(no_path_failure(&other), StageFailure::PunchFailed);
}
