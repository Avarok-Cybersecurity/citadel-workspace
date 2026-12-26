//! Where the sync reads and writes: the agent's local peer list and the server's (SBIO).

use crate::kernel::requests::peer::{peers_from_response, query_server_peer_list};
use crate::kernel::session_route::SessionRoute;
use async_trait::async_trait;
use citadel_internal_service_types::{ContactsRemovedNotification, InternalServiceResponse};
use citadel_sdk::prelude::{
    ClientConnectionType, MutualPeer, NodeRemote, NodeResult, PeerEvent, PeerSignal, Ratchet,
};
use citadel_sdk::types::proto::EndedPair;

#[async_trait]
pub(crate) trait MutualsIo: Send + Sync {
    /// The local list, as `find_target` reads it.
    async fn local(&self) -> Result<Vec<MutualPeer>, String>;
    /// The server's list (`GetMutuals`).
    async fn server(&self) -> Result<Vec<MutualPeer>, String>;
    /// Replaces the local list.
    async fn store(&self, list: Vec<MutualPeer>) -> Result<(), String>;
    /// The pairs the server kept as ended (`GetEndedPairs`); `None` when it keeps none or is too
    /// old to be asked.
    async fn ended(&self) -> Result<Option<Vec<EndedPair>>, String>;
    /// Tells the session's windows which contacts were removed.
    fn tell(&self, notice: ContactsRemovedNotification);
}

pub(crate) struct RemoteMutuals<'a, R: Ratchet> {
    pub remote: &'a NodeRemote<R>,
    pub cid: u64,
    /// The session's windows; `None` when it has none to tell.
    pub windows: Option<SessionRoute>,
}

#[async_trait]
impl<R: Ratchet> MutualsIo for RemoteMutuals<'_, R> {
    async fn local(&self) -> Result<Vec<MutualPeer>, String> {
        let handler = self.remote.account_manager().get_persistence_handler();
        handler
            .get_hyperlan_peer_list_as_server(self.cid)
            .await
            .map(Option::unwrap_or_default)
            .map_err(|err| format!("the local peer list could not be read: {err:?}"))
    }

    async fn server(&self) -> Result<Vec<MutualPeer>, String> {
        let signal = PeerSignal::GetMutuals {
            v_conn_type: ClientConnectionType::Server {
                session_cid: self.cid,
            },
            response: None,
        };
        let peers = query_server_peer_list(self.remote, self.cid, signal, |event| match event {
            NodeResult::PeerEvent(PeerEvent {
                event: PeerSignal::GetMutuals { response, .. },
                ..
            }) => Some(peers_from_response(response)),
            _ => None,
        })
        .await
        .map_err(|err| format!("the server could not be asked: {}", err.into_string()))?;
        Ok(peers
            .into_iter()
            .map(|(info, _online)| MutualPeer {
                parent_icid: 0,
                cid: info.cid,
                username: Some(info.username),
            })
            .collect())
    }

    async fn store(&self, list: Vec<MutualPeer>) -> Result<(), String> {
        let handler = self.remote.account_manager().get_persistence_handler();
        let cnac = handler
            .get_cnac_by_cid(self.cid)
            .await
            .map_err(|err| format!("the account could not be read: {err:?}"))?
            .ok_or_else(|| "the agent holds no such account".to_string())?;
        handler
            .synchronize_hyperlan_peer_list_as_client(&cnac, list)
            .await
            .map_err(|err| format!("the peer list could not be stored: {err:?}"))
    }

    async fn ended(&self) -> Result<Option<Vec<EndedPair>>, String> {
        let signal = PeerSignal::GetEndedPairs {
            session_cid: self.cid,
            ended: None,
        };
        query_server_peer_list(self.remote, self.cid, signal, |event| match event {
            NodeResult::PeerEvent(PeerEvent {
                event: PeerSignal::GetEndedPairs { ended, .. },
                ..
            }) => Some(Ok(ended)),
            _ => None,
        })
        .await
        .map_err(|err| format!("the server could not be asked: {}", err.into_string()))
    }

    fn tell(&self, notice: ContactsRemovedNotification) {
        if let Some(windows) = &self.windows {
            let _reached =
                windows.send(InternalServiceResponse::ContactsRemovedNotification(notice));
        }
    }
}
