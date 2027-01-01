//! The rules about apps made for one person go when the account is deregistered, so whoever
//! registers the name next starts without them; and none are made for a name nobody holds.
//!
//! Against the production server: the account store that knows who is registered, and the event
//! that says an account is gone, are the SDK's. The kernel's own member records outlive both.

use citadel_sdk::prelude::*;
use citadel_workspace_types::app_policy::{AppPolicy, PolicyEffect, PolicySubject, SetupChoice};
use citadel_workspace_types::app_policy_answers::{AppPolicyResponse, PolicyRefusal};
use citadel_workspace_types::app_policy_protocol::{
    AppPolicyRequest, DraftSelector, EntryDraft, PolicyChange, SetupDraft,
};
use citadel_workspace_types::apps_protocol::AppsRequest;
use citadel_workspace_types::apps_responses::AppsResponse;
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use common::production_client::{ask, registration, run_client};
use common::production_server::start_production_server_with;
use std::time::Duration;

const ADMIN: &str = common::test_user!("admin1229");
const LEAVER: &str = common::test_user!("carol1229");

/// The administrator's channel.
struct Admin<R: Ratchet> {
    tx: PeerChannelSendHalf<R>,
    rx: PeerChannelRecvHalf<R>,
}

impl<R: Ratchet> Admin<R> {
    /// Wait until the server has a record of `username`.
    async fn sees(&mut self, username: &str) -> Result<(), NetworkError> {
        let user_id = username.to_string();
        let request = WorkspaceProtocolRequest::GetMember { user_id };
        ask(&mut self.tx, &mut self.rx, request, |answer| {
            matches!(answer, WorkspaceProtocolResponse::Member(_)).then_some(())
        })
        .await
    }

    async fn policy(&mut self, request: AppPolicyRequest) -> AppPolicyResponse {
        let request = WorkspaceProtocolRequest::Apps(AppsRequest::AppPolicy(request));
        let answer = ask(&mut self.tx, &mut self.rx, request, |answer| match answer {
            // Said to everyone when the rules change; never the answer.
            WorkspaceProtocolResponse::Apps(AppsResponse::AppPolicy(
                AppPolicyResponse::Changed { .. },
            )) => None,
            WorkspaceProtocolResponse::Apps(AppsResponse::AppPolicy(answer)) => Some(answer),
            _ => None,
        });
        answer.await.expect("an answer about the rules")
    }

    async fn rules(&mut self) -> AppPolicy {
        match self.policy(AppPolicyRequest::Get).await {
            AppPolicyResponse::Policy { policy, .. } => policy.expect("set up"),
            other => panic!("{other:?}"),
        }
    }

    async fn allow_storage(&mut self, username: &str, request_id: &str) -> AppPolicyResponse {
        let change = PolicyChange {
            subject: PolicySubject::Member(username.to_string()),
            add: vec![EntryDraft {
                effect: PolicyEffect::Allow,
                selector: DraftSelector::Pattern {
                    text: "storage.user".to_string(),
                    standing: false,
                },
            }],
            remove: vec![],
            default: None,
        };
        let request = AppPolicyRequest::Set {
            base_revision: self.rules().await.revision,
            change,
            request_id: request_id.to_string(),
        };
        self.policy(request).await
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn a_name_registered_again_starts_without_rules() {
    citadel_logging::setup_log();
    let addr = start_production_server_with("allow_first_connect_admin = true\n").await;
    run_client(registration(addr, ADMIN), move |mut conn| async move {
        let (tx, rx) = conn.take_channel().expect("channel").split();
        let mut admin = Admin { tx, rx };
        admin.sees(ADMIN).await?;
        let setup = SetupDraft {
            choice: SetupChoice::LockedDown,
            keep_installed: false,
            leave_out: Default::default(),
            add: vec![],
        };
        let request_id = "setup".to_string();
        let request = AppPolicyRequest::CompleteSetup { setup, request_id };
        let answer = admin.policy(request).await;
        assert!(
            matches!(answer, AppPolicyResponse::Saved { .. }),
            "{answer:?}"
        );

        let mut admin = run_client(registration(addr, LEAVER), move |conn| async move {
            admin.sees(LEAVER).await?;
            let answer = admin.allow_storage(LEAVER, "first").await;
            assert!(
                matches!(answer, AppPolicyResponse::Saved { .. }),
                "{answer:?}"
            );
            assert!(admin.rules().await.members.contains_key(LEAVER));
            conn.deregister().await?;
            Ok(admin)
        })
        .await;

        // The client is told first, the kernel next.
        let mut left = 50;
        while admin.rules().await.members.contains_key(LEAVER) {
            left -= 1;
            assert!(left > 0, "the rules outlived the account");
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let nobody = PolicyRefusal::NoSuchSubject(PolicySubject::Member(LEAVER.to_string()));
        let answer = admin.allow_storage(LEAVER, "second").await;
        assert_eq!(answer, AppPolicyResponse::Refused(nobody));

        run_client(registration(addr, LEAVER), |_conn| async { Ok(()) }).await;
        assert!(!admin.rules().await.members.contains_key(LEAVER));
        Ok(())
    })
    .await;
}
