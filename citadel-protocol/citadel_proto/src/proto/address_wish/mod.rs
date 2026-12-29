//! A member's wish that its server does not give its address to other members.
//!
//! In a pair's key exchange the server writes, beside the stage a member sends, the address it
//! sees that member at and the NAT it reported, for the other end to reach it by. A member whose
//! own connections go through a tunnel (`citadel_io::egress`) has a link to its server that does
//! not, so what the server sees is what the tunnel is there to hide. Its client says so with
//! `PeerSignal::AddressWish`, and from then on the server writes "none given": an unspecified
//! address and an unidentified NAT. The ends find each other by what they exchange themselves.
//!
//! - The client ([`client`]) says it first on the ordered channel, before any other signal of its
//!   own, and holds those back until the server has answered ([`hold`]).
//! - The server ([`server`]) keeps it with the session, in memory, and only the session itself
//!   can set it.
//!
//! The server only ever writes an address beside a stage that member itself sent, so there is no
//! path on which it would be given before the wish.

pub(crate) mod client;
pub(crate) mod hold;
pub(crate) mod server;

use crate::constants::{protocol_version_at_least, ADDRESS_WISH_SINCE};
use citadel_wire::nat_identification::NatType;
use std::net::{Ipv4Addr, SocketAddr};

/// Whether a server on `version` can be asked.
pub(crate) fn server_answers(version: Option<u32>) -> bool {
    protocol_version_at_least(version, ADDRESS_WISH_SINCE)
}

/// The address and NAT of a member that gives none. Every end already takes them so: a relay
/// permission leaves an unspecified address out, and nothing dials one.
pub(crate) fn none_given() -> (SocketAddr, NatType) {
    let nowhere = SocketAddr::from((Ipv4Addr::UNSPECIFIED, 0));
    (nowhere, no_nat())
}

/// A NAT nothing is said about.
pub(crate) fn no_nat() -> NatType {
    NatType {
        is_ipv6_enabled: false,
        ..NatType::unidentified(None)
    }
}

/// For a log: where a peer is as its server says, or that it gave no address.
pub(crate) fn as_given(addr: SocketAddr) -> String {
    match addr.ip().is_unspecified() {
        true => "none given".to_string(),
        false => addr.to_string(),
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
