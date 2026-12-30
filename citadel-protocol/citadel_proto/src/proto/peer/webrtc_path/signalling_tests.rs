use super::super::scripted_end::scripted;
use super::*;
use citadel_io::tokio;

#[tokio::test]
async fn a_datagram_channel_that_fails_leaves_the_path_without_one() {
    let failed = Some(Err(io::Error::other("refused")));
    assert!(open_datagrams(&mut scripted(vec![], failed))
        .await
        .is_none());
}

#[tokio::test(start_paused = true)]
async fn a_datagram_channel_that_never_opens_is_given_up_at_the_timeout() {
    let mut end = scripted(vec![], None);
    let started = tokio::time::Instant::now();
    assert!(open_datagrams(&mut end).await.is_none());
    assert_eq!(started.elapsed(), DATAGRAM_CHANNEL_TIMEOUT);
}

#[test]
fn out_of_turn_names_what_the_peer_sent() {
    let err = out_of_turn("an answer to no offer");
    assert_eq!(err.kind(), io::ErrorKind::InvalidData);
    assert!(err.to_string().contains("an answer to no offer"));
}
