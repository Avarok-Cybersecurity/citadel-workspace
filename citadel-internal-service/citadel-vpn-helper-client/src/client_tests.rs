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

#[test]
fn a_refusal_is_heard_though_the_helper_has_closed() {
    let path = std::env::temp_dir().join(format!("cvh-refusal-{}.sock", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let helper = std::os::unix::net::UnixListener::bind(&path).unwrap();
    let hears = |refusal: Option<Refusal>| {
        let client = HelperClient::open(&path, Duration::from_secs(10)).unwrap();
        let (caller, _) = helper.accept().unwrap();
        if let Some(refusal) = refusal {
            write_frame(&caller, &encode(&Response::Refused(refusal)), None).unwrap();
        }
        drop(caller);
        status_of(client.greet().unwrap_err())
    };
    assert_eq!(hears(Some(Refusal::NotTheAgent)), HelperStatus::NotTheAgent);
    assert_eq!(
        hears(Some(Refusal::NotAuthorised)),
        HelperStatus::NotAuthorised
    );
    assert_eq!(hears(None), HelperStatus::Missing);
    std::fs::remove_file(&path).unwrap();
}
