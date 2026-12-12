//! Invitations to a group wake like messages, but not over and over.
use super::super::super::invite_wake::{INVITE_WAKE_WINDOW_MS, MAX_INVITE_WAKES};
use super::*;

const MINUTE: u64 = 60_000;

fn invited(member: u64, group: &str, queued_at_ms: u64) -> Unacked {
    Unacked {
        invited_to: Some(group.to_string()),
        ..waiting(member, queued_at_ms)
    }
}

/// What waits at `now_ms`, looked at once.
async fn look(batches: &mut WakeBatches, port: &Port, waiting: Vec<Unacked>, now_ms: u64) {
    *port.waiting.lock() = waiting;
    *port.now_ms.lock() = now_ms;
    check(batches, port, AFTER).await;
}

/// Control: drop `invited_to` from what `may_wake` allows → nobody is woken.
#[tokio::test]
async fn an_unacknowledged_invitation_wakes_once() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    let invite = || vec![invited(BOB, "roadmap", 0)];
    look(&mut batches, &port, invite(), 14_000).await;
    assert!(port.deposits.lock().is_empty(), "woken before it waited");
    for now in [15_000, 20_000, 3_600_000] {
        look(&mut batches, &port, invite(), now).await;
    }
    assert_eq!(*port.deposits.lock(), [BOB]);
}

/// Control: decide from messages alone in `retain` → the message wakes Bob a second time.
#[tokio::test]
async fn an_invitation_and_a_message_waiting_together_are_one_wake() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "roadmap", 0)],
        20_000,
    )
    .await;
    let both = || vec![invited(BOB, "roadmap", 0), waiting(BOB, 21_000)];
    look(&mut batches, &port, both(), 60_000).await;
    assert_eq!(*port.deposits.lock(), [BOB]);
}

/// Bob opens the app each time, which ends the batch; the invitation is withdrawn and made again.
/// Control: don't record the wake (`woke_for_invitations`) → he is woken every time.
#[tokio::test]
async fn inviting_and_withdrawing_over_and_over_wakes_once() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    for round in 0..10 {
        let at = round * 10 * MINUTE;
        look(
            &mut batches,
            &port,
            vec![invited(BOB, "roadmap", at)],
            at + 20_000,
        )
        .await;
        look(&mut batches, &port, vec![], at + 5 * MINUTE).await;
    }
    assert_eq!(*port.deposits.lock(), [BOB]);
}

/// Control: drop the count in `allows` → a group for every wake is a wake for every group.
#[tokio::test]
async fn a_new_group_each_time_stops_waking_after_a_few() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    for round in 0..10 {
        let at = round * 10 * MINUTE;
        let group = format!("group {round}");
        look(
            &mut batches,
            &port,
            vec![invited(BOB, &group, at)],
            at + 20_000,
        )
        .await;
        look(&mut batches, &port, vec![], at + 5 * MINUTE).await;
    }
    assert_eq!(port.deposits.lock().len(), MAX_INVITE_WAKES);

    // Somebody else is not held to it, and nor is Bob a day later.
    let later = 10 * 10 * MINUTE;
    look(
        &mut batches,
        &port,
        vec![invited(CAROL, "group 1", later)],
        later + 20_000,
    )
    .await;
    let next_day = later + INVITE_WAKE_WINDOW_MS;
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "group 1", next_day)],
        next_day + 20_000,
    )
    .await;
    assert_eq!(port.deposits.lock()[MAX_INVITE_WAKES..], [CAROL, BOB]);
}

/// Control: count groups, not wakes, in `allows` → the fourth group no longer wakes.
#[tokio::test]
async fn several_invitations_at_once_count_as_one_wake() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    let at_once = (0..5).map(|n| invited(BOB, &format!("group {n}"), 0));
    look(&mut batches, &port, at_once.collect(), 20_000).await;
    look(&mut batches, &port, vec![], MINUTE).await;
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "late", MINUTE)],
        2 * MINUTE,
    )
    .await;
    assert_eq!(*port.deposits.lock(), [BOB, BOB]);
}

/// Control: hold everything back once the limit is met → the message wakes nobody.
#[tokio::test]
async fn a_message_still_wakes_someone_an_invitation_may_not() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "roadmap", 0)],
        20_000,
    )
    .await;
    look(&mut batches, &port, vec![], MINUTE).await;
    let again = || vec![invited(BOB, "roadmap", MINUTE)];
    look(&mut batches, &port, again(), 5 * MINUTE).await;
    assert_eq!(
        *port.deposits.lock(),
        [BOB],
        "the invitation woke him again"
    );
    let with_message = vec![invited(BOB, "roadmap", MINUTE), waiting(BOB, 5 * MINUTE)];
    look(&mut batches, &port, with_message, 6 * MINUTE).await;
    assert_eq!(*port.deposits.lock(), [BOB, BOB]);
}

/// Control: keep nothing (`keep_invite_wakes`) → signing in again wakes Bob again.
#[tokio::test]
async fn signing_in_again_does_not_start_the_count_afresh() {
    let port = Port::default();
    for round in 0..3 {
        let at = round * 10 * MINUTE;
        let mut batches = WakeBatches::default();
        look(
            &mut batches,
            &port,
            vec![invited(BOB, "roadmap", at)],
            at + 20_000,
        )
        .await;
    }
    assert_eq!(*port.deposits.lock(), [BOB]);
}

/// Control: take an unreadable record for an empty one → the invitation wakes Bob.
#[tokio::test]
async fn with_no_record_to_read_a_message_wakes_and_an_invitation_waits() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    *port.unreadable.lock() = true;
    let waits = || vec![invited(BOB, "roadmap", 0), waiting(CAROL, 0)];
    look(&mut batches, &port, waits(), 20_000).await;
    assert_eq!(*port.deposits.lock(), [CAROL]);
    *port.unreadable.lock() = false;
    look(&mut batches, &port, waits(), 25_000).await;
    assert_eq!(*port.deposits.lock(), [CAROL, BOB]);
}

/// Control: record the wake before its deposit succeeds → the second look wakes nobody.
#[tokio::test]
async fn an_invitation_whose_wake_failed_is_tried_again() {
    let (port, mut batches) = (Port::default(), WakeBatches::default());
    *port.refuse.lock() = true;
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "roadmap", 0)],
        20_000,
    )
    .await;
    *port.refuse.lock() = false;
    look(
        &mut batches,
        &port,
        vec![invited(BOB, "roadmap", 0)],
        25_000,
    )
    .await;
    assert_eq!(
        *port.deposits.lock(),
        [BOB, BOB],
        "one failed, one deposited"
    );
}
