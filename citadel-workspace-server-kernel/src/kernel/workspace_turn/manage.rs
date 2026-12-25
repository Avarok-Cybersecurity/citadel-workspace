//! The `ManageNetwork` half: list, add, edit, delete and test. The caller has checked the
//! permission. Every answer is the list's metadata (`StoredTurnServer::summary`), never a
//! credential, except `TestRelay`'s, which only the admin's agent asks for and consumes.

use super::records::{StoredTurnServer, StoredTurnServers};
use super::{grant, no_relays, refused, report_unopened, Failure, NO_KEY};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::server_identity::ServerIdentity;
use crate::kernel::transaction::workspace_turn_store::WORKSPACE_TURN_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnCredentialKind, WorkspaceTurnLimits, WorkspaceTurnRefusal as Refusal,
    WorkspaceTurnRequest as Req, WorkspaceTurnResponse, WorkspaceTurnServerDraft,
    MAX_WORKSPACE_TURN_SERVERS,
};
use citadel_workspace_types::workspace_turn_validate::validate_turn_draft;
use std::sync::Arc;

const NO_SUCH_SERVER: &str = "no TURN server has that id";
const UNREADABLE: &str = "this TURN server's credentials could not be opened; enter them again";

fn not_found() -> Failure {
    (Refusal::NotFound, NO_SUCH_SERVER.to_string())
}

/// The server failed sealing. Logged here, as `process` logs the failures it is handed.
fn internal(err: impl std::fmt::Display) -> Failure {
    citadel_logging::warn!(target: "citadel", "[WorkspaceTurn] sealing failed: {err}");
    (Refusal::Internal, super::INTERNAL.to_string())
}

fn servers(stored: &StoredTurnServers) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Servers {
        servers: stored
            .servers
            .iter()
            .map(StoredTurnServer::summary)
            .collect(),
        limits: WorkspaceTurnLimits::current(),
    }
}

pub(super) async fn process<R: Ratchet + Send + Sync + 'static>(
    kernel: &AsyncWorkspaceServerKernel<R>,
    actor: &str,
    request: &Req,
    now_s: u64,
) -> Result<WorkspaceTurnResponse, NetworkError> {
    let backend = &kernel.domain_operations.backend_tx_manager;
    let identity = kernel.server_identity().clone();
    let _guard = WORKSPACE_TURN_LOCK.lock().await;
    let mut stored = backend.workspace_turn_servers().await?;
    let outcome = match request {
        Req::List => return Ok(servers(&stored)),
        Req::TestRelay { id, tag } => {
            return Ok(test_relay(&identity, &stored, id, *tag, actor, now_s))
        }
        Req::Add { server } => add(&identity, &mut stored, server),
        Req::Update { id, server } => update(&identity, &mut stored, id, server),
        Req::Delete { id } => {
            let before = stored.servers.len();
            stored.servers.retain(|s| &s.id != id);
            if stored.servers.len() == before {
                Err(not_found())
            } else {
                Ok(())
            }
        }
        Req::MemberRelays { .. }
        | Req::WebTransportRoute { .. }
        | Req::CitadelRelays { .. }
        | Req::DatagramPair { .. } => {
            unreachable!("answered before the permission check")
        }
    };
    Ok(match outcome {
        Ok(()) => {
            backend.save_workspace_turn_servers(&stored).await?;
            servers(&stored)
        }
        Err(failure) => refused(failure),
    })
}

/// Seals `draft`'s credentials, if it carries any, onto `record`.
fn take_credentials(
    identity: &Option<Arc<ServerIdentity>>,
    record: &mut StoredTurnServer,
    draft: &WorkspaceTurnServerDraft,
) -> Result<(), Failure> {
    let Some(credentials) = &draft.credentials else {
        return Ok(());
    };
    let identity = identity
        .as_ref()
        .ok_or_else(|| (Refusal::NoKey, NO_KEY.to_string()))?;
    let plain = serde_json::to_vec(credentials).map_err(internal)?;
    let sealed = identity
        .at_rest_key()
        .seal(&plain, record.id.as_bytes())
        .map_err(internal)?;
    record.set_credentials(credentials, sealed);
    Ok(())
}

fn add(
    identity: &Option<Arc<ServerIdentity>>,
    stored: &mut StoredTurnServers,
    draft: &WorkspaceTurnServerDraft,
) -> Result<(), Failure> {
    validate_turn_draft(draft, None).map_err(|reason| (Refusal::Invalid, reason))?;
    if stored.servers.len() >= MAX_WORKSPACE_TURN_SERVERS {
        return Err((
            Refusal::Limit,
            format!("a workspace may have at most {MAX_WORKSPACE_TURN_SERVERS} TURN servers"),
        ));
    }
    let mut record = StoredTurnServer {
        id: uuid::Uuid::new_v4().to_string(),
        label: String::new(),
        urls: Vec::new(),
        region: None,
        country: None,
        priority: draft.priority,
        enabled: draft.enabled,
        credential_kind: WorkspaceTurnCredentialKind::Static,
        credential_lifetime_secs: None,
        sealed_credentials: Vec::new(),
        rotate_advised: false,
    };
    record.apply(draft);
    take_credentials(identity, &mut record, draft)?;
    stored.servers.push(record);
    Ok(())
}

fn update(
    identity: &Option<Arc<ServerIdentity>>,
    stored: &mut StoredTurnServers,
    id: &str,
    draft: &WorkspaceTurnServerDraft,
) -> Result<(), Failure> {
    let record = stored
        .servers
        .iter_mut()
        .find(|s| s.id == id)
        .ok_or_else(not_found)?;
    validate_turn_draft(draft, Some(record.credential_kind))
        .map_err(|reason| (Refusal::Invalid, reason))?;
    let mut edited = record.clone();
    edited.apply(draft);
    take_credentials(identity, &mut edited, draft)?;
    *record = edited;
    Ok(())
}

/// "Test connection": the one server, enabled or not, minted for the admin, for their agent's
/// Allocate.
fn test_relay(
    identity: &Option<Arc<ServerIdentity>>,
    stored: &StoredTurnServers,
    id: &str,
    tag: u64,
    actor: &str,
    now_s: u64,
) -> WorkspaceTurnResponse {
    let Some(identity) = identity else {
        return no_relays(tag, (Refusal::NoKey, NO_KEY.to_string()));
    };
    let Some(server) = stored.servers.iter().find(|s| s.id == id) else {
        return no_relays(tag, not_found());
    };
    // A test allocates; how the server ranks among others does not matter to it.
    const RANKED_AS_SET: bool = true;
    let (grant, failures) = grant::grant(
        identity.at_rest_key(),
        [server],
        actor,
        now_s,
        RANKED_AS_SET,
    );
    report_unopened(&failures);
    match grant {
        Some(grant) => WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(grant),
            reason: None,
            refusal: None,
        },
        None => no_relays(tag, (Refusal::Unreadable, UNREADABLE.to_string())),
    }
}
