//! A member who is removed from the workspace or banned loses every push target their devices
//! registered: nobody is woken for a workspace they no longer belong to. (The root workspace
//! cannot be deleted, and deleting any other leaves its members in the root, still members.)
//! A removal never fails for want of a push host, and none is needed: a kernel without one removes
//! as before.
//!
//! Driven through `process_command_with_user`, the dispatch every client request takes. The host
//! is the push end-to-end tests' `RecordingPush`: storing targets is the host's I/O (a Durable
//! Object), the boundary the kernel is built against, so it is the only double.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::push_targets::PushTargetHost;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use common::push_agents_test_utils::RecordingPush;
use common::push_device_test_utils::{registration, Identity, PublishedAccounts, WAKE_KEY};
use common::roles_fixture::MEMBER_ROLE_ID;
use common::workspace_test_utils::{
    create_configured_test_kernel, create_test_kernel, TEST_ADMIN_USER_ID,
};
use std::sync::Arc;

const PHONE: [u8; 16] = [1; 16];
const LAPTOP: [u8; 16] = [2; 16];

fn identity(user: &str) -> Identity {
    Identity::new(user.as_bytes()[0])
}

/// A kernel holding `push`, with alice and bob members, alice on two devices and bob on one.
async fn members_with_devices(push: &Arc<RecordingPush>) -> Arc<GateKernel> {
    let host = push.clone() as Arc<dyn PushTargetHost>;
    let accounts = Arc::new(PublishedAccounts::default());
    for user in ["alice", "bob"] {
        accounts.publish(user, identity(user).published(1, vec![]));
    }
    let kernel = create_configured_test_kernel(|kernel| {
        kernel.set_push_targets(Some(host));
        kernel.set_published_identities(accounts);
    })
    .await;
    for (user, devices) in [("alice", vec![PHONE, LAPTOP]), ("bob", vec![PHONE])] {
        insert_user_with_role(&kernel, user, MEMBER_ROLE_ID).await;
        join_root(&kernel, user).await;
        for device in devices {
            let certificate = identity(user).certificate(device, WAKE_KEY);
            let request = registration(device, "https://push/1", WAKE_KEY, certificate);
            let answer = ask(&kernel, user, request).await;
            assert!(
                matches!(
                    answer,
                    WorkspaceProtocolResponse::PushTargetRegistered { .. }
                ),
                "{user}: {answer:?}"
            );
        }
    }
    assert_eq!(push.devices("alice").len(), 2);
    kernel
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

fn remove(user: &str) -> WorkspaceProtocolRequest {
    WorkspaceProtocolRequest::RemoveMember {
        user_id: user.to_string(),
        domain_id: None,
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_removed_member_loses_every_push_target_and_nobody_else_does() {
    let push = Arc::new(RecordingPush::default());
    let kernel = members_with_devices(&push).await;
    let removed = ask(&kernel, TEST_ADMIN_USER_ID, remove("alice")).await;
    assert!(
        matches!(removed, WorkspaceProtocolResponse::Success(_)),
        "{removed:?}"
    );
    assert_eq!(push.devices("alice"), Vec::<String>::new());
    assert_eq!(push.devices("bob").len(), 1, "only alice's targets went");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_banned_member_loses_every_push_target() {
    let push = Arc::new(RecordingPush::default());
    let kernel = members_with_devices(&push).await;
    let banned = ask(
        &kernel,
        TEST_ADMIN_USER_ID,
        WorkspaceProtocolRequest::Ban {
            user_id: "alice".to_string(),
        },
    )
    .await;
    assert!(
        matches!(banned, WorkspaceProtocolResponse::MemberBanned { .. }),
        "{banned:?}"
    );
    assert_eq!(push.devices("alice"), Vec::<String>::new());
    assert_eq!(push.devices("bob").len(), 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn without_a_push_host_a_member_is_removed_as_before() {
    let kernel = create_test_kernel().await;
    insert_user_with_role(&kernel, "alice", MEMBER_ROLE_ID).await;
    join_root(&kernel, "alice").await;
    let removed = ask(&kernel, TEST_ADMIN_USER_ID, remove("alice")).await;
    assert!(
        matches!(removed, WorkspaceProtocolResponse::Success(_)),
        "{removed:?}"
    );
}
