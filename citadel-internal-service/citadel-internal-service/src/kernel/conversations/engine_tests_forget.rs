//! A deleted account's conversations are removed once nothing still writes them. A send whose
//! message was announced records how it went afterwards: one that had read the page before the
//! removal and wrote it after put back what the deleted account said.

use super::engine::Engine;
use super::engine_fake::*;
use super::kv::ConversationKv;
use super::store::own_prefix;
use citadel_internal_service_types::ConversationEventKind;
use std::time::Duration;

/// Long enough for a removal that does not wait for the send to be over.
const UNHELD: Duration = Duration::from_millis(200);

/// Control: have `Engine::forget` call `forget_account` without holding the account's
/// conversation locks -> the send's `sent` record lands after the removal and is still kept.
#[tokio::test]
async fn a_send_still_recording_when_its_account_is_deleted_does_not_put_it_back() {
    let agent = FakeAgent::with_window();
    let engine = Engine::default();

    let sending = engine.send(&agent, ME, PEER, outgoing("deleted with the account"));
    let deleting = async {
        while !agent
            .events()
            .iter()
            .any(|(kind, _, _)| *kind == ConversationEventKind::Appended)
        {
            tokio::task::yield_now().await;
        }
        // The send goes on to read its page, and waits to write it back.
        let writes = agent.kv.2.clone().lock_owned().await;
        tokio::time::sleep(UNHELD).await;
        // The agent removes an account's conversations through a handle of its own on the store.
        let mut forgetting = std::pin::pin!(engine.forget(&agent.kv.0, ME));
        let early = tokio::time::timeout(UNHELD, &mut forgetting).await;
        drop(writes);
        match early {
            Ok(forgot) => forgot,
            Err(_) => forgetting.await,
        }
    };
    let (sent, forgot) = tokio::join!(sending, deleting);
    sent.expect("the send recorded how it went");
    forgot.expect("the account's conversations were removed");

    let mine = own_prefix(ME);
    let kept = agent.kv.0.keys().await.unwrap();
    let left: Vec<&String> = kept.iter().filter(|key| key.starts_with(&mine)).collect();
    assert!(left.is_empty(), "still kept: {left:?}");
}
