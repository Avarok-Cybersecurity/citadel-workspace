//! The workspace's own TURN servers (Workspace settings → Network), as a member's agent holds
//! them: asked of the session's workspace server over its encrypted C2S link, answered with
//! credentials minted for this member, and kept in this process's memory only. The answer is
//! never handed to a window: a static pair stays in the agent, and a window asking for the same
//! frame gets nothing either (`on_server_frame` keeps every such answer).
//!
//! The encoding is the workspace protocol's, so the agent binary supplies it
//! (`WorkspaceRelayCodec`), as it does for host egress and telemetry.

pub mod merge;
#[cfg(test)]
mod merge_tests;
#[cfg(not(target_arch = "wasm32"))]
pub mod probe;
#[cfg(test)]
mod tests;

use crate::kernel::relay_drain::withdrawn_servers;
use crate::kernel::server_link::SessionLink;
/// The shape of `WorkspaceRelays::ice_servers`, for the codec that builds it.
pub use citadel_internal_service_types::IceServer;
use citadel_sdk::prelude::TurnRelayIdentity;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::oneshot;

/// What the server granted: servers with credentials usable until `expires_at` (unix seconds).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceRelays {
    pub ice_servers: Vec<IceServer>,
    pub expires_at: u64,
    /// Citadel's TURN relays are not to be used for this workspace's connections.
    pub only_ours: bool,
}

/// A member's relays, and the named relays the server's latest answer stopped granting (an admin
/// disabled or deleted them) since the grant this cache held. Only an answer withdraws: silence
/// or a failed question withdraws nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemberRelays {
    pub grant: Option<WorkspaceRelays>,
    pub withdrawn: Vec<TurnRelayIdentity>,
}

/// What a server frame says to this module.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RelaySignal {
    Unrelated,
    /// An answer to `tag`: a grant, or none (with the server's reason).
    Answer {
        tag: u64,
        grant: Option<WorkspaceRelays>,
        reason: Option<String>,
    },
}

/// The workspace protocol's questions and answers, supplied by the agent binary.
pub trait WorkspaceRelayCodec: Send + Sync {
    /// A member's relays.
    fn member_relays_query(&self, tag: u64) -> Result<Vec<u8>, String>;
    /// One server's relay, for an admin's "Test connection".
    fn test_relay_query(&self, server_id: &str, tag: u64) -> Result<Vec<u8>, String>;
    fn classify(&self, frame: &[u8]) -> RelaySignal;
}

/// How long an unanswered question is waited on. On the dial path: a server that cannot answer
/// costs a connect this much once, and then `REFUSAL_REMEMBERED` passes before it is asked again.
pub const ANSWER_TIMEOUT: Duration = Duration::from_secs(3);
/// How long "nothing for you", or no answer at all, is believed.
pub const REFUSAL_REMEMBERED: Duration = Duration::from_secs(60);
/// A grant is asked for again once this share of its lifetime has passed.
const REFRESH_AT_PERCENT: u64 = 80;

struct Entry {
    grant: Option<WorkspaceRelays>,
    until: SystemTime,
}

#[derive(Default)]
struct State {
    entries: HashMap<u64, Entry>,
    pending: HashMap<u64, (u64, oneshot::Sender<RelaySignal>)>,
    next_tag: u64,
}

pub struct WorkspaceRelayCache {
    codec: Arc<dyn WorkspaceRelayCodec>,
    state: Mutex<State>,
}

/// Until when a grant fetched at `now` is reused.
pub(crate) fn reuse_until(grant: &Option<WorkspaceRelays>, now: SystemTime) -> SystemTime {
    let Some(grant) = grant else {
        return now + REFUSAL_REMEMBERED;
    };
    let now_s = now.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let lifetime = grant.expires_at.saturating_sub(now_s);
    now + Duration::from_secs(lifetime * REFRESH_AT_PERCENT / 100)
}

impl WorkspaceRelayCache {
    pub fn new(codec: Arc<dyn WorkspaceRelayCodec>) -> Self {
        Self {
            codec,
            state: Mutex::default(),
        }
    }

