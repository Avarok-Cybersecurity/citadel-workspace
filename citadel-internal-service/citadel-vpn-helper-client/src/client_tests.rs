use super::*;

#[test]
fn an_unfinished_restore_is_its_own_error_whatever_was_asked() {
    let stuck = Refusal::RecoveryFailed { at: Stuck::Rules };
    assert!(matches!(
        refused(stuck.clone()),
        HelperError::RecoveryFailed { at: Stuck::Rules }
    ));
    assert!(matches!(
        unexpected(Response::Refused(stuck)),
        HelperError::RecoveryFailed { at: Stuck::Rules }
    ));
    assert!(matches!(
        refused(Refusal::Busy),
        HelperError::Refused(Refusal::Busy)
    ));
}

#[test]
fn a_held_helper_is_busy_not_missing() {
    assert_eq!(
        status_of(HelperError::Refused(Refusal::Busy)),
        HelperStatus::Busy
    );
    assert_eq!(
        status_of(HelperError::RecoveryFailed { at: Stuck::Dns }),
        HelperStatus::RecoveryFailed { at: Stuck::Dns }
    );
    let update = HelperError::NeedsUpdate {
        helper: 2,
        agent: 1,
    };
    assert_eq!(
        status_of(update),
        HelperStatus::NeedsUpdate {
            helper: 2,
            agent: 1
        }
    );
    for missing in [
        HelperError::Refused(Refusal::NotGreeted),
        HelperError::NoDevice,
        HelperError::Unreachable(io::Error::from(io::ErrorKind::NotFound)),
    ] {
        assert_eq!(status_of(missing), HelperStatus::Missing);
    }
}
