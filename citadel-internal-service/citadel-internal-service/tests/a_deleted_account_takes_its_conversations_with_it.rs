//! Conversations are kept beside the accounts, in the agent's own bucket, so deleting an account
//! has to remove them there.

use crate::common::agent_ilm::{answered, conversation_send, hosted_pair};
use crate::common::setup_log;
use citadel_internal_service_types::{InternalServiceRequest, InternalServiceResponse};
use std::time::SystemTime;
use uuid::Uuid;

/// The agents started `since` then whose store on disk has conversations of `cid`'s: each test
/// agent has its own directory, and other runs' agents had the same accounts.
fn agents_keeping_conversations_of(cid: u64, since: SystemTime) -> usize {
    let mark = format!("msgs_with_peer_{cid}_with_");
    let dirs = std::fs::read_dir(std::env::temp_dir()).unwrap().flatten();
    let stores = dirs
        .filter(|dir| {
            dir.file_name()
                .to_string_lossy()
                .starts_with("citadel-test-")
        })
        .filter(|dir| {
            dir.metadata()
                .and_then(|d| d.created())
                .is_ok_and(|at| at >= since)
        })
        .filter_map(|dir| std::fs::read(dir.path().join("accounts/personal/0.hca")).ok());
    stores
        .filter(|store| store.windows(mark.len()).any(|at| at == mark.as_bytes()))
        .count()
}

#[tokio::test(flavor = "multi_thread")]
async fn a_deleted_account_takes_its_conversations_with_it() {
    setup_log();
    let since = SystemTime::now();
    let mut world = hosted_pair().await;
    let (alice, bob) = (world.alice.2, world.bob.2);
    let (_, request) = conversation_send(alice, bob, "to be deleted with the account");
    // The message is announced once it is stored, and the request is answered after.
    let stored = answered(&world.alice.0, &mut world.alice.1, request).await;
    assert!(
        matches!(stored, InternalServiceResponse::ConversationEvent(_)),
        "{stored:?}"
    );
    assert_eq!(agents_keeping_conversations_of(alice, since), 1);

    let request = InternalServiceRequest::Deregister {
        request_id: Uuid::new_v4(),
        cid: alice,
    };
    let gone = answered(&world.alice.0, &mut world.alice.1, request).await;
    assert!(
        matches!(gone, InternalServiceResponse::DeregisterSuccess(_)),
        "{gone:?}"
    );
    assert_eq!(agents_keeping_conversations_of(alice, since), 0);
}
