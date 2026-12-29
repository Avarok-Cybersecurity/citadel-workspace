//! The loop around an unattended account's runs, in injected time: how long it goes on, and what
//! ends it.

use super::*;
use citadel_internal_service_types::DisconnectNotification;
use parking_lot::Mutex;
use std::collections::VecDeque;

const ME: u64 = 1;

/// Runs `halts` one after another: why the loop stopped, what each run was told, each wait.
async fn runs(halts: Vec<Halt>) -> (String, Vec<bool>, Vec<Duration>) {
    let halts = Mutex::new(VecDeque::from(halts));
    let (told, waits) = (Mutex::new(vec![]), Mutex::new(vec![]));
    let run = |resuming| {
        told.lock().push(resuming);
        let halt = halts.lock().pop_front().expect("one run too many");
        async move { Err(halt) }
    };
    let why = keep_running(run, |_, after| {
        waits.lock().push(after);
        std::future::ready(())
    })
    .await;
    assert!(halts.lock().is_empty(), "stopped before its last run");
    (why, told.into_inner(), waits.into_inner())
}

fn given_up() -> Halt {
    Halt::GivenUp("no answer for ten minutes".into())
}

/// Control: treat `NotNow` as final and the account is not signed in when its server returns.
#[tokio::test(start_paused = true)]
async fn a_server_away_for_hours_is_asked_until_it_answers_with_a_capped_delay() {
    let began = tokio::time::Instant::now();
    let mut halts = vec![given_up()];
    halts.extend((0..500).map(|_| Halt::NotNow("unreachable".into())));
    halts.extend([given_up(), Halt::Final("signed out".into())]);
    let (why, told, waits) = runs(halts).await;
    assert_eq!(why, "signed out");
    assert!(!told[0] && told[1..].iter().all(|resuming| *resuming));
    assert!(began.elapsed() > Duration::from_secs(4 * 3600));
    assert_eq!(waits[0], SERVER_RECONNECT.first_delay);
    assert!(waits.windows(2).take(499).all(|w| w[0] <= w[1]), "it grows");
    assert_eq!(waits[500], SERVER_RECONNECT.max_delay);
    assert_eq!(waits[501], SERVER_RECONNECT.first_delay, "a new outage");
}

#[tokio::test(start_paused = true)]
async fn a_first_run_that_never_ran_is_not_repeated() {
    let (why, told, waits) = runs(vec![Halt::NotNow("unreachable".into())]).await;
    assert_eq!(
        (why.as_str(), told.len(), waits.len()),
        ("unreachable", 1, 0)
    );
}

#[test]
fn only_the_agents_give_up_of_this_session_is_signed_in_again() {
    let failed = |cid| {
        InternalServiceResponse::ServerReconnectFailed(ServerReconnectFailed {
            cid,
            reason: "no answer".into(),
            request_id: None,
            reason_code: None,
        })
    };
    let gone = |peer_cid| {
        InternalServiceResponse::DisconnectNotification(DisconnectNotification {
            cid: ME,
            peer_cid,
            request_id: None,
            ended_locally: None,
        })
    };
    assert!(matches!(ends(&failed(ME), ME), Some(Halt::GivenUp(_))));
    assert_eq!(ends(&failed(2), ME), None);
    assert!(matches!(ends(&gone(None), ME), Some(Halt::Final(_))));
    assert_eq!(ends(&gone(Some(7)), ME), None, "a peer's");
}
