use super::*;

const DEADLINE: Duration = Duration::from_secs(10);

fn s(secs: u64) -> Duration {
    Duration::from_secs(secs)
}

fn run(first: Option<Duration>) -> (Result<GatherStep, NoIceCandidates>, Duration) {
    run_finding(first, Found::Addresses)
}

/// Runs a gathering that finds `what` at `first` (never, if `None`) and whose browser never
/// reports completion, as the page host's loop does. Returns how it ended and when.
fn run_finding(
    first: Option<Duration>,
    what: Found,
) -> (Result<GatherStep, NoIceCandidates>, Duration) {
    let mut elapsed = Duration::ZERO;
    loop {
        let found = match first.is_some_and(|at| at <= elapsed) {
            true => what,
            false => Found::Nothing,
        };
        match next_step(elapsed, found, GATHER_PATIENCE, DEADLINE) {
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
fn a_gathering_with_a_relay_waits_a_second_for_the_rest() {
    let (ended, at) = run_finding(Some(Duration::from_millis(120)), Found::Relay);
    assert_eq!(ended, Ok(GatherStep::Finish));
    assert_eq!(at, s(1));
    let (_, at) = run_finding(Some(s(2)), Found::Relay);
    assert!(
        at <= s(2) + GATHER_POLL,
        "one that comes later ends it: {at:?}"
    );
}

#[test]
fn a_relay_is_told_from_this_device_s_addresses() {
    let host = "candidate:1 1 udp 2113937151 x.local 50787 typ host generation 0";
    let relay = "candidate:2 1 udp 16785407 192.0.2.13 56419 typ relay raddr 192.0.2.2 rport 9";
    assert_eq!(Found::among([]), Found::Nothing);
    assert_eq!(Found::among([host]), Found::Addresses);
    assert_eq!(Found::among([relay, host]), Found::Relay);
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
        next_step(Duration::ZERO, Found::Nothing, GATHER_PATIENCE, short),
        Ok(GatherStep::Wait(GATHER_POLL))
    );
    assert_eq!(
        next_step(short, Found::Nothing, GATHER_PATIENCE, short),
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
