//! What the in-crate pq-oauth tests share: the apps tests' workspace (real kernel, in-memory
//! backend), a server identity, a registered app, and connections with chosen facts.

use super::ConnectionFacts;
use crate::kernel::apps::test_support::{workspace, Kernel};
use crate::kernel::command_processor::external_apps::process_on_connection;
use crate::kernel::server_identity::{config::IdentityConfig, hosted_identity};
use citadel_identity::oauth::{code_challenge, AuthorizeRequest, Grant, ReturnTarget};
use citadel_workspace_types::external_apps::{ExternalAppDraft, ExternalAppKind, ExternalGrant};
use citadel_workspace_types::external_apps_protocol::{ExternalAppsRequest, ExternalAppsResponse};
use citadel_workspace_types::{WorkspaceProtocolRequest, WorkspaceProtocolResponse};
use std::collections::BTreeSet;
use std::sync::Arc;

pub const ORIGIN: &str = "https://notes.example";
/// 32 bytes, base64url: the only verifier shape (formats §2).
pub const VERIFIER: &str = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";

pub fn draft(max: &[ExternalGrant]) -> ExternalAppDraft {
    ExternalAppDraft {
        name: "Notes".into(),
        description: String::new(),
        homepage: format!("{ORIGIN}/"),
        icon_webp_base64: None,
        allowed_origins: vec![ORIGIN.into()],
        redirect_uris: vec![format!("{ORIGIN}/callback")],
        max_grants: max.iter().copied().collect(),
        kind: ExternalAppKind::Public,
        refresh_allowed: true,
    }
}

/// The apps tests' workspace, with a server identity for `acme.example`.
pub async fn oauth_workspace() -> Kernel {
    let mut kernel = workspace().await;
    let config: IdentityConfig = toml::from_str(
        "canonical_domain = \"acme.example\"\nformer_domains = []\ndiscovery = \"pinned\"\n\
         registration_names = \"require_canonical\"\n",
    )
    .expect("config");
    let identity = hosted_identity(Some(&config), &[7; 32]).expect("identity");
    kernel.set_server_identity(Some(Arc::new(identity)));
    kernel
}

/// What `user` is answered on `connection` (or with no connection facts at all).
pub async fn ask(
    kernel: &Kernel,
    user: &str,
    connection: Option<ConnectionFacts>,
    request: ExternalAppsRequest,
) -> ExternalAppsResponse {
    let request = WorkspaceProtocolRequest::ExternalApps(request);
    let answer = match connection {
        Some(connection) => process_on_connection(kernel, &request, user, connection).await,
        None => {
            crate::kernel::command_processor::async_process_command::process_command_with_user(
                kernel, &request, user,
            )
            .await
        }
    };
    match answer.expect("answered") {
        WorkspaceProtocolResponse::ExternalApps(response) => response,
        other => panic!("not an ExternalApps answer: {other:?}"),
    }
}

pub fn reason(response: &ExternalAppsResponse) -> Option<&str> {
    match response {
        ExternalAppsResponse::Refused { reason, .. } => Some(reason),
        _ => None,
    }
}

/// Registers an app capped at `max`, as the Admin `boss`; its client id.
pub async fn register(kernel: &Kernel, max: &[ExternalGrant]) -> String {
    match ask(
        kernel,
        "boss",
        None,
        ExternalAppsRequest::Register {
            draft: Box::new(draft(max)),
        },
    )
    .await
    {
        ExternalAppsResponse::Registered { app } => app.client_id,
        other => panic!("{other:?}"),
    }
}

/// The link an app would open, asking for `grants`, answered to `ORIGIN`.
pub fn link(client_id: &str, grants: &[Grant]) -> String {
    AuthorizeRequest {
        client_id: client_id.into(),
        grants: grants.iter().copied().collect::<BTreeSet<_>>(),
        code_challenge: code_challenge(VERIFIER).expect("a verifier"),
        state: "state-state-state-1".into(),
        nonce: "nonce-nonce-nonce-1".into(),
        target: ReturnTarget::WebMessage {
            origin: ORIGIN.into(),
        },
    }
    .to_query()
}

pub fn connection(generation: u64, connected_at_ms: u64) -> ConnectionFacts {
    ConnectionFacts {
        cid: 4242,
        generation,
        connected_at_ms,
    }
}
