//! ILM's frames to and from the account's peer links, and over device mailboxes: to the
//! account's own other devices (own_mailbox.rs), and to a peer's device no live link reaches,
//! which the server holds until that device takes them (peer_mailbox.rs).

use super::acks::chat_ids;
use super::own_mailbox::{self, OwnFrame};
use super::peer_mailbox::{route, Deposited, Route};
use super::roster_io::Rosters;
use super::HostIo;
use async_trait::async_trait;
use citadel_internal_service_connector::messenger::{wire, PeerAddress, WrappedMessage};
use citadel_internal_service_types::InternalServiceRequest;
use intersession_layer_messaging::{
    InboundFrame, MessageMetadata, NetworkError, OutboundFrame, Payload, UnderlyingSessionTransport,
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
    deposited: parking_lot::Mutex<Deposited>,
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
                deposited: parking_lot::Mutex::default(),
            },
            tx,
        )
    }

    /// Deposits the frame for device `to` in its account's mailbox: this account's own, or a
    /// peer's. One deposit reaches every listed device of that account, so the body names `to`.
    /// `Ok(false)`: a peer's device already has this frame deposited, and nothing was sent.
    async fn to_mailbox(
        &self,
        to: PeerAddress,
        request: InternalServiceRequest,
    ) -> Result<bool, String> {
        let InternalServiceRequest::Message {
            message, peer_cid, ..
        } = request
        else {
            return Err("an ILM frame is always a Message".to_string());
        };
        let body = own_mailbox::encode(&OwnFrame {
            to: to.device,
            about: peer_cid.filter(|account| *account != self.cid && to.cid == self.cid),
            frame: message,
        });
        if to.cid == self.cid {
            return self
                .io
                .mailbox_deposit(self.cid, self.cid, body, None)
                .await
                .map(|()| true);
        }
        if !self.deposited.lock().first(to, &body) {
            return Ok(false);
        }
        let deposited = self
            .io
            .mailbox_deposit(self.cid, to.cid, body.clone(), None)
            .await;
        if deposited.is_err() {
            self.deposited.lock().failed(to, &body);
        }
        deposited.map(|()| true)
    }

    /// The devices a live link reaches now.
    fn linked(&self) -> Vec<PeerAddress> {
        self.io
            .connected_peers(self.cid)
            .into_iter()
            .map(|(cid, device)| PeerAddress::new(cid, device))
            .collect()
    }
}

#[async_trait]
impl UnderlyingSessionTransport for AgentTransport {
    type Message = WrappedMessage;

    async fn next_message(&self) -> Option<InboundFrame<Self::Message>> {
        self.inbound.lock().await.recv().await
    }

    /// Encoded exactly as a browser encodes it (the shared `wire` module). To a peer's device,
    /// put on the peer's link as a `Message` would be while a live link reaches the device, and
    /// deposited in its mailbox while none does; to one of this account's own devices, deposited
    /// in the account's mailbox (peer_mailbox.rs `route`).
    async fn send_message(
        &self,
        frame: OutboundFrame<Self::Message>,
    ) -> Result<(), NetworkError<OutboundFrame<Self::Message>>> {
        let to = frame.payload.destination_id();
        let listed = self.rosters.listed(&to);
        let way = route(to, self.cid, self.linked().contains(&to), listed);
        if way == Route::Hold {
            return Err(NetworkError::ConnectionError(format!(
                "nothing reaches {to}; its frames wait for a link or its listing"
            )));
        }
        // A resync is for a link that just came up: a mailbox is none.
        if way == Route::PeerMailbox && matches!(frame.payload, Payload::Poll { .. }) {
            return Ok(());
        }
        let held = match (&way, &frame.payload) {
            (Route::PeerMailbox, Payload::Message(message)) => {
                chat_ids(std::slice::from_ref(message))
            }
            _ => Vec::new(),
        };
        let request = wire::to_request(frame).map_err(|err| {
            NetworkError::ConnectionError(format!("refusing an outgoing ILM frame: {err}"))
        })?;
        let fresh = match way {
            Route::Link => self.io.send_frame(request).await.map(|()| false),
            _ => self.to_mailbox(to, request).await,
        }
        .map_err(NetworkError::ConnectionError)?;
        if fresh && !held.is_empty() {
            self.io.held_by_server(self.cid, to.cid, held);
        }
        Ok(())
    }

    /// The peers' devices a live link reaches, this account's other devices, which its mailbox
    /// always reaches, and the peers' listed devices, whose mailboxes do.
    async fn connected_peers(&self) -> Vec<<Self::Message as MessageMetadata>::PeerId> {
        let mut reached = self.linked();
        reached.extend(self.rosters.own_devices());
        reached.extend(self.rosters.peer_devices());
        reached.sort();
        reached.dedup();
        reached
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
