//! A member's push registration is stored only when the wake key is one the account's identity
//! certified for that device, and the account's published list does not revoke the device.
//! Anything else answers `PushUnavailable` and stores nothing, whoever holds the session.
//!
//! Driven through `process_command_with_user`, as every client request is. The host keeps
//! targets in memory, and `PublishedAccounts` stands in for the node's account store.

use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::push_targets::{
    PushRefused, PushSubscriptionIn, PushTargetHost,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::push_device_test_utils::{registration, Identity, PublishedAccounts, WAKE_KEY};
use common::roles_fixture::MEMBER_ROLE_ID;
use common::workspace_test_utils::create_configured_test_kernel;
use std::collections::BTreeSet;
use std::sync::{Arc, Mutex};

const PHONE: [u8; 16] = [1; 16];
const LAPTOP: [u8; 16] = [2; 16];

#[derive(Default)]
struct Targets(Mutex<BTreeSet<(String, String)>>);

#[async_trait]
impl PushTargetHost for Targets {
    fn application_server_key(&self) -> String {
        "key".to_string()
    }
    async fn register(&self, user: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused> {
        let _ = self
            .0
            .lock()
            .unwrap()
            .insert((user.into(), sub.device_id.clone()));
        Ok(())
    }
    async fn unregister(&self, user: &str, device: &str) -> Result<(), PushRefused> {
        let _ = self.0.lock().unwrap().remove(&(user.into(), device.into()));
        Ok(())
    }
    async fn forget_member(&self, user: &str) -> Result<(), PushRefused> {
        self.0.lock().unwrap().retain(|(u, _)| u != user);
        Ok(())
    }
}

struct World {
    kernel: Arc<GateKernel>,
    targets: Arc<Targets>,
    accounts: Arc<PublishedAccounts>,
    alice: Identity,
}

async fn world() -> World {
    let targets = Arc::new(Targets::default());
    let accounts = Arc::new(PublishedAccounts::default());
    let (host, source) = (targets.clone(), accounts.clone());
    let kernel = create_configured_test_kernel(|kernel| {
        kernel.set_push_targets(Some(host));
        kernel.set_published_identities(source);
    })
    .await;
    insert_user_with_role(&kernel, "alice", MEMBER_ROLE_ID).await;
    join_root(&kernel, "alice").await;
    World {
        kernel,
        targets,
        accounts,
        alice: Identity::new(7),
    }
}

impl World {
    async fn register(&self, request: WorkspaceProtocolRequest) -> WorkspaceProtocolResponse {
        process_command_with_user(&self.kernel, &request, "alice")
            .await
            .expect("answered")
    }
    fn stored(&self) -> usize {
        self.targets.0.lock().unwrap().len()
    }
}

fn refused(response: &WorkspaceProtocolResponse, says: &str) -> bool {
    matches!(response, WorkspaceProtocolResponse::PushUnavailable { reason } if reason.contains(says))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_certified_wake_key_is_stored() {
    let w = world().await;
    w.accounts.publish("alice", w.alice.published(1, vec![]));
    let cert = w.alice.certificate(PHONE, WAKE_KEY);
    let answer = w
        .register(registration(PHONE, "https://push/1", WAKE_KEY, cert))
        .await;
    assert!(
        matches!(
            answer,
            WorkspaceProtocolResponse::PushTargetRegistered { .. }
        ),
        "{answer:?}"
    );
    assert_eq!(w.stored(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_uncertified_wake_key_is_refused_and_nothing_is_stored() {
    let w = world().await;
    w.accounts.publish("alice", w.alice.published(1, vec![]));
    let cert = w.alice.certificate(PHONE, WAKE_KEY);
    let chosen = b"a wake key whoever holds the session chose";
    let answer = w
        .register(registration(PHONE, "https://push/1", chosen, cert))
        .await;
    assert!(refused(&answer, "another wake key"), "{answer:?}");
    let stranger = Identity::new(8).certificate(PHONE, WAKE_KEY);
    let answer = w
        .register(registration(PHONE, "https://push/1", WAKE_KEY, stranger))
        .await;
    assert!(refused(&answer, "not valid"), "{answer:?}");
    let laptops = w.alice.certificate(LAPTOP, WAKE_KEY);
    let answer = w
        .register(registration(PHONE, "https://push/1", WAKE_KEY, laptops))
        .await;
    assert!(refused(&answer, "another device"), "{answer:?}");
    assert_eq!(w.stored(), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_revoked_device_is_refused() {
    let w = world().await;
    w.accounts
        .publish("alice", w.alice.published(2, vec![PHONE]));
    let cert = w.alice.certificate(PHONE, WAKE_KEY);
    let answer = w
        .register(registration(PHONE, "https://push/1", WAKE_KEY, cert))
        .await;
    assert!(refused(&answer, "revoked"), "{answer:?}");
    assert_eq!(w.stored(), 0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_account_that_published_no_identity_is_refused() {
    let w = world().await;
    let cert = w.alice.certificate(PHONE, WAKE_KEY);
    let answer = w
        .register(registration(PHONE, "https://push/1", WAKE_KEY, cert))
        .await;
    assert!(refused(&answer, "set up on this server"), "{answer:?}");
    assert_eq!(w.stored(), 0);
}
