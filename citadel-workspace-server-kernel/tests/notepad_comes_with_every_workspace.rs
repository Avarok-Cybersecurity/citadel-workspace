//! Notepad, a first-party app on the app ABI, is there from the start: provisioning stores the
//! module the committed release carries and installs the app for the whole workspace, with what it
//! requires, in a new workspace and in one that had the other first-party apps already. An admin
//! may uninstall it, and it stays away.
//!
//! The committed manifest and module are signed with a throwaway seed trusted only by these calls
//! (`first_party_signing`), exactly as the signer would.

use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::command_processor::PROVISIONING_INSTALLER;
use citadel_workspace_types::apps::Capability;
use citadel_workspace_types::apps_install::{AppInstall, InstallState, ListingSource};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::member_test_utils::GateKernel as Kernel;
use common::workspace_test_utils::{create_test_kernel, TEST_ADMIN_USER_ID};
use first_party_signing::{
    signed_calendar, signed_with_module, workspace_installs, Signed, CALENDAR,
};

mod first_party_signing;

const APP: &str = "net.avarok.notepad";

fn notepad() -> Signed {
    signed_with_module(
        "apps/first-party/notepad/manifest.json",
        "apps/first-party/notepad/wasm/notepad.wasm",
        "5a",
    )
}

async fn provision(kernel: &Kernel, apps: &[&Signed]) {
    let bundles: Vec<_> = apps.iter().map(|s| ("app", s.bundle())).collect();
    kernel
        .provision_first_party_apps(&bundles, &[apps[0].key.as_str()])
        .await
        .expect("provisioned");
}

async fn installs(kernel: &Kernel) -> Vec<AppInstall> {
    let all = workspace_installs(kernel).await;
    all.into_iter().filter(|i| i.app_id == APP).collect()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn installed_once_with_only_what_it_requires_and_its_module_stored() {
    let kernel = create_test_kernel().await;
    let notepad = notepad();
    provision(&kernel, &[&notepad]).await;
    provision(&kernel, &[&notepad]).await;

    let [install] = installs(&kernel).await.try_into().expect("one install");
    assert_eq!(install.state, InstallState::Active);
    assert_eq!(install.source, ListingSource::FirstParty);
    assert_eq!(install.installed_by, PROVISIONING_INSTALLER);
    assert_eq!(
        install.granted.iter().copied().collect::<Vec<_>>(),
        [Capability::UiText, Capability::FilesOpened]
    );

    let request = WorkspaceProtocolRequest::Apps(AppsRequest::FetchArtifact {
        sha256: install.artifact_sha256,
        index: 0,
    });
    let answer = process_command_with_user(&kernel, &request, TEST_ADMIN_USER_ID)
        .await
        .expect("dispatched");
    assert!(
        matches!(
            answer,
            WorkspaceProtocolResponse::Apps(AppsResponse::ArtifactChunk { .. })
        ),
        "a member's page fetches it from the server: {answer:?}"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_workspace_that_has_the_others_gets_it_and_an_uninstall_is_kept() {
    let kernel = create_test_kernel().await;
    let (calendar, notepad) = (signed_calendar("5a"), notepad());
    provision(&kernel, &[&calendar]).await;
    provision(&kernel, &[&calendar, &notepad]).await;
    let ids: Vec<String> = workspace_installs(&kernel)
        .await
        .into_iter()
        .map(|i| i.app_id)
        .collect();
    assert_eq!(ids.len(), 2, "{ids:?}");
    assert!(ids.contains(&CALENDAR.to_string()) && ids.contains(&APP.to_string()));

    let [install] = installs(&kernel).await.try_into().expect("one install");
    let uninstall = WorkspaceProtocolRequest::Apps(AppsRequest::Uninstall {
        install_id: install.id,
        purge_storage: false,
    });
    process_command_with_user(&kernel, &uninstall, TEST_ADMIN_USER_ID)
        .await
        .expect("dispatched");
    provision(&kernel, &[&calendar, &notepad]).await;
    assert!(
        installs(&kernel).await.is_empty(),
        "put back after an uninstall"
    );
}
