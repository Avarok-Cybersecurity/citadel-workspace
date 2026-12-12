//! Conversations are kept beside the accounts, in the agent's own bucket, so deleting an account
//! has to remove them there.

use crate::common::agent_ilm::{answered, conversation_send, hosted_pair};
use crate::common::setup_log;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use std::path::PathBuf;
use uuid::Uuid;

/// Every test agent's account store on disk: each has its own directory.
fn stores() -> impl Iterator<Item = (PathBuf, Vec<u8>)> {
    let dirs = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten();
    dirs.filter(|dir| {
        dir.file_name()
            .to_string_lossy()
            .starts_with("citadel-test-")
    })
    .filter_map(|dir| {
        let path = dir.path().join("accounts/personal/0.hca");
        std::fs::read(&path).ok().map(|store| (path, store))
    })
}

fn holds(store: &[u8], text: &str) -> bool {
    store.windows(text.len()).any(|at| at == text.as_bytes())
}

/// Accounts are named alike in every test, and an account's cid follows from its name, so other
/// agents running beside this one keep conversations of the same cid: the one that is this test's
/// is the one keeping them that also holds what only this test said.
fn alices_store(mark: &str, said: &str) -> PathBuf {
    let found: Vec<PathBuf> = stores()
        .filter(|(_, store)| holds(store, mark) && holds(store, said))
        .map(|(path, _)| path)
        .collect();
    assert_eq!(found.len(), 1, "{found:?}");
    found.into_iter().next().unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deleted_account_takes_its_conversations_with_it() {
    setup_log();
    let mut world = hosted_pair().await;
    let (alice, bob) = (world.alice.2, world.bob.2);
    let said = format!("to be deleted with the account {}", Uuid::new_v4());
    let (_, request) = conversation_send(alice, bob, &said);
    // The message is announced once it is stored, and the request is answered after.
    let stored = answered(&world.alice.0, &mut world.alice.1, request).await;
    assert!(
        matches!(stored, InternalServiceResponse::ConversationEvent(_)),
        "{stored:?}"
    );
    let mark = format!("msgs_with_peer_{alice}_with_");
    let store = alices_store(&mark, &said);

    let request = InternalServiceRequest::Deregister {
        request_id: Uuid::new_v4(),
        cid: alice,
    };
    let gone = answered(&world.alice.0, &mut world.alice.1, request).await;
    assert!(
        matches!(gone, InternalServiceResponse::DeregisterSuccess(_)),
        "{gone:?}"
    );
    let left = std::fs::read(&store).unwrap();
    assert!(
        !holds(&left, &mark),
        "the account's conversations are still kept"
    );
    assert!(!holds(&left, &said), "what the account said is still kept");
}
