//! What the pair's shell is told and what it asks for.

use super::lifetime::SeatEnded;
use citadel_negotiation::settings::DatagramPair;
use citadel_negotiation::{NegotiationState, RejectReason};

/// The nonce and relay a seat is asked for with.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairCoordinates {
    pub nonce: String,
    pub relay_id: String,
}

/// What happened.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairEvent {
    /// This end wants a pair (no direct path carries its datagrams, and something must go).
    Wanted,
    /// Both ends agreed on this value (the negotiator's `Applied`).
    Agreed(DatagramPair),
    /// This end's proposal was refused because another round is still open.
    Busy,
    /// The Leader's opening seat: granted at these coordinates, or not to be had.
    Minted(Option<PairCoordinates>),
    /// This end's seat was taken and proven, or not.
    SeatTaken(bool),
    /// This end's seat's session ended.
    SeatEnded(SeatEnded),
    /// A seat is due for renewal (`lifetime::renew_at`).
    RenewDue,
    /// The negotiator dropped: no more pair negotiation on this connection.
    Dropped,
}

/// What to do.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PairStep {
    /// Propose this value on the lane.
    Propose(DatagramPair),
    /// (Leader) ask the workspace server for an opening seat, with a fresh nonce and no relay.
    MintOpening,
    /// Open and prove this end's seat at these coordinates, asking for it first unless this end
    /// minted it; then hand it to the connection.
    TakeSeat {
        coordinates: PairCoordinates,
        minted: bool,
    },
    /// Ask for the same seat again and open a new session in it, which replaces the old.
    Renew(PairCoordinates),
    /// Close this end's seat, if one is open: the channel falls back to the connection's path.
    CloseSeat,
}

impl PairEvent {
    /// What the shell is told of a state the negotiator reports, if anything.
    pub fn of(state: NegotiationState<DatagramPair>) -> Option<Self> {
        match state {
            NegotiationState::Applied { agreed, .. } => Some(Self::Agreed(agreed)),
            NegotiationState::Rejected {
                reason: RejectReason::Busy,
                ..
            } => Some(Self::Busy),
            _ => None,
        }
    }
}
