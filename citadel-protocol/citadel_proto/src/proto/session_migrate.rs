//! Moving a C2S session onto a new path (`NodeRequest::MigrateSession`), make-before-break: the
//! old path carries the session's traffic while the new one is dialled and the session's resume
//! is answered on it, then the session cuts over at a frame boundary (reattach v3,
//! `link::reattach::v3::migrate`). Nothing is lost, nothing arrives twice, and the old path is
//! closed with a FIN. A connection supervisor that found a better path (a WebTransport edge, a
//! nearer relay) asks for it; a failed migrate leaves the session where it was.

use crate::error::NetworkError;
use crate::proto::link::path_dialer::{C2sPathDialer, PathDialer, WebTransportPathDialer};
use crate::proto::link::reattach::v3::migrate::client_migrates;
use crate::proto::link::reattach::v3::zero_rtt::zero_rtt_with;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::remote::Ticket;
use crate::proto::session::CitadelSession;
use crate::proto::session_manager::CitadelSessionManager;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode, WebSocketEndpoint, WebTransportEndpoint, WebTransportTimings};
use std::fmt;
use std::net::SocketAddr;

/// Where a migrate moves a session.
#[derive(Clone, Debug)]
pub enum MigratePath {
    /// Back the way the session first came: the transport, address and endpoint its heals redial
    /// (a session moved onto WebTransport returns to its WebSocket so).
    Home,
    /// To `addr`, or over the WebSocket `endpoint` (an HTTP edge) whose host resolves there,
    /// dialled the way the session's first path was (its transport, and what it demanded of the
    /// server's certificate).
    To {
        addr: SocketAddr,
        endpoint: Option<WebSocketEndpoint>,
    },
    /// One stream of a WebTransport session: to the server's own WebTransport, or to an edge
    /// that relays the stream to the server's WebSocket (a relay's `deploy/wt-edge`). The edge
    /// holds no key; the session's own handshake and the migrate's proof are end to end.
    WebTransport(WebTransportPath),
}

/// A WebTransport path: where, which certificate it must show, and its timings.
#[derive(Clone, Debug)]
pub struct WebTransportPath {
    pub endpoint: WebTransportEndpoint,
    pub trust: WebTransportPathTrust,
    pub timings: WebTransportTimings,
}

/// The certificate a WebTransport path must show.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WebTransportPathTrust {
    /// Verified for the URL's host as the session verified its server: the node's client
    /// config, under the session's `CertVerification`.
    WebPki,
    /// A certificate whose SHA-256 is one of these, whatever its issuer.
    CertificateHashes(Vec<[u8; 32]>),
}

/// Why a migrate left the session where it was.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MigrateFailure {
    /// The server's protocol predates the migrate (`SWAP_SINCE`, 0.12.16): it takes none, so no
    /// path was dialled, and none ever will be for this session.
    ServerPredatesMigrate,
    /// This attempt failed; a later one may not.
    Failed(String),
}

impl fmt::Display for MigrateFailure {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ServerPredatesMigrate => {
                f.write_str("the server predates 0.12.16 and takes no migrate")
            }
            Self::Failed(why) => f.write_str(why),
        }
    }
}

/// The answer to [`NodeRequest::MigrateSession`](crate::proto::node_request::NodeRequest).
#[derive(Debug, Clone)]
pub struct MigrateResult {
    pub ticket: Ticket,
    pub session_cid: u64,
    /// `Ok` once the session runs on the new path; `Err` says why it stayed where it was.
    pub outcome: Result<(), MigrateFailure>,
}

impl<R: Ratchet, T: PlatformOps> CitadelSessionManager<R, T> {
    /// Starts moving the client session `cid` onto `to`; how it went is sent to the kernel under
    /// `ticket`. `Err` when this node holds no session for `cid`.
    pub fn migrate_session(
        &self,
        cid: u64,
        to: MigratePath,
        ticket: Ticket,
    ) -> Result<(), NetworkError> {
        let session = inner!(self).sessions.sole(cid).map(|(_, s)| s.clone());
        let session =
            session.ok_or_else(|| error!(ErrorCode::SessionManagerNotActiveSession, cid))?;
        let dialer = self.dialer_for(&session, to);
        spawn!(async move {
            let outcome = migrate(&session, dialer).await;
            if let Err(MigrateFailure::Failed(err)) = &outcome {
                log::warn!(target: "citadel", "C2S session {cid} did not migrate: {err}");
            }
            let result = MigrateResult {
                ticket,
                session_cid: cid,
                outcome,
            };
            if session
                .kernel_tx
                .unbounded_send(NodeResult::Migrate(result))
                .is_err()
            {
                log::warn!(target: "citadel", "Kernel gone before migrate_session({cid}) could be answered");
            }
        });
        Ok(())
    }

    /// The dialer for `to`, demanding of a certificate what the session demanded of its
    /// server's; `None` for a session that is not a client's.
    fn dialer_for(
        &self,
        session: &CitadelSession<R, T>,
        to: MigratePath,
    ) -> Option<Box<dyn PathDialer<T>>> {
        let dial = session.link.dial()?;
        let (config, verification) = (session.client_config.clone(), dial.verification);
        let rebinder = self.local_rebinder();
        let ipv6_head_start = crate::proto::link::ipv6_head_start(self.link_mode());
        Some(match to {
            MigratePath::Home => Box::new(C2sPathDialer::<T> {
                config,
                verification,
                addr: session.remote_peer,
                also: session.server_listeners.get(),
                endpoint: dial.endpoint.clone(),
                rebinder,
                ipv6_head_start,
            }),
            MigratePath::To { addr, endpoint } => Box::new(C2sPathDialer::<T> {
                config,
                verification,
                addr,
                also: Vec::new(),
                endpoint,
                rebinder,
                ipv6_head_start,
            }),
            MigratePath::WebTransport(path) => Box::new(WebTransportPathDialer::<T> {
                config,
                verification,
                path,
            }),
        })
    }
}

/// The migrate, once the server is known to take one: a server older than 0.12.16 is refused
/// here, before anything is dialled.
async fn migrate<R: Ratchet, T: PlatformOps>(
    session: &CitadelSession<R, T>,
    dialer: Option<Box<dyn PathDialer<T>>>,
) -> Result<(), MigrateFailure> {
    let version = inner_state!(session.state_container).adjacent_protocol_version;
    if !zero_rtt_with(version) {
        log::info!(target: "citadel", "C2S session {:?} stays where it is: its server predates the migrate", session.session_cid.get());
        return Err(MigrateFailure::ServerPredatesMigrate);
    }
    let dialer =
        dialer.ok_or_else(|| MigrateFailure::Failed("only a client's session migrates".into()))?;
    client_migrates(session, dialer.as_ref())
        .await
        .map_err(|err| MigrateFailure::Failed(err.into_string()))
}
