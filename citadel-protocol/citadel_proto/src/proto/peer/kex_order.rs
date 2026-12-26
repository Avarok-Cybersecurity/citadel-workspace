//! A signed key-exchange stage carries the stage order its sender asks for, per traffic class
//! (topology P3b: relay-first media, Direct-first messaging).
//!
//! From `PATH_MOVES_SINCE` on, each side puts its request ([`StageOrders::requested_by`] its own
//! `PathRanking`) into the KEM transfer of the stage it signs (Stage0, Stage1), ahead of the
//! version `kex_version` appends:
//!
//! ```text
//! transfer = bincode(kem_transfer) ‖ KEX_ORDER_MARKER ‖ orders(2) ‖ KEX_VERSION_MARKER ‖ u32be(v)
//! ```
//!
//! The stage's transcript digest covers the transfer as written (`kex_auth`), so its signature
//! covers the request: a server that alters or strips it breaks the signature, and the exchange is
//! refused as any badly signed stage is. A node from before takes the version trailer off,
//! decodes the KEM transfer and ignores what follows it, so it completes the exchange unchanged.
//!
//! A pair runs the agreed order ([`agreed`]) only when BOTH stages were signed. Each end knows
//! whether it signed its own stage and whether the peer's verified, and one end sees a signed
//! stage exactly when the other end signed and checks signatures, so both ends reach the same
//! answer. An unsigned stage's request is ignored on both ends: nothing authenticates it, and a
//! request one end trusted and the other did not would leave them trying different stages.

use citadel_types::proto::{PathRanking, StageOrders};

use crate::constants::{protocol_version_at_least, PATH_MOVES_SINCE};
use crate::proto::peer::kex_auth::PeerKexIdentity;
use crate::proto::peer::kex_version;

/// Precedes the request in a transfer.
const KEX_ORDER_MARKER: [u8; 16] = *b"citadel/kex-ord\x01";
const TRAILER_LEN: usize = KEX_ORDER_MARKER.len() + 2;

/// `transfer` with this node's stage-order request and protocol version appended, for the stage
/// this node signs.
pub(crate) fn with_signed_terms(transfer: Vec<u8>, ranking: &PathRanking) -> Vec<u8> {
    kex_version::with_signed_version(append(transfer, StageOrders::requested_by(ranking)))
}

fn append(mut transfer: Vec<u8>, orders: StageOrders) -> Vec<u8> {
    transfer.extend_from_slice(&KEX_ORDER_MARKER);
    transfer.extend_from_slice(&orders.encode());
    transfer
}

/// The KEM transfer alone: the version and the request taken off.
pub(crate) fn kem(transfer: &[u8]) -> &[u8] {
    split(kex_version::split(transfer).0).0
}

/// What precedes the version trailer: the KEM transfer, and the request's two bytes if a request
/// follows it.
fn split(before_version: &[u8]) -> (&[u8], Option<[u8; 2]>) {
    let Some(at) = before_version.len().checked_sub(TRAILER_LEN) else {
        return (before_version, None);
    };
    let (kem, trailer) = before_version.split_at(at);
    let (marker, orders) = trailer.split_at(KEX_ORDER_MARKER.len());
    match (marker == KEX_ORDER_MARKER, <[u8; 2]>::try_from(orders)) {
        (true, Ok(orders)) => (kem, Some(orders)),
        _ => (before_version, None),
    }
}

/// The request in the peer's stage `transfer`, from a peer whose authenticated version is
/// `version`, given what the stage's signature proved. `None` for a peer from before and for an
/// unsigned stage (ignored: see the module docs); an error for a signed stage at or after
/// `PATH_MOVES_SINCE` that names none, or one this node cannot read.
pub(crate) fn peer_orders(
    transfer: &[u8],
    version: u32,
    identity: &PeerKexIdentity,
) -> Result<Option<StageOrders>, String> {
    if matches!(identity, PeerKexIdentity::Unsigned)
        || !protocol_version_at_least(Some(version), PATH_MOVES_SINCE)
    {
        return Ok(None);
    }
    match split(kex_version::split(transfer).0).1 {
        Some(bytes) => StageOrders::decode(bytes).map(Some).ok_or_else(|| {
            format!("the peer's key exchange names a stage order {bytes:?} this node cannot read")
        }),
        None => Err("the peer's signed key exchange names no stage order".to_string()),
    }
}

/// The orders the pair runs: the agreement of this node's request (from `ranking`, as it signed
/// it) and the peer's, when this node signed its own stage (`own_signed`) and the peer's signed
/// stage named a request. `None`: the server-stamped order, and today's moves.
pub(crate) fn agreed(
    ranking: &PathRanking,
    own_signed: bool,
    peer: Option<StageOrders>,
) -> Option<StageOrders> {
    let peer = peer.filter(|_| own_signed)?;
    Some(StageOrders::agree(StageOrders::requested_by(ranking), peer))
}

#[cfg(test)]
#[path = "kex_order_tests.rs"]
mod tests;
