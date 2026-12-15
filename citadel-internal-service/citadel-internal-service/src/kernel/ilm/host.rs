//! One account's ILM: started over the agent's I/O, fed the frames its peers' links carry, and
//! addressing each conversation to the peer's device its link reaches.

use super::channel::AgentChannel;
use super::delivery::AgentDelivery;
use super::registry::Pacing;
use super::registry::AGENT_ILM_OPTIONS;
use super::roster_io::Rosters;
use super::transport::AgentTransport;
use super::HostIo;
use citadel_internal_service_connector::messenger::backend::CitadelWorkspaceBackend;
use citadel_internal_service_connector::messenger::wire::ArrivedOver;
use citadel_internal_service_connector::messenger::{CompressionHint, PeerAddress, WrappedMessage};
use citadel_internal_service_types::{
    InternalServicePayload, InternalServiceRequest, SecurityLevel,
};
use citadel_user::device_cert::{DeviceId, FIRST_DEVICE};
use intersession_layer_messaging::{
    BackendError, InboundFrame, NetworkError, Numbering, PeerCapabilities, Queues,
    UnderlyingSessionTransport, ILM,
};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::mpsc::UnboundedSender;
use uuid::Uuid;

pub(crate) type AgentIlm =
    ILM<WrappedMessage, CitadelWorkspaceBackend<AgentChannel>, AgentDelivery, AgentTransport>;

/// One account's ILM and the way frames are fed to it.
pub(crate) struct IlmHost {
    pub(super) cid: u64,
    /// This ILM's own address: the account, on the device this agent is.
    local: PeerAddress,
    pub(super) rosters: Arc<Rosters>,
    pacing: Pacing,
    ilm: AgentIlm,
    pub(super) inbound: UnboundedSender<InboundFrame<WrappedMessage>>,
    io: Arc<dyn HostIo>,
    /// The device each peer's link last reached: where a message to a peer with no live link
    /// waits (`address_of`).
    last_device: Mutex<HashMap<u64, DeviceId>>,
}

impl IlmHost {
    /// The error is reduced to its text: ILM's own error type carries a whole
    /// message inline, and nothing here acts on more than what it says.
    pub(super) async fn start(
        cid: u64,
        io: Arc<dyn HostIo>,
        pacing: Pacing,
        numbering: Numbering,
    ) -> Result<Self, String> {
        let rosters = Rosters::start(cid, io.clone(), pacing.roster_refresh).await?;
        let queues = super::queues::agent_queues(cid, io.clone(), rosters.clone(), numbering)
            .map_err(|err| format!("{err:?}"))?;
        Self::start_with(cid, io, rosters, queues, pacing).await
    }

    pub(super) async fn start_with(
        cid: u64,
        io: Arc<dyn HostIo>,
        rosters: Arc<Rosters>,
        queues: Queues<WrappedMessage>,
        pacing: Pacing,
    ) -> Result<Self, String> {
        let backend = CitadelWorkspaceBackend::with_channel(cid, AgentChannel::new(io.clone()));
        let (transport, inbound) = AgentTransport::new(cid, io.clone(), rosters.clone());
        let local = transport.local_id();
        let delivery = AgentDelivery {
            cid,
            io: io.clone(),
        };
        let ilm = ILM::new(backend, delivery, transport, AGENT_ILM_OPTIONS, queues)
            .await
            .map_err(|err: BackendError<WrappedMessage>| format!("{err:?}"))?;
        super::automatic::shed_what_an_older_build_queued(cid, &ilm).await;
        drop(crate::rt::spawn(super::own_sync::run(
            local,
            pacing.own_sync,
            io.clone(),
            rosters.clone(),
            inbound.clone(),
        )));
        let ilm_gone = inbound.clone();
        drop(crate::rt::spawn(super::wake::run(
            Box::new(super::wake_io::AgentWakePort::new(
                cid,
                io.clone(),
                rosters.clone(),
            )),
            super::wake::WAKE_CHECK_EVERY,
            super::wake::UNACKED_BEFORE_WAKE,
            move || ilm_gone.is_closed(),
        )));
        Ok(Self {
            cid,
            local,
            rosters,
            pacing,
            ilm,
            inbound,
            io,
            last_device: Mutex::default(),
        })
    }

    /// The device of `peer_cid` this account's live link reaches, if one is up.
    fn link_device(&self, peer_cid: u64) -> Option<DeviceId> {
        let device = self
            .io
            .connected_peers(self.cid)
            .into_iter()
            .find_map(|(cid, device)| (cid == peer_cid).then_some(device))?;
        let _ = self.last_device.lock().insert(peer_cid, device);
        Some(device)
    }

