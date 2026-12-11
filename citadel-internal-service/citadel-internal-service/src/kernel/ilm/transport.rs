//! ILM's frames to and from the account's peer links, and to the account's own other devices
//! over its mailbox (own_mailbox.rs).

use super::own_mailbox::{self, OwnFrame};
use super::roster_io::Rosters;
use super::HostIo;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::{wire, PeerAddress, WrappedMessage};
use citadel_internal_service_types::InternalServiceRequest;
use intersession_layer_messaging::{
    InboundFrame, MessageMetadata, NetworkError, OutboundFrame, UnderlyingSessionTransport,
};
use std::sync::Arc;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::sync::Mutex;

pub(crate) struct AgentTransport {
    cid: u64,
    local: PeerAddress,
    io: Arc<dyn HostIo>,
    rosters: Arc<Rosters>,
    inbound: Mutex<UnboundedReceiver<InboundFrame<WrappedMessage>>>,
}

impl AgentTransport {
    /// The transport, and the sender the peer read streams and the mailbox feed it through.
    pub(crate) fn new(
        cid: u64,
        io: Arc<dyn HostIo>,
        rosters: Arc<Rosters>,
    ) -> (Self, UnboundedSender<InboundFrame<WrappedMessage>>) {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let local = PeerAddress::new(cid, io.own_device(cid));
        (
            Self {
                cid,
                local,
                io,
                rosters,
                inbound: Mutex::new(rx),
            },
            tx,
        )
    }

    async fn to_own_device(
        &self,
        to: PeerAddress,
        request: InternalServiceRequest,
    ) -> Result<(), String> {
        let InternalServiceRequest::Message {
            message, peer_cid, ..
        } = request
        else {
            return Err("an ILM frame is always a Message".to_string());
        };
        let body = own_mailbox::encode(&OwnFrame {
            to: to.device,
            about: peer_cid.filter(|account| *account != self.cid),
            frame: message,
        });
        self.io
            .mailbox_deposit(self.cid, self.cid, body, None)
            .await
    }
}

#[async_trait]
impl UnderlyingSessionTransport for AgentTransport {
    type Message = WrappedMessage;

    async fn next_message(&self) -> Option<InboundFrame<Self::Message>> {
        self.inbound.lock().await.recv().await
    }

    /// Encoded exactly as a browser encodes it (the shared `wire` module). To a peer's device,
    /// put on the peer's link as a `Message` would be, only while that link reaches the device:
    /// its frames wait for it. To one of this account's own devices, deposited in its mailbox.
    async fn send_message(
        &self,
        frame: OutboundFrame<Self::Message>,
    ) -> Result<(), NetworkError<OutboundFrame<Self::Message>>> {
        let to = frame.payload.destination_id();
        if !self.connected_peers().await.contains(&to) {
            return Err(NetworkError::ConnectionError(format!(
                "no live link reaches {to}; its frames wait for one"
            )));
        }
        let request = wire::to_request(frame).map_err(|err| {
            NetworkError::ConnectionError(format!("refusing an outgoing ILM frame: {err}"))
        })?;
        let sent = if to.cid == self.cid {
            self.to_own_device(to, request).await
        } else {
            self.io.send_frame(request).await
        };
        sent.map_err(NetworkError::ConnectionError)
    }

    /// The peers' devices a live link reaches, and this account's other devices, which its
    /// mailbox always reaches.
    async fn connected_peers(&self) -> Vec<<Self::Message as MessageMetadata>::PeerId> {
        let own = self.rosters.own_devices();
        self.io
            .connected_peers(self.cid)
            .into_iter()
            .map(|(cid, device)| PeerAddress::new(cid, device))
            .chain(own)
            .collect()
    }

    /// The device this agent signed the account in as. A peer names it from the link a frame
    /// arrives over (`IlmHost::arrived_over`); the account's other devices, from the mailbox.
    fn local_id(&self) -> <Self::Message as MessageMetadata>::PeerId {
        self.local
    }

    /// ILM's tasks call the agent (a delivery, an acknowledgement), which spawns tasks of its
    /// own: they run on the same set as the kernel (rt.rs), or the first such spawn ends the agent.
    #[cfg(target_arch = "wasm32")]
    fn spawn(&self, task: futures::future::LocalBoxFuture<'static, ()>) {
        drop(crate::rt::spawn(task));
    }
}
