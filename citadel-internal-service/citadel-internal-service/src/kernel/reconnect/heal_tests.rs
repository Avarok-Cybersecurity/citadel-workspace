//! Each step of the protocol's heal, and a new link, set or clear whether it is under way.

use super::Heal;
use citadel_sdk::prelude::{HealFailure, HealStep, ReattachRefusal};
use std::time::Duration;

fn failed() -> HealStep {
    HealStep::Failed {
        reason: HealFailure::Unreachable,
        detail: "connection refused".into(),
        next_retry_in: Some(Duration::from_secs(2)),
    }
}

fn healing() -> Heal {
    let heal = Heal::default();
    heal.step(&failed());
    heal
}

#[test]
fn a_new_session_is_not_healing() {
    assert!(!Heal::default().is_on());
}

#[test]
fn a_failed_attempt_means_the_link_is_down() {
    assert!(healing().is_on());
}

#[test]
fn a_last_failed_attempt_still_means_the_link_is_down() {
    let heal = Heal::default();
    heal.step(&HealStep::Failed {
        reason: HealFailure::TimedOut,
        detail: String::new(),
        next_retry_in: None,
    });
    assert!(heal.is_on());
}

#[test]
fn every_end_of_a_heal_clears_it() {
    let ends = [
        HealStep::Reattached,
        HealStep::Refused {
            reason: ReattachRefusal::NotHeld,
        },
        HealStep::GaveUp,
    ];
    for end in ends {
        let heal = healing();
        heal.step(&end);
        assert!(!heal.is_on(), "{end:?} left the link marked down");
    }
}

#[test]
fn a_new_link_clears_it() {
    let heal = healing();
    heal.installed();
    assert!(!heal.is_on());
}

#[test]
fn a_clone_sees_the_same_heal() {
    let heal = Heal::default();
    let held = heal.clone();
    heal.step(&failed());
    assert!(held.is_on());
}

#[tokio::test]
async fn a_wait_ends_when_a_heal_begins() {
    let heal = Heal::default();
    let waiting = heal.clone();
    let begun = tokio::spawn(async move { waiting.begun().await });
    tokio::task::yield_now().await;
    assert!(!begun.is_finished(), "it ended with no heal under way");
    heal.step(&failed());
    tokio::time::timeout(Duration::from_secs(5), begun)
        .await
        .expect("the wait did not end when the heal began")
        .expect("the waiting task");
}

#[tokio::test]
async fn a_wait_during_a_heal_ends_at_once() {
    tokio::time::timeout(Duration::from_secs(5), healing().begun())
        .await
        .expect("a heal already under way was not seen");
}

#[tokio::test]
async fn work_still_under_way_when_a_heal_begins_gives_nothing() {
    let heal = Heal::default();
    let asking = heal.clone();
    let asked =
        tokio::spawn(async move { asking.unless_begun(std::future::pending::<u8>()).await });
    tokio::task::yield_now().await;
    heal.step(&failed());
    let answer = tokio::time::timeout(Duration::from_secs(5), asked)
        .await
        .expect("the question was not cut short when the heal began")
        .expect("the asking task");
    assert_eq!(answer, None);
}

#[tokio::test]
async fn work_that_finishes_with_the_link_up_gives_its_answer() {
    assert_eq!(Heal::default().unless_begun(async { 7u8 }).await, Some(7));
}

/// An answer already there is taken even during a heal: the work is polled first, so only a
/// question still waiting is cut short.
#[tokio::test]
async fn an_answer_ready_at_once_wins_even_during_a_heal() {
    assert_eq!(healing().unless_begun(async { 7u8 }).await, Some(7));
}
