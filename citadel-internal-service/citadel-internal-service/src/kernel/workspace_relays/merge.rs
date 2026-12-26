//! The relay config one attempt uses: the window's (Citadel's relays, from `GetIceServers`) and
//! the workspace's own, as one `PeerTurnConfig`. Pure; the caller supplies the clock.
//!
//! Ranking is the SDK's (`allocate_ranked`, under the node's `TurnPreference` and
//! `PathRanking`): servers sharing the lowest priority present race first, and the rest join after
//! the head start, winning only if the first tier fails or is slower by more than the margin. The
//! workspace server sets each server's priority from the admin's choice
//! (`WorkspaceTurnPriority::relay_rank`): "before Citadel" is 0, the rank of Citadel's own VPS
//! relays, so it races in that OwnedRelay tier, ahead of Cloudflare's 10; "after Citadel" is 20,
//! so it joins only with the second tier. "Only ours" drops Citadel's servers here. The workspace
//! server's own relay, the last resort, is not a TURN server and is untouched by any of it.

use super::WorkspaceRelays;
use citadel_internal_service_types::{PeerTurnConfig, TurnPolicy};

pub fn merge(
    window: Option<&PeerTurnConfig>,
    workspace: Option<&WorkspaceRelays>,
    now_s: u64,
) -> Option<PeerTurnConfig> {
    let Some(workspace) = workspace.filter(|w| w.expires_at > now_s) else {
        return window.cloned();
    };
    let citadel = window.filter(|w| !workspace.only_ours && w.expires_at > now_s);
    let mut ice_servers = citadel.map_or_else(Vec::new, |w| w.ice_servers.clone());
    ice_servers.extend(workspace.ice_servers.iter().cloned());
    Some(PeerTurnConfig {
        policy: window.map_or(TurnPolicy::Fallback, |w| w.policy),
        ice_servers,
        // One expiry for every server: the sooner of the two halves kept.
        expires_at: citadel.map_or(workspace.expires_at, |w| {
            w.expires_at.min(workspace.expires_at)
        }),
    })
}
