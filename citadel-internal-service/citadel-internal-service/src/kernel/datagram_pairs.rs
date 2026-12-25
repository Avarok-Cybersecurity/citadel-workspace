//! The agent's questions for a datagram pair seat, and the answers it reads off the session's
//! link before the windows do (c2s_reader.rs). An answer's grant holds the seat's URL, which is a
//! credential: no pair answer ever reaches a window, asked for by this agent or not, and the URL
//! is never logged. The pair's negotiation and seats are the SDK's (`citadel_sdk::datagram_pair`).

use crate::kernel::server_link::SessionLink;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::prelude::{Ratchet, WebTransportPathTrust};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::oneshot;

/// How long the server's answer is waited on: the pair's negotiation deadlines are longer.
pub const PAIR_ANSWER_TIMEOUT: Duration = Duration::from_secs(10);

/// One seat as the server granted it.
#[derive(Clone, PartialEq, Eq)]
pub struct PairSeatGrant {
    pub relay_id: String,
    /// The seat's WebTransport URL; a credential.
    pub url: String,
    pub expires_at: u64,
    pub renew_by: u64,
}

impl std::fmt::Debug for PairSeatGrant {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PairSeatGrant")
            .field("relay_id", &self.relay_id)
            .field("url", &"<redacted>")
            .field("expires_at", &self.expires_at)
            .field("renew_by", &self.renew_by)
            .finish()
    }
}

/// What a server frame is to the pairs.
#[derive(Debug, PartialEq, Eq)]
pub enum PairSignal {
    Unrelated,
    Answer {
        tag: u64,
        grant: Option<PairSeatGrant>,
    },
}

/// The workspace protocol's question and answer, supplied by the agent binary.
pub trait DatagramPairCodec: Send + Sync {
    fn seat_query(
        &self,
        tag: u64,
        peer: &str,
        nonce: &str,
        relay_id: Option<&str>,
    ) -> Result<Vec<u8>, String>;
    fn classify(&self, frame: &[u8]) -> PairSignal;
}

type Pending = HashMap<u64, (u64, oneshot::Sender<Option<PairSeatGrant>>)>;

pub struct DatagramPairs {
    codec: Box<dyn DatagramPairCodec>,
    /// The certificate every granted seat's edge must show.
    pub(crate) seat_trust: WebTransportPathTrust,
    state: Mutex<(Pending, u64)>,
}

impl DatagramPairs {
    pub fn new(codec: Box<dyn DatagramPairCodec>, seat_trust: WebTransportPathTrust) -> Self {
        Self {
            codec,
            seat_trust,
            state: Mutex::default(),
        }
    }

    /// `cid`'s seat of its pair with the member `peer` under `nonce`; `None` when refused, or
    /// unanswered within `PAIR_ANSWER_TIMEOUT`.
    pub async fn ask(
        &self,
        cid: u64,
        link: &dyn SessionLink,
        peer: &str,
        nonce: &str,
        relay_id: Option<&str>,
    ) -> Option<PairSeatGrant> {
        let (tag, answer) = {
            let mut state = self.state.lock();
            let tag = state.1;
            state.1 = tag.wrapping_add(1);
            let (tx, rx) = oneshot::channel();
            state.0.insert(tag, (cid, tx));
            (tag, rx)
        };
        let sent = match self.codec.seat_query(tag, peer, nonce, relay_id) {
            Ok(frame) => link.send_to_server(cid, frame).await,
            Err(err) => Err(err),
        };
        let answer = match sent {
            Ok(()) => crate::rt::time::timeout(PAIR_ANSWER_TIMEOUT, answer)
                .await
                .ok(),
            Err(_) => None,
        };
        self.state.lock().0.remove(&tag);
        answer.and_then(Result::ok).flatten()
    }

    /// Whether `frame` goes on to `cid`'s windows: no pair answer does.
    pub fn on_server_frame(&self, cid: u64, frame: &[u8]) -> bool {
        let PairSignal::Answer { tag, grant } = self.codec.classify(frame) else {
            return true;
        };
        let mut state = self.state.lock();
        if state.0.get(&tag).is_some_and(|(owner, _)| *owner == cid) {
            if let Some((_, waiter)) = state.0.remove(&tag) {
                let _ = waiter.send(grant);
            }
        }
        false
    }
}

impl<T: IOInterface, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Reads every datagram pair answer off the sessions' links with `codec`, keeping each from
    /// the windows, and lets the agent ask for seats on edges showing `seat_trust`'s certificate.
    pub fn with_datagram_pairs(
        mut self,
        codec: Box<dyn DatagramPairCodec>,
        seat_trust: WebTransportPathTrust,
    ) -> Self {
        self.datagram_pairs = Some(Arc::new(DatagramPairs::new(codec, seat_trust)));
        self
    }
}

#[cfg(test)]
#[path = "datagram_pairs_tests.rs"]
mod tests;
