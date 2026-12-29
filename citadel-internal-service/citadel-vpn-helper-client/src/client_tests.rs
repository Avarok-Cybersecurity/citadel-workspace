use super::*;
use crate::client_error::status_of;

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

/// Another test's child process holds a copy of every socket here for the moment before it runs.
fn is_seen_to_go(client: &HelperClient) -> bool {
    let until = std::time::Instant::now() + Duration::from_secs(5);
    while client.is_open() && std::time::Instant::now() < until {
        std::thread::sleep(Duration::from_millis(5));
    }
    !client.is_open()
}

#[test]
fn a_helper_that_went_after_a_notice_is_seen_to_have_gone() {
    let (sock, helper) = UnixStream::pair().unwrap();
    let mut client = HelperClient::over(sock);
    assert!(client.is_open(), "both ends are open");
    let notice = encode(&Response::Notice(Notice::DefaultRouteChanged));
    write_frame(&helper, &notice, None).unwrap();
    assert!(client.is_open(), "a notice waits");
    drop(helper);
    assert!(is_seen_to_go(&client), "it went, its notice unread");
    let kept = client.next_notice().unwrap();
    assert!(matches!(kept, Notice::DefaultRouteChanged), "{kept:?}");
}

/// The person's word and the end of the connection arrive together.
#[test]
fn a_notice_is_taken_without_waiting_and_also_after_the_helper_closed() {
    let (sock, helper) = UnixStream::pair().unwrap();
    // One that waits for a word fails here instead of hanging.
    sock.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut client = HelperClient::over(sock);
    assert_eq!(client.take_notice().unwrap(), None, "nothing said");
    let end = Notice::Ended(Ended {
        tunnel: 3,
        why: Why::TurnedOff,
        secs_ago: 0,
        on_disk: true,
    });
    let off = encode(&Response::Notice(end));
    write_frame(&helper, &off, None).unwrap();
    drop(helper);
    assert_eq!(client.take_notice().unwrap(), Some(end));
    assert_eq!(client.take_notice().unwrap(), None, "the end is no notice");
    assert!(is_seen_to_go(&client));
}

/// What the helper does at an agent's end it does at once, whatever programs the agent starts: each
/// holds a copy of every socket for the moment before it runs.
#[test]
fn a_client_let_go_of_ends_its_connection_while_a_copy_of_it_is_open() {
    let (sock, helper) = UnixStream::pair().unwrap();
    let _copy = sock.try_clone().unwrap();
    helper
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let client = HelperClient::over(sock);
    client.send(&Request::Stop).unwrap();
    drop(client);
    let (last, _) = read_frame(&helper).unwrap();
    assert_eq!(decode::<Request>(&last).unwrap(), Request::Stop);
    let end = read_frame(&helper).unwrap_err();
    assert_eq!(end.kind(), io::ErrorKind::UnexpectedEof);
}
