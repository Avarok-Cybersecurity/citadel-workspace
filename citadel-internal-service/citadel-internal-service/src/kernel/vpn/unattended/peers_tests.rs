use super::*;
use std::future::{pending, ready};
use tokio::time::Instant;

fn refused(message: String) -> Result<InternalServiceResponse, String> {
    Ok(InternalServiceResponse::PeerConnectFailure(
        PeerConnectFailure {
            cid: 1,
            message,
            request_id: None,
        },
    ))
}

/// Control: wait for the dial alone, and this takes as long as an answer may.
#[tokio::test(start_paused = true)]
async fn an_exit_that_dialled_first_is_reached_while_the_own_dial_goes_unanswered() {
    let began = Instant::now();
    let listed = || began.elapsed() >= Duration::from_secs(1);
    let reached = tokio::time::timeout(ANSWER_WITHIN, joined(pending(), listed)).await;
    assert_eq!(reached, Ok(Ok(())));
    assert!(began.elapsed() <= Duration::from_secs(2));
}

#[tokio::test(start_paused = true)]
async fn an_exit_already_connected_is_reached_and_one_that_refuses_is_not() {
    let connected = refused(format!("{ALREADY_CONNECTED} 22"));
    assert_eq!(joined(ready(connected), || false).await, Ok(()));
    let no = joined(ready(refused("No".into())), || false).await;
    assert!(no.is_err());
}
