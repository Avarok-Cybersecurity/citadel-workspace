//! An unattended (start-up file) agent's test pieces: its password, its account registered from
//! its own store, and the agent started on that store ([`stored_agent`](crate::stored_agent)).

use crate::stored_agent::{register_from_store, stored_agent_taking, Running};
use crate::{TestService, TEST_SERVER_CERTIFICATE};
use citadel_internal_service::SERVER_RECONNECT;
use citadel_sdk::prelude::{CertVerification, SecBuffer};
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;
use uuid::Uuid;

pub use crate::stored_agent::stored_agent as agent;

pub const WAIT: Duration = Duration::from_secs(90);

/// The test's password for `username`: this process's own, since a run may be against a server
/// others reach.
pub fn password(username: &str) -> SecBuffer {
    static RUN: std::sync::OnceLock<Uuid> = std::sync::OnceLock::new();
    let run = RUN.get_or_init(Uuid::new_v4);
    SecBuffer::from(format!("{run} of {username}").into_bytes())
}

/// How an agent of [`agent_of`] takes `server`'s certificate: a `wss://` server is a real one,
/// whose certificate must verify against this machine's roots, as a shipped agent's must.
pub fn verification_of(server: &str) -> CertVerification {
    match server.starts_with("wss://") {
        true => CertVerification::Required,
        false => TEST_SERVER_CERTIFICATE,
    }
}

/// As [`agent`], taking its server's certificate as `certificate` says.
pub async fn agent_of(
    store: &Path,
    certificate: CertVerification,
    configure: impl FnOnce(TestService) -> TestService,
) -> Result<Running, Box<dyn Error>> {
    stored_agent_taking(store, SERVER_RECONNECT, certificate, configure).await
}

/// `username` registered from an agent on `store`, which then stops.
pub async fn register(
    store: &Path,
    server: SocketAddr,
    username: &str,
) -> Result<(), Box<dyn Error>> {
    register_from_store(store, server, username, password(username)).await
}

/// The cid of `service`'s session signed in as `username`, if it holds one.
pub fn cid_of(service: &TestService, username: &str) -> Option<u64> {
    let sessions = service.server_connection_map.read();
    sessions
        .iter()
        .find(|(_, conn)| conn.username == username)
        .map(|(cid, _)| *cid)
}
