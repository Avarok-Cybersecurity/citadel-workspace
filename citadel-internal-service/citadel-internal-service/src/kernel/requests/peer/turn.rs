//! Maps the TURN servers a `PeerConnect` / `PeerConnectAccept` carries onto the SDK's relay
//! configuration, and the SDK's settled path onto the wire report. The mapping is pure (the
//! caller supplies the clock); [`set_peer_turn`] is the one place it reaches the SDK.

use crate::kernel::relay_drain::drain_relays;
use crate::kernel::server_link::ServerLinks;
use crate::kernel::workspace_relays::merge::merge;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    IceServer, P2pPathReport, PeerTurnConfig, RelayReport, TurnPolicy as WirePolicy,
};
use citadel_sdk::logging::{info, warn};
use citadel_sdk::prelude::{
    DrainReason, NetworkError, NodeRequest, P2pPath, Ratchet, SetPeerTurnConfig, TurnPolicy,
    TurnRelayConfig, TurnRelayIdentity, TurnServerCredential, TurnTransport,
};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// The relay configuration for one attempt, or `None` when the config is absent, expired, or
/// names no usable TURN server — each of which means "no relay" for a Fallback config.
///
/// A RelayOnly config never becomes "no relay": that would let the pair connect DIRECTLY,
/// which is the one thing relay-only promises not to do (the peers never learn each other's
/// addresses). With no usable server it stays relay-only with none, so the SDK skips the
/// direct attempt and the pair stays relayed through the workspace server.
///
/// Only `turn:` / `turns:` URLs are used (`stun:` is the hole puncher's business, not the
/// relay's). Servers are ordered UDP first, then TCP, then TLS, so `turns:…:443` — the one most
/// likely to cross a restrictive firewall and the slowest — is the last resort.
pub fn relay_config(turn: Option<&PeerTurnConfig>, now: SystemTime) -> Option<TurnRelayConfig> {
    let turn = turn?;
    let relay_only_without_servers = || -> Option<TurnRelayConfig> {
        match turn.policy {
            WirePolicy::RelayOnly => Some(TurnRelayConfig::new(Vec::new(), TurnPolicy::RelayOnly)),
            WirePolicy::Fallback => None,
        }
    };
    let expires_at = UNIX_EPOCH + Duration::from_secs(turn.expires_at);
    if expires_at <= now {
        warn!(target: "citadel", "[PeerConnect] TURN config expired; no TURN server this attempt");
        return relay_only_without_servers();
    }

    let mut servers: Vec<TurnServerCredential> = turn
        .ice_servers
        .iter()
        .flat_map(|ice| ice.urls.iter().map(move |url| (ice, url)))
        .filter(|(_, url)| url.starts_with("turn:") || url.starts_with("turns:"))
        .filter_map(|(ice, url)| {
            let (Some(username), Some(credential)) = (&ice.username, &ice.credential) else {
                warn!(target: "citadel", "[PeerConnect] TURN URL {url} has no credential; skipped");
                return None;
            };
            let server = TurnServerCredential::new(url, username, credential, Some(expires_at))
                .inspect_err(|err| warn!(target: "citadel", "[PeerConnect] skipped: {err}"))
                .ok()?;
            let server = match ice.priority {
                Some(priority) => server.with_priority(priority),
                None => server,
            };
            Some(match relay_identity(ice) {
                Some(relay) => server.with_relay(relay),
                None => server,
            })
        })
        .collect();

    if servers.is_empty() {
        warn!(target: "citadel", "[PeerConnect] TURN config names no usable TURN server");
        return relay_only_without_servers();
    }
    servers.sort_by_key(|s| transport_rank(s.url.transport));

    let policy = match turn.policy {
        WirePolicy::Fallback => TurnPolicy::Fallback,
        WirePolicy::RelayOnly => TurnPolicy::RelayOnly,
    };
    Some(TurnRelayConfig::new(servers, policy))
}

/// Sets (or, when `turn` maps to no relay, clears) the relay for the next P2P attempt between
/// `session_cid` and `peer_cid`. Must run before that attempt starts: the SDK consumes the
/// config when it does, and clearing keeps a config left by an attempt that never started from
/// being used by this one.
///
/// Citadel's servers (the window's, or the agent's own grant) are joined by the workspace's own, which the agent asks the
/// session's server for and keeps in memory (kernel/workspace_relays); they never pass through
/// a window.
pub async fn set_peer_turn<T: IOInterface, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    session_cid: u64,
    peer_cid: u64,
    turn: Option<&PeerTurnConfig>,
) -> Result<(), NetworkError> {
    let now = crate::rt::system_now();
    // The window's relays while usable, else the agent's own (kernel/citadel_relays).
    let turn = this.relay_for_attempt(session_cid, turn, now).await;
    let turn = turn.as_ref();
    let workspace = match &this.workspace_relays {
        Some(relays) => {
            let link = ServerLinks::new(this.server_connection_map.clone());
            let asked = relays.member_relays(session_cid, &link, now).await;
            // A workspace relay an admin disabled or deleted: off every live connection on it.
            drain_relays(
                &this.supervisors,
                session_cid,
                &asked.withdrawn,
                DrainReason::PolicyChange,
            );
            asked.grant
        }
        None => None,
    };
    let now_s = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let merged = merge(turn, workspace.as_ref(), now_s);
    let config = relay_config(merged.as_ref(), now);
    info!(target: "citadel", "[TURN] relay for {session_cid} -> {peer_cid}: {:?}, workspace servers: {}", config.as_ref().map(|r| (r.policy, r.servers.len())), workspace.as_ref().map_or(0, |w| w.ice_servers.len()));
    this.remote()
        .send(NodeRequest::SetPeerTurnConfig(SetPeerTurnConfig {
            session_cid,
            peer_cid,
            config,
        }))
        .await
        .map(|_| ())
}

fn transport_rank(transport: TurnTransport) -> u8 {
    match transport {
        TurnTransport::Udp => 0,
        TurnTransport::Tcp => 1,
        TurnTransport::Tls => 2,
    }
}

/// The name an entry gives its relay, for the path an allocation on it settles. An entry without
/// a label, or with one the SDK refuses to carry, names nothing.
pub(crate) fn relay_identity(ice: &IceServer) -> Option<TurnRelayIdentity> {
    TurnRelayIdentity::new(ice.label.clone()?, ice.region.clone())
}

/// The relay a TURN path's name is reported as.
pub fn relay_report(relay: TurnRelayIdentity) -> RelayReport {
    RelayReport {
        label: relay.label,
        region: relay.region,
    }
}

pub fn path_report(path: P2pPath) -> P2pPathReport {
    match path {
        P2pPath::Direct => P2pPathReport::Direct,
        P2pPath::Turn => P2pPathReport::Turn,
        P2pPath::ServerRelay => P2pPathReport::ServerRelay,
        P2pPath::PeerRelay => P2pPathReport::PeerRelay,
    }
}

#[cfg(test)]
#[path = "turn_tests.rs"]
mod tests;
