//! `GetPushKey`, `RegisterPushTarget` and `UnregisterPushTarget` reach the host's push targets
//! for members who may read messages, scoped to the asking account, and are answered
//! `PushUnavailable` otherwise: never `Error`, never a silent success.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes. The host
//! here keeps targets in memory: storing and pushing is the host's I/O (a Durable Object), the
//! boundary the kernel is built against, so this is the only double.

use async_trait::async_trait;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::push_targets::{
    PushRefused, PushSubscriptionIn, PushTargetHost,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::push_device_test_utils::{
    device_hex, registration, Identity, PublishedAccounts, WAKE_KEY,
};
use common::roles_fixture::{BANNED, GUEST_ROLE_ID, MEMBER_ROLE_ID};
use common::workspace_test_utils::{create_configured_test_kernel, create_test_kernel};
use common::workspace_turn_test_utils::test_server_identity;
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

const KEY: &str = "BPublicVapidKeyForTheseTests";
const PHONE: [u8; 16] = [1; 16];

/// Each account's own identity, one per first letter of its name.
fn identity(user: &str) -> Identity {
    Identity::new(user.as_bytes()[0])
}

/// Subscriptions by (account, device); refuses endpoints containing "refuse".
#[derive(Default)]
struct InMemoryTargets(Mutex<BTreeMap<(String, String), PushSubscriptionIn>>);

impl InMemoryTargets {
    fn held(&self) -> Vec<(String, String)> {
        self.0.lock().unwrap().keys().cloned().collect()
    }
    fn wake_key_of(&self, user: &str, device: &str) -> Option<String> {
        let key = (user.to_string(), device.to_string());
        self.0
            .lock()
            .unwrap()
            .get(&key)
            .map(|sub| sub.wake_key.clone())
    }
}

#[async_trait]
impl PushTargetHost for InMemoryTargets {
    fn application_server_key(&self) -> String {
        KEY.to_string()
    }
    async fn register(&self, user_id: &str, sub: &PushSubscriptionIn) -> Result<(), PushRefused> {
        if sub.endpoint.contains("refuse") {
            return Err(PushRefused(
                "the endpoint is not a known push service".to_string(),
            ));
        }
        let key = (user_id.to_string(), sub.device_id.clone());
        self.0.lock().unwrap().insert(key, sub.clone());
        Ok(())
    }
    async fn unregister(&self, user_id: &str, device_id: &str) -> Result<(), PushRefused> {
        let key = (user_id.to_string(), device_id.to_string());
        self.0.lock().unwrap().remove(&key);
        Ok(())
    }
    async fn forget_member(&self, user_id: &str) -> Result<(), PushRefused> {
        self.0
            .lock()
            .unwrap()
            .retain(|(user, _), _| user != user_id);
        Ok(())
    }
}

/// Every account named here has published its identity, so its devices' wake keys can be
/// checked; push_wake_keys_are_certified.rs is about the ones that cannot.
async fn kernel_with(targets: &Arc<InMemoryTargets>) -> Arc<GateKernel> {
    let host = targets.clone() as Arc<dyn PushTargetHost>;
    let accounts = Arc::new(PublishedAccounts::default());
    for user in ["alice", "bob", "gina", "removed", "stranger"] {
        accounts.publish(user, identity(user).published(1, vec![]));
    }
    create_configured_test_kernel(|kernel| {
        kernel.set_push_targets(Some(host));
        kernel.set_published_identities(accounts);
        kernel.set_server_identity(Some(Arc::new(test_server_identity())));
    })
    .await
}

async fn enrol(kernel: &GateKernel, id: &str, role: &str) {
    insert_user_with_role(kernel, id, role).await;
    join_root(kernel, id).await;
}

async fn ask(
    kernel: &GateKernel,
    user: &str,
    request: WorkspaceProtocolRequest,
) -> WorkspaceProtocolResponse {
    process_command_with_user(kernel, &request, user)
        .await
        .expect("answered")
}

/// `user`'s phone registering, certified by `user`'s own identity.
fn register(user: &str, endpoint: &str) -> WorkspaceProtocolRequest {
    let certificate = identity(user).certificate(PHONE, WAKE_KEY);
    registration(PHONE, endpoint, WAKE_KEY, certificate)
}

fn unavailable(response: &WorkspaceProtocolResponse, says: &str) -> bool {
    matches!(response, WorkspaceProtocolResponse::PushUnavailable { reason } if reason.contains(says))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_gets_the_key_and_registers_and_unregisters_their_own_device() {
    let targets = Arc::new(InMemoryTargets::default());
    let kernel = kernel_with(&targets).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    enrol(&kernel, "bob", MEMBER_ROLE_ID).await;
    enrol(&kernel, "gina", GUEST_ROLE_ID).await;

    let key = ask(&kernel, "alice", WorkspaceProtocolRequest::GetPushKey).await;
    assert!(
        matches!(&key, WorkspaceProtocolResponse::PushKey { application_server_key, wake_verifying_key } if application_server_key == KEY && *wake_verifying_key == Some(wake_key())),
        "{key:?}"
    );
    let registered = ask(&kernel, "alice", register("alice", "https://push/1")).await;
    assert!(
        matches!(&registered, WorkspaceProtocolResponse::PushTargetRegistered { device_id } if *device_id == device_hex(PHONE)),
        "{registered:?}"
    );
    // The device's wake key reaches the host, which seals every notice to it.
    let phone = device_hex(PHONE);
    let wake_key = match register("alice", "") {
        WorkspaceProtocolRequest::RegisterPushTarget { wake_key, .. } => wake_key,
        other => unreachable!("{other:?}"),
    };
    assert_eq!(targets.wake_key_of("alice", &phone), Some(wake_key));
    ask(&kernel, "bob", register("bob", "https://push/2")).await;
    // A guest may not read messages, so is never woken to fetch them.
    let guest = ask(&kernel, "gina", register("gina", "https://push/3")).await;
    assert!(
        unavailable(&guest, "members of this workspace"),
        "{guest:?}"
    );
    assert_eq!(
        targets.held(),
        vec![
            ("alice".into(), phone.clone()),
            ("bob".into(), phone.clone())
        ]
    );

    let gone = ask(
        &kernel,
        "alice",
        WorkspaceProtocolRequest::UnregisterPushTarget {
            device_id: phone.clone(),
        },
    )
    .await;
    assert!(
        matches!(&gone, WorkspaceProtocolResponse::PushTargetUnregistered { device_id } if *device_id == phone),
        "{gone:?}"
    );
    assert_eq!(
        targets.held(),
        vec![("bob".into(), phone)],
        "only alice's own device went"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_removed_or_unenrolled_account_is_refused_and_nothing_is_stored() {
    let targets = Arc::new(InMemoryTargets::default());
    let kernel = kernel_with(&targets).await;
    enrol(&kernel, "removed", BANNED).await;
    insert_user_with_role(&kernel, "stranger", MEMBER_ROLE_ID).await;
    for user in ["removed", "stranger", "nobody-at-all"] {
        let response = ask(&kernel, user, register(user, "https://push/1")).await;
        assert!(
            unavailable(&response, "members of this workspace"),
            "{user}: {response:?}"
        );
        let key = ask(&kernel, user, WorkspaceProtocolRequest::GetPushKey).await;
        assert!(
            unavailable(&key, "members of this workspace"),
            "{user}: {key:?}"
        );
    }
    assert!(targets.held().is_empty());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_refusal_from_the_host_is_reported_with_its_reason() {
    let targets = Arc::new(InMemoryTargets::default());
    let kernel = kernel_with(&targets).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    let response = ask(
        &kernel,
        "alice",
        register("alice", "https://refuse.example/"),
    )
    .await;
    assert!(
        unavailable(&response, "not a known push service"),
        "{response:?}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn with_no_host_every_push_request_is_unavailable() {
    let kernel = create_test_kernel().await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    for request in [
        WorkspaceProtocolRequest::GetPushKey,
        register("alice", "https://push/1"),
    ] {
        let response = ask(&kernel, "alice", request).await;
        assert!(unavailable(&response, "does not send push"), "{response:?}");
    }
}

/// The server's wake key as a device is given it: base64url of the ML-DSA-44 verifying key.
fn wake_key() -> String {
    citadel_identity::base64url_encode(&test_server_identity().wake_key().verifying_key())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_with_no_identity_gives_no_key_rather_than_one_it_cannot_sign_with() {
    let targets = Arc::new(InMemoryTargets::default());
    let host = targets.clone() as Arc<dyn PushTargetHost>;
    let kernel = create_configured_test_kernel(|kernel| kernel.set_push_targets(Some(host))).await;
    enrol(&kernel, "alice", MEMBER_ROLE_ID).await;
    let response = ask(&kernel, "alice", WorkspaceProtocolRequest::GetPushKey).await;
    assert!(unavailable(&response, "no identity"), "{response:?}");
}
