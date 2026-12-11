//! The whole routing policy, as one pure function (part 2.6).

use crate::link::LinkHealth;
use minicbor::{Decode, Encode};

/// What the server says about a recipient device.
#[derive(Copy, Clone, Debug, PartialEq, Eq, Encode, Decode)]
pub enum Presence {
    #[n(0)]
    Online,
    #[n(1)]
    Offline,
}

#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum Plan {
    /// Straight to the device over its peer path.
    Direct,
    /// Forwarded by the server, which may still answer `Stored` (M5).
    Forward,
    /// Into the device's server mailbox; the server notifies.
    Mailbox,
    /// Nothing can carry it now. It stays in the outbox and is planned again
    /// when a path comes up. Not a failure.
    Hold,
}

/// Picks the path for one recipient device.
///
/// The direct case is the first branch and reads only cached health, so the
/// fast path costs one comparison. Every message stays in the outbox until the
/// recipient acknowledges it whatever this returns, so a wrong guess costs a
/// retry, never a message.
///
/// A `Degraded` server is treated as up: it still carries traffic, and the
/// outbox covers what it loses. A degraded peer path is used only when the
/// server is not up at all.
pub fn plan(peer: Option<LinkHealth>, server: LinkHealth, presence: Presence) -> Plan {
    if let Some(LinkHealth::Up { .. }) = peer {
        return Plan::Direct;
    }
    let server_carries = !matches!(server, LinkHealth::Down { .. });
    match (server_carries, presence, peer) {
        (true, Presence::Online, _) => Plan::Forward,
        (true, Presence::Offline, _) => Plan::Mailbox,
        (false, _, Some(LinkHealth::Degraded)) => Plan::Direct,
        (false, _, _) => Plan::Hold,
    }
}
