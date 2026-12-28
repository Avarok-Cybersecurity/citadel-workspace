use super::*;
use crate::proto::link::test_policy::policy;
use crate::proto::link::RuntimeClock;
use std::sync::Arc;

fn links() -> ManagedLinks {
    ManagedLinks::new(Arc::new(RuntimeClock::new()), policy()).unwrap()
}

/// Controls: return `true` from `sent_ahead` (the short waits fail); return `false` (the redial's
/// long wait fails).
#[test]
fn only_a_held_sessions_redial_is_waited_out_for_as_long_as_its_client_reads() {
    use ResumeRefusal::*;
    let links = links();
    let wait = |mode, reason| lingers(Some(&links), mode, reason).0.at_most;
    for reason in [SchemeMismatch, StaleAttempt, UnknownEpoch, TheftSuspected] {
        assert_eq!(wait(ResumeMode::Redial, reason), policy().seal_deadline);
        assert_eq!(wait(ResumeMode::Migrate, reason), DRAIN_DEADLINE);
    }
    for reason in [NotHeld, RateLimited] {
        assert_eq!(wait(ResumeMode::Redial, reason), DRAIN_DEADLINE);
    }
    let (unmanaged, _) = lingers(None, ResumeMode::Redial, SchemeMismatch);
    assert_eq!(unmanaged.at_most, DRAIN_DEADLINE);
}

/// Control: hand out the long wait without a claim.
#[test]
fn a_node_waits_out_only_so_many_paths_at_once() {
    let links = links();
    let one = || {
        lingers(
            Some(&links),
            ResumeMode::Redial,
            ResumeRefusal::StaleAttempt,
        )
    };
    let mut held: Vec<_> = (0..MAX_LINGERING).map(|_| one()).collect();
    assert!(held
        .iter()
        .all(|(l, _)| l.at_most == policy().seal_deadline));
    assert_eq!(one().0.at_most, DRAIN_DEADLINE);
    let _ = held.pop();
    assert_eq!(one().0.at_most, policy().seal_deadline);
}
