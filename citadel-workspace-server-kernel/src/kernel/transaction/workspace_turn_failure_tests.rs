//! Every `WorkspaceTurn` request is answered in kind when the server itself fails: a client
//! waiting on its answer is told `Internal` (an agent's question keeping its tag), never sent a
//! generic error it cannot pair with the request. Driven by planting unreadable bytes under the
//! servers' key, which only an in-crate test can.

use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::server_identity::config::IdentityConfig;
use crate::kernel::server_identity::hosted_identity;
use crate::kernel::workspace_turn::{process, records::SERVERS_KEY};
use citadel_sdk::prelude::StackedRatchet;
use citadel_workspace_types::roles::ADMIN_ROLE_ID;
use citadel_workspace_types::structs::{User, Workspace};
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnLimits, WorkspaceTurnPriority, WorkspaceTurnRefusal as Refusal,
    WorkspaceTurnRequest as Req, WorkspaceTurnResponse as Resp, WorkspaceTurnServerDraft,
};
use citadel_workspace_types::WorkspaceProtocolResponse;
use std::sync::Arc;

type Kernel = AsyncWorkspaceServerKernel<StackedRatchet>;
const ADMIN: &str = "admin";

async fn kernel() -> Kernel {
    let mut kernel = Kernel::new(None);
    let config: IdentityConfig = toml::from_str(
        "canonical_domain = \"acme.example\"\nformer_domains = []\ndiscovery = \"pinned\"\n\
         registration_names = \"require_canonical\"\n",
    )
    .expect("config");
    let identity = hosted_identity(Some(&config), &[7; 32]).expect("identity");
    kernel.set_server_identity(Some(Arc::new(identity)));
    let backend = &kernel.domain_operations.backend_tx_manager;
    let admin = User {
        workspace_roles: std::iter::once((
            crate::WORKSPACE_ROOT_ID.to_string(),
            ADMIN_ROLE_ID.to_string(),
        ))
        .collect(),
        ..User::new(ADMIN.to_string(), "Admin".to_string())
    };
    backend
        .insert_user(ADMIN.to_string(), admin)
        .await
        .expect("admin");
    let workspace = Workspace {
        id: crate::WORKSPACE_ROOT_ID.to_string(),
        name: "Root".to_string(),
        description: String::new(),
        owner_id: ADMIN.to_string(),
        members: vec![ADMIN.to_string()],
        offices: vec![],
        metadata: vec![],
        accepted_domains: Vec::new(),
    };
    backend
        .insert_workspace(crate::WORKSPACE_ROOT_ID.to_string(), workspace)
        .await
        .expect("workspace");
    kernel
}

fn draft() -> WorkspaceTurnServerDraft {
    WorkspaceTurnServerDraft {
        label: "HQ".into(),
        urls: vec!["turn:relay.example.test:3478".into()],
        region: Some("EU".into()),
        country: None,
        priority: WorkspaceTurnPriority::AfterCitadel,
        enabled: true,
        credential_lifetime_secs: None,
        credentials: None,
    }
}

fn every_request() -> Vec<Req> {
    vec![
        Req::List,
        Req::Add { server: draft() },
        Req::Update {
            id: "s".into(),
            server: draft(),
        },
        Req::Delete { id: "s".into() },
        Req::MemberRelays { tag: 11 },
        Req::TestRelay {
            id: "s".into(),
            tag: 12,
        },
    ]
}

async fn ask(kernel: &Kernel, request: &Req) -> Resp {
    match process(kernel, ADMIN, request).await {
        Ok(WorkspaceProtocolResponse::WorkspaceTurn(answer)) => answer,
        other => panic!("{request:?} was not answered in kind: {other:?}"),
    }
}

fn is_internal(request: &Req, answer: &Resp) -> bool {
    match (request, answer) {
        (
            Req::MemberRelays { tag } | Req::TestRelay { tag, .. },
            Resp::Relays {
                tag: t,
                grant: None,
                refusal,
                ..
            },
        ) => t == tag && *refusal == Some(Refusal::Internal),
        // An agent's question answered without its tag is never paired: the agent times out.
        (Req::MemberRelays { .. } | Req::TestRelay { .. }, _) => false,
        (_, Resp::Refused { refusal, .. }) => *refusal == Refusal::Internal,
        _ => false,
    }
}

fn kind(answer: &Resp) -> Option<Refusal> {
    match answer {
        Resp::Refused { refusal, .. } => Some(*refusal),
        Resp::Relays { refusal, .. } | Resp::DatagramPair { refusal, .. } => *refusal,
        Resp::Servers { .. } | Resp::WebTransportRoute { .. } => None,
    }
}

#[tokio::test]
async fn every_request_is_answered_internal_when_storage_fails() {
    let kernel = kernel().await;
    kernel
        .domain_operations
        .backend_tx_manager
        .test_storage
        .write()
        .insert(SERVERS_KEY.to_string(), b"not-json".to_vec());
    for request in every_request() {
        let answer = ask(&kernel, &request).await;
        assert!(
            is_internal(&request, &answer),
            "{request:?} answered {answer:?}"
        );
    }
}

/// Control: with readable storage no request is answered `Internal`, and the list carries the
/// limits the server enforces.
#[tokio::test]
async fn with_readable_storage_nothing_is_internal_and_the_list_carries_its_limits() {
    let kernel = kernel().await;
    // An Add without credentials is invalid; the rest name a server that does not exist, and a
    // member's agent finds none configured.
    let expected = [
        None,
        Some(Refusal::Invalid),
        Some(Refusal::NotFound),
        Some(Refusal::NotFound),
        Some(Refusal::NoneConfigured),
        Some(Refusal::NotFound),
    ];
    for (request, want) in every_request().iter().zip(expected) {
        let answer = ask(&kernel, request).await;
        assert!(
            !is_internal(request, &answer),
            "{request:?} answered {answer:?}"
        );
        assert_eq!(kind(&answer), want, "{request:?} answered {answer:?}");
    }
    match ask(&kernel, &Req::List).await {
        Resp::Servers { limits, .. } => assert_eq!(limits, WorkspaceTurnLimits::current()),
        other => panic!("not the list: {other:?}"),
    }
}
