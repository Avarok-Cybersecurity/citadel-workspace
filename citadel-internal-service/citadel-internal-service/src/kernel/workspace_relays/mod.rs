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
mod timing;

use crate::kernel::relay_drain::withdrawn_servers;
use crate::kernel::server_link::SessionLink;
/// The shape of `WorkspaceRelays::ice_servers`, for the codec that builds it.
pub use citadel_internal_service_types::IceServer;
use citadel_sdk::prelude::TurnRelayIdentity;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::SystemTime;
pub(crate) use timing::{reuse_until, unexpired};
pub use timing::{ANSWER_TIMEOUT, REFUSAL_REMEMBERED};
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

impl WorkspaceRelayCache {
    pub fn new(codec: Arc<dyn WorkspaceRelayCodec>) -> Self {
        Self::with_tags_from(codec, 0)
    }

    /// A cache whose questions are tagged from `first_tag`: two caches reading one session's
    /// frames must never wait on the same tag.
    pub fn with_tags_from(codec: Arc<dyn WorkspaceRelayCodec>, first_tag: u64) -> Self {
        let state = State {
            next_tag: first_tag,
            ..State::default()
        };
        Self {
            codec,
            state: Mutex::new(state),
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
                    grant: entry.grant.clone().filter(|g| unexpired(g, now)),
                    withdrawn: Vec::new(),
                };
            }
        }
        let question = self.register(cid);
        let frame = self.codec.member_relays_query(question.0);
        let answer = match self.ask(cid, link, question, frame).await {
            Ok(RelaySignal::Answer { grant, .. }) => Some(grant),
            Ok(RelaySignal::Unrelated) | Err(_) => None,
        };
        let answered = answer.is_some();
        let mut state = self.state.lock();
        // Only an answer replaces the grant: silence (a link down mid-reconnect, a late answer)
        // keeps the one held, which is still dialled while unexpired and still listed.
        let held = || state.entries.get(&cid).and_then(|e| e.grant.clone());
        let kept = answer.unwrap_or_else(held);
        let until = reuse_until(&if answered { kept.clone() } else { None }, now);
        let previous = state.entries.insert(
            cid,
            Entry {
                grant: kept.clone(),
                until,
            },
        );
        drop(state);
        let grant = kept.filter(|g| answered || unexpired(g, now));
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

    /// `cid`'s held grant, from memory only (no question is asked), expired or not.
    pub(crate) fn held(&self, cid: u64) -> Option<WorkspaceRelays> {
        let state = self.state.lock();
        state.entries.get(&cid).and_then(|e| e.grant.clone())
    }

    /// The session ended: what was granted to it goes with it.
    pub fn forget(&self, cid: u64) {
        let mut state = self.state.lock();
        state.entries.remove(&cid);
        state.pending.retain(|_, (owner, _)| *owner != cid);
    }
}