    /// `cid`'s relays: from memory while fresh, or asked of its server. No grant when the server
    /// has none for this member, cannot say, or does not answer; never an error, since a peer
    /// connection goes ahead with Citadel's relays without them.
    pub async fn member_relays(
        &self,
        cid: u64,
        link: &dyn SessionLink,
        now: SystemTime,
    ) -> MemberRelays {
        if let Some(entry) = self.state.lock().entries.get(&cid) {
            if now < entry.until {
                return MemberRelays {
                    grant: entry.grant.clone(),
                    withdrawn: Vec::new(),
                };
            }
        }
        let question = self.register(cid);
        let frame = self.codec.member_relays_query(question.0);
        let (grant, answered) = match self.ask(cid, link, question, frame).await {
            Ok(RelaySignal::Answer { grant, .. }) => (grant, true),
            Ok(RelaySignal::Unrelated) | Err(_) => (None, false),
        };
        let until = reuse_until(&grant, now);
        let previous = self.state.lock().entries.insert(
            cid,
            Entry {
                grant: grant.clone(),
                until,
            },
        );
        let servers =
            |g: &Option<WorkspaceRelays>| g.as_ref().map_or(Vec::new(), |g| g.ice_servers.clone());
        let withdrawn = match previous {
            Some(previous) if answered => {
                withdrawn_servers(&servers(&previous.grant), &servers(&grant))
            }
            _ => Vec::new(),
        };
        MemberRelays { grant, withdrawn }
    }

    /// One server's relay, for "Test connection": always asked, never remembered.
    pub async fn test_relay(
        &self,
        cid: u64,
        server_id: &str,
        link: &dyn SessionLink,
    ) -> Result<WorkspaceRelays, String> {
        let question = self.register(cid);
        let frame = self.codec.test_relay_query(server_id, question.0);
        match self.ask(cid, link, question, frame).await? {
            RelaySignal::Answer {
                grant: Some(grant), ..
            } => Ok(grant),
            RelaySignal::Answer { reason, .. } => {
                Err(reason.unwrap_or_else(|| "the server gave no relay".to_string()))
            }
            RelaySignal::Unrelated => Err("the server's answer was not a relay".to_string()),
        }
    }

    /// A fresh tag for a question on `cid`, and where its answer will arrive.
    fn register(&self, cid: u64) -> (u64, oneshot::Receiver<RelaySignal>) {
        let mut state = self.state.lock();
        let tag = state.next_tag;
        state.next_tag = tag.wrapping_add(1);
        let (tx, rx) = oneshot::channel();
        state.pending.insert(tag, (cid, tx));
        (tag, rx)
    }

    async fn ask(
        &self,
        cid: u64,
        link: &dyn SessionLink,
        (tag, answer): (u64, oneshot::Receiver<RelaySignal>),
        frame: Result<Vec<u8>, String>,
    ) -> Result<RelaySignal, String> {
        let sent = match frame {
            Ok(frame) => link.send_to_server(cid, frame).await,
            Err(err) => Err(err),
        };
        if let Err(err) = sent {
            self.state.lock().pending.remove(&tag);
            return Err(err);
        }
        match citadel_io::time::timeout(ANSWER_TIMEOUT, answer).await {
            Ok(Ok(signal)) => Ok(signal),
            Ok(Err(_)) => Err("the question was abandoned".to_string()),
            Err(_) => {
                self.state.lock().pending.remove(&tag);
                Err(format!("no answer within {ANSWER_TIMEOUT:?}"))
            }
        }
    }

    /// Whether `frame` goes on to `cid`'s windows. Every relay answer stops here, asked for by
    /// this agent or not: it carries credentials, and no window is to hold them.
    pub fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        let signal = self.codec.classify(frame);
        let RelaySignal::Answer { tag, .. } = &signal else {
            return true;
        };
        let mut state = self.state.lock();
        if state
            .pending
            .get(tag)
            .is_some_and(|(owner, _)| *owner == cid)
        {
            if let Some((_, waiter)) = state.pending.remove(tag) {
                let _ = waiter.send(signal);
            }
        }
        false
    }

    /// The named relays `cid`'s held grant lists, from memory only (no question is asked): which
    /// relays are the workspace's, and where, for the network view (topology/origin.rs).
    pub(crate) fn granted(&self, cid: u64) -> Vec<crate::kernel::topology::origin::Listed> {
        let state = self.state.lock();
        let grant = state.entries.get(&cid).and_then(|e| e.grant.as_ref());
        grant.map_or_else(Vec::new, |g| {
            crate::kernel::topology::origin::named(&g.ice_servers)
        })
    }

    /// The session ended: what was granted to it goes with it.
    pub fn forget(&self, cid: u64) {
        let mut state = self.state.lock();
        state.entries.remove(&cid);
        state.pending.retain(|_, (owner, _)| *owner != cid);
    }
}
