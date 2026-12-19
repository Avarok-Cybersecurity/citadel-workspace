//! The results of a running session's requests and events: transfers, mailbox deliveries, peer
//! and group events, disconnects, errors and the session list.

use super::*;

#[derive(Debug)]
pub struct OutboundRequestRejected {
    pub ticket: Ticket,
    pub message_opt: Option<Vec<u8>>,
}

#[derive(Debug)]
pub struct ObjectTransferHandle {
    pub ticket: Ticket,
    pub handle: ObjectTransferHandler,
    pub session_cid: u64,
}

#[derive(Debug)]
pub struct MailboxDelivery {
    pub session_cid: u64,
    pub ticket_opt: Option<Ticket>,
    pub items: MailboxTransfer,
}

#[derive(Debug)]
pub struct PeerEvent {
    pub event: PeerSignal,
    pub ticket: Ticket,
    pub session_cid: u64,
}

#[derive(Debug)]
pub struct GroupChannelCreated {
    pub ticket: Ticket,
    pub channel: GroupChannel,
    pub session_cid: u64,
}

#[derive(Debug)]
pub struct GroupEvent {
    pub session_cid: u64,
    pub ticket: Ticket,
    pub event: GroupBroadcast,
}

// ClientConnectionType is imported from citadel_types::proto

#[derive(Debug)]
pub struct Disconnect {
    pub ticket: Ticket,
    pub cid_opt: Option<u64>,
    pub success: bool,
    /// The type of client connection being disconnected.
    /// None only for provisional connections that never fully established.
    pub conn_type: Option<ClientConnectionType>,
    pub message: String,
    /// Token identifying the specific C2S session instance.
    /// Used to reject stale disconnect signals from previous sessions.
    pub disconnect_token: Option<DisconnectToken>,
    /// Why the link closed, when the protocol knows (`citadel_link::CloseReason`): this node
    /// disconnected or abandoned it on purpose. `None` is a link that was lost, or ended in a way
    /// this node cannot attribute; it never stands for a deliberate close.
    pub reason: Option<citadel_link::CloseReason>,
}

#[derive(Debug)]
pub struct InternalServerError {
    pub ticket_opt: Option<Ticket>,
    pub message: String,
    pub cid_opt: Option<u64>,
}

#[derive(Debug)]
pub struct PeerChannelCreated<R: Ratchet> {
    pub ticket: Ticket,
    pub channel: Box<PeerChannel<R>>,
    pub udp_rx_opt: Option<citadel_io::tokio::sync::oneshot::Receiver<UdpChannel<R>>>,
}

#[derive(Debug, Clone)]
pub struct ConnectionInfo {
    /// If None, this is a c2s connection. Else, a p2p connection.
    pub peer_cid: Option<u64>,
    /// The NAT type of the adjacent peer, if known
    pub adjacent_nat_type: Option<NatType>,
    pub connection_type: VirtualConnectionType,
    pub connected: bool,
    /// Returns effectively the number of re-keys in the session minus 1 (version starts at 0)
    pub latest_ratchet_version: u32,
}

#[derive(Debug, Clone)]
pub struct SessionInfo {
    pub cid: u64,
    pub connections: Vec<ConnectionInfo>,
}

#[derive(Debug)]
pub struct ActiveSessions {
    pub sessions: Vec<SessionInfo>,
    pub local_nat_type: NatType,
}

#[derive(Debug)]
pub struct SessionList {
    pub ticket: Ticket,
    pub sessions: ActiveSessions,
}

#[derive(Debug)]
pub struct ReVFSResult {
    pub error_message: Option<String>,
    pub data: Option<PathBuf>,
    pub ticket: Ticket,
    pub session_cid: u64,
}
