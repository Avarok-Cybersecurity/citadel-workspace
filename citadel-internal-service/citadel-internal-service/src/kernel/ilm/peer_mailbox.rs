//! Where ILM's frame to a device goes, and which deposits were already made. Pure; transport.rs
//! moves the bytes.
//!
//! A peer's device that no live link reaches has a mailbox the server keeps for it, as the
//! account's own devices do (own_mailbox.rs): the frame is deposited there, sealed to that
//! device by the messenger, and the server holds it until the device signs in and takes it
//! (own_sync.rs). Before this, a frame to an offline peer waited in the sender's queue for a live
//! link, so a message to someone who had signed out moved only while both agents were up at once.
//!
//! ILM sends an unacknowledged frame again about once a second; a deposit is made once per frame
//! and device, and the server holds it from then on. A Poll is never deposited: it is a resync
//! for a link that just came up, and a mailbox is no link.

use citadel_internal_service_connector::messenger::PeerAddress;
use std::collections::hash_map::DefaultHasher;
use std::collections::{HashSet, VecDeque};
use std::hash::{Hash, Hasher};

/// How a frame for `to` leaves.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub(crate) enum Route {
    /// Over the live P2P link that reaches the device.
    Link,
    /// To another device of this account, through the account's mailbox.
    OwnMailbox,
    /// To a peer's listed device no live link reaches, through that device's mailbox.
    PeerMailbox,
    /// Nothing reaches it: ILM keeps the frame and sends it again.
    Hold,
}

/// `linked`: a live link reaches `to`; `listed`: `to` is on its account's verified roster.
pub(crate) fn route(to: PeerAddress, self_cid: u64, linked: bool, listed: bool) -> Route {
    match (to.cid == self_cid, linked, listed) {
        (true, _, true) => Route::OwnMailbox,
        (true, _, false) => Route::Hold,
        (false, true, _) => Route::Link,
        (false, false, true) => Route::PeerMailbox,
        (false, false, false) => Route::Hold,
    }
}

/// Whether `member`'s frames are deposited in its devices' mailboxes rather than sent over a link:
/// no live link reaches any of its devices, and one of them is listed (`route` → `PeerMailbox`).
/// Each such deposit is pushed to the device by the server already, so it needs no wake on top.
pub(crate) fn held_by_mailbox(member: u64, linked: &[PeerAddress], listed: &[PeerAddress]) -> bool {
    let reaches = |devices: &[PeerAddress]| devices.iter().any(|d| d.cid == member);
    !reaches(linked) && reaches(listed)
}

/// How many deposits are remembered. Past it the oldest is forgotten, and a retransmission of
/// that frame is deposited once more: the receiving ILM keeps the first copy it is handed.
const REMEMBERED: usize = 4096;

/// The frames already deposited for a device, so a retransmission deposits nothing new.
#[derive(Default)]
pub(crate) struct Deposited {
    seen: HashSet<u64>,
    order: VecDeque<u64>,
}

impl Deposited {
    /// Whether `body` was not yet deposited for `to`; from now on it counts as deposited.
    pub(crate) fn first(&mut self, to: PeerAddress, body: &[u8]) -> bool {
        let key = key(to, body);
        if !self.seen.insert(key) {
            return false;
        }
        self.order.push_back(key);
        if self.order.len() > REMEMBERED {
            if let Some(oldest) = self.order.pop_front() {
                self.seen.remove(&oldest);
            }
        }
        true
    }

    /// The deposit of `body` for `to` failed: it is due again.
    pub(crate) fn failed(&mut self, to: PeerAddress, body: &[u8]) {
        let key = key(to, body);
        if self.seen.remove(&key) {
            self.order.retain(|k| *k != key);
        }
    }
}

fn key(to: PeerAddress, body: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    to.cid.hash(&mut hasher);
    to.device.hash(&mut hasher);
    body.hash(&mut hasher);
    hasher.finish()
}

#[cfg(test)]
#[path = "peer_mailbox_tests.rs"]
mod tests;
