//! Network Node Implementation
//!
//! This module implements the core networking functionality for Citadel Protocol nodes.
//! It provides the foundation for both server and peer nodes, handling connection
//! establishment, protocol negotiation, and secure communication.
//!
//! # Features
//!
//! - **Flexible Transport**: Supports TCP, TLS, and QUIC protocols
//! - **NAT Traversal**: Implements hole punching for P2P connections
//! - **Session Management**: Handles multiple concurrent sessions
//! - **Security**: Post-quantum cryptography and pre-shared key authentication
//! - **Dual Mode**: Supports both client-server and peer-to-peer architectures
//!
//! # Important Notes
//!
//! - Server nodes require proper bind address configuration
//! - Client nodes automatically handle protocol negotiation
//! - Pre-shared keys are required for server authentication
//! - QUIC support requires valid TLS certificates
//!
//! # Related Components
//!
//! - `SessionManager`: Manages active network sessions
//! - `NodeRemote`: Provides remote control interface
//! - `KernelCommunicator`: Handles kernel message passing
//! - `NetworkListener`: Manages network socket listeners
//!

use crate::proto::misc::early_accept::{accept_during, EarlyAccepted};
use citadel_user::auth::pq::admission::AdmissionToken;
use std::collections::HashMap;
use std::io;
use std::pin::Pin;
use std::sync::Arc;

use crate::proto::link::{until_aborted, InFlightConnects};
use crate::proto::misc::local_rebind::LocalRebinder;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_request_device::NewDevice;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::Mutex;
use citadel_io::{error, ErrorCode};
use citadel_types::crypto::SecurityLevel;
use citadel_user::account_manager::AccountManager;
use citadel_wire::hypernode_type::NodeType;
use citadel_wire::nat_identification::NatType;
use futures::StreamExt;
use netbeam::time_tracker::TimeTracker;

use crate::constants::MAX_OUTGOING_UNPROCESSED_REQUESTS;
use crate::error::NetworkError;
use crate::kernel::kernel_communicator::{
    KernelAsyncCallbackHandler, KernelAsyncCallbackHandlerInner,
};
use crate::kernel::kernel_executor::LocalSet;
use crate::kernel::RuntimeFuture;
use crate::prelude::ActiveSessions;
use crate::prelude::{DeleteObject, PullObject};
use crate::proto::node_request::{
    ConnectToHypernode, DeregisterFromHypernode, DisconnectFromHypernode, GroupBroadcastCommand,
    NodeRequest, PeerCommand, ReKey, RegisterToHypernode, SendObject,
};
use crate::proto::node_result::{InternalServerError, NodeResult, SessionList};
use crate::proto::outbound_sender::{BoundedReceiver, BoundedSender, UnboundedSender};
use crate::proto::packet_processor::includes::Duration;
use crate::proto::remote::{NodeRemote, Ticket};
use crate::proto::session::{HdpSessionInitMode, ServerOnlySessionInitSettings};
use crate::proto::session_manager::CitadelSessionManager;
use citadel_io::ServerMode;

pub type TlsDomain = Option<String>;

// The outermost abstraction for the networking layer. We use Rc to allow ensure single-threaded performance
// by default, but settings can be changed in crate::macros::*.
define_outer_struct_wrapper!(CitadelNode, CitadelNodeInner, <R: Ratchet, T: PlatformOps>, <R, T>);

/// Inner device for the [`CitadelNode`]
pub struct CitadelNodeInner<R: Ratchet, T: PlatformOps> {
    primary_socket: Option<citadel_io::Mutex<EarlyAccepted<T::Listener>>>,
    /// Server bind address (set during init for server nodes).
    bind_address: Option<T::Addr>,
    /// Key: cid (to account for multiple clients from the same node)
    pub(crate) session_manager: CitadelSessionManager<R, T>,
    to_kernel: UnboundedSender<NodeResult<R>>,
    local_node_type: NodeType,
    // Applies only to listeners, not outgoing connections
    underlying_proto: ServerMode<T>,
    nat_type: NatType,
    // for TLS params
    client_config: T::ClientConfig,
    // All connecting/registering clients must present this pre-shared password in order to register and connect
    // to the server. This is an additional security measure to prevent unauthorized connections.
    server_only_session_init_settings: Option<ServerOnlySessionInitSettings>,
}

#[path = "node_assemble.rs"]
mod assemble;

#[path = "node_load.rs"]
mod load;

#[path = "node_listen.rs"]
mod listen;

#[path = "node_outbound.rs"]
mod outbound;

#[path = "node_outbound_shared.rs"]
mod outbound_shared;

#[path = "node_outbound_connect.rs"]
mod outbound_connect;

#[path = "node_outbound_objects.rs"]
mod outbound_objects;

#[path = "node_outbound_session.rs"]
mod outbound_session;

impl<R: Ratchet, T: PlatformOps> CitadelNode<R, T> {
    /// Creates a new [`CitadelNode`]
    #[allow(clippy::too_many_arguments)]
    pub(crate) async fn init(
        local_node_type: NodeType,
        to_kernel: UnboundedSender<NodeResult<R>>,
        account_manager: AccountManager<R, R>,
        shutdown: citadel_io::tokio::sync::oneshot::Sender<()>,
        underlying_proto: ServerMode<T>,
        client_config: Option<T::ClientConfig>,
        stun_servers: citadel_wire::stun_servers::StunServers,
        turn_servers: Option<Vec<crate::proto::session::TurnServerConfig>>,
        direct_path: crate::proto::peer::direct_probe::DirectPathPolicy,
        max_security_level: citadel_types::crypto::MaxSecurityLevel,
        revfs_keys: Option<citadel_crypt::revfs_seal::RevfsKeys>,
        p2p_kex_identity: Option<crate::proto::peer::kex_auth::P2pKexIdentities>,
        server_only_session_init_settings: Option<ServerOnlySessionInitSettings>,
        websocket_listener: Option<citadel_io::WebSocketListen>,
        webtransport: citadel_io::WebTransportSetup,
        pre_built_listener: Option<T::Listener>,
        link_mode: crate::proto::link::LinkManagerMode,
        direct_transports: crate::proto::peer::webrtc_path::transports::DirectTransports,
        path_switch: citadel_types::proto::PathSwitchConfig,
        turn_preference: citadel_types::proto::TurnPreference,
        path_ranking: citadel_types::proto::PathRanking,
    ) -> io::Result<(
        NodeRemote<R>,
        Pin<Box<dyn RuntimeFuture>>,
        Option<LocalSet>,
        KernelAsyncCallbackHandler<R>,
    )> {
        let (this, localset_opt) = Self::assemble(
            local_node_type,
            to_kernel,
            account_manager.clone(),
            underlying_proto,
            client_config,
            stun_servers,
            turn_servers,
            direct_path,
            max_security_level,
            revfs_keys,
            p2p_kex_identity,
            server_only_session_init_settings,
            websocket_listener,
            webtransport,
            pre_built_listener,
            link_mode,
            direct_transports,
            path_switch,
            turn_preference,
            path_ranking,
        )
        .await?;
        Ok(CitadelNode::load(
            this,
            account_manager,
            shutdown,
            localset_opt,
        ))
    }
}

pub(crate) struct CitadelNodeRemoteInner<R: Ratchet> {
    pub callback_handler: KernelAsyncCallbackHandler<R>,
    pub node_type: NodeType,
    pub account_manager: AccountManager<R, R>,
    pub local_rebinder: LocalRebinder,
    pub traffic: crate::proto::traffic::NodeTraffic,
    pub footprint: crate::proto::session_ledger::FootprintSource,
}
