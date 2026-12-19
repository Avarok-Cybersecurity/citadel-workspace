//! Moving a C2S session onto a new path (`NodeRequest::MigrateSession`), make-before-break: the
//! old path carries the session's traffic while the new one is dialled and the session's resume
//! is answered on it, then the session cuts over at a frame boundary (reattach v3,
//! `link::reattach::v3::migrate`). Nothing is lost, nothing arrives twice, and the old path is
//! closed with a FIN. A connection supervisor that found a better path (a WebTransport edge, a
//! nearer relay) asks for it; a failed migrate leaves the session where it was.

use crate::error::NetworkError;
use crate::proto::link::path_dialer::C2sPathDialer;
use crate::proto::link::reattach::v3::migrate::client_migrates;
use crate::proto::misc::platform_ops::PlatformOps;
use crate::proto::node_result::NodeResult;
use crate::proto::remote::Ticket;
use crate::proto::session_manager::CitadelSessionManager;
use citadel_crypt::ratchets::Ratchet;
use citadel_io::{error, ErrorCode, WebSocketEndpoint};
use std::net::SocketAddr;

/// A path to a session's server, dialled the way the session's first path was (its transport,
/// and what it demanded of the server's certificate): to `addr`, or over the WebSocket
/// `endpoint` (an HTTP edge) whose host resolves there.
#[derive(Clone, Debug)]
pub struct MigratePath {
    pub addr: SocketAddr,
    pub endpoint: Option<WebSocketEndpoint>,
}

/// The answer to [`NodeRequest::MigrateSession`](crate::proto::node_request::NodeRequest).
#[derive(Debug, Clone)]
pub struct MigrateResult {
    pub ticket: Ticket,
    pub session_cid: u64,
    /// `Ok` once the session runs on the new path; `Err` says why it stayed where it was.
    pub outcome: Result<(), String>,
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
        let dialer = session.link.dial().map(|dial| C2sPathDialer::<T> {
            config: session.client_config.clone(),
            verification: dial.verification,
            addr: to.addr,
            endpoint: to.endpoint,
            rebinder: self.local_rebinder(),
        });
        spawn!(async move {
            let outcome = match dialer {
                Some(dialer) => client_migrates(&session, &dialer).await,
                None => Err(NetworkError::msg("only a client's session migrates")),
            };
            let outcome = outcome.map_err(|err| {
                log::warn!(target: "citadel", "C2S session {cid} did not migrate: {err}");
                err.into_string()
            });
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
}
