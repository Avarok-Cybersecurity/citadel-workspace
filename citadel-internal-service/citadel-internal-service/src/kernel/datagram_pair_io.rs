//! A peer channel's datagram pair, handed to the SDK (`citadel_sdk::datagram_pair::take`) when the
//! channel's lane opens: the agent asks its workspace server for each seat (kernel/datagram_pairs)
//! and the SDK negotiates, opens, proves, renews and closes it. A channel on a direct path asks
//! for none; one riding the server asks, so its unreliable traffic goes through our relay.

use crate::kernel::datagram_pairs::{DatagramPairs, PairSeatGrant};
use crate::kernel::negotiation::Sent;
use crate::kernel::server_link::{ServerLinks, SessionLink};
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_sdk::datagram_pair::{take, web_pki_client, PairGrant, PairIo};
use citadel_sdk::logging::{debug, info};
use citadel_sdk::prelude::{
    NativeClientConfig, P2pPath, PairSeat, PathPolicy, PeerChannel, Ratchet, WebTransportPathTrust,
    WebTransportTimings,
};
use futures::future::BoxFuture;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::OnceCell;

/// A seat's session: kept alive well inside the edge's 120 s idle limit, and given up on when its
/// partner has been silent for half a minute.
pub const PAIR_SEAT_TIMINGS: WebTransportTimings = WebTransportTimings {
    keep_alive: Duration::from_secs(10),
    max_idle: Duration::from_secs(30),
};

/// What the agent does for one channel's pair.
pub(crate) struct AgentPairIo {
    pairs: Arc<DatagramPairs>,
    link: Arc<dyn SessionLink>,
    cid: u64,
    /// The other member as the workspace server names it: its account's username.
    peer: String,
    /// The session's policy as it is now: a reconnect replaces it (reconnect/link.rs).
    policy: Box<dyn Fn() -> Option<PathPolicy> + Send + Sync>,
}

impl PairIo for AgentPairIo {
    fn seat(
        &self,
        _peer_cid: u64,
        nonce: String,
        relay_id: Option<String>,
    ) -> BoxFuture<'static, Option<PairGrant>> {
        let (pairs, link, cid, peer) = (
            self.pairs.clone(),
            self.link.clone(),
            self.cid,
            self.peer.clone(),
        );
        Box::pin(async move {
            let grant = pairs
                .ask(cid, link.as_ref(), &peer, &nonce, relay_id.as_deref())
                .await?;
            granted(grant, pairs.seat_trust.clone())
        })
    }

    fn server_policy(&self) -> Option<PathPolicy> {
        (self.policy)()
    }
}

/// The SDK's seat for a grant, on an edge showing `trust`'s certificate; `None` for a URL that is
/// not a seat's (never printed).
pub(crate) fn granted(grant: PairSeatGrant, trust: WebTransportPathTrust) -> Option<PairGrant> {
    let seat = PairSeat::new(&grant.url, trust, PAIR_SEAT_TIMINGS).ok()?;
    Some(PairGrant {
        relay_id: grant.relay_id,
        seat,
        expires_at: grant.expires_at,
        renew_by: grant.renew_by,
    })
}

/// Loaded once: the system's roots do not change under a running agent.
async fn client() -> Option<NativeClientConfig> {
    static CLIENT: OnceCell<Option<NativeClientConfig>> = OnceCell::const_new();
    CLIENT
        .get_or_init(|| async {
            web_pki_client()
                .await
                .map_err(|why| info!(target: "citadel", "[DatagramPair] no TLS roots: {why}"))
                .ok()
        })
        .await
        .clone()
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Hands `sent`'s lane to the SDK for the pair with `channel`'s peer, and asks for a pair when
    /// the channel rides the server. Nothing when pairs are not configured, the channel has no
    /// lane, or the peer's account name is unknown.
    pub(crate) async fn take_datagram_pair(
        &self,
        channel: &PeerChannel<R>,
        sent: &mut Option<Sent<R>>,
    ) {
        let (Some(pairs), Some(sent)) = (self.datagram_pairs.clone(), sent.as_mut()) else {
            return;
        };
        let (cid, peer_cid) = (channel.get_session_cid(), channel.get_peer_cid());
        let Some(peer) = self.peer_account_name(cid, peer_cid).await else {
            debug!(target: "citadel", "[DatagramPair] peer {peer_cid}: no account name; no pair");
            return;
        };
        let Some(client) = client().await else {
            return;
        };
        let sessions = self.server_connection_map.clone();
        let policy = Box::new(move || {
            let sessions = sessions.read();
            sessions
                .get(&cid)
                .and_then(|conn| conn.server_policy.clone())
        });
        let io = Arc::new(AgentPairIo {
            pairs,
            link: Arc::new(ServerLinks::new(self.server_connection_map.clone())),
            cid,
            peer,
            policy,
        });
        let node = self.remote().clone();
        match take(sent.lane.clone(), node, (cid, peer_cid), io, client) {
            Ok(handle) => {
                if channel.p2p_path_cell().status().path == P2pPath::ServerRelay {
                    handle.want();
                }
                sent.pair = Some(handle);
            }
            Err(why) => {
                debug!(target: "citadel", "[DatagramPair] peer {peer_cid}: setting not taken: {why}")
            }
        }
    }

    async fn peer_account_name(&self, cid: u64, peer_cid: u64) -> Option<String> {
        let accounts = self.remote().account_manager();
        match accounts.find_target_information(cid, peer_cid).await {
            Ok(Some((_, peer))) => peer.username,
            _ => None,
        }
    }
}

#[cfg(test)]
#[path = "datagram_pair_io_tests.rs"]
mod tests;
