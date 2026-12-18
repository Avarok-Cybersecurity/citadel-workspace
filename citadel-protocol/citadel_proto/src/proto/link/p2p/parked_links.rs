//! The resigning end's parked links (P2P.md §6.2): when a client's C2S session ends involuntarily,
//! each of its links that resumes by proof is handed here whole, in memory only, for the node's
//! reattach grace. The next session of the same account takes them up and resumes each by proof
//! (`carry::adopt`). A link nobody takes up within the grace is dropped, which ends its channel,
//! and its end is reported to the application once, as it would have been when the session ended.

use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::link::Clock;
use crate::proto::node_result::{NodeResult, PeerEvent};
use crate::proto::outbound_sender::UnboundedSender;
use crate::proto::peer::negotiation::reason::PeerClosing;
use crate::proto::peer::peer_layer::{PeerConnectionType, PeerResponse, PeerSignal};
use crate::proto::remote::Ticket;
use crate::proto::state_container::VirtualConnection;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// One link carried from a session that ended involuntarily.
pub(crate) struct CarriedLink<R: Ratchet> {
    pub(crate) peer_cid: u64,
    pub(crate) vconn: VirtualConnection<R>,
    pub(crate) closing: Option<(Ticket, PeerClosing)>,
}

impl<R: Ratchet> CarriedLink<R> {
    /// The disconnect the application is sent when this link ends unresumed.
    pub(crate) fn report(&self, session_cid: u64) -> NodeResult<R> {
        NodeResult::PeerEvent(PeerEvent {
            event: PeerSignal::Disconnect {
                peer_conn_type: PeerConnectionType::LocalGroupPeer {
                    session_cid,
                    peer_cid: self.peer_cid,
                },
                disconnect_response: Some(PeerResponse::Disconnected(format!(
                    "{session_cid}'s link with {} was not resumed",
                    self.peer_cid
                ))),
                disconnect_token: Some(DisconnectToken {
                    cid: session_cid,
                    connection_id: self.vconn.p2p_connection_id,
                }),
                reason: None,
            },
            ticket: Ticket(0),
            session_cid,
        })
    }
}

struct Entry<R: Ratchet> {
    generation: u64,
    links: Vec<CarriedLink<R>>,
}

/// The last park's generation, and each account's parked links.
type Parked<R> = (u64, HashMap<u64, Entry<R>>);

/// The node's parked links, by account.
pub(crate) struct ParkedLinks<R: Ratchet> {
    inner: Arc<Mutex<Parked<R>>>,
}

impl<R: Ratchet> Clone for ParkedLinks<R> {
    fn clone(&self) -> Self {
        Self {
            inner: self.inner.clone(),
        }
    }
}

impl<R: Ratchet> Default for ParkedLinks<R> {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new((0, HashMap::new()))),
        }
    }
}

impl<R: Ratchet> ParkedLinks<R> {
    /// Parks `cid`'s `links` for `grace` on `clock`; whatever is not taken by then is dropped and
    /// reported on `kernel_tx`. A later park of the same account replaces an earlier one's links.
    pub(crate) fn park(
        &self,
        cid: u64,
        links: Vec<CarriedLink<R>>,
        clock: Arc<dyn Clock>,
        grace: Duration,
        kernel_tx: UnboundedSender<NodeResult<R>>,
    ) {
        if links.is_empty() {
            return;
        }
        let generation = {
            let mut inner = self.inner.lock();
            inner.0 += 1;
            let generation = inner.0;
            let replaced = inner.1.insert(cid, Entry { generation, links });
            if let Some(replaced) = replaced {
                report_all(&kernel_tx, cid, replaced.links);
            }
            generation
        };
        let this = self.clone();
        let deadline = clock.now().after(grace);
        spawn!(async move {
            clock.sleep_until(deadline).await;
            let expired = {
                let mut inner = this.inner.lock();
                match inner.1.get(&cid) {
                    Some(entry) if entry.generation == generation => inner.1.remove(&cid),
                    _ => None,
                }
            };
            if let Some(expired) = expired {
                log::info!(target: "citadel", "{} parked link(s) of {cid} were not taken up within the grace", expired.links.len());
                report_all(&kernel_tx, cid, expired.links);
            }
        });
    }

    /// Takes `cid`'s parked links, for its new session.
    pub(crate) fn take(&self, cid: u64) -> Vec<CarriedLink<R>> {
        self.inner
            .lock()
            .1
            .remove(&cid)
            .map(|entry| entry.links)
            .unwrap_or_default()
    }
}

/// Ends each of `links` (dropping it ends its channel) and reports it.
pub(crate) fn report_all<R: Ratchet>(
    kernel_tx: &UnboundedSender<NodeResult<R>>,
    cid: u64,
    links: Vec<CarriedLink<R>>,
) {
    for link in links {
        let report = link.report(cid);
        drop(link);
        let _ = kernel_tx.unbounded_send(report);
    }
}
