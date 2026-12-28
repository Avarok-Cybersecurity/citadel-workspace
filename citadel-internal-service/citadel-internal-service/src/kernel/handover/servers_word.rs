//! What a server said of itself to this device, which another agent's record of the account never
//! changes here: where browsers reach it, and the name its certificate must carry. Pure.

use super::same_server::name_in;
use crate::kernel::revfs_seed::records::ByteMap;
use crate::kernel::server_host;
use citadel_sdk::prelude::{
    WebSocketEndpoint, SERVER_ENDPOINT_KEY, SERVER_NAME_SUB_KEY, SERVER_WEB_SUB_KEY,
};

const SELF_PEER_CID: u64 = 0;

type Place = (&'static str, &'static str);
const WEB: Place = (SERVER_ENDPOINT_KEY, SERVER_WEB_SUB_KEY);
const NAME: Place = (SERVER_ENDPOINT_KEY, SERVER_NAME_SUB_KEY);

/// What was done with where the other record says browsers reach the server.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Web {
    /// This device's own, or neither has one.
    AsHere,
    /// This device had none, and theirs is at the account's own host: a browser could not sign in
    /// without one.
    Taken,
    /// This device had none, and theirs is somewhere else.
    Dropped,
}

/// Puts this device's word on the server into `theirs`, a record of the same account at the same
/// server (same_server.rs), and says whether that changed it.
pub(super) fn keep_own_word(own: &ByteMap, theirs: &mut ByteMap) -> (Web, bool) {
    let mut changed = false;
    if let Some(held) = at(own, NAME) {
        changed |= put(theirs, NAME, Some(held.clone()));
    }
    let web = match (at(own, WEB), at(theirs, WEB)) {
        (Some(held), _) => {
            changed |= put(theirs, WEB, Some(held.clone()));
            Web::AsHere
        }
        (None, None) => Web::AsHere,
        (None, Some(url)) if at_the_accounts_host(own, url) => Web::Taken,
        (None, Some(_)) => {
            changed |= put(theirs, WEB, None);
            Web::Dropped
        }
    };
    (web, changed)
}

fn at_the_accounts_host(own: &ByteMap, url: &[u8]) -> bool {
    let url = std::str::from_utf8(url).ok();
    let endpoint = url.and_then(|url| WebSocketEndpoint::parse(url).ok());
    let host = server_host::in_record(own).and_then(name_in);
    endpoint.is_some_and(|endpoint| {
        endpoint.is_secure() && host == Some(endpoint.host().to_ascii_lowercase().as_bytes())
    })
}

fn at(map: &ByteMap, (key, sub_key): Place) -> Option<&Vec<u8>> {
    map.get(&SELF_PEER_CID)?.get(key)?.get(sub_key)
}

fn put(map: &mut ByteMap, place @ (key, sub_key): Place, value: Option<Vec<u8>>) -> bool {
    if at(map, place) == value.as_ref() {
        return false;
    }
    let entries = map.entry(SELF_PEER_CID).or_default();
    let entries = entries.entry(key.to_string()).or_default();
    let _before = match value {
        Some(value) => entries.insert(sub_key.to_string(), value),
        None => entries.remove(sub_key),
    };
    true
}

#[cfg(test)]
#[path = "servers_word_tests.rs"]
mod tests;
