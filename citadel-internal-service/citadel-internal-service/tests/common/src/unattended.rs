//! An unattended (start-up file) agent's test pieces: its password, its account registered from
//! its own store, and the agent started on that store ([`stored_agent`](crate::stored_agent)).

use crate::stored_agent::register_from_store;
use crate::TestService;
use citadel_sdk::prelude::SecBuffer;
use std::error::Error;
use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

pub use crate::stored_agent::stored_agent as agent;

pub const WAIT: Duration = Duration::from_secs(90);

/// The test's password for `username`.
pub fn password(username: &str) -> SecBuffer {
    SecBuffer::from(format!("secret of {username}").into_bytes())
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
