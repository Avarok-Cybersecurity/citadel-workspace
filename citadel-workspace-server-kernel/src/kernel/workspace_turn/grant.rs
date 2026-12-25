//! What a member's agent is handed: each server's URLs with credentials usable now, minted for
//! that member. Pure: the caller supplies the stored list, the key and the clock.

use super::records::StoredTurnServer;
use super::rest_credential;
use super::seal::AtRestKey;
use citadel_workspace_types::ice::IceServer;
use citadel_workspace_types::workspace_turn::{
    WorkspaceRelayGrant, WorkspaceTurnCredentials, WorkspaceTurnPriority,
};

/// How long an agent keeps a static pair before asking again, so an edited, disabled or deleted
/// server leaves members' agents within this long. A derived pair lasts its own lifetime.
pub const STATIC_REASK_SECS: u64 = 3_600;

/// The credentials a server holds, opened. `Err` names the server by id, never by host.
pub fn open_credentials(
    key: &AtRestKey,
    server: &StoredTurnServer,
) -> Result<WorkspaceTurnCredentials, String> {
    let plain = key
        .open(&server.sealed_credentials, server.id.as_bytes())
        .map_err(|e| format!("TURN server {}: {e}", server.id))?;
    serde_json::from_slice(&plain).map_err(|_| format!("TURN server {}: unreadable", server.id))
}

/// One server as an agent races it, and until when its credential holds.
fn ice_server(
    key: &AtRestKey,
    server: &StoredTurnServer,
    member_id: &str,
    now_s: u64,
    citadel_relays: bool,
) -> Result<(IceServer, u64), String> {
    let (username, credential, expires_at) = match open_credentials(key, server)? {
        WorkspaceTurnCredentials::SharedSecret { secret } => {
            let lifetime = server
                .credential_lifetime_secs
                .ok_or_else(|| format!("TURN server {}: no credential lifetime", server.id))?;
            let pair = rest_credential::derive(secret.as_bytes(), member_id, now_s, lifetime);
            (pair.username, pair.credential, pair.expires_at)
        }
        WorkspaceTurnCredentials::Static { username, password } => {
            (username, password, now_s + STATIC_REASK_SECS)
        }
    };
    let ice = IceServer {
        urls: server.urls.clone(),
        username: Some(username),
        credential: Some(credential),
        label: Some(server.label.clone()),
        region: server.region.clone(),
        priority: Some(server.priority.relay_rank(citadel_relays)),
        country: server.country.clone(),
    };
    Ok((ice, expires_at))
}

/// The grant for `servers`, minted for `member_id`; `None` when none of them yields one. A
/// server whose credentials do not open is left out and reported in the second value. With
/// `citadel_relays` false (the host offers none), or one of `servers` only-ours, every server
/// ranks as the workspace's own.
pub fn grant<'a>(
    key: &AtRestKey,
    servers: impl IntoIterator<Item = &'a StoredTurnServer>,
    member_id: &str,
    now_s: u64,
    citadel_relays: bool,
) -> (Option<WorkspaceRelayGrant>, Vec<String>) {
    let servers: Vec<&StoredTurnServer> = servers.into_iter().collect();
    let only_ours = servers
        .iter()
        .any(|s| s.priority == WorkspaceTurnPriority::OnlyOurs);
    let citadel_relays = citadel_relays && !only_ours;
    let mut ice_servers = Vec::new();
    let mut expires_at = u64::MAX;
    let mut failures = Vec::new();
    for server in servers {
        match ice_server(key, server, member_id, now_s, citadel_relays) {
            Ok((ice, until)) => {
                ice_servers.push(ice);
                expires_at = expires_at.min(until);
            }
            Err(e) => failures.push(e),
        }
    }
    let grant = (!ice_servers.is_empty()).then_some(WorkspaceRelayGrant {
        ice_servers,
        expires_at,
        only_ours,
    });
    (grant, failures)
}

/// Whether some enabled server asks that Citadel's TURN relays not be used.
pub fn only_ours(servers: &[StoredTurnServer]) -> bool {
    servers
        .iter()
        .any(|s| s.enabled && s.priority == WorkspaceTurnPriority::OnlyOurs)
}
