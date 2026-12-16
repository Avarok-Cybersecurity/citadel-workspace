use super::{HeldTransfers, FINISHED_KEPT};
use citadel_internal_service_types::FinishedFileTransfer;
use uuid::Uuid;

#[test]
fn a_stream_is_moving_until_its_guard_goes_and_then_says_how_it_ended() {
    let log = HeldTransfers::default();
    let (done, failed) = (Uuid::new_v4(), Uuid::new_v4());
    let mut first = log.begin(done);
    let second = log.begin(failed);
    let (mut moving, finished) = log.snapshot();
    moving.sort_unstable();
    let mut expected = vec![done, failed];
    expected.sort_unstable();
    assert_eq!(moving, expected);
    assert!(finished.is_empty());

    first.completed();
    drop(first);
    drop(second);
    let (moving, finished) = log.snapshot();
    assert!(
        moving.is_empty(),
        "an ended stream is still reported moving"
    );
    assert_eq!(
        finished,
        vec![
            FinishedFileTransfer {
                request_id: done,
                complete: true
            },
            FinishedFileTransfer {
                request_id: failed,
                complete: false
            },
        ]
    );
}

#[test]
fn a_fresh_log_holds_nothing_as_after_a_restart() {
    let (moving, finished) = HeldTransfers::default().snapshot();
    assert!(moving.is_empty() && finished.is_empty());
}

#[test]
fn the_finished_record_is_bounded_and_keeps_the_newest() {
    let log = HeldTransfers::default();
    let ids: Vec<Uuid> = (0..FINISHED_KEPT + 3).map(|_| Uuid::new_v4()).collect();
    for id in &ids {
        drop(log.begin(*id));
    }
    let (_, finished) = log.snapshot();
    assert_eq!(finished.len(), FINISHED_KEPT);
    assert_eq!(finished.last().map(|f| f.request_id), ids.last().copied());
    assert_eq!(finished.first().map(|f| f.request_id), Some(ids[3]));
}

#[test]
fn a_stream_over_a_peers_link_is_counted_until_it_ends() {
    let log = HeldTransfers::default();
    assert!(!log.moving_with(7));
    let first = log.over_link(7);
    let second = log.over_link(7);
    assert!(log.moving_with(7));
    assert!(
        !log.moving_with(8),
        "a stream with one peer was counted for another"
    );
    drop(first);
    assert!(log.moving_with(7), "one stream ending cleared the other");
    drop(second);
    assert!(!log.moving_with(7), "an ended stream still holds the link");
}
