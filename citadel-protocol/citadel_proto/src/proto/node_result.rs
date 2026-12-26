//! Node Result Types and Processing
//!
//! This module defines the result types and structures used for handling responses
//! and events in the Citadel Protocol. It provides a comprehensive set of result
//! types for managing node operations, connection states, and event handling.
//!
//! # Features
//!
//! - **Operation Results**: Registration, connection, and deregistration outcomes
//! - **Event Handling**: Peer events, group events, and mailbox deliveries
//! - **Transfer Management**: Object transfer and ReVFS operations
//! - **Error Handling**: Comprehensive error reporting and status codes
//! - **Session Management**: Session state and channel tracking
//!
//! # Important Notes
//!
//! - All results include ticket tracking for asynchronous operation matching
//! - Connection results contain security settings and channel information
//! - Object transfer results include progress tracking capabilities
//! - Error results provide detailed failure information
//!
//! # Related Components
//!
//! - `NodeRequest`: Defines corresponding request types
//! - `SessionManager`: Processes and generates results
//! - `PeerChannel`: Handles peer communication channels
//! - `GroupChannel`: Manages group communication channels
//!
use crate::error::NetworkError;
use crate::prelude::{GroupBroadcast, GroupChannel, PeerChannel, PeerSignal, UdpChannel};
use crate::proto::disconnect_tracker::DisconnectToken;
use crate::proto::peer::peer_layer::MailboxTransfer;
use crate::proto::remote::Ticket;
use crate::proto::state_container::VirtualConnectionType;

use crate::kernel::kernel_communicator::CallbackKey;
use citadel_crypt::prelude::CryptError;
use citadel_crypt::ratchets::Ratchet;
use citadel_types::proto::{ClientConnectionType, SessionSecuritySettings};
use citadel_user::auth::pq::admission::AdmissionChallenge;
use citadel_user::backend::utils::ObjectTransferHandler;
use citadel_wire::nat_identification::NatType;
use std::net::SocketAddr;
use std::path::PathBuf;
#[path = "node_result_account.rs"]
mod account;
#[path = "node_result_events.rs"]
mod events;
#[path = "node_result_impls.rs"]
mod impls;
#[path = "node_result_refusal.rs"]
mod refusal;

pub use account::{
    ConnectFail, ConnectSuccess, DeRegistration, DevicesRevoked, EnrolOkay, ReKeyResult,
    ReKeyReturnType, RecoverOkay, RegisterFailure, RegisterOkay, ResumeTheftSuspected,
};
pub use events::{
    ActiveSessions, ConnectionInfo, Disconnect, GroupChannelCreated, GroupEvent,
    InternalServerError, MailboxDelivery, ObjectTransferHandle, OutboundRequestRejected,
    PeerChannelCreated, PeerEvent, ReVFSResult, SessionInfo, SessionList,
};

/// This type is for relaying results between the lower-level protocol and the higher-level kernel
#[derive(Debug)]
pub enum NodeResult<R: Ratchet> {
    /// Returns the CNAC which was created during the registration process
    RegisterOkay(RegisterOkay),
    /// The registration (or a recovery) was a failure
    RegisterFailure(RegisterFailure),
    /// A recovery installed this device's bundle
    RecoverOkay(RecoverOkay),
    /// An enrolment added this device's bundle
    EnrolOkay(EnrolOkay),
    /// When de-registration occurs. Third is_personal, Fourth is true if success, false otherwise
    DeRegistration(DeRegistration),
    /// Connection succeeded for the cid self.0. bool is "is personal"
    ConnectSuccess(ConnectSuccess<R>),
    /// The connection was a failure
    ConnectFail(ConnectFail),
    ReKeyResult(ReKeyResult),
    ReVFS(ReVFSResult),
    /// The outbound request was rejected
    OutboundRequestRejected(OutboundRequestRejected),
    /// For file transfers. Implicated CID, Peer/Target CID, object ID
    ObjectTransferHandle(ObjectTransferHandle),
    /// Mailbox
    MailboxDelivery(MailboxDelivery),
    /// Peer result
    PeerEvent(PeerEvent),
    /// For denoting a channel was created
    GroupChannelCreated(GroupChannelCreated),
    /// for group-related events. Implicated cid, ticket, group info
    GroupEvent(GroupEvent),
    /// vt-cxn-type is optional, because it may have only been a provisional connection
    Disconnect(Disconnect),
    /// An internal error occurred
    InternalServerError(InternalServerError),
    /// A channel was created, with channel_id = ticket (same as post-connect ticket received)
    PeerChannelCreated(PeerChannelCreated<R>),
    /// A list of running sessions
    SessionList(SessionList),
    /// How a server liveness probe ended
    ServerProbe(crate::proto::server_probe::ServerProbeResult),
    /// Whether a C2S session's path found dead is being healed
    Repath(crate::proto::session_repath::RepathResult),
    /// Whether a C2S session moved onto the new path it was asked to
    Migrate(crate::proto::session_migrate::MigrateResult),
    /// How one background P2P upgrade attempt ended (which path won, and why the others did
    /// not). Unsolicited, one per attempt; a kernel that does not measure paths can ignore it.
    PeerPathOutcome(crate::proto::peer::p2p_outcome::PeerPathOutcome),
    /// One step of a client healing its C2S link: each failed attempt, then how the heal ended.
    /// Unsolicited; a kernel that does not show it can ignore it.
    LinkHeal(crate::proto::link::reattach::heal_event::LinkHealEvent),
    /// Server side, unsolicited: a published revocation list removed some of an account's
    /// devices.
    DevicesRevoked(DevicesRevoked),
    /// Server side, unsolicited: a second holder of a session's keys tried to resume it over a
    /// link already consumed (reattach v3). The session has been ended and its device's resume
    /// credential revoked.
    ResumeTheftSuspected(ResumeTheftSuspected),
    /// Unsolicited: what a session's volunteer relaying did (a tunnel opened or closed, a
    /// request refused, an attempt's outcome). Only once the application gave the session
    /// settings, and only with peers at `PEER_RELAY_SINCE`.
    Volunteer(VolunteerNotice),
    /// For shutdowns
    Shutdown,
}

/// One report of a session's volunteer relaying.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct VolunteerNotice {
    pub session_cid: u64,
    pub report: crate::proto::peer::volunteer::driver::VolunteerReport,
}
