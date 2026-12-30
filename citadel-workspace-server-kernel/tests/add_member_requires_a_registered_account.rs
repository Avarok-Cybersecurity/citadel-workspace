//! `AddMember` admits only accounts that are registered on this server.
//!
//! `add_user_to_domain` minted a `User` record for any username it was given,
//! so a typo in the Add member dialog produced a phantom member: listed in the
//! roster, holding a role, and belonging to nobody.
//!
//! Run end to end against the production server, because registration lives
//! in the SDK's account store, not in the kernel's records -- a kernel with an
//! injected user could not show which of the two is asked.

use citadel_sdk::prelude::*;
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use common::production_client::{registration, run_client};
use common::production_server::start_production_server_with;
use common::roles_fixture::MEMBER_ROLE_ID;
use futures::StreamExt;
use std::time::Duration;

const ADMIN: &str = common::test_user!("admin0925");
const REGISTERED: &str = common::test_user!("bob0925");
const TYPO: &str = common::test_user!("bobb0925");

/// Sends `request` and returns the first response.
async fn ask<R: Ratchet>(
    tx: &mut PeerChannelSendHalf<R>,
    rx: &mut PeerChannelRecvHalf<R>,
    request: WorkspaceProtocolRequest,
) -> Result<WorkspaceProtocolResponse, NetworkError> {
    let payload = WorkspaceProtocolPayload::Request(request);
    tx.send(serde_json::to_vec(&payload).expect("encode"))
        .await?;
    while let Some(bytes) = rx.next().await {
        if let Ok(WorkspaceProtocolPayload::Response(response)) =
            serde_json::from_slice::<WorkspaceProtocolPayload>(bytes.as_ref())
        {
            // A colleague joining is announced as the workspace record. None of
            // the requests here is answered with one, so it is never the reply.
            if matches!(*response, WorkspaceProtocolResponse::Workspace(_)) {
                continue;
            }
            return Ok(*response);
        }
    }
    Err(NetworkError::msg("the channel closed before a response"))
}

/// Asks for `user_id`'s record until it exists: enrolment runs on its own task
/// after ConnectSuccess, so the first ask can land before it.
async fn wait_for_record<R: Ratchet>(
    tx: &mut PeerChannelSendHalf<R>,
    rx: &mut PeerChannelRecvHalf<R>,
    user_id: &str,
) -> Result<(), NetworkError> {
    for _ in 0..50 {
        let request = WorkspaceProtocolRequest::GetMember {
            user_id: user_id.to_string(),
        };
        if let WorkspaceProtocolResponse::Member(_) = ask(tx, rx, request).await? {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    Err(NetworkError::msg(format!("{user_id} was never enrolled")))
}

struct Outcomes {
    registered: WorkspaceProtocolResponse,
    typo: WorkspaceProtocolResponse,
    typo_record: WorkspaceProtocolResponse,
}

#[tokio::test(flavor = "multi_thread")]
async fn only_a_registered_account_can_be_added() {
    citadel_logging::setup_log();
    // The first account to connect administers the workspace, so the actor
    // holds AddUsers and the only thing that can refuse the typo is its name.
    let addr = start_production_server_with("allow_first_connect_admin = true\n").await;

    let outcomes = run_client(registration(addr, ADMIN), move |mut conn| async move {
        let (mut tx, mut rx) = conn.take_channel().expect("channel").split();
        wait_for_record(&mut tx, &mut rx, ADMIN).await?;

        // A second, real account, registered on the same server.
        run_client(registration(addr, REGISTERED), |_conn| async { Ok(()) }).await;

        let add = |user_id: &str| WorkspaceProtocolRequest::AddMember {
            user_id: user_id.to_string(),
            domain_id: None,
            role: MEMBER_ROLE_ID.to_string(),
            metadata: None,
        };
        let registered = ask(&mut tx, &mut rx, add(REGISTERED)).await?;
        let typo = ask(&mut tx, &mut rx, add(TYPO)).await?;
        let typo_record = ask(
            &mut tx,
            &mut rx,
            WorkspaceProtocolRequest::GetMember {
                user_id: TYPO.to_string(),
            },
        )
        .await?;
        Ok(Outcomes {
            registered,
            typo,
            typo_record,
        })
    })
    .await;

    assert!(
        matches!(&outcomes.registered, WorkspaceProtocolResponse::Success(m) if m == "Member added successfully"),
        "a registered account must still be addable, got {:?}",
        outcomes.registered
    );
    let expected = format!("No account named '{TYPO}' exists on this workspace");
    assert!(
        matches!(&outcomes.typo, WorkspaceProtocolResponse::Error(m) if m.contains(&expected)),
        "an unregistered username must be refused by name, got {:?}",
        outcomes.typo
    );
    assert!(
        !matches!(outcomes.typo_record, WorkspaceProtocolResponse::Member(_)),
        "a refused add must not leave a record behind, got {:?}",
        outcomes.typo_record
    );
}
