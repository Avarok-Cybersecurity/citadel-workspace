//! The `ManageNetwork` half: list, add, edit, delete and test. The caller has checked the
//! permission. Every answer is the list's metadata (`StoredTurnServer::summary`), never a
//! credential, except `TestRelay`'s, which only the admin's agent asks for and consumes.

use super::records::{StoredTurnServer, StoredTurnServers};
use super::{grant, no_relays, refused, report_unopened, NO_KEY};
use crate::kernel::async_kernel::AsyncWorkspaceServerKernel;
use crate::kernel::server_identity::ServerIdentity;
use crate::kernel::transaction::workspace_turn_store::WORKSPACE_TURN_LOCK;
use citadel_sdk::prelude::{NetworkError, Ratchet};
use citadel_workspace_types::workspace_turn::{
    WorkspaceTurnCredentialKind, WorkspaceTurnRequest as Req, WorkspaceTurnResponse,
    WorkspaceTurnServerDraft, MAX_WORKSPACE_TURN_SERVERS,
};
use citadel_workspace_types::workspace_turn_validate::validate_turn_draft;
use std::sync::Arc;

const NO_SUCH_SERVER: &str = "no TURN server has that id";

fn servers(stored: &StoredTurnServers) -> WorkspaceTurnResponse {
    WorkspaceTurnResponse::Servers {
        servers: stored
            .servers
            .iter()
            .map(StoredTurnServer::summary)
            .collect(),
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
                Err(NO_SUCH_SERVER.to_string())
            } else {
                Ok(())
            }
        }
        Req::MemberRelays { .. } => unreachable!("answered before the permission check"),
    };
    Ok(match outcome {
        Ok(()) => {
            backend.save_workspace_turn_servers(&stored).await?;
            servers(&stored)
        }
        Err(reason) => refused(&reason),
    })
}

/// Seals `draft`'s credentials, if it carries any, onto `record`.
fn take_credentials(
    identity: &Option<Arc<ServerIdentity>>,
    record: &mut StoredTurnServer,
    draft: &WorkspaceTurnServerDraft,
) -> Result<(), String> {
    let Some(credentials) = &draft.credentials else {
        return Ok(());
    };
    let identity = identity.as_ref().ok_or(NO_KEY)?;
    let plain = serde_json::to_vec(credentials).map_err(|e| e.to_string())?;
    let sealed = identity.at_rest_key().seal(&plain, record.id.as_bytes())?;
    record.set_credentials(credentials, sealed);
    Ok(())
}

fn add(
    identity: &Option<Arc<ServerIdentity>>,
    stored: &mut StoredTurnServers,
    draft: &WorkspaceTurnServerDraft,
) -> Result<(), String> {
    validate_turn_draft(draft, None)?;
    if stored.servers.len() >= MAX_WORKSPACE_TURN_SERVERS {
        return Err(format!(
            "a workspace may have at most {MAX_WORKSPACE_TURN_SERVERS} TURN servers"
        ));
    }
    let mut record = StoredTurnServer {
        id: uuid::Uuid::new_v4().to_string(),
        label: String::new(),
        urls: Vec::new(),
        region: String::new(),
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
) -> Result<(), String> {
    let record = stored
        .servers
        .iter_mut()
        .find(|s| s.id == id)
        .ok_or(NO_SUCH_SERVER)?;
    validate_turn_draft(draft, Some(record.credential_kind))?;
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
        return no_relays(tag, NO_KEY);
    };
    let Some(server) = stored.servers.iter().find(|s| s.id == id) else {
        return no_relays(tag, NO_SUCH_SERVER);
    };
    let (grant, failures) = grant::grant(identity.at_rest_key(), [server], actor, now_s);
    report_unopened(&failures);
    match grant {
        Some(grant) => WorkspaceTurnResponse::Relays {
            tag,
            grant: Some(grant),
            reason: None,
        },
        None => no_relays(
            tag,
            "this TURN server's credentials could not be opened; enter them again",
        ),
    }
}
