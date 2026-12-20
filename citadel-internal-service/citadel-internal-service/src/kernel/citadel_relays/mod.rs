//! Citadel's relays (our VPS relays and Cloudflare's, what `GetIceServers` mints) as the agent
//! holds them for itself: asked of each session's workspace server once the session is up
//! (`WorkspaceTurn::CitadelRelays`), and again when 80% of the grant's lifetime has passed.
//!
//! Before this, the agent knew Citadel's relays only when a window's PeerConnect, accept or call
//! open carried them. The agent answers offers and redials by itself, so after any restart (an
//! update) its own dials carried no relay and the network view listed none. A window's config,
//! while usable, still wins: it is the same grant, asked more recently. An older server answers
//! the question with an error; no grant follows, and the question is asked ever less often.

#[cfg(test)]
mod tests;

use crate::kernel::requests::peer::turn::relay_config;
use crate::kernel::server_link::{ServerLinks, SessionLink};
use crate::kernel::workspace_relays::{
    reuse_until, WorkspaceRelayCache, WorkspaceRelayCodec, WorkspaceRelays, REFUSAL_REMEMBERED,
};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{IceServer, PeerTurnConfig, TurnPolicy};
use citadel_sdk::prelude::Ratchet;
use parking_lot::Mutex;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

/// Where this cache's question tags start: the workspace relay cache's start at 0, and both read
/// every relay answer on a session.
pub const CITADEL_TAGS_FROM: u64 = 1 << 63;
/// The longest an unanswered or refused question waits before it is asked again.
const MOST_PATIENT: Duration = Duration::from_secs(30 * 60);
/// The shortest wait between questions, whatever a grant's lifetime says.
const LEAST_PATIENT: Duration = Duration::from_secs(1);

/// The agent's grants, one per session, and which sessions a refresher keeps fresh.
pub struct CitadelRelays {
    pub(crate) cache: WorkspaceRelayCache,
    refreshing: Mutex<HashSet<u64>>,
}

impl CitadelRelays {
    pub fn new(codec: Arc<dyn WorkspaceRelayCodec>) -> Self {
        Self {
            cache: WorkspaceRelayCache::with_tags_from(codec, CITADEL_TAGS_FROM),
            refreshing: Mutex::default(),
        }
    }
}

/// Whether a server frame goes on to the windows, once every relay cache has read it. Each cache
/// resolves only its own tags and keeps every relay answer, so none may stop the frame before
/// the others have seen it: a short-circuit left the second cache's questions unanswered.
pub(crate) fn pass_relay_answer<'a>(
    caches: impl Iterator<Item = &'a WorkspaceRelayCache>,
    cid: u64,
    frame: &[u8],
) -> bool {
    let mut pass = true;
    for cache in caches {
        pass &= cache.on_server_frame(cid, frame);
    }
    pass
}

/// A grant as the relay config an attempt takes: Citadel's relays are a fallback, never relay-only.
pub(crate) fn as_turn(grant: &WorkspaceRelays) -> PeerTurnConfig {
    PeerTurnConfig {
        policy: TurnPolicy::Fallback,
        ice_servers: grant.ice_servers.clone(),
        expires_at: grant.expires_at,
    }
}

/// Whether `window` names a relay an attempt could use at `now`.
pub(crate) fn usable(window: Option<&PeerTurnConfig>, now: SystemTime) -> bool {
    relay_config(window, now).is_some()
}

/// The servers the network view attributes to Citadel: the window's while usable, else the
/// agent's own grant.
pub(crate) fn listed(
    window: Option<&PeerTurnConfig>,
    held: Option<WorkspaceRelays>,
    now: SystemTime,
) -> Vec<IceServer> {
    match window {
        Some(window) if usable(Some(window), now) => window.ice_servers.clone(),
        _ => held.map_or_else(Vec::new, |g| g.ice_servers),
    }
}

/// How long until the next question, after `misses` questions in a row that got no grant.
pub(crate) fn next_ask(grant: &Option<WorkspaceRelays>, misses: u32, now: SystemTime) -> Duration {
    if grant.is_some() {
        let due = reuse_until(grant, now)
            .duration_since(now)
            .unwrap_or_default();
        return due.max(LEAST_PATIENT);
    }
    let doublings = misses.saturating_sub(1).min(16);
    REFUSAL_REMEMBERED
        .saturating_mul(1 << doublings)
        .min(MOST_PATIENT)
}

/// Asks while `alive`, each time `next_ask` says to; one refresher per session at a time.
pub(crate) async fn keep_fresh(
    relays: Arc<CitadelRelays>,
    link: Arc<dyn SessionLink>,
    cid: u64,
    alive: impl Fn() -> bool,
    now: impl Fn() -> SystemTime,
) {
    if !relays.refreshing.lock().insert(cid) {
        return;
    }
    let mut misses: u32 = 0;
    while alive() {
        let at = now();
        let asked = relays.cache.member_relays(cid, link.as_ref(), at).await;
        misses = if asked.grant.is_some() {
            0
        } else {
            misses.saturating_add(1)
        };
        crate::rt::time::sleep(next_ask(&asked.grant, misses, at)).await;
    }
    relays.refreshing.lock().remove(&cid);
}

/// The relay config an attempt of `cid`'s takes: `window`'s while usable, else the agent's own
/// grant, asked of the server over `link` when not fresh. This is what an agent's own dial after a
/// restart gets, when no window has sent anything.
pub(crate) async fn relay_for_attempt_with(
    relays: Option<&CitadelRelays>,
    link: &dyn SessionLink,
    cid: u64,
    window: Option<&PeerTurnConfig>,
    now: SystemTime,
) -> Option<PeerTurnConfig> {
    if usable(window, now) {
        return window.cloned();
    }
    let Some(relays) = relays else {
        return window.cloned();
    };
    let asked = relays.cache.member_relays(cid, link, now).await;
    asked
        .grant
        .as_ref()
        .map(as_turn)
        .or_else(|| window.cloned())
}

impl<T, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// The relay config an attempt of `cid`'s takes (`relay_for_attempt_with`).
    pub(crate) async fn relay_for_attempt(
        &self,
        cid: u64,
        window: Option<&PeerTurnConfig>,
        now: SystemTime,
    ) -> Option<PeerTurnConfig> {
        let link = ServerLinks::new(self.server_connection_map.clone());
        relay_for_attempt_with(self.citadel_relays.as_deref(), &link, cid, window, now).await
    }

    /// Keeps `cid`'s grant fresh for as long as the session lasts, off the caller's path.
    pub(crate) fn keep_citadel_relays(&self, cid: u64) {
        let Some(relays) = self.citadel_relays.clone() else {
            return;
        };
        let sessions = self.server_connection_map.clone();
        let link: Arc<dyn SessionLink> = Arc::new(ServerLinks::new(sessions.clone()));
        let alive = move || sessions.read().contains_key(&cid);
        drop(crate::rt::spawn(keep_fresh(
            relays,
            link,
            cid,
            alive,
            crate::rt::system_now,
        )));
    }
}
