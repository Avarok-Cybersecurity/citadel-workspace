//! A server that announces an older protocol than it runs, as the client reads it at sign-in:
//! what a client facing a server of that release decides, without building one. Keyed by the
//! server's address, which a test knows before its client signs in.

use super::lock;
use embedded_semver::prelude::*;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Mutex, OnceLock};

static ANNOUNCED: OnceLock<Mutex<HashMap<SocketAddr, u32>>> = OnceLock::new();

/// Every client signing in to the server at `server` from now on reads its version as
/// `version` (major, minor, patch), whatever the server announced.
pub fn server_announces(server: SocketAddr, version: (u8, u8, u8)) {
    let version = Semver::new(version.0 as _, version.1 as _, version.2 as _)
        .to_u32()
        .expect("a version that fits");
    let _ = lock(&ANNOUNCED, HashMap::new).insert(server, version);
}

/// Called by a client at its sign-in's SUCCESS: the version it records for `server`.
pub(crate) fn server_version_as_read(server: SocketAddr, announced: u32) -> u32 {
    lock(&ANNOUNCED, HashMap::new)
        .get(&server)
        .copied()
        .unwrap_or(announced)
}
