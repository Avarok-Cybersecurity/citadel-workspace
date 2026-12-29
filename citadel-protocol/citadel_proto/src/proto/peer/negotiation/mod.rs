//! The SDK side of the negotiation layer (`NEGOTIATION-LAYER.md` §2.1): the ports and adapters
//! around the pure negotiator in `citadel_negotiation` — the in-channel lane a connection's
//! negotiators speak over, the reason a deliberate drop carries, and the key-epoch adapters.

/// C7: negotiation frames bound to their connection.
pub mod bound_frame;
/// A dial made over the live link this side then ends.
pub(crate) mod dial_over_ended_link;
/// A dial made while this side's accept of the peer's offer is still being exchanged.
pub(crate) mod displaced_accept;
pub(crate) mod driver;
/// Telling the peer that a key exchange ended on this side.
pub(crate) mod ended_exchange;
/// C1, C4, C5: the message floor of a negotiated key epoch.
pub mod floor;
mod handle;
/// A Hello sent again when a role changes.
pub mod hello_update;
/// The `KeyExchange` port: a negotiated key profile as one steered ratchet round.
pub mod key_epoch;
pub mod lane;
/// Which connections run a lane: P2P always, client-server from `C2S_NEGOTIATION_SINCE`.
pub mod lane_connection;
pub(crate) mod lane_start;
pub(crate) mod level_cap;
pub(crate) mod link_refusal;
pub mod reason;
pub(crate) mod refusal;
/// A dial that waits behind a key exchange in progress.
pub(crate) mod set_aside;
pub(crate) mod shared;
/// A key exchange that ends when the stage it waits for does not come.
pub(crate) mod unanswered;

#[cfg(test)]
mod disconnect_wire_tests;
