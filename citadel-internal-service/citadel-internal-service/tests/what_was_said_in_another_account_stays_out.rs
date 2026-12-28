//! Whose conversations the agent takes, where two browsers have different accounts of one number.

use crate::a_removal_made_while_the_agent_was_off::takes_a_conversation;
use crate::handover::Done;
use crate::removal::{handed_over, held, made_again, newer};
use citadel_internal_service_test_common::pq_window::Window;
use citadel_internal_service_types::{KeptConversation, KeptMessagesAnswer, KeptMessagesTaken};

/// One browser has another account of the number, and another browser the one that is here.
#[tokio::test(flavor = "multi_thread")]
async fn what_was_said_in_another_is_not_taken_once_the_right_one_came() -> Done {
    let held = held::<true>().await?;
    let conversation = KeptConversation {
        cid: held.cid,
        peer_cid: held.peer,
    };
    let mut anothers = Window::open(held.agent).await?;
    let another = newer(&made_again(&held).await?);
    handed_over(&mut anothers, another, Vec::new()).await?;
    let mut its = Window::open(held.agent).await?;
    handed_over(&mut its, newer(&held.copy), Vec::new()).await?;
    let taken = |answer| answer == KeptMessagesAnswer::Taken(KeptMessagesTaken::More);
    assert!(!taken(
        takes_a_conversation(&mut anothers, conversation).await?
    ));
    assert!(taken(takes_a_conversation(&mut its, conversation).await?));
    let mut silent = Window::open(held.agent).await?;
    assert!(taken(
        takes_a_conversation(&mut silent, conversation).await?
    ));
    Ok(())
}