    /// The conversation a message for `peer_cid` joins: the device its link reaches; with no
    /// link, the device it last reached; for a peer not reached since this host started, the
    /// account's first device, the one every account has.
    fn address_of(&self, peer_cid: u64) -> PeerAddress {
        let device = self.link_device(peer_cid).or_else(|| {
            let remembered = self.last_device.lock().get(&peer_cid).copied();
            remembered
        });
        PeerAddress::new(peer_cid, device.unwrap_or(FIRST_DEVICE))
    }

    /// Where a frame from `peer_cid` arrived: over its live link, whose device names the
    /// conversation. `None` when no link is up: the frame came over none this agent holds.
    pub(super) fn arrived_over(&self, peer_cid: u64) -> Option<ArrivedOver> {
        Some(ArrivedOver {
            sender_device: self.link_device(peer_cid)?,
            local: self.local,
        })
    }

    /// What `peer_cid`'s ILM last advertised, as far as this one also offers it.
    pub(crate) fn peer_capabilities(&self, peer_cid: u64) -> PeerCapabilities {
        self.ilm.peer_capabilities(self.address_of(peer_cid))
    }

    /// This device revoked one of the account's devices: every copy still queued for it is
    /// withdrawn once the listing no longer names it.
    pub(crate) fn own_device_revoked(&self) {
        self.rosters.changed(self.cid);
    }

    /// The rosters, for the server's listing notices (ilm/listing_notice.rs).
    pub(super) fn rosters(&self) -> &Rosters {
        &self.rosters
    }

    /// This device approved a new one for the account (device_pairing/approve.rs), which lists
    /// itself once it signs in. The roster timer stays the backstop.
    pub(crate) fn own_device_approved(&self) {
        self.rosters
            .expect_own_device(self.pacing.own_sync, self.pacing.roster_refresh);
    }

    /// Queue `message`, about the conversation with `peer_cid`, for this account's other devices
    /// only: what they keep of that conversation follows what this device learned.
    pub(crate) async fn to_own_devices(
        &self,
        peer_cid: u64,
        message: Vec<u8>,
    ) -> Result<(), String> {
        let payload = InternalServicePayload::Request(InternalServiceRequest::Message {
            request_id: Uuid::new_v4(),
            message,
            cid: self.cid,
            peer_cid: Some(peer_cid),
            security_level: SecurityLevel::Standard,
        });
        self.ilm
            .send_to_account(self.cid, payload, Some(CompressionHint::CborCommand))
            .await
            .map_err(|err| super::refusal::refusal(&err))
    }

    /// Queue `message` for every device of `peer_cid`'s account. `Ok` means ILM has it and will
    /// keep sending it until the account's devices acknowledge -- not that it arrived.
    pub(crate) async fn send(
        &self,
        peer_cid: u64,
        request_id: Uuid,
        message: Vec<u8>,
        security_level: SecurityLevel,
        hint: Option<CompressionHint>,
    ) -> Result<(), String> {
        self.try_send(peer_cid, request_id, message, security_level, hint)
            .await
            .map_err(Refused::into_reason)
    }

    /// `send`, telling a refusal by an ILM another has replaced from any other: that one stored
    /// nothing, so the message may be given to the new one (`IlmRegistry::send`).
    pub(crate) async fn try_send(
        &self,
        peer_cid: u64,
        request_id: Uuid,
        message: Vec<u8>,
        security_level: SecurityLevel,
        hint: Option<CompressionHint>,
    ) -> Result<(), Refused> {
        // The account's own devices get their copies of what it sends to others (the fan-out's
        // own targets); a message addressed to the account itself has no peer to reach.
        if peer_cid == self.cid {
            return Err(Refused::Reason("Cannot send message to self".to_string()));
        }
        let payload = InternalServicePayload::Request(InternalServiceRequest::Message {
            request_id,
            message,
            cid: self.cid,
            peer_cid: Some(peer_cid),
            security_level,
        });
        self.ilm
            .send_to_account(peer_cid, payload, hint)
            .await
            .map_err(|err| match err {
                NetworkError::SystemShutdown => Refused::Replaced,
                err => Refused::Reason(super::refusal::refusal(&err)),
            })
    }
}

/// Why a send was not taken.
#[derive(Debug)]
pub(crate) enum Refused {
    /// This ILM was stopped, or another took its place, before it stored anything.
    Replaced,
    Reason(String),
}

impl Refused {
    pub(crate) fn into_reason(self) -> String {
        match self {
            Refused::Replaced => "SystemShutdown".to_string(),
            Refused::Reason(reason) => reason,
        }
    }
}
