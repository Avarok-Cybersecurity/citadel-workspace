//! How long a window's proof waits on the server: the half of `ask_server` after the step-up is
//! sent, driven with a stand-in step-up whose answer never comes.

use super::{server_answer, Unjudged, SERVER_ANSWER};
use crate::kernel::reconnect::heal::Heal;
use citadel_sdk::prelude::{HealFailure, HealStep, NetworkError};
use std::time::Duration;

fn never() -> impl std::future::Future<Output = Result<(), NetworkError>> {
    std::future::pending()
}

fn failed() -> HealStep {
    HealStep::Failed {
        reason: HealFailure::Unreachable,
        detail: "connection refused".into(),
        next_retry_in: Some(Duration::from_secs(2)),
    }
}

/// The 25 s wait this replaced: a heal beginning while the server is asked ends the wait.
#[tokio::test]
async fn a_heal_beginning_while_the_server_is_asked_says_the_link_is_down_at_once() {
    let heal = Heal::default();
    let healing = heal.clone();
    let asked = tokio::spawn(async move { server_answer(&healing, never(), || false).await });
    tokio::time::sleep(Duration::from_millis(50)).await;
    assert!(!asked.is_finished(), "it answered before anything happened");
    heal.step(&failed());
    let answer = tokio::time::timeout(Duration::from_secs(2), asked)
        .await
        .expect("still waiting on the server 2 s after the heal began")
        .expect("the asking task");
    assert!(matches!(answer, Err(Unjudged::LinkDown)));
}

#[tokio::test(start_paused = true)]
async fn with_the_link_up_a_server_that_never_answers_is_no_answer_after_its_time() {
    let started = tokio::time::Instant::now();
    let answer = server_answer(&Heal::default(), never(), || false).await;
    assert!(matches!(answer, Err(Unjudged::NoAnswer)));
    assert!(started.elapsed() >= SERVER_ANSWER);
}

#[tokio::test]
async fn an_answer_is_the_servers() {
    let answer = server_answer(
        &Heal::default(),
        async { Ok::<_, NetworkError>(5u8) },
        || false,
    )
    .await;
    assert!(matches!(answer, Ok(5)));
}
