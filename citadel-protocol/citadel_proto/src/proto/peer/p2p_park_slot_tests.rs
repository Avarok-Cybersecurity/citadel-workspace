use super::*;
use citadel_io::tokio;
use std::time::Duration;

#[test]
fn each_park_has_its_own_generation() {
    let slot = ParkSlot::default();
    assert_eq!(slot.parked(), None);
    assert!(!slot.unpark());
    assert_eq!(slot.park(), 1);
    assert_eq!(slot.park(), 2);
    assert_eq!(slot.parked(), Some(2));
    assert!(slot.unpark());
    assert_eq!(slot.parked(), None);
    assert_eq!(
        slot.park(),
        3,
        "a park after a resume took an earlier park's generation"
    );
}

#[tokio::test]
async fn a_park_given_up_does_not_give_up_the_next() {
    let slot = ParkSlot::default();
    let first = slot.park();
    slot.give_up();
    slot.given_up(first).await;
    assert!(slot.unpark());
    let next = slot.park();
    let wait = tokio::time::timeout(Duration::from_millis(50), slot.given_up(next));
    assert!(wait.await.is_err(), "a new park began given up");
}

/// Control: resolve `running` without waiting, and the first wait ends while parked.
#[test]
fn a_refusal_ends_only_the_wait_on_its_own_ticket() {
    let slot = ParkSlot::default();
    let mut waiting = slot.await_answer(Ticket(7)).unwrap();
    assert!(
        !slot.refuse(Ticket(8), "another".into()),
        "ended another ticket's wait"
    );
    assert!(waiting.try_recv().is_err(), "the wait ended");
    assert!(slot.refuse(Ticket(7), "no session".into()));
    assert_eq!(
        waiting.try_recv().unwrap(),
        Err(Unanswered::NotRouted("no session".to_string()))
    );
    assert!(
        !slot.deliver_answer(vec![1]),
        "a refused wait took an answer"
    );
}

#[test]
fn an_answered_resume_is_taken_once_by_its_confirmation_or_its_deadline() {
    let slot = ParkSlot::default();
    slot.answered(3, 1, 9);
    assert!(
        !slot.take_unconfirmed(2),
        "another attempt's deadline took it"
    );
    assert_eq!(slot.take_answered(), Some((1, 9)));
    assert!(!slot.take_unconfirmed(3), "a confirmed resume was given up");
    slot.answered(4, 1, 9);
    assert!(slot.take_unconfirmed(4));
    assert_eq!(
        slot.take_answered(),
        None,
        "a resume given up was confirmed"
    );
}

#[tokio::test]
async fn giving_up_ends_only_the_current_park() {
    let slot = std::sync::Arc::new(ParkSlot::default());
    let first = slot.park();
    let second = slot.park();
    let waits_first = {
        let slot = slot.clone();
        tokio::spawn(async move { slot.given_up(first).await })
    };
    slot.give_up();
    tokio::time::timeout(Duration::from_secs(1), slot.given_up(second))
        .await
        .expect("the current park was not given up");
    tokio::time::sleep(Duration::from_millis(20)).await;
    assert!(!waits_first.is_finished(), "an earlier park was given up");
    waits_first.abort();
}

#[tokio::test]
async fn a_parked_connection_runs_only_once_unparked() {
    let slot = std::sync::Arc::new(ParkSlot::default());
    slot.running().await;
    let _ = slot.park();
    let waiting = tokio::time::timeout(Duration::from_millis(50), slot.running()).await;
    assert!(waiting.is_err(), "ran while parked");
    let woken = {
        let slot = slot.clone();
        tokio::spawn(async move { slot.running().await })
    };
    tokio::time::sleep(Duration::from_millis(10)).await;
    assert!(slot.unpark());
    tokio::time::timeout(Duration::from_secs(1), woken)
        .await
        .expect("never ran once unparked")
        .unwrap();
}

#[test]
fn a_withdrawn_resume_stops_waiting_and_takes_no_later_answer() {
    let slot = ParkSlot::default();
    assert!(!slot.withdraw(), "nothing waited");
    let mut waiting = slot.await_answer(Ticket(7)).unwrap();
    assert!(slot.withdraw());
    assert_eq!(waiting.try_recv().unwrap(), Err(Unanswered::Withdrawn));
    assert!(
        !slot.deliver_answer(vec![1]),
        "a withdrawn wait took an answer"
    );
}

#[test]
fn an_end_that_answers_the_peer_s_resume_presents_none_of_its_own() {
    let slot = ParkSlot::default();
    let _ = slot.park();
    assert!(!slot.answers_the_peer_s(|presenting| presenting));
    let _own = slot.await_answer(Ticket(1)).expect("nothing was answered");
    assert!(slot.withdraw());
    assert!(slot.answers_the_peer_s(|presenting| !presenting));
    assert!(
        slot.await_answer(Ticket(2)).is_none(),
        "both resumes went on"
    );
    slot.refused_the_peer_s();
    assert!(
        slot.await_answer(Ticket(3)).is_some(),
        "a refused copy held it back"
    );
    assert!(slot.answers_the_peer_s(|_| true));
    assert!(slot.unpark());
    let _ = slot.park();
    assert!(
        slot.await_answer(Ticket(4)).is_some(),
        "an earlier park held it back"
    );
}

#[test]
fn a_peer_not_signed_in_is_told_from_any_other_refusal() {
    let slot = ParkSlot::default();
    let mut waiting = slot.await_answer(Ticket(1)).unwrap();
    assert!(slot.refuse(Ticket(1), PEER_ABSENT.to_string()));
    assert_eq!(waiting.try_recv().unwrap(), Err(Unanswered::PeerAbsent));
}
