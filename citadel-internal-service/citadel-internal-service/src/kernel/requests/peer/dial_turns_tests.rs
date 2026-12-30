use super::DialTurns;
use std::time::Duration;

const SOON: Duration = Duration::from_millis(20);
const LONG: Duration = Duration::from_secs(20);

#[tokio::test]
async fn a_second_dial_of_one_contact_waits_for_the_first() {
    let turns = DialTurns::default();
    let first = turns.take((1, 2), LONG).await;
    assert!(first.is_some());
    assert!(turns.take((1, 2), SOON).await.is_none(), "both went on");
    drop(first);
    assert!(turns.take((1, 2), SOON).await.is_some(), "it never came");
}

#[tokio::test]
async fn others_do_not_wait_and_nothing_is_kept_of_the_done() {
    let turns = DialTurns::default();
    let _first = turns.take((1, 2), LONG).await;
    assert!(turns.take((1, 3), SOON).await.is_some());
    assert!(turns.take((2, 1), SOON).await.is_some());
    drop(turns.take((4, 5), SOON).await);
    let _last = turns.take((6, 7), SOON).await;
    assert_eq!(turns.pairs.lock().len(), 2, "a dial that is over was kept");
}
