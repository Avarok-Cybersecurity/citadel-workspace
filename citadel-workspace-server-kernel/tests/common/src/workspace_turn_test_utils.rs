//! The workspace TURN server tests' kernel, drafts and the secrets they must never see again.

use crate::member_test_utils::{insert_user_with_role, join_root, GateKernel};
use crate::workspace_test_utils::create_configured_test_kernel;
use citadel_workspace_server_kernel::kernel::command_processor::async_process_command::process_command_with_user;
use citadel_workspace_server_kernel::kernel::server_identity::config::IdentityConfig;
use citadel_workspace_server_kernel::kernel::server_identity::{hosted_identity, ServerIdentity};
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnCredentials, WorkspaceTurnPriority, WorkspaceTurnRefusal, WorkspaceTurnRequest,
    WorkspaceTurnResponse, WorkspaceTurnServer, WorkspaceTurnServerDraft,
};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use std::sync::Arc;

pub const SHARED_SECRET: &str = "north-star-shared-secret";
pub const STATIC_PASSWORD: &str = "hunter2-static-password";
/// Every secret a test enters; no admin-facing answer may contain any of them.
pub const SECRETS: [&str; 2] = [SHARED_SECRET, STATIC_PASSWORD];

/// The identity every running server has, for `acme.example`, from a fixed seed.
pub fn test_server_identity() -> ServerIdentity {
    let config: IdentityConfig = toml::from_str(
        "canonical_domain = \"acme.example\"\nformer_domains = []\ndiscovery = \"pinned\"\n\
         registration_names = \"require_canonical\"\n",
    )
    .expect("config");
    hosted_identity(Some(&config), &[7; 32]).expect("identity")
}

/// A kernel whose host gave it a server identity, as every running server has: the key secrets
/// are sealed with comes from it.
pub async fn turn_kernel() -> Arc<GateKernel> {
    let identity = test_server_identity();
    create_configured_test_kernel(|kernel| kernel.set_server_identity(Some(Arc::new(identity))))
        .await
}

pub async fn enrol(kernel: &GateKernel, id: &str, role: &str) {
    insert_user_with_role(kernel, id, role).await;
    join_root(kernel, id).await;
}

pub fn secret_draft(priority: WorkspaceTurnPriority) -> WorkspaceTurnServerDraft {
    WorkspaceTurnServerDraft {
        label: "Office TURN".into(),
        urls: vec![
            "turns:turn.example.org:5349?transport=tcp".into(),
            "turn:turn.example.org:3478?transport=udp".into(),
        ],
        region: Some("Frankfurt".into()),
        country: Some("DE".into()),
        priority,
        enabled: true,
        credential_lifetime_secs: Some(600),
        credentials: Some(WorkspaceTurnCredentials::SharedSecret {
            secret: SHARED_SECRET.into(),
        }),
    }
}

pub fn static_draft(priority: WorkspaceTurnPriority) -> WorkspaceTurnServerDraft {
    WorkspaceTurnServerDraft {
        label: "Branch TURN".into(),
        urls: vec!["turn:192.0.2.10:3478?transport=udp".into()],
        region: None,
        country: None,
        priority,
        enabled: true,
        credential_lifetime_secs: None,
        credentials: Some(WorkspaceTurnCredentials::Static {
            username: "branch".into(),
            password: STATIC_PASSWORD.into(),
        }),
    }
}

/// What `user` is answered, and a check that the answer, as it goes on the wire, carries none
/// of the secrets entered.
pub async fn ask(
    kernel: &GateKernel,
    user: &str,
    request: WorkspaceTurnRequest,
) -> WorkspaceTurnResponse {
    let response = ask_raw(
        kernel,
        user,
        WorkspaceProtocolRequest::WorkspaceTurn(request),
    )
    .await;
    match response {
        WorkspaceProtocolResponse::WorkspaceTurn(answer) => answer,
        other => panic!("not a WorkspaceTurn answer: {other:?}"),
    }
}

/// Any request, with every answer scanned for the secrets entered, except an agent's relays,
/// which carry a static pair by design (and never a shared secret).
pub async fn ask_raw(
    kernel: &GateKernel,
    user: &str,
    request: WorkspaceProtocolRequest,
) -> WorkspaceProtocolResponse {
    let response = process_command_with_user(kernel, &request, user)
        .await
        .expect("answered");
    let wire = serde_json::to_string(&response).expect("serialises");
    let carries_static = matches!(
        &response,
        WorkspaceProtocolResponse::WorkspaceTurn(WorkspaceTurnResponse::Relays { .. })
    );
    for secret in SECRETS {
        if secret == STATIC_PASSWORD && carries_static {
            continue;
        }
        assert!(!wire.contains(secret), "a secret reached a client: {wire}");
    }
    assert!(
        !format!("{response:?}").contains(STATIC_PASSWORD),
        "printed a secret"
    );
    response
}

pub fn listed(answer: WorkspaceTurnResponse) -> Vec<WorkspaceTurnServer> {
    match answer {
        WorkspaceTurnResponse::Servers { servers, .. } => servers,
        other => panic!("not the list: {other:?}"),
    }
}

/// Why `answer` holds no servers: an admin's `Refused`, or an agent's `Relays` without a grant.
pub fn refusal(answer: &WorkspaceTurnResponse) -> Option<&str> {
    refused(answer).map(|(_, reason)| reason)
}

pub fn refusal_kind(answer: &WorkspaceTurnResponse) -> Option<WorkspaceTurnRefusal> {
    refused(answer).map(|(kind, _)| kind)
}

fn refused(answer: &WorkspaceTurnResponse) -> Option<(WorkspaceTurnRefusal, &str)> {
    match answer {
        WorkspaceTurnResponse::Refused { reason, refusal } => Some((*refusal, reason)),
        WorkspaceTurnResponse::Relays {
            grant: None,
            reason: Some(reason),
            refusal: Some(refusal),
            ..
        } => Some((*refusal, reason)),
        _ => None,
    }
}
