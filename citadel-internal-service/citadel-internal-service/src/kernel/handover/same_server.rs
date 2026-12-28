//! Whether two records of an account lead its next sign-in to the same server: everything in a
//! record that decides where it goes, and whom it trusts there. All of it is written once, when
//! the account is registered, recovered or enrolled, but for what is named below. Pure.
//!
//! Not compared: the URL the server says browsers reach it at (`web`), which only a browser dials
//! and the server may change. That one, and what the other record lacks of the server's name, this
//! device keeps as it has it (servers_word.rs).

use crate::kernel::identity::pin;
use crate::kernel::revfs_seed::records::ByteMap;
use crate::kernel::server_host;
use citadel_sdk::prelude::{server_recorded_in, RecordedServer};
use std::net::SocketAddr;

/// The address an account's record names, and the record's byte map.
type Record<'a> = (SocketAddr, &'a ByteMap);

pub(super) fn same_server(own: Record, theirs: Record) -> bool {
    let ((own_addr, own), (their_addr, theirs)) = (own, theirs);
    let host = server_host::in_record(own);
    own_addr == their_addr
        && host == server_host::in_record(theirs)
        && same_dialled(host, server_recorded_in(own), server_recorded_in(theirs))
        && same_pin(own, theirs)
}

/// Whether the record names its server by more than an address, which another may answer at.
pub(super) fn is_placed(record: &ByteMap) -> bool {
    server_host::in_record(record).is_some() || server_recorded_in(record).url.is_some()
}

/// The URL it registered at; or, for one that registered at an address, the name its server's
/// certificate must carry, which an agent from before that name was kept takes from the host.
fn same_dialled(host: Option<&[u8]>, own: RecordedServer, theirs: RecordedServer) -> bool {
    let named = match (own.name, theirs.name) {
        (_, None) => true,
        (Some(own), theirs) => Some(own) == theirs,
        (None, Some(theirs)) => host.is_some_and(|host| name_in(host) == Some(theirs)),
    };
    own.url == theirs.url && named
}

/// The host in a recorded `host[:port]`, without its port.
pub(super) fn name_in(recorded: &[u8]) -> Option<&[u8]> {
    let text = std::str::from_utf8(recorded).ok()?;
    let host = match text.strip_prefix('[') {
        Some(inside) => inside.split_once(']')?.0,
        None => text.split_once(':').map_or(text, |(host, _port)| host),
    };
    Some(host.as_bytes())
}

/// The first sign-in of an identity's account adds the server's key to what it pinned.
fn same_pin(own: &ByteMap, theirs: &ByteMap) -> bool {
    match (pin::in_record(own), pin::in_record(theirs)) {
        (None, None) => true,
        (Some(Ok(own)), Some(Ok(theirs))) => own.agrees(&theirs),
        _ => false,
    }
}

#[cfg(test)]
#[path = "same_server_tests.rs"]
mod tests;
