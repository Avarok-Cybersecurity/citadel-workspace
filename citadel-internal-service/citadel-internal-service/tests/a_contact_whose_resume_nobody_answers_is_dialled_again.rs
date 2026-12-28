//! A contact that gave up its hold on a link does not answer the resume. The link ends, the
//! agent dials the contact, and the pair links again by an ordinary key exchange, also when
//! the contact dialled while the resume was still waiting for its answer.
//!
//! Over the real SDK (`carried_contact_support`).

use crate::carried::{pair, Heals, Routes};
use std::error::Error;
use std::time::Duration;

/// The contact's hold: shorter than the outage.
const HOLDS: Duration = Duration::from_secs(3);
/// A resume nobody answers ends after 30 s; the dial that follows is the supervisor's.
const DIALLED_AGAIN_WITHIN: Duration = Duration::from_secs(100);

#[tokio::test(flavor = "multi_thread")]
async fn a_contact_whose_resume_nobody_answers_is_told_gone_and_dialled_again(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, HOLDS, Heals::AsShipped).await?;
    let told_at_the_drop = pair.a_loses_its_server().await?;
    let told = told_at_the_drop
        | pair
            .a_reaches_b(b"after the link ended", DIALLED_AGAIN_WITHIN)
            .await?;
    assert!(told, "`a`'s window was never told its link with `b` ended");
    Ok(())
}

/// The contact dials while the resume still waits for its answer.
#[tokio::test(flavor = "multi_thread")]
async fn a_contact_that_dials_during_an_unanswered_resume_is_reachable_afterwards(
) -> Result<(), Box<dyn Error>> {
    let mut pair = pair(Routes::Every, HOLDS, Heals::AsShipped).await?;
    let _ = pair.a_loses_its_server().await?;
    pair.b_asks_for_a_dial_of_a().await?;
    let _ = pair
        .a_reaches_b(b"after the contact dialled", DIALLED_AGAIN_WITHIN)
        .await?;
    Ok(())
}
